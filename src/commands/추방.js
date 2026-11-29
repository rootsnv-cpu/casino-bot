'use strict';

const { SlashCommandBuilder } = require('discord.js');
const mod = require('../mod');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('추방')
    .setDescription('유저를 서버에서 추방(킥)')
    .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))
    .addStringOption(o => o.setName('사유').setDescription('사유').setMaxLength(500).setRequired(false)),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만.');
    const user = interaction.options.getUser('유저');
    const reason = interaction.options.getString('사유') || '';
    const r = await mod.kick(interaction.guild, interaction.member, user, reason).catch(e => ({ ok: false, error: e.message }));
    return interaction.editReply(r.ok ? `👢 <@${user.id}> 추방 완료.` : `❌ ${r.error}`);
  },
};
