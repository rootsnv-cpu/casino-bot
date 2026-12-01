'use strict';
// ─────────────────────────────────────────────────────────────
//  임시 음성채널 컨트롤 패널. 드롭다운 2개(채널설정/채널권한) + 모달/선택메뉴.
//  customId 전부 vc_ 고정 → 재시작해도 동작(index.js 영속 라우팅).
//  누른 사람이 '지금 들어가 있는' 임시채널에 적용. 주인 아니면 거절.
// ─────────────────────────────────────────────────────────────
const {
  EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder,
  UserSelectMenuBuilder, MentionableSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags,
} = require('discord.js');
const common  = require('./common');
const actions = require('./actions');

const EPHE = { flags: MessageFlags.Ephemeral };

const REGIONS = [
  { label: '자동', value: 'auto' }, { label: '일본', value: 'japan' }, { label: '한국', value: 'south-korea' },
  { label: '홍콩', value: 'hongkong' }, { label: '싱가포르', value: 'singapore' }, { label: '인도', value: 'india' },
  { label: '미국 서부', value: 'us-west' }, { label: '미국 동부', value: 'us-east' }, { label: '미국 중부', value: 'us-central' },
  { label: '유럽', value: 'rotterdam' }, { label: '시드니', value: 'sydney' }, { label: '브라질', value: 'brazil' },
];

// 항목 스펙: feature(토글키), requireOwner, type(direct|modal|pick), action, prompt
const SPEC = {
  // 채널 설정
  이름:    { feature: '이름', type: 'modal', action: 'rename' },
  인원:    { feature: '인원', type: 'modal', action: 'limit' },
  상태:    { feature: '상태', type: 'modal', action: 'status' },
  비트레이트: { feature: '비트레이트', type: 'modal', action: 'bitrate' },
  지역:    { feature: '지역', type: 'pick', action: 'region', prompt: '음성 지역을 골라라.' },
  nsfw:    { feature: 'nsfw', type: 'pick', action: 'nsfw', prompt: '연령제한 설정.' },
  텍스트채널: { feature: '텍스트', type: 'direct', action: 'text' },
  구인:    { feature: '구인', type: 'direct', action: 'lfm' },
  가져오기: { feature: '가져오기', requireOwner: false, type: 'direct', action: 'claim' },
  넘기기:  { feature: '넘기기', type: 'pick', action: 'transfer', prompt: '주인 넘길 사람을 골라라 (채널 안 멤버).' },
  // 채널 권한
  잠금:    { feature: '잠금', type: 'direct', action: 'lock' },
  잠금해제: { feature: '잠금', type: 'direct', action: 'unlock' },
  숨기기:  { feature: '숨기기', type: 'direct', action: 'ghost' },
  보이기:  { feature: '숨기기', type: 'direct', action: 'unghost' },
  허용:    { feature: '허용', type: 'pick', action: 'permit', prompt: '허용할 유저/역할을 골라라.' },
  차단:    { feature: '허용', type: 'pick', action: 'reject', prompt: '차단할 유저/역할을 골라라.' },
  초대:    { feature: '초대', type: 'pick', action: 'invite', prompt: '초대할 유저를 골라라.' },
};

function build() {
  const embed = new EmbedBuilder()
    .setTitle('🔊 음성채널 컨트롤 패널')
    .setDescription('이 채널에 들어온 상태에서 아래 메뉴로 조작해라. **채널 주인만** 가능.')
    .setColor(0x2FBF84);
  const setMenu = new StringSelectMenuBuilder().setCustomId('vc_set_menu').setPlaceholder('⚙️ 채널 설정')
    .addOptions(
      { label: '이름 변경', value: '이름', emoji: '✏️' },
      { label: '인원 제한', value: '인원', emoji: '👥' },
      { label: '상태 메시지', value: '상태', emoji: '💬' },
      { label: '비트레이트', value: '비트레이트', emoji: '🎚️' },
      { label: '지역 변경', value: '지역', emoji: '🌐' },
      { label: 'NSFW', value: 'nsfw', emoji: '🔞' },
      { label: '임시 텍스트채널', value: '텍스트채널', emoji: '📝' },
      { label: '구인(사람 구함)', value: '구인', emoji: '📣' },
      { label: '주인 가져오기', value: '가져오기', emoji: '👑' },
      { label: '주인 넘기기', value: '넘기기', emoji: '🤝' },
    );
  const permMenu = new StringSelectMenuBuilder().setCustomId('vc_perm_menu').setPlaceholder('🔐 채널 권한')
    .addOptions(
      { label: '잠금', value: '잠금', emoji: '🔒' },
      { label: '잠금 해제', value: '잠금해제', emoji: '🔓' },
      { label: '숨기기', value: '숨기기', emoji: '👻' },
      { label: '보이기', value: '보이기', emoji: '👁️' },
      { label: '허용', value: '허용', emoji: '✅' },
      { label: '차단', value: '차단', emoji: '⛔' },
      { label: '초대', value: '초대', emoji: '📨' },
    );
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(setMenu), new ActionRowBuilder().addComponents(permMenu)] };
}

async function sendToChannel(channel, ownerId) {
  try { await channel.send(build()); } catch (_) {}
}

