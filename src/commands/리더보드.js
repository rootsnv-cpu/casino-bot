'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('리더보드')
    .setDescription('포인트 TOP 10 리더보드'),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const top10 = queries.getBalanceRank.all();
    if (!top10.length) return interaction.editReply('📭 등록된 유저가 없습니다.');

    const MEDALS = ['🥇', '🥈', '🥉'];
    const lines  = top10.map((u, i) => {
      const medal = MEDALS[i] || `${i + 1}.`;
      return `${medal} <@${u.discord_id}> — ${u.balance.toLocaleString()} P`;
    });

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🏆 포인트 리더보드 TOP 10')
      .setDescription(lines.join('\n'))
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
