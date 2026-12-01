'use strict';
// ─────────────────────────────────────────────────────────────
//  임시채널 동작 로직(공용). /음성 명령어와 컨트롤 패널이 모두 이걸 호출.
//  각 함수: (ctx, args) → 유저에게 보여줄 문자열. 실패는 throw Error(친절한 메시지).
//  ctx = common.resolveCtx() 결과 { guild, member, me, channel, temp, s, isAdmin, client }
// ─────────────────────────────────────────────────────────────
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const cfg    = require('./config');
const vdb    = require('./db');
const perms  = require('./permissions');
const common = require('./common');

function staffRole(gid) { return vdb.getSetting(gid, 'voice_role_staff', null); }

async function rename(ctx, name) {
  if (!common.editable(ctx)) throw new Error('이 셋업은 이름 변경이 막혀 있다. (관리자가 수정가능=아니오로 설정)');
  name = String(name || '').trim();
  if (!name) throw new Error('이름이 비었다.');
  name = name.slice(0, cfg.NAME_MAX_LEN);
  const rl = common.renameCheck(ctx.channel.id, cfg.RENAME_LIMIT, cfg.RENAME_WINDOW_SEC);
  if (!rl.ok) throw new Error('디스코드 제한 때문에 채널 이름은 10분에 ' + cfg.RENAME_LIMIT + '번까지만 바꿀 수 있다. ' + rl.retrySec + '초 뒤에 다시 해라.');
  await ctx.channel.setName(name, '임시채널 이름 변경');
  rl.record();
  ctx.s.setPrefs.run({ user_id: ctx.temp.owner_id, last_name: name, last_limit: null, last_locked: ctx.temp.locked });
  return '채널 이름 바꿨다 → **' + name + '**';
}

async function limit(ctx, n) {
  if (!common.editable(ctx)) throw new Error('이 셋업은 인원 변경이 막혀 있다. (관리자가 수정가능=아니오로 설정)');
  n = Math.max(0, Math.min(99, parseInt(n, 10) || 0));
  await ctx.channel.setUserLimit(n);
  ctx.s.setPrefs.run({ user_id: ctx.temp.owner_id, last_name: null, last_limit: n, last_locked: ctx.temp.locked });
  return n === 0 ? '인원 제한 풀었다 (무제한).' : '인원 제한 ' + n + '명으로 맞췄다.';
}

async function lock(ctx) {
  await perms.lock(ctx.channel, ctx.temp.owner_id, staffRole(ctx.guild.id));
  ctx.s.setLocked.run(1, ctx.channel.id);
  ctx.s.setPrefs.run({ user_id: ctx.temp.owner_id, last_name: null, last_limit: null, last_locked: 1 });
  return '🔒 채널 잠갔다. 이제 허용한 사람만 들어온다.';
}
async function unlock(ctx) {
  await perms.unlock(ctx.channel);
  ctx.s.setLocked.run(0, ctx.channel.id);
  ctx.s.setPrefs.run({ user_id: ctx.temp.owner_id, last_name: null, last_limit: null, last_locked: 0 });
  return '🔓 잠금 풀었다.';
}

async function permit(ctx, id, isRole) {
  await perms.permit(ctx.channel, id, isRole);
  ctx.s.setPerm.run(ctx.channel.id, id, isRole ? 'role' : 'user', 'permit');
  return '✅ ' + (isRole ? '역할 <@&' + id + '>' : '<@' + id + '>') + ' 입장 허용했다.';
}

async function reject(ctx, id, isRole) {
  await perms.reject(ctx.channel, id, isRole);
  ctx.s.setPerm.run(ctx.channel.id, id, isRole ? 'role' : 'user', 'reject');
  let kicked = 0;
  if (isRole) {
    for (const [, m] of ctx.channel.members) {
      if (!m.user.bot && m.roles.cache.has(id)) { await m.voice.setChannel(null).catch(() => {}); kicked++; }
    }
  } else {
    const m = ctx.channel.members.get(id);
    if (m) { await m.voice.setChannel(null).catch(() => {}); kicked++; }
  }
  return '⛔ ' + (isRole ? '역할 <@&' + id + '>' : '<@' + id + '>') + ' 차단했다.' + (kicked ? ' (' + kicked + '명 내보냄)' : '');
}

