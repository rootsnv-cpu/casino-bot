'use strict';
// ─────────────────────────────────────────────────────────────
//  JTC 코어: 입장→임시채널 생성/이동/주인부여, 빈 채널 자동삭제, 재시작 정리,
//  임시 텍스트채널 가시성 동기화.
//  타이머(삭제 유예) 안에서는 AsyncLocalStorage 컨텍스트가 안 살아남으므로
//  반드시 runWithGuild(gid, …)로 감싸 현재 길드 DB로 라우팅한다.
// ─────────────────────────────────────────────────────────────
const { ChannelType } = require('discord.js');
const database = require('../database');
const cfg   = require('./config');
const vdb   = require('./db');
const perms = require('./permissions');

const cooldown = new Map();   // userId → 만료 ts(ms)
const deleting = new Map();   // channelId → Timeout (삭제 유예 중복 방지)
const creating = new Set();   // userId → 생성 진행 중 락(동시 입장 race 차단)

function onCooldown(userId) {
  const until = cooldown.get(userId);
  return !!until && until > Date.now();
}

function clampBitrate(guild, want) {
  const tier = guild.premiumTier || 0;
  const max = cfg.BITRATE_TIERS[tier] || cfg.BITRATE_TIERS[0];
  return Math.min(Math.max(want, cfg.BITRATE_MIN), max);
}

function basicName(member, prefs) {
  const nm = (prefs && prefs.last_name) ? prefs.last_name : `${member.displayName}의 방`;
  return String(nm).slice(0, cfg.NAME_MAX_LEN);
}

// 임시채널 생성 + 주인 이동. setups.js(P3)에서도 재사용.
// opts: { name, seq, userLimit, bitrate, usePrefs(기본 true — 기본 셋업만 개인값 반영) }
async function createTempForUser(member, jtcRow, opts = {}) {
  const guild = member.guild;
  const gid   = guild.id;
  const s     = vdb.stmts(gid);

  const overwrites = await perms.sourceOverwrites(guild, jtcRow);
  overwrites.push(perms.ownerOverwrite(member.id));

  const prefs = (opts.usePrefs !== false) ? s.getPrefs.get(member.id) : null;
  const name  = opts.name != null ? String(opts.name).slice(0, cfg.NAME_MAX_LEN)
                                   : basicName(member, prefs);
  const limit = opts.userLimit != null ? opts.userLimit
              : (prefs && prefs.last_limit != null) ? prefs.last_limit
              : jtcRow.user_limit;

  const wantBitrate = opts.bitrate != null ? opts.bitrate
    : (parseInt(vdb.getSetting(gid, 'voice_default_bitrate', cfg.DEFAULT_BITRATE), 10) || cfg.DEFAULT_BITRATE);
  const bitrate = clampBitrate(guild, wantBitrate);

  const srcJtc = guild.channels.cache.get(jtcRow.jtc_channel_id);
  const parent = jtcRow.category_id || (srcJtc ? srcJtc.parentId : null) || null;

  const ch = await guild.channels.create({
    name,
    type: ChannelType.GuildVoice,
    parent,
    bitrate,
    userLimit: limit > 0 ? limit : 0,
    permissionOverwrites: overwrites,
    reason: `JTC 임시채널 (주인 ${member.user.tag})`,
  });

  s.addTemp.run({
    channel_id: ch.id,
    owner_id:   member.id,
    jtc_channel_id: jtcRow.jtc_channel_id,
    seq: (opts.seq == null ? null : opts.seq),
    text_channel_id: null,
    locked: (prefs && prefs.last_locked) ? 1 : 0,
    hidden: 0,
  });

  await member.voice.setChannel(ch).catch(() => {});

  try { require('./log').event(guild, { type: 'create', channel: ch, ownerId: member.id }); } catch (_) {}
  if (cfg.PANEL_IN_VC_CHAT) { try { await require('./panel').sendToChannel(ch, member.id); } catch (_) {} }
  return ch;
}

async function onVoiceStateUpdate(oldState, newState) {
  const member = newState.member || oldState.member;
  if (!member || member.user.bot) return;
  const guild = newState.guild || oldState.guild;
  if (!guild) return;
  const gid = guild.id;

  // ── 입장/이동: 들어간 채널이 JTC면 임시채널 생성 ──
  const joinedId = newState.channelId;
  if (joinedId && joinedId !== oldState.channelId) {
    const s = vdb.stmts(gid);
    const jtc = s.getJtc.get(joinedId);
    if (jtc && !creating.has(member.id)) {
      const own = s.getTempByOwner.get(member.id);
      if (own && guild.channels.cache.get(own.channel_id)) {
        await member.voice.setChannel(own.channel_id).catch(() => {});
      } else if (!onCooldown(member.id)) {
        creating.add(member.id);
        cooldown.set(member.id, Date.now() + cfg.CREATE_COOLDOWN_SEC * 1000);
        try {
          if (jtc.setup_type === '기본') await createTempForUser(member, jtc);
          else await require('./setups').createFromSetup(member, jtc);
        } catch (e) {
          console.error('[JTC] 생성 실패:', e.message);
        } finally {
          creating.delete(member.id);
        }
      }
    } else if (!jtc) {
      // 다이나믹 빈 방 입장 → 주인 지정 + 새 빈방 보충
      const tj = s.getTemp.get(joinedId);
      if (tj && tj.owner_id === '0') {
        try { await require('./setups').claimDynamic(member, tj); }
        catch (e) { console.error('[JTC:dyn] claim 실패:', e.message); }
      }
    }
  }

  // ── 퇴장/이동: 떠난 채널이 임시채널이고 비었으면 삭제 예약 ──
  const leftId = oldState.channelId;
  if (leftId && leftId !== newState.channelId) scheduleEmptyCheck(guild, leftId);

  // ── 임시 텍스트채널 가시성 동기화 ──
  syncTextVisibility(oldState, newState);
}

