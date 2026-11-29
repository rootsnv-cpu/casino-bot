'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const security = require('../security');

function gate(interaction) {
  return security.isOwnerOrCo(interaction.guild, interaction.user.id) || interaction.member.permissions.has('Administrator');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('공동소유주')
    .setDescription('공동소유주 관리 (소유주 전용) — 민감 설정·처벌 권한, 테러방지 제외')
    .addSubcommand(s => s.setName('추가').setDescription('공동소유주 추가')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true)))
    .addSubcommand(s => s.setName('제거').setDescription('공동소유주 제거')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true)))
    .addSubcommand(s => s.setName('목록').setDescription('공동소유주 목록')),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만.');
    if (!gate(interaction)) return interaction.editReply('❌ 서버 소유주·공동소유주만 사용할 수 있어요.');
    const sub = interaction.options.getSubcommand();

    if (sub === '추가') {
      const u = interaction.options.getUser('유저');
      security.addCoowner(u.id, interaction.user.id);
      return interaction.editReply(`✅ <@${u.id}> 를 공동소유주로 추가했어요.`);
    }
    if (sub === '제거') {
      const u = interaction.options.getUser('유저');
      security.removeCoowner(u.id);
      return interaction.editReply(`✅ <@${u.id}> 를 공동소유주에서 제거했어요.`);
    }
    const rows = security.listCoowners();
    if (!rows.length) return interaction.editReply('등록된 공동소유주가 없어요.');
    const e = new EmbedBuilder().setColor(0x2fbf84).setTitle(`👑 공동소유주 (${rows.length})`)
      .setDescription(rows.map(r => `• <@${r.discord_id}> (<t:${r.created_at}:D>)`).join('\n').slice(0, 4000));
    return interaction.editReply({ embeds: [e] });
  },
};
