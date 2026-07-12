'use strict';

const { db } = require('./database');

function isFrozen(discordId) {
  try {
    const row = db.prepare('SELECT expires_at FROM user_freezes WHERE discord_id = ?').get(discordId);
    if (!row) return false;
    if (row.expires_at <= Math.floor(Date.now() / 1000)) {
      db.prepare('DELETE FROM user_freezes WHERE discord_id = ?').run(discordId);
      return false;
    }
    return true;
  } catch { return false; }
}

// 영구 통묶용 만료값 (2100-01-01, 사실상 무한 — 소명으로만 해제)
const PERMANENT = 4102444800;

function freeze(discordId, adminId, seconds = 300) {
  const expiresAt = seconds <= 0 ? PERMANENT : Math.floor(Date.now() / 1000) + seconds;
  db.prepare('INSERT OR REPLACE INTO user_freezes (discord_id, expires_at, created_by, created_at) VALUES (?, ?, ?, unixepoch())').run(discordId, expiresAt, adminId);
  return expiresAt;
}

// 영구 통묶 여부 (임베드 표시용)
function isPermanent(expiresAt) { return expiresAt >= PERMANENT; }

function unfreeze(discordId) {
  db.prepare('DELETE FROM user_freezes WHERE discord_id = ?').run(discordId);
}

module.exports = { isFrozen, freeze, unfreeze, isPermanent, PERMANENT };
