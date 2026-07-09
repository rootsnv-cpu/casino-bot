'use strict';

const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('경마')
    .setDescription('진행 중인 경마 레이스와 배당을 확인합니다.'),

  // index.js: cmd.execute(interaction, poller, panel, rewardManager, adminPanel, horse)
  async execute(interaction, poller, panel, rewardManager, adminPanel, horse) {
    if (!horse) {
      return interaction.reply({ content: '❌ 경마 모듈이 초기화되지 않았습니다.', flags: 64 }).catch(() => {});
    }
    return horse.showCurrent(interaction, interaction.channelId);
  },
};

module.exports.helpCategory = '게임';
