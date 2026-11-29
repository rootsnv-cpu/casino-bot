'use strict';

// ─────────────────────────────────────────────────────────────
//  마카롱 — 하루 20회, 100초 쿨. 굽기(등급별 획득)·시세 매매.
//  · 굽기: 성공 시 등급(레벨 가중) + 수량 + 경험치. 실패 시 소액 손실.
//  · 매매: 구매(부가세5%·보유한도·천상/다이아 제외) / 판매(현재 시세).
//  · 매매 돈은 BANK 상계(총량중립). 마카롱 아이템 자체는 eco_macarons.
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const prof = require('./profile');
const cd = require('./cooldown');
const gate = require('./gate');
const market = require('./market');
const { q } = require('./db');

const cfg = () => config.load('macaron');
const GRADE_LABEL = () => { const m = {}; for (const g of cfg().grades) m[g.grade] = `${g.emoji} ${g.label}`; return m; };
function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function pickByChance(rows) {
  const total = rows.reduce((s, r) => s + r.chance, 0);
  let x = Math.random() * total;
  for (const r of rows) { if ((x -= r.chance) < 0) return r; }
  return rows[rows.length - 1];
}
const clampLv = (lv) => Math.max(1, Math.min(cfg().max_level, lv));

function pickGrade(level) {
  const grades = cfg().grades;
  const weighted = grades.map(g => ({ g, w: Math.max(0.01, g.base + g.slope * (level - 1)) }));
  const total = weighted.reduce((s, x) => s + x.w, 0);
  let r = Math.random() * total;
  for (const x of weighted) { if ((r -= x.w) < 0) return x.g; }
  return weighted[weighted.length - 1].g;
}

// 순수 1회(시뮬 공용). 반환 {success, grade?, label?, qty?, exp, lossMoney?}
function roll(level) {
  const c = cfg();
  const lv = clampLv(level);
  if (Math.random() >= c.level_success[lv - 1]) {
    return { success: false, exp: 0, lossMoney: randInt(c.fail_money[0], c.fail_money[1]) };
  }
  const g = pickGrade(lv);
  if (g.grade === 'common') {
    const qd = pickByChance(c.common_qty);
    return { success: true, grade: 'common', label: `${g.emoji} ${g.label}`, qty: qd.qty, exp: qd.exp };
  }
  return { success: true, grade: g.grade, label: `${g.emoji} ${g.label}`, qty: 1, exp: c.grade_exp[g.grade] };
}

// ── 보유 마카롱 ──
function addMac(discordId, grade, n) {
  q('INSERT INTO eco_macarons(discord_id,grade,qty) VALUES(?,?,?) ' +
    'ON CONFLICT(discord_id,grade) DO UPDATE SET qty=qty+excluded.qty').run(discordId, grade, n);
}
function macCount(discordId, grade) {
  const r = q('SELECT qty FROM eco_macarons WHERE discord_id=? AND grade=?').get(discordId, grade);
  return r ? r.qty : 0;
}
function removeMac(discordId, grade, n) {
  if (macCount(discordId, grade) < n) return false;
  q('UPDATE eco_macarons SET qty=qty-? WHERE discord_id=? AND grade=?').run(n, discordId, grade);
  q('DELETE FROM eco_macarons WHERE discord_id=? AND grade=? AND qty<=0').run(discordId, grade);
  return true;
}
function counts(discordId) {
  const out = {};
  for (const g of market.GRADES) out[g] = macCount(discordId, g);
  return out;
}