async function claim(ctx) {
  const ownerIn = ctx.channel.members.has(ctx.temp.owner_id);
  if (ownerIn) throw new Error('주인이 아직 채널에 있다. 주인이 없을 때만 가져올 수 있다.');
  if (ctx.temp.owner_id === ctx.member.id) throw new Error('이미 네가 주인이다.');
  ctx.s.setOwner.run(ctx.member.id, ctx.channel.id);
  await ctx.channel.permissionOverwrites.edit(ctx.member.id, { Connect: true, ViewChannel: true, ManageChannels: true, MoveMembers: true }).catch(() => {});
  return '👑 이제 네가 이 채널 주인이다.';
}

async function status(ctx, textStr) {
  textStr = String(textStr || '').slice(0, 200);
  // 음성채널 상태(status) — discord.js 네이티브 세터 없음 → REST 직접 호출.
  await ctx.client.rest.put('/channels/' + ctx.channel.id + '/voice-status', { body: { status: textStr } });
  return textStr ? ('상태 메시지 설정했다 → ' + textStr) : '상태 메시지 지웠다.';
}

async function bitrate(ctx, kbps) {
  kbps = parseInt(kbps, 10) || 64;
  let bps = Math.max(cfg.BITRATE_MIN, Math.min(cfg.BITRATE_MAX, kbps * 1000));
  const tier = ctx.guild.premiumTier || 0;
  const max = cfg.BITRATE_TIERS[tier] || cfg.BITRATE_TIERS[0];
  let note = '';
  if (bps > max) { bps = max; note = ' (부스트 ' + tier + '레벨 한도라 ' + (max / 1000) + 'kbps로 맞췄다)'; }
  await ctx.channel.setBitrate(bps);
  return '🎚️ 비트레이트 ' + (bps / 1000) + 'kbps로 바꿨다.' + note;
}

async function ghost(ctx) {
  await perms.hide(ctx.channel, staffRole(ctx.guild.id));
  ctx.s.setHidden.run(1, ctx.channel.id);
  return '👻 채널 숨겼다. 이제 @everyone한테 안 보인다.';
}
async function unghost(ctx) {
  await perms.unhide(ctx.channel);
  ctx.s.setHidden.run(0, ctx.channel.id);
  return '👁️ 다시 보이게 했다.';
}

async function nsfw(ctx, on) {
  await ctx.channel.setNSFW(!!on);
  return on ? '🔞 연령제한 켰다.' : '연령제한 껐다.';
}

async function transfer(ctx, targetId) {
  const target = ctx.channel.members.get(targetId);
  if (!target) throw new Error('그 사람은 이 채널에 없다. 채널 안에 있는 사람한테만 넘길 수 있다.');
  if (target.user.bot) throw new Error('봇한테는 못 넘긴다.');
  ctx.s.setOwner.run(targetId, ctx.channel.id);
  await ctx.channel.permissionOverwrites.edit(targetId, { Connect: true, ViewChannel: true, ManageChannels: true, MoveMembers: true }).catch(() => {});
  return '👑 주인 자리 <@' + targetId + '> 한테 넘겼다.';
}

async function region(ctx, value) {
  await ctx.channel.setRTCRegion(value || null);
  return value ? ('🌐 음성 지역 ' + value + '로 바꿨다.') : '🌐 음성 지역 자동으로 되돌렸다.';
}

