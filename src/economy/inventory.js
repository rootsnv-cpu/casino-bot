'use strict';

// ─────────────────────────────────────────────────────────────
//  경제 전용 인벤토리 (eco_inventory, item_code 문자열 키)
//  · shop_items/user_inventory(기존 복권·역할 아이템)와 분리 — 육성 아이템 전용.
//  · 아이템 메타(이름/이모지)는 general.json items.
// ─────────────────────────────────────────────────────────────

const { q } = require('./db');
const cfg = require('./config').load('general');

function meta(code) {
  return (cfg.items && cfg.items[code]) || { name: code, emoji: '📦' };
}
function label(code) {
  const m = meta(code);
  return `${m.emoji} ${m.name}`;
}

function count(discordId, code) {
  const r = q('SELECT qty FROM eco_inventory WHERE discord_id=? AND item_code=?').get(discordId, code);
  return r ? r.qty : 0;
}
function add(discordId, code, n = 1) {
  if (n === 0) return count(discordId, code);
  q('INSERT INTO eco_inventory(discord_id,item_code,qty) VALUES(?,?,?) ' +
    'ON CONFLICT(discord_id,item_code) DO UPDATE SET qty=qty+excluded.qty').run(discordId, code, n);
  return count(discordId, code);
}
// 성공 시 true(차감), 부족하면 false(미차감)
function consume(discordId, code, n = 1) {
  const have = count(discordId, code);
  if (have < n) return false;
  q('UPDATE eco_inventory SET qty=qty-? WHERE discord_id=? AND item_code=?').run(n, discordId, code);
  q('DELETE FROM eco_inventory WHERE discord_id=? AND item_code=? AND qty<=0').run(discordId, code);
  return true;
}
function list(discordId) {
  return q('SELECT item_code, qty FROM eco_inventory WHERE discord_id=? AND qty>0 ORDER BY item_code').all(discordId);
}

module.exports = { meta, label, count, add, consume, list };
