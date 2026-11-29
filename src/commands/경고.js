'use strict';

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const mod = require('../mod');
const security = require('../security');

function gate(interaction) {
  return security.isOwnerOrCo(interaction.guild, interaction.user.id) || interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('경고')
    .setDescription('경고 관리 (누적 기록)')
    .addSubcommand(s => s.setName('추가').setDescription('경고 추가')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))
      .addStringOption(o => o.setName('사유').setDescription('사유').setMaxLength(500).setRequired(false)))
    .addSubcommand(s => s.setName('삭제').setDescription('경고 삭제 (ID)')
      .addIntegerOption(o => o.setName('id').setDescription('경고 ID (목록에서 확인)').setRequired(true)))
    .addSubcommand(s => s.setName('목록').setDescription('경고 목록')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true)))
    .addSubcommand(s => s.setName('구두').setDescription('익명 경고 DM 발송 (기록 안 남는 가벼운 경고)')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))
      .addStringOption(o => o.setName('내용').setDescription('경고 내용').setMaxLength(1000).setRequired(true))),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만.');
    if (!gate(interaction)) return interaction.editReply('❌ 권한이 없어요.');
    const sub = interaction.options.getSubcommand();

    if (sub === '추가') {
      const user = interaction.options.getUser('유저');
      const r = mod.warnAdd(interaction.guild, interaction.member, user, interaction.options.getString('사유') || '');
      return interaction.editReply(`⚠️ <@${user.id}> 경고 추가 (누적 **${r.count}회**).`);
    }
    if (sub === '삭제') {
      const id = interaction.options.getInteger('id');
      const r = mod.warnRemove(id);
      return interaction.editReply(r.ok ? `🗑️ 경고 #${id} 삭제.` : `❌ 그런 경고 ID가 없어요.`);
    }
    if (sub === '구두') {
      const user = interaction.options.getUser('유저');
      const text = interaction.options.getString('내용');
      const r = await mod.verbalWarn(interaction.guild, interaction.member, user, text).catch(e => ({ ok: false, error: e.message }));
      if (!r.ok) return interaction.editReply(`❌ ${r.error}`);
      return interaction.editReply(`🗯️ <@${user.id}> 에게 익명 경고 DM 전송 ${r.dm ? '완료' : '실패(DM 차단/비공개)'}.`);
    }
    const user = interaction.options.getUser('유저');
    const rows = mod.warnList(user.id);
    if (!rows.length) return interaction.editReply(`<@${user.id}> 경고 기록이 없어요.`);
    const e = new EmbedBuilder().setColor(0xf59e0b).setTitle(`⚠️ ${user.tag} 경고 (${rows.length})`)
      .setDescription(rows.map(r => `\`#${r.id}\` ${r.reason || '사유없음'} — <@${r.mod_id}> <t:${r.created_at}:R>`).join('\n').slice(0, 4000));
    return interaction.editReply({ embeds: [e] });
  },
};
