'use strict';
// JTC 공용 헬퍼: 컨텍스트 해석, 기능 on/off, 리네임 레이트리밋.
const { PermissionFlagsBits } = require('discord.js');
const vdb = require('./db');

// /음성기능 토글 대상 키
const FEATURES = ['이름','인원','잠금','허용','가져오기','상태','구인','텍스트','비트레이트','숨기기','초대','nsfw','넘기기','지역','요청','로그'];

function featureEnabled(guildId, key) {
  return vdb.getSetting(guildId, 'voice_feat_' + key, '1') !== '0';
}

// 현재 유저가 들어가 있는 임시채널 컨텍스트 해석.
// opts: { requireOwner(기본 true), feature(기능키 — 꺼져있으면 거부) }
function resolveCtx(interaction, opts = {}) {
  const guild  = interaction.guild;
  const member = interaction.member;
  const me     = guild.members.me;
  const ch     = member.voice ? member.voice.channel : null;
  if (!ch) return { error: '먼저 임시 음성채널에 들어가 있어야 한다.' };
  const s    = vdb.stmts(guild.id);
  const temp = s.getTemp.get(ch.id);
  if (!temp) return { error: '여긴 임시 음성채널이 아니다.' };
  const isAdmin = member.permissions.has(PermissionFlagsBits.ManageGuild);
  if (opts.feature && !featureEnabled(guild.id, opts.feature))
    return { error: `이 기능은 지금 꺼져 있다.` };
  if ((opts.requireOwner !== false) && temp.owner_id !== member.id && !isAdmin)
    return { error: '이 채널 주인만 쓸 수 있다.' };
  return { guild, member, me, channel: ch, temp, s, isAdmin, client: interaction.client };
}

// 셋업 editable 여부(이름/인원 변경 허용). jtc 행 없으면 허용으로 간주.
function editable(ctx) {
  const jtc = ctx.s.getJtc.get(ctx.temp.jtc_channel_id);
  return !jtc || jtc.editable !== 0;
}

// 디스코드 채널 리네임 레이트리밋(채널당 10분 2회) 선제 추적.
const renameHist = new Map(); // channelId → [ts(ms), ...]
function renameCheck(channelId, limit, windowSec) {
  const now = Date.now();
  const win = windowSec * 1000;
  const arr = (renameHist.get(channelId) || []).filter(t => now - t < win);
  if (arr.length >= limit) {
    return { ok: false, retrySec: Math.ceil((win - (now - arr[0])) / 1000) };
  }
  return {
    ok: true,
    record() { arr.push(Date.now()); renameHist.set(channelId, arr); },
  };
}

module.exports = { FEATURES, featureEnabled, resolveCtx, editable, renameCheck };
