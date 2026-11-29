'use strict';

const { SlashCommandBuilder } = require('discord.js');
const mod = require('../mod');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('타임아웃')
    .setDescription('유저 타임아웃 설정/해제')
    .addSubcommand(s => s.setName('설정').setDescription('타임아웃 부여')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))
      .addIntegerOption(o => o.setName('분').setDescription('시간(분). 최대 40320=28일').setRequired(true).setMinValue(1).setMaxValue(40320))
      .addStringOption(o => o.setName('사유').setDescription('사유').setMaxLength(500).setRequired(false)))
    .addSubcommand(s => s.setName('해제').setDescription('타임아웃 해제')
      .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만.');
    const sub = interaction.options.getSubcommand();
    const user = interaction.options.getUser('유저');
    if (sub === '설정') {
      const min = interaction.options.getInteger('분');
      const reason = interaction.options.getString('사유') || '';
      const r = await mod.timeout(interaction.guild, interaction.member, user, min * 60000, reason).catch(e => ({ ok: false, error: e.message }));
      return interaction.editReply(r.ok ? `⏱️ <@${user.id}> ${min}분 타임아웃.` : `❌ ${r.error}`);
    }
    const r = await mod.clearTimeout(interaction.guild, interaction.member, user).catch(e => ({ ok: false, error: e.message }));
    return interaction.editReply(r.ok ? `⏱️ <@${user.id}> 타임아웃 해제.` : `❌ ${r.error}`);
  },
};
