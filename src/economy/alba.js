'use strict';

// ─────────────────────────────────────────────────────────────
//  알바 — 하루 50회, 30초 쿨. 레벨별 성공률/시급 상승.
//  · roll(level): 순수(시뮬 공용).  work(discordId): 적용.
//  · 알바 패스권: 남은 횟수 한 번에 처리(albaPass) — 가방에서 호출(P6).
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const prof = require('./profile');
const cd = require('./cooldown');
const gate = require('./gate');
const inv = require('./inventory');

const cfg = () => config.load('alba');
function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function pickByChance(rows) {
  const total = rows.reduce((s, r) => s + r.chance, 0);
  let x = Math.random() * total;
  for (const r of rows) { if ((x -= r.chance) < 0) return r; }
  return rows[rows.length - 1];
}
const clampLv = (lv) => Math.max(1, Math.min(cfg().max_level, lv));

// 순수 1회 판정. 반환 {success, key, label, money(부호반영), exp, item?, itemLabel?}
function roll(level) {
  const c = cfg();
  const lv = clampLv(level);
  const mult = c.money_mult[lv - 1];
  if (Math.random() < c.level_success[lv - 1]) {
    const e = pickByChance(c.success_events);
    const money = Math.round(randInt(e.money[0], e.money[1]) * mult);
    let item = null;
    if (e.item) {
      if (e.key === 'wallet') item = (Math.random() < (e.item_thick_chance || 0)) ? 'thick_wallet' : 'wallet';
      else if (Math.random() < (e.item_chance || 1)) item = e.item;
    }
    return { success: true, key: e.key, label: e.label, money, exp: e.exp, item };
  }
  const e = pickByChance(c.fail_events);
  const loss = Math.round(randInt(e.money[0], e.money[1]) * mult);
  return { success: false, key: e.key, label: e.label, money: -loss, exp: e.exp, item: null };
}

function applyRoll(discordId, r) {
  if (r.money > 0) prof.ecoEarn(discordId, r.money, 'eco_alba', `알바 ${r.label}`);
  else if (r.money < 0) prof.ecoSink(discordId, -r.money, 'eco_alba_loss', `알바 ${r.label}`, { allowNegative: true });
  if (r.exp) prof.addExp(discordId, 'alba', r.exp);
  if (r.item) inv.add(discordId, r.item, 1);
}

function work(discordId) {
  const c = cfg();
  const g = gate.canUse('alba', discordId);
  if (!g.ok) return { ok: false, reason: 'locked', need: g.need };
  const daily = cd.getDaily(discordId);
  if (daily.alba_cnt >= c.daily_limit) return { ok: false, reason: 'limit', count: daily.alba_cnt, limit: c.daily_limit };
  const cool = cd.cooldownConsume(discordId, 'alba', c.cooldown_sec);
  if (!cool.ok) return { ok: false, reason: 'cooldown', remainMs: cool.remainMs };

  const p = prof.getProfile(discordId);
  const r = roll(p.alba_lv);
  applyRoll(discordId, r);
  const exp = prof.addExp(discordId, 'alba', 0); // 현재 레벨 재조회
  cd.incrDaily(discordId, 'alba_cnt');

  return {
    ok: true, ...r,
    itemLabel: r.item ? inv.label(r.item) : null,
    level: exp.lv, count: daily.alba_cnt + 1, limit: c.daily_limit,
    balance: prof.getBalance(discordId),
  };
}

// 알바 패스권: 남은 횟수 전부 한 번에. 반환 집계.
function albaPass(discordId) {
  const c = cfg();
  const daily = cd.getDaily(discordId);
  const remaining = c.daily_limit - daily.alba_cnt;
  if (remaining <= 0) return { ok: false, reason: 'none_left' };
  if (!inv.consume(discordId, 'alba_pass', 1)) return { ok: false, reason: 'no_pass' };

  const p = prof.getProfile(discordId);
  let money = 0, exp = 0, success = 0;
  const items = {};
  for (let i = 0; i < remaining; i++) {
    const r = roll(p.alba_lv);
    money += r.money; exp += r.exp; if (r.success) success++;
    if (r.money > 0) prof.ecoEarn(discordId, r.money, 'eco_alba', '알바 패스권');
    else if (r.money < 0) prof.ecoSink(discordId, -r.money, 'eco_alba_loss', '알바 패스권', { allowNegative: true });
    if (r.item) { inv.add(discordId, r.item, 1); items[r.item] = (items[r.item] || 0) + 1; }
  }
  if (exp) prof.addExp(discordId, 'alba', exp);
  cd.setDaily(discordId, 'alba_cnt', c.daily_limit);
  return { ok: true, processed: remaining, success, netMoney: money, expGain: exp, items, balance: prof.getBalance(discordId) };
}

module.exports = { roll, work, albaPass, cfg };
