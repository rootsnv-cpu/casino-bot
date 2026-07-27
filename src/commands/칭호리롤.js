'use strict';

const { SlashCommandBuilder } = require('discord.js');
const titleOps = require('../title-ops');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('칭호리롤')
    .setDescription('커스텀 칭호의 배지·효과를 새로 굴립니다 (통합복권 칭호 보유자 전용)'),
  async execute(interaction) {
    return titleOps.startReroll(interaction);
  },
};
