'use strict';

// ─────────────────────────────────────────────────────────────
//  보안 시스템 공통 코어 (솔이 스타일, 단일서버·멀티테넌트 안전)
//  - 모든 보안기능은 길드별 /시작하기 완료(sec_setup_done=1) 전까지 휴면
//  - 설정은 길드 bot_settings, 데이터는 길드 DB
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const { db, queries } = require('./database');

const DEV_OWNER_ID = '1476855845454217399'; // 봇 개발자(He) — 전역 최고권한

function gv(k) { const r = queries.getSetting.get(k); return (r && r.value != null) ? r.value : ''; }
function sv(k, v) { queries.setSetting.run(k, String(v)); }

function ensureTables() {
  db.exec(`CREATE TABLE IF NOT EXISTS sec_coowners (discord_id TEXT PRIMARY KEY, added_by TEXT, created_at INTEGER DEFAULT (unixepoch()));`);
  db.exec(`CREATE TABLE IF NOT EXISTS sec_whitelist (target_id TEXT NOT NULL, type TEXT NOT NULL, added_by TEXT, created_at INTEGER DEFAULT (unixepoch()), PRIMARY KEY(target_id,type));`);
  db.exec(`CREATE TABLE IF NOT EXISTS warnings (id INTEGER PRIMARY KEY AUTOINCREMENT, discord_id TEXT NOT NULL, mod_id TEXT, reason TEXT, created_at INTEGER DEFAULT (unixepoch()));`);
}

function isSetup() { return gv('sec_setup_done') === '1'; }
function logChannelId() { return gv('sec_log_channel'); }
async function sendLog(guild, payload) {
  try {
    const id = logChannelId(); if (!id) return;
    const ch = guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
    if (ch) await ch.send(typeof payload === 'string' ? { content: payload } : payload).catch(() => {});
  } catch (_) {}
}

// ── 공동소유주 ──
function isOwnerOrCo(guild, userId) {
  ensureTables();
  if (userId === DEV_OWNER_ID) return true;
  if (guild && userId === guild.ownerId) return true;
  return !!db.prepare('SELECT 1 FROM sec_coowners WHERE discord_id=?').get(userId);
}
function addCoowner(uid, by) { ensureTables(); db.prepare('INSERT OR IGNORE INTO sec_coowners(discord_id,added_by) VALUES(?,?)').run(uid, by); }
function removeCoowner(uid) { ensureTables(); db.prepare('DELETE FROM sec_coowners WHERE discord_id=?').run(uid); }
function listCoowners() { ensureTables(); return db.prepare('SELECT * FROM sec_coowners ORDER BY created_at').all(); }

// ── 화이트리스트 ──
function addWhitelist(id, type, by) { ensureTables(); db.prepare('INSERT OR IGNORE INTO sec_whitelist(target_id,type,added_by) VALUES(?,?,?)').run(id, type, by); }
function removeWhitelist(id, type) { ensureTables(); db.prepare('DELETE FROM sec_whitelist WHERE target_id=? AND type=?').run(id, type); }
function listWhitelist() { ensureTables(); return db.prepare('SELECT * FROM sec_whitelist ORDER BY type,created_at').all(); }
function _wlHas(id, type) { ensureTables(); return !!db.prepare('SELECT 1 FROM sec_whitelist WHERE target_id=? AND type=?').get(id, type); }
function isMemberWhitelisted(member) {
  if (!member) return false;
  if (_wlHas(member.id, 'member')) return true;
  for (const rid of member.roles.cache.keys()) if (_wlHas(rid, 'role')) return true;
  return false;
}
function isChannelWhitelisted(channel) {
  if (!channel) return false;
  if (_wlHas(channel.id, 'channel')) return true;
  if (channel.parentId && _wlHas(channel.parentId, 'category')) return true;
  return false;
}

