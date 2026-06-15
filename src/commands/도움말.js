'use strict';

const { SlashCommandBuilder } = require('discord.js');
const help = require('../help');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('도움말')
    .setDescription('이용 가능한 명령어 목록을 확인합니다.'),

  async execute(interaction) {
    // 본인에게만 보이는 인터랙티브 도움말 (버튼으로 페이지 전환)
    await interaction.reply({ ...help.buildHelp(0, interaction.client.commands), flags: 64 }).catch(() => {});
  },
};
