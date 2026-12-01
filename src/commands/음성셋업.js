'use strict';
// /음성셋업 — 임시 음성채널 생성용(JTC) 셋업. 관리자(ManageGuild) 전용.
// 기본 / 순번 / 변수 / 복제 / 다이나믹 / 설정.
// ⚠️ Discord 규칙: 필수 옵션은 반드시 선택 옵션보다 먼저 선언해야 한다.
const { SlashCommandBuilder, ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');
const vdb = require('../voice/db');
const cfg = require('../voice/config');

const EPHE = { flags: MessageFlags.Ephemeral };
const PERM_CHOICES = [{ name: '카테고리', value: 'category' }, { name: 'JTC채널', value: 'jtc' }];

// 선택 공통 옵션(전부 optional). 필수 옵션 뒤에 붙여도 되도록 required 없음.
function tailOpts(sc) {
  return sc
    .addChannelOption(o => o.setName('카테고리').setDescription('임시채널이 생길 카테고리').addChannelTypes(ChannelType.GuildCategory).setRequired(false))
    .addStringOption(o => o.setName('권한복사').setDescription('새 방이 권한을 복사할 대상').addChoices(...PERM_CHOICES).setRequired(false));
}
function editableOpt(sc) {
  return sc.addBooleanOption(o => o.setName('수정가능').setDescription('유저가 채널 이름/인원을 바꿀 수 있는지').setRequired(true));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('음성셋업')
    .setDescription('임시 음성채널(JTC) 생성용 채널 셋업 — 관리자')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    // 기본: 수정가능(req) → 선택들
    .addSubcommand(sc => tailOpts(editableOpt(sc
      .setName('기본')
      .setDescription('유저 이름이 들어간 방 생성 (예: 홍길동의 방)'))))
    // 순번: 이름(req) → 수정가능(req) → 선택들
    .addSubcommand(sc => tailOpts(editableOpt(sc
      .setName('순번')
      .setDescription('번호 붙여 생성 (예: 게임 #1, 게임 #2)')
      .addStringOption(o => o.setName('이름').setDescription('기본 이름 (예: 게임)').setRequired(true).setMaxLength(90)))
      .addIntegerOption(o => o.setName('인원').setDescription('0~99 (0=무제한)').setRequired(false).setMinValue(0).setMaxValue(99))))
    // 변수: 이름(req) → 수정가능(req) → 선택들
    .addSubcommand(sc => tailOpts(editableOpt(sc
      .setName('변수')
      .setDescription('{username}, {seq} 변수 이름 (예: {username}의 라운지)')
      .addStringOption(o => o.setName('이름').setDescription('예: {username}의 라운지').setRequired(true).setMaxLength(90)))
      .addIntegerOption(o => o.setName('인원').setDescription('0~99').setRequired(false).setMinValue(0).setMaxValue(99))
      .addStringOption(o => o.setName('이름풀').setDescription('쉼표로 구분한 여러 이름 중 랜덤 (선택)').setRequired(false))))
    // 복제: 이름(req) → 수정가능(req) → 선택들
    .addSubcommand(sc => tailOpts(editableOpt(sc
      .setName('복제')
      .setDescription('JTC 채널(이름·인원·비트레이트)을 그대로 복제 (예: 듀오/트리오)')
      .addStringOption(o => o.setName('이름').setDescription('복제될 채널 이름 (예: 듀오)').setRequired(true).setMaxLength(90)))
      .addIntegerOption(o => o.setName('인원').setDescription('0~99').setRequired(false).setMinValue(0).setMaxValue(99))
      .addIntegerOption(o => o.setName('비트레이트').setDescription('kbps 8~384').setRequired(false).setMinValue(8).setMaxValue(384))))
    // 다이나믹: 수정가능(req) → 선택들 (카테고리는 코드에서 필수 검증)
    .addSubcommand(sc => tailOpts(editableOpt(sc
      .setName('다이나믹')
      .setDescription('빈 방을 미리 1개 만들어두고, 차면 또 만드는 방식 (카테고리 필수)'))
      .addStringOption(o => o.setName('이름').setDescription('빈 방 이름 틀 ({seq} 사용 가능)').setRequired(false).setMaxLength(90))
      .addIntegerOption(o => o.setName('인원').setDescription('0~99').setRequired(false).setMinValue(0).setMaxValue(99))))
    // 설정: jtc채널(req) → 선택들
    .addSubcommand(sc => sc
      .setName('설정')
      .setDescription('기존 셋업 수정 (editable/이름/인원/카테고리/권한복사)')
      .addChannelOption(o => o.setName('jtc채널').setDescription('수정할 JTC 채널').addChannelTypes(ChannelType.GuildVoice).setRequired(true))
      .addBooleanOption(o => o.setName('수정가능').setDescription('유저 이름/인원 변경 허용').setRequired(false))
      .addStringOption(o => o.setName('이름').setDescription('이름 틀 변경').setRequired(false).setMaxLength(90))
      .addIntegerOption(o => o.setName('인원').setDescription('0~99').setRequired(false).setMinValue(0).setMaxValue(99))
      .addChannelOption(o => o.setName('카테고리').setDescription('카테고리 변경').addChannelTypes(ChannelType.GuildCategory).setRequired(false))
      .addStringOption(o => o.setName('권한복사').setDescription('권한복사 방식 변경').addChoices(...PERM_CHOICES).setRequired(false))),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === '설정') return doSettings(interaction);
    return doCreate(interaction, sub);
  },
};

