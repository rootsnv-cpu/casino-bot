'use strict';

// ─────────────────────────────────────────────────────────────
//  자동 페이백 (일일 일괄 지급)
//  - /페이백 명령어를 대체. 매일 정해진 KST 시각에 전 유저 대상으로
//    지난 24시간 게임 순손실의 N%를 자동 지급하고 결과를 임베드로 공지.
//  - 봇 재시작 안전: payback_last_batch(KST 날짜)로 하루 1회만 실행.
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder } = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('./database');
const { ANNOUNCE_CHANNEL_ID } = require('./attendance');
const brand = require('./brand');

// 길드별 공지 채널 결정: 설정값 → (운영길드면 기존 채널) → systemChannel fallback
async function resolveChannel(client, guildId, settingKey, legacyDefault) {
  const r = queries.getSetting.get(settingKey);
  let chId = (r && r.value) ? r.value : (guildId === LEGACY_GUILD ? legacyDefault : '');
  let ch = chId ? await client.channels.fetch(chId).catch(() => null) : null;
  if (!ch && guildId) {
    const g = await client.guilds.fetch(guildId).catch(() => null);
    if (g) {
      ch = g.systemChannel && g.systemChannel.permissionsFor(g.members.me)?.has('SendMessages')
        ? g.systemChannel
        : g.channels.cache.find((c) => c.type === 0 && c.permissionsFor(g.members.me)?.has('SendMessages'));
    }
  }
  return ch || null;
}

const GAME_TYPES = [
  'blackjack_lose', 'blackjack_bust', 'blackjack_double_extra',
  'blackjack_win', 'blackjack_blackjack', 'blackjack_push',
  'rps_lose', 'rps_win', 'rps_draw', 'rps_refund',
  'prag_bet', 'prag_settle',
  'scratch_lose', 'scratch_win',
  'oddeven_bet', 'oddeven_win',
  'highlow_bet', 'highlow_win', 'highlow_refund',
  'slot_bet', 'slot_win',
  'holdem_win', 'holdem_lose', 'holdem_fold', 'holdem_no_qualify', 'holdem_push',
];
const WINDOW_SEC = 86400; // 24h

function gv(key, def) {
  const r = queries.getSetting.get(key);
  return r && r.value != null ? r.value : def;
}

// KST 기준 현재 날짜/시각(분 포함)
function kstParts() {
  const k = new Date(Date.now() + 9 * 3600 * 1000);
  const y = k.getUTCFullYear();
  const m = String(k.getUTCMonth() + 1).padStart(2, '0');
  const d = String(k.getUTCDate()).padStart(2, '0');
  return { date: `${y}-${m}-${d}`, mins: k.getUTCHours() * 60 + k.getUTCMinutes() };
}

// 수령자 명단을 디스코드 임베드 한도 내로 포맷
function buildList(lines) {
  const out = [];
  let len = 0, shown = 0;
  for (const l of lines) {
    if (len + l.length + 1 > 3800) break;
    out.push(l); len += l.length + 1; shown++;
  }
  let s = out.join('\n');
  if (shown < lines.length) s += `\n…외 ${lines.length - shown}명`;
  return s;
}

// ── 일괄 지급 본체 ──
function runDailyPayback() {
  const now   = Math.floor(Date.now() / 1000);
  const since = now - WINDOW_SEC;
  const cap   = parseInt(gv('payback_max_cap', '50000')) || 50000;
  const rate  = (parseFloat(gv('payback_rate', '10')) || 10) / 100;
  const holders = GAME_TYPES.map(() => '?').join(',');

  const rows = db.prepare(
    `SELECT u.id AS uid, u.discord_id AS did, u.balance AS bal, SUM(t.amount) AS net
       FROM transactions t JOIN users u ON u.id = t.user_id
      WHERE t.type IN (${holders}) AND t.created_at >= ?
      GROUP BY t.user_id HAVING net < 0`
  ).all(...GAME_TYPES, since);

  const recipients = [];
  let total = 0, skipped = 0;

  const pay = db.transaction((list) => {
    for (const r of list) {
      const loss    = -r.net;
      let pbMult = 1; try { pbMult = require('./title-badge').effval(db, r.did, 'payback_mult') || 1; } catch (_) {}
      const payback = Math.min(Math.floor(loss * rate * pbMult), cap);
      if (payback <= 0) continue;
      if (!require('./bank').spendBankFund(db, queries, payback, `페이백 (${r.did})`, 'bank_payback_out')) { skipped++; continue; }
      db.prepare('UPDATE users SET balance = balance + ?, payback_last_at = ? WHERE id = ?')
        .run(payback, now, r.uid);
      const newBal = r.bal + payback;
      queries.logTransaction.run(r.uid, 'payback_receive', payback, newBal, `자동 페이백 ${Math.round(rate * 100)}%`, null);
      recipients.push({ did: r.did, loss, payback, balance: newBal });
      total += payback;
    }
  });
  pay(rows);

  // 셀프 대출 자동 상환 (페이백 수령액의 설정 비율)
  const loanRepays = require('./bank-loan').autoRepayMany(
    recipients.map(r => ({ id: r.did, amount: r.payback })), '페이백');

  return { count: recipients.length, total, recipients, rate, cap, loanRepays, skipped };
}

