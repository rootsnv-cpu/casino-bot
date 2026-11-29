'use strict';

// ─────────────────────────────────────────────────────────────
//  던전 /공격 — 1일 1회. 4던전(해변/신사/타워/성).
//  · 보상 = 무기 판매가 × reward_pct (BANK 상계). 성공률은 무기레벨 비례.
//  · 성공: 내구도 소모. 실패: 무기레벨 -1(내구 회복, 10단위 포함).
//  · 내구도 0이면 공격 불가(대장장이 망치로 수리).
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const prof = require('./profile');
const weapon = require('./weapon');
const cd = require('./cooldown');
const { q } = require('./db');

const dcfg = () => config.load('dungeons');
function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function byKey(key) { return dcfg().dungeons.find(d => d.key === key); }

function successRate(d, lv) {
  const span = d.max_level - d.min_level || 1;
  const s = d.base_success + (d.max_success - d.base_success) * (lv - d.min_level) / span;
  return Math.max(d.base_success, Math.min(d.max_success, s));
}

function eligible(weaponLevel) {
  return dcfg().dungeons.filter(d => weaponLevel >= d.min_level && weaponLevel <= d.max_level);
}

// 오늘(KST) 이미 공격했는지
function usedToday(discordId) {
  const row = q('SELECT last_ts FROM eco_cooldowns WHERE discord_id=? AND key=?').get(discordId, 'attack');
  if (!row) return false;
  return cd.kstDateKey(row.last_ts) === cd.kstDateKey();
}

// 반환 {ok, reason?} — 공격 가능 여부(버튼 표시 전)
function canAttack(discordId) {
  if (usedToday(discordId)) return { ok: false, reason: 'used_today' };
  const w = prof.getWeapon(discordId);
  if (w.dur <= 0) return { ok: false, reason: 'broken' };
  return { ok: true };
}

// 공격 실행. 반환 result.
function attack(discordId, key) {
  const d = byKey(key);
  if (!d) return { ok: false, reason: 'bad_dungeon' };
  if (usedToday(discordId)) return { ok: false, reason: 'used_today' };

  const w = prof.getWeapon(discordId);
  if (w.level < d.min_level || w.level > d.max_level) return { ok: false, reason: 'level', min: d.min_level, max: d.max_level };
  if (w.dur <= 0) return { ok: false, reason: 'broken' };

  cd.cooldownSet(discordId, 'attack'); // 오늘 사용 표시(성공/실패 무관)
  const win = Math.random() < successRate(d, w.level);

  if (win) {
    const reward = Math.max(1, Math.floor(weapon.rowAt(w.level).sell_price * d.reward_pct));
    prof.ecoEarn(discordId, reward, 'eco_dungeon', `${d.name} 토벌 성공`);
    const durLoss = randInt(d.dur_cost[0], d.dur_cost[1]);
    const newDur = Math.max(0, w.dur - durLoss);
    prof.setWeapon(discordId, { dur: newDur });
    return {
      ok: true, win: true, dungeon: d, reward, durLoss,
      level: w.level, name: weapon.weaponName(w.level), dur: newDur, maxdur: w.maxdur,
      balance: prof.getBalance(discordId),
    };
  }
  // 실패 → 레벨 -1 (내구 회복)
  const toLevel = Math.max(1, w.level - 1);
  prof.setWeapon(discordId, { level: toLevel, dur: w.maxdur });
  return {
    ok: true, win: false, dungeon: d,
    fromLevel: w.level, toLevel, fromName: weapon.weaponName(w.level), toName: weapon.weaponName(toLevel),
    dur: w.maxdur, maxdur: w.maxdur, balance: prof.getBalance(discordId),
  };
}

module.exports = { dcfg, byKey, successRate, eligible, canAttack, usedToday, attack };
