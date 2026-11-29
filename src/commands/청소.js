'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const mod = require('../mod');
const security = require('../security');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('청소')
    .setDescription('현재 채널 메시지 대량 삭제 (14일 지난 메시지는 제외)')
    .addIntegerOption(o => o.setName('개수').setDescription('삭제할 개수 (1~100)').setRequired(true).setMinValue(1).setMaxValue(100)),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만.');
    if (!security.isOwnerOrCo(interaction.guild, interaction.user.id) && !interaction.member.permissions.has(PermissionFlagsBits.ManageMessages))
      return interaction.editReply('❌ 권한이 없어요. (메시지 관리 필요)');
    const me = interaction.guild.members.me;
    if (!me.permissionsIn(interaction.channel).has(PermissionFlagsBits.ManageMessages))
      return interaction.editReply('❌ 봇에 이 채널 메시지 관리 권한이 없어요.');
    const count = interaction.options.getInteger('개수');
    const r = await mod.purge(interaction.channel, count);
    if (!r.ok) return interaction.editReply('❌ 삭제 실패 (14일 지난 메시지만 있거나 권한 문제).');
    await security.sendLog(interaction.guild, `🧹 <#${interaction.channel.id}> 에서 ${r.count}개 삭제 — <@${interaction.user.id}>`);
    return interaction.editReply(`🧹 ${r.count}개 삭제 완료.`);
  },
};
