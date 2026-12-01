'use strict';
// ─────────────────────────────────────────────────────────────
//  임시채널 권한: 셋업 소스 복사 + 주인 보장 + 잠금/숨김/허용/차단 토글.
// ─────────────────────────────────────────────────────────────
const { PermissionFlagsBits, OverwriteType } = require('discord.js');

// 셋업 소스(카테고리/JTC채널)의 권한 오버라이트 → 새 임시채널에 복사할 배열.
async function sourceOverwrites(guild, jtcRow) {
  let src = null;
  if (jtcRow.perm_source === 'category' && jtcRow.category_id) {
    src = guild.channels.cache.get(jtcRow.category_id)
      || await guild.channels.fetch(jtcRow.category_id).catch(() => null);
  }
  if (!src) {
    src = guild.channels.cache.get(jtcRow.jtc_channel_id)
      || await guild.channels.fetch(jtcRow.jtc_channel_id).catch(() => null);
  }
  if (!src || !src.permissionOverwrites) return [];
  return src.permissionOverwrites.cache.map(o => ({
    id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield,
  }));
}

function ownerOverwrite(ownerId) {
  return {
    id: ownerId,
    allow: PermissionFlagsBits.ViewChannel
         | PermissionFlagsBits.Connect
         | PermissionFlagsBits.Speak
         | PermissionFlagsBits.Stream
         | PermissionFlagsBits.ManageChannels
         | PermissionFlagsBits.MoveMembers,
  };
}

async function lock(channel, ownerId, staffRoleId) {
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, { Connect: false });
  if (ownerId)    await channel.permissionOverwrites.edit(ownerId, { Connect: true, ViewChannel: true }, { type: OverwriteType.Member }).catch(() => {});
  if (staffRoleId) await channel.permissionOverwrites.edit(staffRoleId, { Connect: true, ViewChannel: true }, { type: OverwriteType.Role }).catch(() => {});
}
async function unlock(channel) {
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, { Connect: null });
}
async function hide(channel, staffRoleId) {
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, { ViewChannel: false });
  if (staffRoleId) await channel.permissionOverwrites.edit(staffRoleId, { ViewChannel: true }, { type: OverwriteType.Role }).catch(() => {});
}
async function unhide(channel) {
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, { ViewChannel: null });
}
async function permit(channel, targetId, isRole) {
  await channel.permissionOverwrites.edit(targetId,
    { Connect: true, ViewChannel: true },
    { type: isRole ? OverwriteType.Role : OverwriteType.Member });
}
async function reject(channel, targetId, isRole) {
  await channel.permissionOverwrites.edit(targetId,
    { Connect: false, ViewChannel: false },
    { type: isRole ? OverwriteType.Role : OverwriteType.Member });
}

module.exports = { sourceOverwrites, ownerOverwrite, lock, unlock, hide, unhide, permit, reject };
