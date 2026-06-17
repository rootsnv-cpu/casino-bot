'use strict';

const { SlashCommandBuilder } = require('discord.js');
const progressive = require('../progressive');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('등수')
    .setDescription('프로그레시브 잭팟 순위 · 상금 풀 · 내 예상 수령액 확인'),

  helpCategory: '게임',

  async execute(interaction) {
    return interaction.reply({ embeds: [progressive.userRankEmbed(interaction.user.id)] }).catch(() => {});
  },
};
