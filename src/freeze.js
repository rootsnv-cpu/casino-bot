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

function freeze(discordId, adminId, seconds = 300) {
  const expiresAt = Math.floor(Date.now() / 1000) + seconds;
  db.prepare('INSERT OR REPLACE INTO user_freezes (discord_id, expires_at, created_by, created_at) VALUES (?, ?, ?, unixepoch())').run(discordId, expiresAt, adminId);
  return expiresAt;
}

function unfreeze(discordId) {
  db.prepare('DELETE FROM user_freezes WHERE discord_id = ?').run(discordId);
}

module.exports = { isFrozen, freeze, unfreeze };