// ── 결과 임베드 공지 ──
async function announce(client, summary, guildId) {
  try {
    const ch = await resolveChannel(client, guildId, 'payback_channel', ANNOUNCE_CHANNEL_ID);
    if (!ch) { console.error('[Payback] 공지 채널 없음:', guildId); return; }

    const ranked = [...summary.recipients].sort((a, b) => b.payback - a.payback);
    const lines  = ranked.map((r, i) =>
      `\`${String(i + 1).padStart(2, ' ')}\` <@${r.did}>  손실 ${r.loss.toLocaleString()}P → **+${r.payback.toLocaleString()}P**`);

    const desc = summary.count === 0
      ? '지난 24시간 게임 순손실이 있는 유저가 없어 지급 대상이 없어요.'
      : `지난 24시간 게임 순손실의 **${Math.round(summary.rate * 100)}%**를 돌려드렸어요! 💸\n\n${buildList(lines)}`;

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('💰 일일 페이백 자동 지급')
      .setDescription(desc + (summary.skipped > 0 ? '  💸 운영기금이 부족해 ' + summary.skipped + '명은 지급되지 못했어요. 게임·활동으로 채워주세요!' : ''))
      .addFields(
        { name: '대상 인원', value: `${summary.count}명`, inline: true },
        { name: '총 지급액', value: `${summary.total.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: '매일 자동 지급 · 손실 없으면 대상 제외' })
      .setTimestamp();
    const repayField = require('./bank-loan').autoRepaySummaryField(summary.loanRepays);
    if (repayField) embed.addFields(repayField);
    brand.applyBrand(embed);

    await ch.send({ embeds: [embed] }).catch((e) => console.error('[Payback] 전송 실패:', e.message));
  } catch (e) {
    console.error('[Payback] 공지 실패:', e.message);
  }
}

// ── 스케줄러 (1분 주기 체크, 분 단위 시각 지원) ──
function startScheduler(client) {
  const tickGuild = async (guildId) => {
    try {
      if (gv('payback_enabled', '1') === '0') return;
      const runMins = parseInt(gv('payback_hour', '10')) * 60 + parseInt(gv('payback_minute', '0'));
      if (!Number.isFinite(runMins)) return;
      const { date, mins } = kstParts();
      if (mins < runMins) return;                        // 아직 지급 시각 전
      if (gv('payback_last_batch', '') === date) return; // 오늘 이미 지급함

      const summary = runDailyPayback();
      queries.setSetting.run('payback_last_batch', date);
      console.log(`[Payback] ${guildId} 자동 지급 — ${summary.count}명 / ${summary.total.toLocaleString()}P (KST ${date})`);
      if (summary.count > 0) await announce(client, summary, guildId);
    } catch (e) {
      console.error(`[Payback] ${guildId} 스케줄러 오류:`, e.message);
    }
  };
  const tickAll = async () => {
    for (const gid of listGuildDbIds()) {
      await runWithGuild(gid, () => tickGuild(gid));
    }
  };
  setInterval(tickAll, 60000);
  tickAll(); // 시작 직후 1회 (놓친 시각 보정)
  console.log('[Payback] 자동 페이백 스케줄러 시작 (길드별 순회)');
}

module.exports = { GAME_TYPES, runDailyPayback, startScheduler };