// ── 굽기 ──
function bake(discordId) {
  const c = cfg();
  const g = gate.canUse('macaron', discordId);
  if (!g.ok) return { ok: false, reason: 'locked', need: g.need };
  const daily = cd.getDaily(discordId);
  if (daily.macaron_cnt >= c.daily_limit) return { ok: false, reason: 'limit', count: daily.macaron_cnt, limit: c.daily_limit };
  const cool = cd.cooldownConsume(discordId, 'macaron', c.cooldown_sec);
  if (!cool.ok) return { ok: false, reason: 'cooldown', remainMs: cool.remainMs };

  const p = prof.getProfile(discordId);
  const r = roll(p.macaron_lv);
  if (r.success) { addMac(discordId, r.grade, r.qty); prof.addExp(discordId, 'macaron', r.exp); }
  else if (r.lossMoney) prof.ecoSink(discordId, r.lossMoney, 'eco_macaron_fail', '마카롱 실패', { allowNegative: true });
  cd.incrDaily(discordId, 'macaron_cnt');
  const exp = prof.addExp(discordId, 'macaron', 0);
  return { ok: true, ...r, level: exp.lv, count: daily.macaron_cnt + 1, limit: c.daily_limit, balance: prof.getBalance(discordId) };
}

// ── 구매 ── 반환 {ok, reason?, unit, cost, have}
function buy(discordId, grade, qty) {
  const c = cfg();
  qty = Math.max(1, Math.trunc(qty));
  if (!c.market.buy_grades.includes(grade)) return { ok: false, reason: 'not_buyable' };
  const limit = c.market.hold_limit[grade] || 0;
  const have = macCount(discordId, grade);
  if (limit && have + qty > limit) return { ok: false, reason: 'hold_limit', limit, have };
  const unit = Math.ceil(market.getPrice(grade) * (1 + c.market.vat));
  const cost = unit * qty;
  if (!prof.ecoSink(discordId, cost, 'eco_macaron_buy', `마카롱 구매 ${grade}×${qty}`)) return { ok: false, reason: 'insufficient', cost };
  addMac(discordId, grade, qty);
  return { ok: true, unit, cost, qty, have: macCount(discordId, grade), balance: prof.getBalance(discordId) };
}

// ── 판매 ── 반환 {ok, reason?, unit, revenue, left}
function sell(discordId, grade, qty) {
  qty = Math.max(1, Math.trunc(qty));
  const have = macCount(discordId, grade);
  if (have < qty) return { ok: false, reason: 'not_enough', have };
  const unit = market.getPrice(grade);
  const revenue = unit * qty;
  removeMac(discordId, grade, qty);
  prof.ecoEarn(discordId, revenue, 'eco_macaron_sell', `마카롱 판매 ${grade}×${qty}`);
  return { ok: true, unit, revenue, qty, left: macCount(discordId, grade), balance: prof.getBalance(discordId) };
}

// 마카롱 베이킹 패스권: 남은 굽기 횟수 전부 한 번에. (가방에서 호출)
function macaronPass(discordId) {
  const c = cfg();
  const inv = require('./inventory');
  const daily = cd.getDaily(discordId);
  const remaining = c.daily_limit - daily.macaron_cnt;
  if (remaining <= 0) return { ok: false, reason: 'none_left' };
  if (!inv.consume(discordId, 'macaron_pass', 1)) return { ok: false, reason: 'no_pass' };
  const p = prof.getProfile(discordId);
  let exp = 0, success = 0, loss = 0;
  const grades = {};
  for (let i = 0; i < remaining; i++) {
    const r = roll(p.macaron_lv);
    if (r.success) { addMac(discordId, r.grade, r.qty); exp += r.exp; success++; grades[r.grade] = (grades[r.grade] || 0) + r.qty; }
    else if (r.lossMoney) { prof.ecoSink(discordId, r.lossMoney, 'eco_macaron_fail', '마카롱 패스권', { allowNegative: true }); loss += r.lossMoney; }
  }
  if (exp) prof.addExp(discordId, 'macaron', exp);
  cd.setDaily(discordId, 'macaron_cnt', c.daily_limit);
  return { ok: true, processed: remaining, success, expGain: exp, loss, grades };
}

module.exports = { roll, bake, buy, sell, counts, macCount, addMac, removeMac, macaronPass, GRADE_LABEL, cfg };