function buildModal(action) {
  const m = new ModalBuilder().setCustomId('vc_modal_' + action);
  const inputs = {
    rename:   ['이름', '새 채널 이름', TextInputStyle.Short, 100],
    limit:    ['숫자', '인원 제한 (0~99, 0=무제한)', TextInputStyle.Short, 2],
    status:   ['문구', '상태 메시지 (비우면 해제, 최대 200자)', TextInputStyle.Short, 200],
    bitrate:  ['kbps', '비트레이트 (8~384)', TextInputStyle.Short, 3],
  }[action];
  m.setTitle(inputs[1].slice(0, 45));
  const ti = new TextInputBuilder().setCustomId('val').setLabel(inputs[1].slice(0, 45)).setStyle(inputs[2]).setMaxLength(inputs[3]);
  ti.setRequired(action !== 'status');
  m.addComponents(new ActionRowBuilder().addComponents(ti));
  return m;
}

function buildPicker(action) {
  if (action === 'permit' || action === 'reject') {
    return new ActionRowBuilder().addComponents(
      new MentionableSelectMenuBuilder().setCustomId('vc_pick_' + action).setPlaceholder('유저/역할 선택').setMaxValues(1));
  }
  if (action === 'invite' || action === 'transfer') {
    return new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder().setCustomId('vc_pick_' + action).setPlaceholder('유저 선택').setMaxValues(1));
  }
  if (action === 'region') {
    return new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('vc_pick_region').setPlaceholder('지역 선택').addOptions(...REGIONS));
  }
  if (action === 'nsfw') {
    return new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('vc_pick_nsfw').setPlaceholder('켜기/끄기')
        .addOptions({ label: '켜기', value: 'on' }, { label: '끄기', value: 'off' }));
  }
  return null;
}

async function runDirect(interaction, ctx, action, feature) {
  await interaction.deferReply(EPHE);
  try {
    const msg = await actions[action](ctx);
    try { require('./log').command(ctx.guild, ctx.member, feature, ctx.channel); } catch (_) {}
    await interaction.editReply(msg);
  } catch (e) { await interaction.editReply('안 됐다: ' + e.message); }
}

async function handle(interaction) {
  const id = interaction.customId || '';

  // 1) 메뉴 선택 (채널설정/채널권한)
  if (interaction.isStringSelectMenu() && (id === 'vc_set_menu' || id === 'vc_perm_menu')) {
    const val = interaction.values[0];
    const spec = SPEC[val];
    if (!spec) return interaction.reply({ content: '모르는 항목이다.', ...EPHE });
    const ctx = common.resolveCtx(interaction, { feature: spec.feature, requireOwner: spec.requireOwner !== false });
    if (ctx.error) return interaction.reply({ content: ctx.error, ...EPHE });
    if (spec.type === 'direct') return runDirect(interaction, ctx, spec.action, spec.feature);
    if (spec.type === 'modal')  return interaction.showModal(buildModal(spec.action));
    if (spec.type === 'pick')   return interaction.reply({ content: spec.prompt, components: [buildPicker(spec.action)], ...EPHE });
    return;
  }

  // 2) 모달 제출 (이름/인원/상태/비트레이트)
  if (interaction.isModalSubmit() && id.startsWith('vc_modal_')) {
    const action = id.slice('vc_modal_'.length);
    const featByAction = { rename: '이름', limit: '인원', status: '상태', bitrate: '비트레이트' };
    const ctx = common.resolveCtx(interaction, { feature: featByAction[action], requireOwner: true });
    if (ctx.error) return interaction.reply({ content: ctx.error, ...EPHE });
    const val = interaction.fields.getTextInputValue('val');
    await interaction.deferReply(EPHE);
    try {
      let msg;
      if (action === 'rename')      msg = await actions.rename(ctx, val);
      else if (action === 'limit')  msg = await actions.limit(ctx, val);
      else if (action === 'status') msg = await actions.status(ctx, val);
      else if (action === 'bitrate') msg = await actions.bitrate(ctx, val);
      else msg = '모르는 동작이다.';
      try { require('./log').command(ctx.guild, ctx.member, featByAction[action], ctx.channel); } catch (_) {}
      await interaction.editReply(msg);
    } catch (e) { await interaction.editReply('안 됐다: ' + e.message); }
    return;
  }

  // 3) 선택 메뉴 후속 (허용/차단/초대/넘기기/지역/nsfw)
  if (id.startsWith('vc_pick_')) {
    const action = id.slice('vc_pick_'.length);
    const featByAction = { permit: '허용', reject: '허용', invite: '초대', transfer: '넘기기', region: '지역', nsfw: 'nsfw' };
    const ctx = common.resolveCtx(interaction, { feature: featByAction[action], requireOwner: true });
    if (ctx.error) return interaction.reply({ content: ctx.error, ...EPHE });
    await interaction.deferReply(EPHE);
    try {
      let msg;
      const val = interaction.values[0];
      if (action === 'permit' || action === 'reject') {
        const isRole = ctx.guild.roles.cache.has(val);
        msg = await actions[action](ctx, val, isRole);
      } else if (action === 'invite')   msg = await actions.invite(ctx, val, null);
      else if (action === 'transfer')   msg = await actions.transfer(ctx, val);
      else if (action === 'region')     msg = await actions.region(ctx, val === 'auto' ? null : val);
      else if (action === 'nsfw')       msg = await actions.nsfw(ctx, val === 'on');
      else msg = '모르는 동작이다.';
      try { require('./log').command(ctx.guild, ctx.member, featByAction[action], ctx.channel); } catch (_) {}
      await interaction.editReply(msg);
    } catch (e) { await interaction.editReply('안 됐다: ' + e.message); }
    return;
  }
}

module.exports = { build, sendToChannel, handle };
