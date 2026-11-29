'use strict';

const { ChannelType } = require('discord.js');
const { db, queries } = require('./database');

// 격리(quarantine) 코어 — 멀티테넌트(길드별 자원 자동 프로비저닝)
// B안: 격리 시 유저 역할 전부 벗겨 백업 → 격리 역할만 남김(격리방 외 전채널 View 차단). 해제 시 원복.

const ROLE_NAME = '🔒 격리';
const CHAN_NAME = '격리방';

function ensureTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS quarantines (
    discord_id TEXT PRIMARY KEY,
    roles_json TEXT NOT NULL DEFAULT '[]',
    reason     TEXT,
    mod_id     TEXT,
    created_at INTEGER DEFAULT (unixepoch())
  );`);
}
function gv(k) { const r = queries.getSetting.get(k); return (r && r.value != null) ? r.value : ''; }
function sv(k, v) { queries.setSetting.run(k, String(v)); }
function roleId() { return gv('quarantine_role_id'); }
function channelId() { return gv('quarantine_channel_id'); }

async function ensureRole(guild) {
  const id = roleId();
  let role = id ? (guild.roles.cache.get(id) || await guild.roles.fetch(id).catch(() => null)) : null;
  if (!role) {
    role = await guild.roles.create({ name: ROLE_NAME, color: 0x2b2d31, permissions: [], hoist: false, mentionable: false, reason: '격리 시스템 역할 생성' });
    sv('quarantine_role_id', role.id);
  }
  return role;
}

async function ensureChannel(guild, role) {
  const id = channelId();
  let ch = id ? (guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null)) : null;
  if (!ch) {
    const ow = [
      { id: guild.roles.everyone.id, deny: ['ViewChannel'] },
      { id: role.id, allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory'] },
    ];
    const mr = gv('quarantine_mod_role');
    if (mr && guild.roles.cache.get(mr)) ow.push({ id: mr, allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'ManageMessages'] });
    ch = await guild.channels.create({ name: CHAN_NAME, type: ChannelType.GuildText, topic: '격리된 사용자 전용. 해명/소명은 여기서.', permissionOverwrites: ow, reason: '격리 시스템 채널 생성' });
    sv('quarantine_channel_id', ch.id);
  }
  return ch;
}

// 격리 역할: 격리방 제외 전 채널 View 차단 + 격리방 오버라이트 최신화
async function applyBlocks(guild, role, ch) {
  const chans = await guild.channels.fetch();
  let done = 0, failed = 0;
  for (const c of chans.values()) {
    if (!c) continue;
    try {
      if (c.id === ch.id) {
        await c.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false });
        await c.permissionOverwrites.edit(role.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
        const mr = gv('quarantine_mod_role');
        if (mr && guild.roles.cache.get(mr)) await c.permissionOverwrites.edit(mr, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
      } else {
        await c.permissionOverwrites.edit(role.id, { ViewChannel: false });
      }
      done++;
    } catch (_) { failed++; }
  }
  return { done, failed };
}

async function ensureProvisioned(guild) {
  ensureTable();
  const role = await ensureRole(guild);
  const ch = await ensureChannel(guild, role);
  if (gv('quarantine_provisioned') !== '1') {
    await applyBlocks(guild, role, ch);
    sv('quarantine_provisioned', '1');
  }
  return { role, ch };
}

// 재구성(신규 채널 반영) — 강제 재적용
async function provision(guild) {
  ensureTable();
  const role = await ensureRole(guild);
  const ch = await ensureChannel(guild, role);
  const r = await applyBlocks(guild, role, ch);
  sv('quarantine_provisioned', '1');
  return { role, ch, done: r.done, failed: r.failed };
}

async function quarantineUser(member, modId, reason) {
  ensureTable();
  const guild = member.guild;
  const { role } = await ensureProvisioned(guild);
  const botHighest = guild.members.me.roles.highest.position;
  const removable = member.roles.cache.filter(r => r.id !== guild.id && r.id !== role.id && !r.managed && r.position < botHighest);
  const backup = [...removable.keys()];
  if (backup.length) await member.roles.remove(backup, `격리: ${reason}`);
  if (!member.roles.cache.has(role.id)) await member.roles.add(role.id, `격리: ${reason}`);
  db.prepare("INSERT INTO quarantines(discord_id,roles_json,reason,mod_id) VALUES(?,?,?,?) ON CONFLICT(discord_id) DO UPDATE SET roles_json=excluded.roles_json, reason=excluded.reason, mod_id=excluded.mod_id, created_at=unixepoch()").run(member.id, JSON.stringify(backup), reason, modId);
  const unremovable = member.roles.cache.filter(r => r.id !== guild.id && r.id !== role.id && (r.managed || r.position >= botHighest));
  return { backup, unremovable: [...unremovable.values()].map(r => r.name) };
}

async function release(member) {
  ensureTable();
  const rec = db.prepare("SELECT * FROM quarantines WHERE discord_id = ?").get(member.id);
  const rid = roleId();
  if (rid) await member.roles.remove(rid, '격리 해제').catch(() => {});
  let restored = [];
  if (rec) {
    const ids = JSON.parse(rec.roles_json || '[]');
    const botHighest = member.guild.members.me.roles.highest.position;
    const ok = ids.filter(id => { const r = member.guild.roles.cache.get(id); return r && !r.managed && r.position < botHighest; });
    if (ok.length) await member.roles.add(ok, '격리 해제 역할복원').catch(() => {});
    restored = ok;
    db.prepare("DELETE FROM quarantines WHERE discord_id = ?").run(member.id);
  }
  return { restored, hadRecord: !!rec };
}

function list() { ensureTable(); return db.prepare("SELECT * FROM quarantines ORDER BY created_at DESC").all(); }

module.exports = { provision, quarantineUser, release, list, channelId, roleId, ensureTable };