async function createJtcChannel(guild, name, parentId, userLimit, bitrate, who) {
  return guild.channels.create({
    name,
    type: ChannelType.GuildVoice,
    parent: parentId || null,
    userLimit: userLimit > 0 ? userLimit : 0,
    bitrate: bitrate || undefined,
    reason: `JTC 셋업 by ${who}`,
  });
}

async function doCreate(interaction, type) {
  const guild    = interaction.guild;
  const editable = interaction.options.getBoolean('수정가능') ? 1 : 0;
  const category = interaction.options.getChannel('카테고리');
  let   permSrc  = interaction.options.getString('권한복사') || (category ? 'category' : 'jtc');
  const name     = interaction.options.getString('이름');
  const limit    = interaction.options.getInteger('인원') || 0;
  const pool     = interaction.options.getString('이름풀');
  const brKbps   = interaction.options.getInteger('비트레이트');

  if (type === '다이나믹' && !category)
    return interaction.reply({ content: '다이나믹은 카테고리가 필수다. 카테고리를 지정해라.', ...EPHE });

  await interaction.deferReply(EPHE);

  if (type === '다이나믹') {
    vdb.stmts(guild.id).addJtc.run({
      jtc_channel_id: category.id, setup_type: '다이나믹', editable,
      name_template: name || '빈 방 #{seq}', user_limit: limit,
      category_id: category.id, perm_source: permSrc, name_pool: null,
      seq_counter: 0, created_by: interaction.user.id,
    });
    try { await require('../voice/setups').ensureDynamic(guild); } catch (e) { /* 생성 실패는 /음성점검으로 */ }
    return interaction.editReply(`다이나믹 셋업 완료 (카테고리 **${category.name}**). 빈 방을 ${cfg.DYNAMIC_KEEP_EMPTY}개 유지한다.`);
  }

  let chanName;
  if (type === '복제') chanName = name;
  else if (type === '기본') chanName = '➕ 음성방 만들기';
  else chanName = `➕ ${name} 만들기`.slice(0, cfg.NAME_MAX_LEN);

  let jtc;
  try {
    jtc = await createJtcChannel(guild, chanName, category ? category.id : null, limit,
      brKbps ? brKbps * 1000 : undefined, interaction.user.tag);
  } catch (e) {
    return interaction.editReply(`채널을 못 만들었다. 봇 "채널 관리" 권한/카테고리 상태 확인해라.\n\`${e.message}\``);
  }

  let poolJson = null;
  if (type === '변수' && pool) {
    const arr = pool.split(',').map(x => x.trim()).filter(Boolean);
    if (arr.length) poolJson = JSON.stringify(arr);
  }

  vdb.stmts(guild.id).addJtc.run({
    jtc_channel_id: jtc.id, setup_type: type, editable,
    name_template: (type === '기본') ? null : name,
    user_limit: limit, category_id: category ? category.id : null,
    perm_source: permSrc, name_pool: poolJson, seq_counter: 0,
    created_by: interaction.user.id,
  });

  const desc = {
    기본: '유저 이름이 들어간 방이 생긴다.',
    순번: `"${name} #1", "${name} #2" 식으로 번호가 붙는다.`,
    변수: `"${name}" 틀로 이름이 생긴다.${poolJson ? ' (이름풀 랜덤)' : ''}`,
    복제: `이 채널(${name}${limit ? ', ' + limit + '명' : ''})을 그대로 복제해서 만든다.`,
  }[type];

  await interaction.editReply(
    `${type} JTC 만들었다 → <#${jtc.id}>\n${desc}\n` +
    `· 수정가능: ${editable ? '예' : '아니오'} · 권한복사: ${permSrc === 'category' ? '카테고리' : 'JTC채널'} · 카테고리: ${category ? category.name : '없음'}`);
}

async function doSettings(interaction) {
  const guild = interaction.guild;
  const ch = interaction.options.getChannel('jtc채널');
  const s = vdb.stmts(guild.id);
  const row = s.getJtc.get(ch.id);
  if (!row) return interaction.reply({ content: '그 채널은 등록된 JTC가 아니다.', ...EPHE });

  const editable = interaction.options.getBoolean('수정가능');
  const name     = interaction.options.getString('이름');
  const limit    = interaction.options.getInteger('인원');
  const category = interaction.options.getChannel('카테고리');
  const permSrc  = interaction.options.getString('권한복사');

  s.updJtc.run({
    jtc_channel_id: ch.id,
    editable: editable == null ? row.editable : (editable ? 1 : 0),
    name_template: name == null ? row.name_template : name,
    user_limit: limit == null ? row.user_limit : limit,
    category_id: category ? category.id : row.category_id,
    perm_source: permSrc || row.perm_source,
    name_pool: row.name_pool,
  });
  await interaction.reply({ content: `<#${ch.id}> 셋업 수정했다.`, ...EPHE });
}
