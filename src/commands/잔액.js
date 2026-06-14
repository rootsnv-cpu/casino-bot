'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('잔액')
    .setDescription('포인트 잔액 확인')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('확인할 유저 (미입력 시 본인)')
      .setRequired(false)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const target = interaction.options.getUser('유저') || interaction.user;
    const user   = queries.getUser.get(target.id);

    if (!user) return interaction.editReply(`❌ **${target.username}** 계정이 없습니다.`);

    const top10 = queries.getBalanceRank.all();
    const rank  = top10.findIndex(u => u.discord_id === target.id) + 1;
    const rankText = rank > 0 ? `${rank}위` : 'TOP 10 밖';

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle(`💰 ${target.username} 잔액`)
      .addFields(
        { name: '잔액', value: `${user.balance.toLocaleString()} P`, inline: true },
        { name: '랭킹', value: rankText,                              inline: true },
      )
      .setThumbnail(target.displayAvatarURL())
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
