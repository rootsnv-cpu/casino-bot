'use strict';
const { db } = require('./database');

db.exec(`CREATE TABLE IF NOT EXISTS newbie_protect (
  discord_id TEXT PRIMARY KEY,
  expires_at INTEGER,
  created_by TEXT,
  created_at INTEGER
)`);

const NEWBIE_DAYS = 2;      // 기본 보호 일수
const NEWBIE_MULT = 2;      // 정착 혜택: 뉴비 기간 적립 배수

function isNewbie(discordId) {
  try {
    const row = db.prepare('SELECT expires_at FROM newbie_protect WHERE discord_id = ?').get(discordId);
    if (!row) return false;
    if (row.expires_at <= Math.floor(Date.now() / 1000)) {
      db.prepare('DELETE FROM newbie_protect WHERE discord_id = ?').run(discordId);
      return false;
    }
    return true;
  } catch { return false; }
}

function setNewbie(discordId, days = NEWBIE_DAYS, createdBy = null) {
  const expiresAt = Math.floor(Date.now() / 1000) + days * 86400;
  db.prepare('INSERT OR REPLACE INTO newbie_protect (discord_id, expires_at, created_by, created_at) VALUES (?, ?, ?, unixepoch())')
    .run(discordId, expiresAt, createdBy);
  return expiresAt;
}

function clearNewbie(discordId) {
  db.prepare('DELETE FROM newbie_protect WHERE discord_id = ?').run(discordId);
}

function getExpiry(discordId) {
  const r = db.prepare('SELECT expires_at FROM newbie_protect WHERE discord_id = ?').get(discordId);
  return r ? r.expires_at : null;
}

function listNewbies() {
  const now = Math.floor(Date.now() / 1000);
  return db.prepare('SELECT discord_id, expires_at, created_by FROM newbie_protect WHERE expires_at > ? ORDER BY expires_at ASC').all(now);
}

module.exports = { isNewbie, setNewbie, clearNewbie, getExpiry, listNewbies, NEWBIE_DAYS, NEWBIE_MULT };
