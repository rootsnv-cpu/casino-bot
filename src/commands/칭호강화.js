'use strict';

const { SlashCommandBuilder } = require('discord.js');
const titleOps = require('../title-ops');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('칭호강화')
    .setDescription('커스텀 칭호에 새 효과를 확률로 추가합니다 (통합복권 칭호 보유자 전용)'),
  async execute(interaction) {
    return titleOps.startEnhance(interaction);
  },
};
