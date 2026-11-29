'use strict';

// ─────────────────────────────────────────────────────────────
//  마카롱 시세 — 랜덤워크 + 24h 히스토리 (길드별 eco_market/eco_market_history)
//  · ensureInit(): eco_market 비어있으면 base_price 로 시드 + 히스토리 1점.
//  · tickGuild(): 각 등급 ±walk_pct 랜덤워크(가끔 event), min/max 클램프, 히스토리 기록.
//  · tickAll(): 전 길드 순회 (index.js setInterval 에서 호출).
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const { q } = require('./db');

const GRADES = ['common', 'super', 'legend', 'heaven', 'dia'];
const mcfg = () => config.load('macaron').market;

function now() { return Math.floor(Date.now() / 1000); }

function ensureInit() {
  const c = mcfg();
  const existing = q('SELECT COUNT(*) AS n FROM eco_market').get().n;
  if (existing >= GRADES.length) return;
  for (const g of GRADES) {
    const base = c.base_price[g];
    q('INSERT OR IGNORE INTO eco_market(grade, price, updated_at) VALUES(?,?,?)').run(g, base, now());
    q('INSERT INTO eco_market_history(grade, price, ts) VALUES(?,?,?)').run(g, base, now());
  }
}

function getPrice(grade) {
  ensureInit();
  const r = q('SELECT price FROM eco_market WHERE grade=?').get(grade);
  return r ? r.price : mcfg().base_price[grade];
}

function getPrices() {
  ensureInit();
  const out = {};
  for (const g of GRADES) out[g] = getPrice(g);
  return out;
}

// 24h(기본) 히스토리 — 오래된→최신
function getHistory(grade, hours = 24) {
  const since = now() - hours * 3600;
  return q('SELECT price, ts FROM eco_market_history WHERE grade=? AND ts>=? ORDER BY ts').all(grade, since);
}

function clampPrice(g, p) {
  const c = mcfg();
  return Math.max(c.min_price[g], Math.min(c.max_price[g], Math.round(p)));
}

// 1틱 랜덤워크. 반환 변동내역 {grade:{from,to,pct}}
function tickGuild() {
  ensureInit();
  const c = mcfg();
  const ts = now();
  const changes = {};
  for (const g of GRADES) {
    const from = getPrice(g);
    let pct = (Math.random() * 2 - 1) * c.walk_pct;
    if (Math.random() < c.event_chance) pct += (Math.random() < 0.5 ? -1 : 1) * c.event_pct;
    const to = clampPrice(g, from * (1 + pct));
    q('UPDATE eco_market SET price=?, updated_at=? WHERE grade=?').run(to, ts, g);
    q('INSERT INTO eco_market_history(grade, price, ts) VALUES(?,?,?)').run(g, to, ts);
    changes[g] = { from, to, pct: (to / from - 1) };
  }
  // 48h 이전 히스토리 정리 (길드 DB 비대 방지)
  q('DELETE FROM eco_market_history WHERE ts < ?').run(ts - 48 * 3600);
  return changes;
}

// 전 길드 순회 (database.listGuildDbIds + runWithGuild)
function tickAll() {
  const database = require('../database');
  for (const gid of database.listGuildDbIds()) {
    try { database.runWithGuild(gid, () => tickGuild()); }
    catch (e) { console.error(`[eco market] ${gid} tick 오류:`, e.message); }
  }
}

module.exports = { GRADES, ensureInit, getPrice, getPrices, getHistory, tickGuild, tickAll };
