'use strict';

// ─────────────────────────────────────────────────────────────
//  통합복권 인하 프로모 자동 원복 (구 crontab _lottoprice_watch.js 이전)
//  - exe(admin-api /admin/lotto-promo) 또는 관리자가 프로모를 걸면
//    bot_settings.lotto_promo_* 가 저장되고 판매가가 인하된다(active=1).
//  - 이 스케줄러가 5분마다 각 길드의 프로모 판매량을 확인해서,
//    baseline 대비 target장이 팔리면 가격을 원복(revert)하고 공지 후 active=0.
//  - crontab 유실로 자동원복이 멈추던 문제를 막기 위해 봇 내부로 이전.
//  - 봇 재시작 안전: active 플래그 기준이라 목표 도달 시 1회만 원복.
// ─────────────────────────────────────────────────────────────

const { db, queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('./database');
const { ANNOUNCE_CHANNEL_ID } = require('./attendance');

const gv = (k, d = null) => { const r = queries.getSetting.get(k); return (r && r.value != null) ? r.value : d; };
const sv = (k, v) => queries.setSetting.run(k, String(v));

async function resolveChannel(client, guildId, settingKey, legacyDefault) {
  const chId = gv(settingKey) || (guildId === LEGACY_GUILD ? legacyDefault : '');
  return chId ? await client.channels.fetch(chId).catch(() => null) : null;
}

// 한 길드(현재 runWithGuild 컨텍스트)의 프로모 확인 → 목표 도달 시 원복 + 공지
async function tickGuild(client, guildId) {
  if (gv('lotto_promo_active') !== '1') return;
  const itemId   = parseInt(gv('lotto_promo_item')) || 24;
  const baseline = parseInt(gv('lotto_promo_baseline')) || 0;
  const target   = parseInt(gv('lotto_promo_target')) || 5000;
  const revert   = parseInt(gv('lotto_promo_revert_price')) || 300;

  const sold = db.prepare('SELECT COALESCE(SUM(sold),0) s FROM lottery_sales WHERE item_id=?').get(itemId).s;
  const promoSold = sold - baseline;
  if (promoSold < target) return;

  const item = db.prepare('SELECT name, price FROM shop_items WHERE id=?').get(itemId);
  if (!item) { sv('lotto_promo_active', '0'); return; }
  db.prepare('UPDATE shop_items SET price=? WHERE id=?').run(revert, itemId);
  sv('lotto_promo_active', '0');
  console.log(`[LottoPromo] ${guildId} 목표달성 → ${item.name} ${item.price}→${revert}원 (프로모 ${promoSold}/${target})`);

  const ch = await resolveChannel(client, guildId, 'lotto_promo_channel', ANNOUNCE_CHANNEL_ID);
  if (!ch) return;
  await ch.send({ embeds: [{
    title: '🎟️ 통합복권 가격 원복 안내',
    description: `**${item.name}** 인하 프로모션이 종료됐어! (총 ${target.toLocaleString()}장 판매 달성 🎉)\n\n가격이 **${revert.toLocaleString()}원**으로 돌아갔어. 그동안 많이 이용해줘서 고마워!`,
    color: 0xf1c40f,
    footer: { text: '다음 이벤트도 기대해줘' },
    timestamp: new Date().toISOString(),
  }] }).catch((e) => console.error('[LottoPromo] 공지 실패:', e.message));
}

function startScheduler(client) {
  const tickAll = async () => {
    for (const gid of listGuildDbIds()) {
      try { await runWithGuild(gid, () => tickGuild(client, gid)); }
      catch (e) { console.error(`[LottoPromo] ${gid} 스케줄러 오류:`, e.message); }
    }
  };
  setInterval(tickAll, 5 * 60 * 1000); // 5분 주기
  tickAll();                            // 시작 직후 1회
  console.log('[LottoPromo] 통합복권 프로모 자동원복 스케줄러 시작 (5분 주기, 길드별 순회)');
}

module.exports = { startScheduler, tickGuild };
