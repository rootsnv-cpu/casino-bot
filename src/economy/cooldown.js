'use strict';

// ─────────────────────────────────────────────────────────────
//  쿨타임(eco_cooldowns) + 일일 카운터(eco_daily) 공용 유틸
//  · 쿨타임 last_ts 는 ms. cooldownRemain 는 남은 ms(0=사용가능).
//  · 일일 카운터는 KST ymd 로 row 분리 → 자정 넘으면 새 row = 자동 리셋.
// ─────────────────────────────────────────────────────────────

const { q } = require('./db');

function kstDateKey(ts = Date.now()) {
  return new Date(ts + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// ── 쿨타임 ──
function cooldownRemain(discordId, key, cdSec) {
  const row = q('SELECT last_ts FROM eco_cooldowns WHERE discord_id=? AND key=?').get(discordId, key);
  if (!row) return 0;
  const remain = row.last_ts + cdSec * 1000 - Date.now();
  return remain > 0 ? remain : 0;
}
function cooldownSet(discordId, key, ts = Date.now()) {
  q('INSERT INTO eco_cooldowns(discord_id,key,last_ts) VALUES(?,?,?) ' +
    'ON CONFLICT(discord_id,key) DO UPDATE SET last_ts=excluded.last_ts').run(discordId, key, ts);
}
// 사용 가능하면 소모(갱신)하고 {ok:true}, 아니면 {ok:false, remainMs}
function cooldownConsume(discordId, key, cdSec) {
  const remain = cooldownRemain(discordId, key, cdSec);
  if (remain > 0) return { ok: false, remainMs: remain };
  cooldownSet(discordId, key);
  return { ok: true };
}

// ── 일일 카운터 ──
const DAILY_FIELDS = new Set(['macaron_cnt', 'alba_cnt', 'dig_cnt', 'sugo_box_given']);

function getDaily(discordId) {
  const ymd = kstDateKey();
  let row = q('SELECT * FROM eco_daily WHERE discord_id=? AND ymd=?').get(discordId, ymd);
  if (!row) {
    q('INSERT OR IGNORE INTO eco_daily(discord_id,ymd) VALUES(?,?)').run(discordId, ymd);
    row = q('SELECT * FROM eco_daily WHERE discord_id=? AND ymd=?').get(discordId, ymd);
  }
  return row;
}
function incrDaily(discordId, field, by = 1) {
  if (!DAILY_FIELDS.has(field)) throw new Error('bad daily field: ' + field);
  getDaily(discordId);
  q(`UPDATE eco_daily SET ${field}=${field}+? WHERE discord_id=? AND ymd=?`).run(by, discordId, kstDateKey());
}
function setDaily(discordId, field, val) {
  if (!DAILY_FIELDS.has(field)) throw new Error('bad daily field: ' + field);
  getDaily(discordId);
  q(`UPDATE eco_daily SET ${field}=? WHERE discord_id=? AND ymd=?`).run(val, discordId, kstDateKey());
}
// 횟수초기화권 등 — 오늘 카운터를 0으로
function resetDailyCounts(discordId) {
  getDaily(discordId);
  q('UPDATE eco_daily SET macaron_cnt=0, alba_cnt=0, dig_cnt=0 WHERE discord_id=? AND ymd=?')
    .run(discordId, kstDateKey());
}

function fmtRemain(ms) {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60), ss = s % 60;
  if (m < 60) return ss ? `${m}분 ${ss}초` : `${m}분`;
  const h = Math.floor(m / 60), mm = m % 60;
  if (h < 24) return mm ? `${h}시간 ${mm}분` : `${h}시간`;
  const d = Math.floor(h / 24), hh = h % 24;
  return hh ? `${d}일 ${hh}시간` : `${d}일`;
}

module.exports = {
  kstDateKey,
  cooldownRemain, cooldownSet, cooldownConsume,
  getDaily, incrDaily, setDaily, resetDailyCounts,
  fmtRemain,
};
