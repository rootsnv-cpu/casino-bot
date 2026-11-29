'use strict';

const { SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { queries } = require('../database');
const level = require('../level');

const OWNER_ID = '1476855845454217399';
function isAdmin(i) { return i.user.id === OWNER_ID || (i.member && i.member.permissions.has(PermissionFlagsBits.Administrator)); }

async function syncOne(interaction, discordId) {
  try {
    const member = interaction.guild.members.cache.get(discordId) || await interaction.guild.members.fetch(discordId).catch(() => null);
    if (member) { queries.setLastLevel.run(-1, discordId); await level.processMember(interaction.guild, member, null); }
  } catch (_) {}
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('레벨관리')
    .setDescription('[관리자] 레벨/경험치 관리')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('xp지급').setDescription('유저에게 경험치 지급')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))
      .addIntegerOption(o => o.setName('양').setDescription('지급할 XP').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName('xp차감').setDescription('유저 경험치 차감')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))
      .addIntegerOption(o => o.setName('양').setDescription('차감할 XP').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName('레벨설정').setDescription('유저 레벨을 특정 값으로 설정')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))
      .addIntegerOption(o => o.setName('레벨').setDescription('설정할 레벨').setRequired(true).setMinValue(0)))
    .addSubcommand(s => s.setName('초기화').setDescription('유저 또는 서버 전체 레벨 초기화')
      .addUserOption(o => o.setName('유저').setDescription('대상(미입력 시 서버 전체)').setRequired(false)))
    .addSubcommand(s => s.setName('보상추가').setDescription('레벨 달성 보상 역할 추가')
      .addIntegerOption(o => o.setName('레벨').setDescription('달성 레벨').setRequired(true).setMinValue(1))
      .addRoleOption(o => o.setName('역할').setDescription('지급할 역할').setRequired(true)))
    .addSubcommand(s => s.setName('보상제거').setDescription('레벨 보상 역할 제거')
      .addIntegerOption(o => o.setName('레벨').setDescription('레벨').setRequired(true).setMinValue(1))
      .addRoleOption(o => o.setName('역할').setDescription('역할').setRequired(true)))
    .addSubcommand(s => s.setName('보상목록').setDescription('설정된 레벨 보상 역할 목록'))
    .addSubcommand(s => s.setName('역할동기화').setDescription('전원 현재 레벨 기준으로 보상 역할 재조정'))
    .addSubcommand(s => s.setName('설정').setDescription('레벨 기능 설정(공식/배수/알림/누적 등)')
      .addStringOption(o => o.setName('항목').setDescription('바꿀 설정').setRequired(true).addChoices(
        { name: '기능 켜기/끄기', value: 'level_enabled' },
        { name: '공식(mee6/linear/flat)', value: 'level_formula' },
        { name: 'XP 전체 배수', value: 'level_xp_mult' },
        { name: 'XP 집계 type(csv)', value: 'level_xp_types' },
        { name: '누적 모드(1=누적/0=최고만)', value: 'level_stack_mode' },
        { name: '알림 모드(off/current/dm/channel)', value: 'level_announce_mode' },
        { name: '알림 채널ID', value: 'level_announce_channel' },
        { name: '알림 문구', value: 'level_announce_text' },
        { name: '1등 역할 ID', value: 'level_top_role' },
      ))
      .addStringOption(o => o.setName('값').setDescription('설정할 값').setRequired(true))),

  async execute(interaction) {
    if (!isAdmin(interaction)) return interaction.reply({ content: '❌ 관리자만 쓸 수 있어요.', ephemeral: true });
    const sub = interaction.options.getSubcommand();

    // ── 서버 전체 초기화: 2단계 확인 ──
    if (sub === '초기화' && !interaction.options.getUser('유저')) {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('lvlreset_yes').setLabel('전체 초기화 진행').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('lvlreset_no').setLabel('취소').setStyle(ButtonStyle.Secondary));
      await interaction.reply({ content: '⚠️ **서버 전체** 레벨/경험치를 초기화할까요? 되돌릴 수 없어요.', components: [row], ephemeral: true });
      const msg = await interaction.fetchReply();
      const col = msg.createMessageComponentCollector({ time: 30000, max: 1 });
      col.on('collect', async (b) => {
        if (b.user.id !== interaction.user.id) return b.reply({ content: '본인만 가능해요.', ephemeral: true });
        if (b.customId === 'lvlreset_yes') { queries.resetAllLevels.run(); await b.update({ content: '✅ 서버 전체 레벨을 초기화했어요. 역할은 `/레벨관리 역할동기화`로 정리하세요.', components: [] }); }
        else await b.update({ content: '취소했어요.', components: [] });
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    if (sub === 'xp지급' || sub === 'xp차감') {
      const t = interaction.options.getUser('유저');
      const amt = interaction.options.getInteger('양');
      if (!queries.getUser.get(t.id)) queries.createUser.run(t.id, t.username);
      queries.addLifetimeXp.run(sub === 'xp지급' ? amt : -amt, t.id);
      await syncOne(interaction, t.id);
      const p = level.getProgress(queries, t.id);
      return interaction.editReply(`✅ **${t.username}** XP ${sub === 'xp지급' ? '+' : '-'}${amt.toLocaleString()} → 누적 ${p.lifetimeXp.toLocaleString()}XP · Lv.${p.level}`);
    }

    if (sub === '레벨설정') {
      const t = interaction.options.getUser('유저');
      const lv = interaction.options.getInteger('레벨');
      if (!queries.getUser.get(t.id)) queries.createUser.run(t.id, t.username);
      const formula = level.qset(queries, 'level_formula', 'mee6');
      const xp = level.cumulativeToReach(formula, lv);
      queries.setLifetimeXp.run(xp, t.id);
      await syncOne(interaction, t.id);
      return interaction.editReply(`✅ **${t.username}** 레벨을 **Lv.${lv}** (누적 ${xp.toLocaleString()}XP)로 설정했어요.`);
    }

    if (sub === '초기화') { // 유저 지정
      const t = interaction.options.getUser('유저');
      queries.resetUserLevel.run(t.id);
      await syncOne(interaction, t.id);
      return interaction.editReply(`✅ **${t.username}** 레벨을 초기화했어요.`);
    }

    if (sub === '보상추가') {
      const lv = interaction.options.getInteger('레벨');
      const role = interaction.options.getRole('역할');
      queries.addLevelReward.run(lv, role.id);
      return interaction.editReply(`✅ **Lv.${lv}** 달성 시 **${role.name}** 역할을 지급하도록 설정했어요.`);
    }
    if (sub === '보상제거') {
      const lv = interaction.options.getInteger('레벨');
      const role = interaction.options.getRole('역할');
      queries.removeLevelReward.run(lv, role.id);
      return interaction.editReply(`✅ Lv.${lv} 보상에서 **${role.name}** 을 제거했어요.`);
    }
    if (sub === '보상목록') {
      const rows = queries.listLevelRewards.all();
      if (!rows.length) return interaction.editReply('설정된 보상 역할이 없어요.');
      const lines = rows.map(r => `• Lv.${r.level} → <@&${r.role_id}>`);
      const stack = level.qset(queries, 'level_stack_mode', '1') === '0' ? '최고 레벨 역할만 유지' : '누적(전부 유지)';
      return interaction.editReply(`🎁 **레벨 보상 역할** (${stack})\n${lines.join('\n')}`);
    }

    if (sub === '역할동기화') {
      await interaction.editReply('⏳ 전원 역할 동기화를 시작해요... (레이트리밋 때문에 천천히 진행돼요)');
      const res = await level.syncAllRoles(interaction.guild, async (done, total) => {
        try { await interaction.editReply(`⏳ 동기화 중... ${done}/${total}`); } catch (_) {}
      });
      return interaction.editReply(`✅ 역할 동기화 완료 — 대상 ${res.total}명, 변경 ${res.changed}명${res.warned ? `, ⚠️ 위계부족 ${res.warned}건` : ''}`);
    }

    if (sub === '설정') {
      const key = interaction.options.getString('항목');
      let val = interaction.options.getString('값').trim();
      if (key === 'level_enabled' || key === 'level_stack_mode') val = /^(on|1|켜|true|y)/i.test(val) ? '1' : (/^(off|0|끄|false|n)/i.test(val) ? '0' : val);
      if (key === 'level_formula' && !['mee6', 'linear', 'flat'].includes(val)) return interaction.editReply('❌ 공식은 mee6 / linear / flat 중 하나여야 해요.');
      if (key === 'level_announce_mode' && !['off', 'current', 'dm', 'channel'].includes(val)) return interaction.editReply('❌ 알림 모드는 off / current / dm / channel 중 하나여야 해요.');
      queries.setSetting.run(key, val);
      return interaction.editReply(`✅ \`${key}\` → \`${val}\` 로 설정했어요.`);
    }
  },
};