// 들어오면 텍스트채널 보이게, 나가면 안 보이게(주인은 떠나도 유지).
function syncTextVisibility(oldState, newState) {
  const member = newState.member || oldState.member;
  if (!member || member.user.bot) return;
  const guild = newState.guild || oldState.guild;
  const s = vdb.stmts(guild.id);

  if (newState.channelId && newState.channelId !== oldState.channelId) {
    const t = s.getTemp.get(newState.channelId);
    if (t && t.text_channel_id) {
      const tc = guild.channels.cache.get(t.text_channel_id);
      if (tc) tc.permissionOverwrites.edit(member.id, { ViewChannel: true }).catch(() => {});
    }
  }
  if (oldState.channelId && oldState.channelId !== newState.channelId) {
    const t = s.getTemp.get(oldState.channelId);
    if (t && t.text_channel_id && member.id !== t.owner_id) {
      const tc = guild.channels.cache.get(t.text_channel_id);
      if (tc) tc.permissionOverwrites.delete(member.id).catch(() => {});
    }
  }
}

function humanCount(channel) {
  return channel.members.filter(m => !m.user.bot).size;
}

function scheduleEmptyCheck(guild, channelId) {
  const gid = guild.id;
  const s = vdb.stmts(gid);
  const temp = s.getTemp.get(channelId);
  if (!temp) return;
  if (temp.owner_id === '0') return; // 다이나믹 빈 방은 유지(삭제 안 함)

  const ch = guild.channels.cache.get(channelId);
  if (!ch) { cleanupTempRow(gid, temp); return; }
  if (humanCount(ch) > 0) return;
  if (deleting.has(channelId)) return;

  const t = setTimeout(() => {
    deleting.delete(channelId);
    database.runWithGuild(gid, async () => {
      const cur = guild.channels.cache.get(channelId);
      if (cur && humanCount(cur) > 0) return; // 유예 중 누가 들어옴 → 유지
      await destroyTemp(guild, channelId);
    });
  }, cfg.EMPTY_DELETE_DELAY_SEC * 1000);
  deleting.set(channelId, t);
}

async function destroyTemp(guild, channelId) {
  const gid = guild.id;
  const s = vdb.stmts(gid);
  const temp = s.getTemp.get(channelId);
  if (!temp) return;

  const ch = guild.channels.cache.get(channelId);
  const name = ch ? ch.name : channelId;

  if (temp.text_channel_id) {
    const tc = guild.channels.cache.get(temp.text_channel_id);
    if (tc) await tc.delete('JTC 임시 텍스트채널 정리').catch(() => {});
  }
  if (ch) await ch.delete('JTC 임시채널 비어서 정리').catch(() => {});
  cleanupTempRow(gid, temp);
  try { require('./log').event(guild, { type: 'delete', channelId, name }); } catch (_) {}
}

function cleanupTempRow(gid, temp) {
  const s = vdb.stmts(gid);
  s.delPermsAll.run(temp.channel_id);
  s.delTemp.run(temp.channel_id);
}

// 재시작 정리: DB의 임시채널을 돌며 사라진 건 행 제거, 빈 건 삭제. + 다이나믹 빈방 보충.
async function restoreAndCleanup(client) {
  for (const guild of client.guilds.cache.values()) {
    let rows;
    try { rows = vdb.stmts(guild.id).listTemp.all(); } catch { continue; }
    for (const t of rows) {
      await database.runWithGuild(guild.id, async () => {
        let ch = guild.channels.cache.get(t.channel_id);
        if (!ch) ch = await guild.channels.fetch(t.channel_id).catch(() => null);
        if (!ch) { cleanupTempRow(guild.id, t); return; }
        if (t.owner_id === '0') return; // 다이나믹 빈 방 유지
        if (humanCount(ch) === 0) await destroyTemp(guild, t.channel_id);
      });
    }
    // 다이나믹 셋업 빈방 보충(Phase 5)
    try { await require('./setups').ensureDynamic(guild); } catch (_) {}
  }
}

module.exports = {
  onVoiceStateUpdate, restoreAndCleanup, createTempForUser,
  destroyTemp, clampBitrate, cleanupTempRow,
};
