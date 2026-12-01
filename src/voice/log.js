'use strict';
// 임시 음성채널 로그. '로그' 기능 ON + voice_log_channel 설정 시 임베드 기록.
const { EmbedBuilder } = require('discord.js');
const vdb = require('./db');

function target(guild) {
  if (vdb.getSetting(guild.id, 'voice_feat_로그', '1') === '0') return null;
  const id = vdb.getSetting(guild.id, 'voice_log_channel', null);
  if (!id) return null;
  return guild.channels.cache.get(id) || null;
}

function send(guild, embed) {
  const ch = target(guild);
  if (!ch) return;
  embed.setTimestamp(new Date());
  ch.send({ embeds: [embed] }).catch(() => {});
}

// 채널 생성/삭제/주인변경
function event(guild, data) {
  const e = new EmbedBuilder();
  if (data.type === 'create') {
    e.setColor(0x2FBF84).setTitle('🔊 임시채널 생성')
      .setDescription('<#' + data.channel.id + '> · 주인 <@' + data.ownerId + '>');
  } else if (data.type === 'delete') {
    e.setColor(0x95A5A6).setTitle('🗑️ 임시채널 삭제').setDescription('`' + (data.name || data.channelId) + '`');
  } else if (data.type === 'owner') {
    e.setColor(0xD8C79B).setTitle('👑 주인 변경')
      .setDescription('<#' + data.channelId + '> → <@' + data.ownerId + '> (' + (data.how || '') + ')');
  } else return;
  send(guild, e);
}

// 명령어 사용 로그
function command(guild, member, action, channel, value) {
  const e = new EmbedBuilder().setColor(0x5865F2).setTitle('🎚️ 음성 명령')
    .setDescription('<@' + member.id + '> · `' + action + '`' + (value ? ' = ' + value : '') + (channel ? ' · <#' + channel.id + '>' : ''));
  send(guild, e);
}

module.exports = { event, command };
