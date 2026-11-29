'use strict';

// ─────────────────────────────────────────────────────────────
//  무기 강화(50단계) + 강화판매
//  · 강화비용 = BANK 환수(소각/sink). 실패손실도 비용으로만(추가 차감 없음).
//  · 성공=+1(내구 회복) / 유지=그대로 / 하락=-1(내구 회복) / 파괴=Lv1+조각(내구 회복).
//  · 10/20/30/40 안전레벨: 하락·파괴 없음(테이블 p_down=p_destroy=0).
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const prof = require('./profile');

const wcfg = () => config.load('weapons');
function rowAt(level) {
  const rows = wcfg().rows;
  const i = Math.max(1, Math.min(rows.length, level)) - 1;
  return rows[i];
}
function weaponName(level) { return rowAt(level).name; }
function maxLevel() { return wcfg().max_level; }

// 순수 강화 1회 판정(시뮬 공용). 반환 outcome: 'success'|'keep'|'down'|'destroy'
function rollEnhance(level) {
  const r = rowAt(level);
  const x = Math.random();
  if (x < r.p_success) return 'success';
  if (x < r.p_success + r.p_keep) return 'keep';
  if (x < r.p_success + r.p_keep + r.p_down) return 'down';
  return 'destroy';
}

// 실제 강화. 반환 {ok, reason?, outcome, cost, fromLevel, toLevel, fromName, toName, shards, shardsGained, dur, maxdur, balance}
function enhance(discordId) {
  const w = prof.getWeapon(discordId);
  if (w.level >= maxLevel()) return { ok: false, reason: 'max', level: w.level, name: weaponName(w.level) };
  const row = rowAt(w.level);
  const cost = row.enhance_cost;
  if (prof.getBalance(discordId) < cost) return { ok: false, reason: 'insufficient', cost };

  prof.ecoSink(discordId, cost, 'eco_enhance', `${row.name} 강화`);
  const outcome = rollEnhance(w.level);

  let toLevel = w.level, shardsGained = 0;
  if (outcome === 'success') toLevel = w.level + 1;
  else if (outcome === 'down') toLevel = Math.max(1, w.level - 1);
  else if (outcome === 'destroy') { toLevel = 1; shardsGained = row.destroy_shard_pct; }

  const changed = toLevel !== w.level || outcome === 'destroy';
  const newDur = changed ? w.maxdur : w.dur;
  prof.setWeapon(discordId, { level: toLevel, dur: newDur, shards: w.shards + shardsGained });

  return {
    ok: true, outcome, cost,
    fromLevel: w.level, toLevel, fromName: row.name, toName: weaponName(toLevel),
    shards: w.shards + shardsGained, shardsGained,
    dur: newDur, maxdur: w.maxdur, balance: prof.getBalance(discordId),
  };
}

// 강화판매: 현재 레벨 판매가 수령 후 Lv1 초기화.
function sellWeapon(discordId) {
  const w = prof.getWeapon(discordId);
  const row = rowAt(w.level);
  const price = row.sell_price;
  prof.ecoEarn(discordId, price, 'eco_weapon_sell', `${row.name} 판매`);
  prof.setWeapon(discordId, { level: 1, dur: w.maxdur });
  return { ok: true, soldName: row.name, soldLevel: w.level, price, balance: prof.getBalance(discordId) };
}

module.exports = { rowAt, weaponName, maxLevel, rollEnhance, enhance, sellWeapon, wcfg };