// ── 면제 판정 ──
function isAdmin(member) { try { return member.permissions.has(PermissionFlagsBits.Administrator); } catch { return false; } }
function isAutomodExempt(member, channel) {
  if (!member) return true;
  if (isAdmin(member)) return true; // 스펙: 관리자 외 유저만 자동검열 대상
  if (isOwnerOrCo(member.guild, member.id)) return true;
  if (isMemberWhitelisted(member)) return true;
  if (channel && isChannelWhitelisted(channel)) return true;
  return false;
}
function isAntinukeExempt(guild, userId, member) {
  if (guild && userId === guild.ownerId) return true;
  if (isOwnerOrCo(guild, userId)) return true;
  if (member && isMemberWhitelisted(member)) return true;
  return false;
}

// ── 자동검열 토글 (기본 꺼짐) ──
const AUTOMOD_KEYS = { invite: 'am_invite', spam: 'am_spam', mention: 'am_mention', profanity: 'am_profanity', phishing: 'am_phishing' };
function automodOn(key) { return gv(AUTOMOD_KEYS[key]) === '1'; }
function anyAutomodOn() { return Object.values(AUTOMOD_KEYS).some(k => gv(k) === '1'); }
function automodTimeoutMs() { const v = parseInt(gv('am_timeout_ms')); return v > 0 ? v : 600000; }

// ── 테러방지 토글 (셋업 후 기본 켜짐) ──
function antinukeOn() { return gv('an_enabled') !== '0'; }
function antinukeActionOn(key) { return gv('an_' + key) !== '0'; }
function antinukeWindowMs() { const v = parseInt(gv('an_window')); return v > 0 ? v : 10000; }
function antinukeThreshold() { const v = parseInt(gv('an_threshold')); return v > 0 ? v : 3; }
function suspiciousBotOn() { return gv('an_suspicious_bot') !== '0'; }

// ── 셋업 프로비저닝: 격리 역할/격리방(격리모듈) + 보안 로그채널 ──
async function setup(guild) {
  ensureTables();
  const q = require('./quarantine');
  const prov = await q.provision(guild);
  let logId = logChannelId();
  let ch = logId ? (guild.channels.cache.get(logId) || await guild.channels.fetch(logId).catch(() => null)) : null;
  if (!ch) {
    ch = await guild.channels.create({
      name: '솔이-보안로그', type: ChannelType.GuildText, topic: '보안 로그·알림 전용 채널',
      permissionOverwrites: [{ id: guild.roles.everyone.id, deny: ['ViewChannel'] }],
      reason: '보안 시스템 로그 채널 생성',
    });
    sv('sec_log_channel', ch.id);
  }
  sv('sec_setup_done', '1');
  // 테러방지 기본 ON (셋업 시점에 명시)
  if (gv('an_enabled') === '') sv('an_enabled', '1');
  return { role: prov.role, quarantineChannel: prov.ch, logChannel: ch, blocked: prov.done, failed: prov.failed };
}

// ── 메시지 훅: 자연어 명령 + 자동검열. (fire-and-forget 호출됨) ──
async function onMessage(msg) {
  try {
    if (!msg.guild || msg.author.bot) return false;
    if (!isSetup()) return false;
    if (msg.content && msg.content.trim().startsWith('솔이야')) {
      await require('./mod').handleNaturalLanguage(msg).catch(() => {});
      return true;
    }
    if (!anyAutomodOn()) return false;
    return !!(await require('./automod').scan(msg));
  } catch (e) { console.error('[Security] onMessage:', e.message); return false; }
}

module.exports = {
  DEV_OWNER_ID, gv, sv, ensureTables, isSetup, logChannelId, sendLog,
  isOwnerOrCo, addCoowner, removeCoowner, listCoowners,
  addWhitelist, removeWhitelist, listWhitelist, isMemberWhitelisted, isChannelWhitelisted,
  isAdmin, isAutomodExempt, isAntinukeExempt,
  AUTOMOD_KEYS, automodOn, anyAutomodOn, automodTimeoutMs,
  antinukeOn, antinukeActionOn, antinukeWindowMs, antinukeThreshold, suspiciousBotOn,
  setup, onMessage,
};
