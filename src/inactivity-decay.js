'use strict';

// ─────────────────────────────────────────────────────────────
//  비활성 포인트 감쇠 (sink)
//  채팅/음성 마지막 활동이 N일(기본 2) 넘게 없는 유저의 포인트를 주기적으로 깎는다.
//  목적: 유휴 보유분 환수 → 통화량 축소(인플레 억제, 경제철학과 정합).
//  · 마지막 활동 = transactions의 chat_reward/voice_reward 최신 created_at.
//    활동 기록이 전혀 없으면 계정 생성시각을 기준으로(신규 보호).
//  · 감쇠분은 소각(순수 차감, logTransaction type='inactivity_decay' 음수). XP엔 영향 없음(음수 무시).
//  · 봇/운영기금/오너 제외. 길드별 설정(bot_settings), 재시작 안전(주기 스케줄러).
// ─────────────────────────────────────────────────────────────

const { getGuildBundle, listGuildDbIds, runWithGuild, LEGACY_GUILD } = require('./database');
let BANK_BOT_ID = null;
try { BANK_BOT_ID = require('./bank').BANK_BOT_ID; } catch (_) {}
const OWNER_ID = '1476855845454217399';

// 길드별 기본값(설정 없으면 사용)
const DEF = {
  enabled: '0',          // 기본 OFF (멀티테넌트 안전 — 길드별로 켠다)
  days: '2',             // 무활동 기준일
  pct: '5',              // 잔액의 % 감쇠 (0이면 flat 사용)
  amount: '0',           // flat 감쇠량 (pct=0일 때)
  min: '1',              // 감쇠 최소치(pct가 너무 작게 반올림될 때 바닥)
  floor: '0',            // 이 잔액 이하로는 깎지 않음
  interval_hours: '24',  // 스캔/감쇠 주기(시간)
  announce: '',          // 요약 공지 채널ID (비우면 조용)
};
function cfg(q, key) { try { const r = q.getSetting.get('decay_' + key); return r && r.value != null && r.value !== '' ? r.value : DEF[key]; } catch { return DEF[key]; } }

let _lastRunAt = 0;

// 한 길드 1회 감쇠 실행 (force=true면 enabled 무시하고 수동 실행 — exe 버튼용)
function decayGuild(guildId, force) {
  const { db, queries } = getGuildBundle(guildId);
  if (!force && cfg(queries, 'enabled') !== '1') return null;
  const days = parseFloat(cfg(queries, 'days')) || 2;
  const pct = parseFloat(cfg(queries, 'pct')) || 0;
  const flat = parseInt(cfg(queries, 'amount')) || 0;
  const minD = parseInt(cfg(queries, 'min')) || 0;
  const floor = parseInt(cfg(queries, 'floor')) || 0;
  const nowSec = Math.floor(Date.now() / 1000);
  const threshold = nowSec - Math.floor(days * 86400);

  const rows = db.prepare(`
    SELECT u.id, u.discord_id, u.balance,
      COALESCE((SELECT MAX(created_at) FROM transactions t WHERE t.user_id = u.id AND t.type IN ('chat_reward','voice_reward')), u.created_at) AS last_act
    FROM users u
    WHERE u.balance > ?
  `).all(floor);

  const skip = new Set([OWNER_ID, BANK_BOT_ID].filter(Boolean));
  const upd = db.prepare('UPDATE users SET balance = balance - ? WHERE id = ?');
  let affected = 0, total = 0;
  const tx = db.transaction(() => {
    for (const u of rows) {
      if (skip.has(u.discord_id)) continue;
      if (u.last_act >= threshold) continue; // 최근 활동 있음
      let amt = pct > 0 ? Math.floor(u.balance * pct / 100) : flat;
      if (amt < minD) amt = minD;
      amt = Math.min(amt, u.balance - floor); // floor 밑으로 안 내려가게
      if (amt <= 0) continue;
      upd.run(amt, u.id);
      const bal = u.balance - amt;
      queries.logTransaction.run(u.id, 'inactivity_decay', -amt, bal, `비활성 ${days}일+ 감쇠`, null);
      affected++; total += amt;
    }
  });
  tx();
  return { guildId, affected, total };
}

function runAll(client) {
  _lastRunAt = Date.now();
  for (const gid of listGuildDbIds()) {
    try {
      const r = runWithGuild(gid, () => decayGuild(gid));
      if (r && r.affected > 0) {
        console.log(`[Decay] ${gid}: ${r.affected}명 / -${r.total.toLocaleString()}P 소각`);
        announce(client, gid, r).catch(() => {});
      }
    } catch (e) { console.error('[Decay]', gid, e.message); }
  }
}

async function announce(client, guildId, r) {
  const { queries } = getGuildBundle(guildId);
  const chId = cfg(queries, 'announce');
  if (!chId) return;
  try {
    const ch = await client.channels.fetch(chId).catch(() => null);
    if (!ch || !ch.isTextBased()) return;
    const { EmbedBuilder } = require('discord.js');
    const emb = new EmbedBuilder().setColor(0x64748b).setTitle('💤 비활성 포인트 감쇠')
      .setDescription(`최근 활동이 없는 **${r.affected}명**에게서 총 **${r.total.toLocaleString()} P** 를 환수했어요.`)
      .setTimestamp();
    await ch.send({ embeds: [emb] });
  } catch (_) {}
}

// 스케줄러 — interval_hours 중 가장 짧은 값 기준으로 틱, 길드별 주기는 각자 설정으로 판정은 못하므로
//  단순히 1시간마다 틱 + 각 길드 interval_hours 경과 여부를 길드별 마지막실행으로 관리.
const _lastGuildRun = new Map();
function startScheduler(client) {
  const tick = () => {
    const now = Date.now();
    for (const gid of listGuildDbIds()) {
      try {
        const { queries } = getGuildBundle(gid);
        if (runWithGuild(gid, () => cfg(queries, 'enabled')) !== '1') continue;
        const hours = runWithGuild(gid, () => parseFloat(cfg(queries, 'interval_hours'))) || 24;
        const last = _lastGuildRun.get(gid) || 0;
        if (now - last < hours * 3600000) continue;
        _lastGuildRun.set(gid, now);
        const r = runWithGuild(gid, () => decayGuild(gid));
        if (r && r.affected > 0) { console.log(`[Decay] ${gid}: ${r.affected}명 / -${r.total.toLocaleString()}P 소각`); announce(client, gid, r).catch(() => {}); }
      } catch (e) { console.error('[Decay] tick', gid, e.message); }
    }
  };
  setInterval(tick, 3600000).unref?.(); // 1시간마다 점검(길드별 주기는 내부 판정)
  setTimeout(tick, 60000).unref?.();     // 부팅 1분 후 1회
  console.log('[Decay] 비활성 감쇠 스케줄러 시작');
}

module.exports = { startScheduler, decayGuild, runAll, DEF };