async function text(ctx) {
  if (ctx.temp.text_channel_id && ctx.guild.channels.cache.get(ctx.temp.text_channel_id))
    return '이미 텍스트채널 있다 → <#' + ctx.temp.text_channel_id + '>';
  const gid = ctx.guild.id;
  const textRole = vdb.getSetting(gid, 'voice_role_text', null);
  const ow = [{ id: ctx.guild.roles.everyone.id, deny: PermissionFlagsBits.ViewChannel }];
  for (const [, m] of ctx.channel.members) {
    if (!m.user.bot) ow.push({ id: m.id, allow: PermissionFlagsBits.ViewChannel });
  }
  if (textRole) ow.push({ id: textRole, allow: PermissionFlagsBits.ViewChannel });
  const staff = staffRole(gid);
  if (staff) ow.push({ id: staff, allow: PermissionFlagsBits.ViewChannel });

  const tc = await ctx.guild.channels.create({
    name: (ctx.channel.name + '-채팅').slice(0, cfg.NAME_MAX_LEN),
    type: ChannelType.GuildText,
    parent: ctx.channel.parentId || null,
    permissionOverwrites: ow,
    reason: '임시 음성채널 전용 텍스트채널',
  });
  ctx.s.setTempText.run(tc.id, ctx.channel.id);
  const intro = vdb.getSetting(gid, 'voice_text_template', '여긴 이 음성채널 사람만 보이는 임시 채팅방이다. 나가면 안 보인다.');
  await tc.send(intro).catch(() => {});
  return '💬 임시 텍스트채널 만들었다 → <#' + tc.id + '>';
}

async function lfm(ctx) {
  const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const gid = ctx.guild.id;
  const lfmId = vdb.getSetting(gid, 'voice_lfm_channel', null);
  if (!lfmId) throw new Error('구인 채널이 설정 안 돼 있다. 관리자가 /음성설정 채널 로 지정해야 한다.');
  const lfmCh = ctx.guild.channels.cache.get(lfmId);
  if (!lfmCh) throw new Error('설정된 구인 채널을 못 찾겠다.');
  const human = ctx.channel.members.filter(m => !m.user.bot).size;
  const embed = new EmbedBuilder()
    .setTitle('🎮 같이 할 사람 구함')
    .setDescription('<@' + ctx.member.id + '> 님이 **' + ctx.channel.name + '** 에서 사람을 찾고 있다.')
    .addFields(
      { name: '채널', value: '<#' + ctx.channel.id + '>', inline: true },
      { name: '현재 인원', value: human + (ctx.channel.userLimit ? '/' + ctx.channel.userLimit : ''), inline: true },
    )
    .setColor(0x2FBF84);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('vc_join_' + ctx.channel.id).setLabel('입장하기').setStyle(ButtonStyle.Success).setEmoji('🔊'),
  );
  await lfmCh.send({ embeds: [embed], components: [row] });
  return '📣 구인 글 올렸다 → <#' + lfmId + '>';
}

async function invite(ctx, targetId, message) {
  await perms.permit(ctx.channel, targetId, false);
  ctx.s.setPerm.run(ctx.channel.id, targetId, 'user', 'permit');
  let inv;
  try {
    inv = await ctx.channel.createInvite({ maxAge: cfg.INVITE_MAX_AGE_SEC, maxUses: cfg.INVITE_MAX_USES, unique: true, reason: '임시채널 초대' });
  } catch (e) {
    throw new Error('초대 링크를 못 만들었다. 봇 "초대 만들기" 권한을 확인해라.');
  }
  const dm = '🔊 <@' + ctx.member.id + '> 님이 음성채널로 초대했다.\n' + (message ? ('💬 ' + message + '\n') : '') + inv.url;
  try {
    const u = await ctx.client.users.fetch(targetId);
    await u.send(dm);
    return '📨 <@' + targetId + '> 한테 초대 DM 보냈다. (허용 처리도 완료)';
  } catch (e) {
    return '허용은 했는데 <@' + targetId + '> DM이 막혀 있어서 못 보냈다. 링크 직접 전해라:\n' + inv.url;
  }
}

module.exports = {
  rename, limit, lock, unlock, permit, reject, claim, status, bitrate,
  ghost, unghost, nsfw, transfer, region, text, lfm, invite,
};
