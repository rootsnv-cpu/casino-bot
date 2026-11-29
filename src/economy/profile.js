'use strict';

// ─────────────────────────────────────────────────────────────
//  경제 프로필 + 돈 이동(총량중립) + 경험치/레벨
//  · ecoEarn : 유저 +amount, 운영기금(BANK)에서 상계. BANK 부족 시에도 지급(소액 faucet
//              허용) — 무기강화 sink 가 BANK 를 지배적으로 채우므로 실질 중립.
//  · ecoSink : 유저 -amount → BANK 적립(소각/환수). allowNegative=false면 잔액부족 거부.
//  · 레벨: 각 트랙 config(dig/alba/macaron).level_exp[누적임계] 로 산출. 없으면 Lv1.
// ─────────────────────────────────────────────────────────────

const { db, queries } = require('../database');
const bank = require('../bank');
const { q } = require('./db');
const config = require('./config');

const TRACKS = { macaron: 'macaron', alba: 'alba', dig: 'dig' };

function ensureUser(discordId, username) {
  if (!queries.getUser.get(discordId)) queries.createUser.run(discordId, username || '');
}

function getProfile(discordId) {
  let p = q('SELECT * FROM eco_profile WHERE discord_id=?').get(discordId);
  if (!p) {
    q('INSERT OR IGNORE INTO eco_profile(discord_id) VALUES(?)').run(discordId);
    p = q('SELECT * FROM eco_profile WHERE discord_id=?').get(discordId);
  }
  return p;
}

function getBalance(discordId) {
  const u = queries.getUser.get(discordId);
  return u ? u.balance : 0;
}

// 유저 +amount (운영기금 상계). 반환: 실제 지급액
function ecoEarn(discordId, amount, type, desc) {
  amount = Math.trunc(amount);
  if (amount <= 0) return 0;
  const user = queries.getUser.get(discordId);
  if (!user) return 0;
  db.transaction(() => {
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, discordId);
    const u = queries.getUser.get(discordId);
    queries.logTransaction.run(u.id, type || 'eco_earn', amount, u.balance, desc || '경제 획득', null);
  })();
  // 운영기금에서 상계(중립화). 부족해도 유저 지급은 유지.
  try { bank.spendBankFund(db, queries, amount, (desc || '경제 획득') + ' 상계', 'eco_earn_out'); } catch (_) {}
  return amount;
}

// 유저 -amount → 운영기금 적립. allowNegative=false면 잔액 < amount 시 false.
function ecoSink(discordId, amount, type, desc, opts = {}) {
  amount = Math.trunc(amount);
  if (amount <= 0) return true;
  const user = queries.getUser.get(discordId);
  if (!user) return false;
  if (!opts.allowNegative && user.balance < amount) return false;
  db.transaction(() => {
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(amount, discordId);
    const u = queries.getUser.get(discordId);
    queries.logTransaction.run(u.id, type || 'eco_sink', -amount, u.balance, desc || '경제 지출', null);
  })();
  try { bank.bankDeposit(db, queries, amount, (desc || '경제 지출') + ' 환수', 'eco_sink_in'); } catch (_) {}
  return true;
}

// ── 경험치 / 레벨 ──
function levelForExp(track, exp) {
  let thresholds = null;
  try { thresholds = config.load(track).level_exp; } catch (_) { thresholds = null; }
  if (!Array.isArray(thresholds) || !thresholds.length) return 1;
  let lv = 1;
  for (let i = 0; i < thresholds.length; i++) if (exp >= thresholds[i]) lv = i + 1;
  return lv;
}
function maxLevel(track) {
  try {
    const c = config.load(track);
    if (c.max_level) return c.max_level;
    if (Array.isArray(c.level_exp)) return c.level_exp.length;
  } catch (_) {}
  return 1;
}

// track 경험치 가감 + 레벨 재계산. 반환 {exp, lv, prevLv, leveled}
function addExp(discordId, track, delta) {
  if (!TRACKS[track]) throw new Error('bad track: ' + track);
  const p = getProfile(discordId);
  const prevExp = p[`${track}_exp`] || 0;
  const prevLv = p[`${track}_lv`] || 1;
  const newExp = Math.max(0, prevExp + Math.trunc(delta));
  const newLv = Math.min(maxLevel(track), levelForExp(track, newExp));
  q(`UPDATE eco_profile SET ${track}_exp=?, ${track}_lv=? WHERE discord_id=?`).run(newExp, newLv, discordId);
  return { exp: newExp, lv: newLv, prevLv, leveled: newLv !== prevLv };
}

// 다음 레벨까지 남은 exp (최대레벨이면 null)
function expToNext(track, exp, lv) {
  let thresholds = null;
  try { thresholds = config.load(track).level_exp; } catch (_) { thresholds = null; }
  if (!Array.isArray(thresholds) || lv >= thresholds.length) return null;
  return Math.max(0, thresholds[lv] - exp);
}

// ── 무기 상태 ──
function getWeapon(discordId) {
  const p = getProfile(discordId);
  return { level: p.weapon_level, dur: p.weapon_dur, maxdur: p.weapon_maxdur, shards: p.weapon_shards };
}
function setWeapon(discordId, { level, dur, maxdur, shards }) {
  const p = getProfile(discordId);
  q('UPDATE eco_profile SET weapon_level=?, weapon_dur=?, weapon_maxdur=?, weapon_shards=? WHERE discord_id=?')
    .run(
      level  != null ? level  : p.weapon_level,
      dur    != null ? dur    : p.weapon_dur,
      maxdur != null ? maxdur : p.weapon_maxdur,
      shards != null ? shards : p.weapon_shards,
      discordId,
    );
}
function addShards(discordId, n) {
  q('UPDATE eco_profile SET weapon_shards = weapon_shards + ? WHERE discord_id=?').run(n, discordId);
}

module.exports = {
  TRACKS, ensureUser, getProfile, getBalance,
  ecoEarn, ecoSink,
  levelForExp, maxLevel, addExp, expToNext,
  getWeapon, setWeapon, addShards,
};
