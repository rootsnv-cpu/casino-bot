'use strict';

// ─────────────────────────────────────────────────────────────
//  경제 육성 시스템 — 길드별 스키마 + 프리페어드 스테이트먼트 캐시
//  · ensureEcoSchema(db): database.js initGameSchema 말미에서 길드 DB마다 호출.
//  · q(sql): 현재 길드에 바인딩된 statement를 (길드,sql)별 캐시.
//  · database 는 q() 안에서 지연 require — database.js 초기화 중 순환 require 로 들어와
//    top-level 참조가 stale(빈 exports) 해지는 것을 방지. 호출 시점엔 exports 완성.
// ─────────────────────────────────────────────────────────────

function ensureEcoSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS eco_profile (
      discord_id    TEXT PRIMARY KEY,
      weapon_level  INTEGER DEFAULT 1,
      weapon_dur    INTEGER DEFAULT 100,
      weapon_maxdur INTEGER DEFAULT 100,
      weapon_shards INTEGER DEFAULT 0,
      macaron_exp   INTEGER DEFAULT 0,
      macaron_lv    INTEGER DEFAULT 1,
      alba_exp      INTEGER DEFAULT 0,
      alba_lv       INTEGER DEFAULT 1,
      dig_exp       INTEGER DEFAULT 0,
      dig_lv        INTEGER DEFAULT 1,
      created_at    INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS eco_macarons (
      discord_id TEXT NOT NULL,
      grade      TEXT NOT NULL,
      qty        INTEGER DEFAULT 0,
      PRIMARY KEY (discord_id, grade)
    );
    CREATE TABLE IF NOT EXISTS eco_market (
      grade      TEXT PRIMARY KEY,
      price      INTEGER NOT NULL,
      updated_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS eco_market_history (
      id    INTEGER PRIMARY KEY AUTOINCREMENT,
      grade TEXT NOT NULL,
      price INTEGER NOT NULL,
      ts    INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_eco_market_hist ON eco_market_history(grade, ts);
    CREATE TABLE IF NOT EXISTS eco_inventory (
      discord_id TEXT NOT NULL,
      item_code  TEXT NOT NULL,
      qty        INTEGER DEFAULT 0,
      PRIMARY KEY (discord_id, item_code)
    );
    CREATE TABLE IF NOT EXISTS eco_daily (
      discord_id    TEXT NOT NULL,
      ymd           TEXT NOT NULL,
      macaron_cnt   INTEGER DEFAULT 0,
      alba_cnt      INTEGER DEFAULT 0,
      dig_cnt       INTEGER DEFAULT 0,
      sugo_box_given INTEGER DEFAULT 0,
      PRIMARY KEY (discord_id, ymd)
    );
    CREATE TABLE IF NOT EXISTS eco_cooldowns (
      discord_id TEXT NOT NULL,
      key        TEXT NOT NULL,
      last_ts    INTEGER NOT NULL,
      PRIMARY KEY (discord_id, key)
    );
  `);
}

// (길드, sql) → 컴파일된 statement 캐시
const _cache = new Map();
function q(sql) {
  const database = require('../database'); // 지연 require
  const key = database.currentGuild() + '::' + sql;
  let st = _cache.get(key);
  if (!st) { st = database.db.prepare(sql); _cache.set(key, st); }
  return st;
}

module.exports = { ensureEcoSchema, q };
