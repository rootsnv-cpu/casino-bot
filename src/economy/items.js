'use strict';

// ─────────────────────────────────────────────────────────────
//  아이템 사용 — 박스 개봉 / 제작 / 망치 / 지갑 / 초기화권 / 빚청산 / 패스권
//  · 박스 보상 money/bill 은 BANK 상계(총량중립). 마카롱/exp/아이템은 생성.
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const prof = require('./profile');
const inv = require('./inventory');
const cd = require('./cooldown');
const macaron = require('./macaron');
const { db, queries } = require('../database');

const bcfg = () => config.load('boxes');
function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function pickByChance(rows) {
  const total = rows.reduce((s, r) => s + r.chance, 0);
  let x = Math.random() * total;
  for (const r of rows) { if ((x -= r.chance) < 0) return r; }
  return rows[rows.length - 1];
}

// ── 박스 개봉 ──
function openBox(discordId, boxCode) {
  const table = bcfg().boxes[boxCode];
  if (!table) return { ok: false, reason: 'bad_box' };
  if (!inv.consume(discordId, boxCode, 1)) return { ok: false, reason: 'none' };
  const e = pickByChance(table);
  const out = { ok: true, box: boxCode, type: e.type };
  if (e.type === 'money')      { const a = randInt(e.amount[0], e.amount[1]); prof.ecoEarn(discordId, a, 'eco_box', `${inv.label(boxCode)} 개봉`); out.money = a; }
  else if (e.type === 'bill')  { const a = randInt(e.amount[0], e.amount[1]); prof.ecoSink(discordId, a, 'eco_box_bill', `${inv.label(boxCode)} 청구서`, { allowNegative: true }); out.money = -a; }
  else if (e.type === 'macaron'){ const qn = randInt(e.qty[0], e.qty[1]); macaron.addMac(discordId, e.grade, qn); out.grade = e.grade; out.qty = qn; }
  else if (e.type === 'exp')   { const a = randInt(e.amount[0], e.amount[1]); prof.addExp(discordId, e.track, a); out.track = e.track; out.exp = a; }
  else if (e.type === 'item')  { inv.add(discordId, e.code, 1); out.code = e.code; }
  else if (e.type === 'empty') { out.empty = true; }
  out.balance = prof.getBalance(discordId);
  return out;
}

// ── 제작 ── material in {paper, stick}, index = 레시피 인덱스
function craft(discordId, material, index) {
  const list = bcfg().recipes[material];
  if (!list || !list[index]) return { ok: false, reason: 'bad_recipe' };
  const rec = list[index];
  const have = inv.count(discordId, material);
  if (have < rec.cost) return { ok: false, reason: 'not_enough', have, cost: rec.cost };
  inv.consume(discordId, material, rec.cost);
  inv.add(discordId, rec.out, 1);
  return { ok: true, out: rec.out, cost: rec.cost, material, left: inv.count(discordId, material) };
}

// ── 대장장이 망치: 내구도 회복 ──
function useSmithHammer(discordId) {
  if (!inv.consume(discordId, 'smith_hammer', 1)) return { ok: false, reason: 'none' };
  const gain = pickByChance(bcfg().smith_hammer).dur;
  const w = prof.getWeapon(discordId);
  const newDur = Math.min(w.maxdur, w.dur + gain);
  prof.setWeapon(discordId, { dur: newDur });
  return { ok: true, gain, dur: newDur, maxdur: w.maxdur };
}

// ── 명장의 망치: 최대내구도 영구 +N (상한 200) ──
function useMasterHammer(discordId) {
  if (!inv.consume(discordId, 'master_hammer', 1)) return { ok: false, reason: 'none' };
  const cap = config.load('general').master_hammer_max_durability || 200;
  const add = bcfg().master_hammer_add;
  const w = prof.getWeapon(discordId);
  if (w.maxdur >= cap) { inv.add(discordId, 'master_hammer', 1); return { ok: false, reason: 'maxed', cap }; }
  const newMax = Math.min(cap, w.maxdur + add);
  prof.setWeapon(discordId, { maxdur: newMax });
  return { ok: true, maxdur: newMax, cap };
}

// ── 지갑 ── rollWallet: base 금액 결정. applyWallet: 집으로/경찰서 결과.
function rollWallet(code) {
  const c = bcfg()[code]; const base = randInt(c.money[0], c.money[1]);
  return base;
}
function consumeWallet(discordId, code) { return inv.consume(discordId, code, 1); }
function applyWallet(discordId, base, choice) {
  let payout = 0, result = '';
  if (choice === 'home') { payout = base; result = '집으로'; }
  else { if (Math.random() < 0.5) { payout = 0; result = '경찰서(꽝)'; } else { payout = base * 2; result = '경찰서(2배!)'; } }
  if (payout > 0) prof.ecoEarn(discordId, payout, 'eco_wallet', `지갑 ${result}`);
  return { payout, result, balance: prof.getBalance(discordId) };
}

// ── 횟수초기화권 ──
function useResetTicket(discordId) {
  if (!inv.consume(discordId, 'reset_ticket', 1)) return { ok: false, reason: 'none' };
  cd.resetDailyCounts(discordId);
  return { ok: true };
}

// ── 빚 청산쿠폰: 마이너스 잔액 → 0 (대가 없음) ──
function useDebtClear(discordId) {
  const bal = prof.getBalance(discordId);
  if (bal >= 0) return { ok: false, reason: 'no_debt' };
  if (!inv.consume(discordId, 'debt_clear', 1)) return { ok: false, reason: 'none' };
  const user = queries.getUser.get(discordId);
  db.transaction(() => {
    db.prepare('UPDATE users SET balance = 0 WHERE discord_id = ?').run(discordId);
    queries.logTransaction.run(user.id, 'eco_debt_clear', -bal, 0, '빚 청산쿠폰', null);
  })();
  return { ok: true, cleared: -bal };
}

// ── 박스 상점 구매 ── 하루 1회/종류, 소·대 중 하루 한 종류만, 보유한도.
function boxBoughtToday(discordId, kind) {
  const row = db.prepare('SELECT last_ts FROM eco_cooldowns WHERE discord_id=? AND key=?').get(discordId, `boxbuy_${kind}`);
  return row ? cd.kstDateKey(row.last_ts) === cd.kstDateKey() : false;
}
function buyBox(discordId, boxCode) {
  const shop = bcfg().shop[boxCode];
  if (!shop) return { ok: false, reason: 'bad' };
  const otherKind = shop.kind === 'small' ? 'large' : 'small';
  if (boxBoughtToday(discordId, shop.kind)) return { ok: false, reason: 'daily' };
  if (boxBoughtToday(discordId, otherKind)) return { ok: false, reason: 'other_kind' };
  if (inv.count(discordId, boxCode) >= shop.hold_max) return { ok: false, reason: 'hold_max', max: shop.hold_max };
  if (!prof.ecoSink(discordId, shop.price, 'eco_boxbuy', `${inv.label(boxCode)} 구매`)) return { ok: false, reason: 'insufficient', price: shop.price };
  inv.add(discordId, boxCode, 1);
  cd.cooldownSet(discordId, `boxbuy_${shop.kind}`);
  return { ok: true, price: shop.price, have: inv.count(discordId, boxCode), balance: prof.getBalance(discordId) };
}

module.exports = {
  openBox, craft, useSmithHammer, useMasterHammer,
  rollWallet, consumeWallet, applyWallet,
  useResetTicket, useDebtClear, buyBox,
};
