'use strict';

const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { queries } = require('../database');
const level = require('../level');

const OWNER_ID = '1476855845454217399';
function isAdmin(i) { return i.user.id === OWNER_ID || (i.member && i.member.permissions.has(PermissionFlagsBits.Administrator)); }

// 해당 레벨의 자동역할 확보: 보상역할이 있으면 그 첫 역할, 없으면 Lv.N 역할 찾거나 생성.
async function ensureLevelRole(guild, lv) {
  const rewards = queries.listLevelRewards.all().filter(r => r.level === lv);
  if (rewards.length) { const r = guild.roles.cache.get(rewards[0].role_id); if (r) return r; }
  const name = `Lv.${lv}`;
  let role = guild.roles.cache.find(r => r.name === name);
  if (!role) role = await guild.roles.create({ name, reason: '레벨 잠금 채널 자동 역할', mentionable: false });
  return role;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('레벨채널')
    .setDescription('레벨 달성 시 열리는 잠금 채널 관리')
    .addSubcommand(s => s.setName('설정').setDescription('[관리자] 채널/카테고리를 특정 레벨 이상만 보이게 잠금')
      .addChannelOption(o => o.setName('채널').setDescription('잠글 채널 또는 카테고리').setRequired(true))
      .addIntegerOption(o => o.setName('레벨').setDescription('필요 레벨').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName('해제').setDescription('[관리자] 채널 잠금 해제')
      .addChannelOption(o => o.setName('채널').setDescription('해제할 채널').setRequired(true)))
    .addSubcommand(s => s.setName('목록').setDescription('레벨별로 열리는 채널 목록 + 내 남은 경험치')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === '설정') {
      if (!isAdmin(interaction)) return interaction.reply({ content: '❌ 관리자만 쓸 수 있어요.', ephemeral: true });
      await interaction.deferReply({ ephemeral: true });
      const ch = interaction.options.getChannel('채널');
      const lv = interaction.options.getInteger('레벨');
      let role;
      try { role = await ensureLevelRole(interaction.guild, lv); }
      catch (e) { return interaction.editReply(`❌ 역할 생성 실패: ${e.message} (봇에 역할 관리 권한이 필요해요)`); }
      try {
        const everyone = interaction.guild.roles.everyone;
        await ch.permissionOverwrites.edit(everyone, { ViewChannel: false });
        await ch.permissionOverwrites.edit(role.id, { ViewChannel: true });
      } catch (e) { return interaction.editReply(`❌ 채널 권한 설정 실패: ${e.message} (봇 역할이 채널 권한을 바꿀 수 있어야 해요)`); }
      const isCat = ch.type === ChannelType.GuildCategory ? 1 : 0;
      queries.addLevelChannel.run(ch.id, isCat, lv, role.id);
      // 기존 자격자에게 역할 뿌리기(동기화)
      interaction.guild.members.cache.forEach(m => {
        try { const p = level.getProgress(queries, m.id); if (p && p.level >= lv && !m.roles.cache.has(role.id)) m.roles.add(role.id, '레벨 잠금 채널 자격').catch(() => {}); } catch (_) {}
      });
      return interaction.editReply(`✅ ${isCat ? '카테고리' : '채널'} **${ch.name}** 을 **Lv.${lv} 이상**만 볼 수 있게 잠갔어요. (역할: ${role.name})`);
    }

    if (sub === '해제') {
      if (!isAdmin(interaction)) return interaction.reply({ content: '❌ 관리자만 쓸 수 있어요.', ephemeral: true });
      await interaction.deferReply({ ephemeral: true });
      const ch = interaction.options.getChannel('채널');
      const row = queries.getLevelChannel.get(ch.id);
      if (!row) return interaction.editReply('그 채널은 잠겨 있지 않아요.');
      try {
        const everyone = interaction.guild.roles.everyone;
        await ch.permissionOverwrites.edit(everyone, { ViewChannel: null });
        if (row.auto_role_id) await ch.permissionOverwrites.delete(row.auto_role_id).catch(() => {});
      } catch (_) {}
      queries.removeLevelChannel.run(ch.id);
      return interaction.editReply(`✅ **${ch.name}** 잠금을 해제했어요. (Lv.${row.required_level} 역할 자체는 남겨뒀어요)`);
    }

    if (sub === '목록') {
      await interaction.deferReply({ ephemeral: true });
      const rows = queries.listLevelChannels.all();
      if (!rows.length) return interaction.editReply('잠긴 채널이 없어요.');
      const me = level.getProgress(queries, interaction.user.id);
      const myLevel = me ? me.level : 0;
      const myXp = me ? me.lifetimeXp : 0;
      const formula = level.qset(queries, 'level_formula', 'mee6');
      const lines = rows.map(r => {
        const open = myLevel >= r.required_level;
        let tail = open ? '✅ 열림' : '🔒 잠김';
        if (!open) { const need = level.cumulativeToReach(formula, r.required_level) - myXp; tail += ` · ${need.toLocaleString()}XP 더 필요`; }
        const tag = r.is_category ? '카테고리' : '채널';
        return `• Lv.${r.required_level} — ${tag} <#${r.target_id}> ${tail}`;
      });
      return interaction.editReply(`🔐 **레벨 잠금 채널** (내 레벨 Lv.${myLevel})\n${lines.join('\n')}`);
    }
  },
};
