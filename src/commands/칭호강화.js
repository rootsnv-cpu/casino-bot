'use strict';

const { SlashCommandBuilder } = require('discord.js');
const titleOps = require('../title-ops');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('칭호강화')
    .setDescription('커스텀 칭호에 새 효과를 확률로 추가합니다 (통합복권 칭호 보유자 전용)'),
  async execute(interaction) {
    if (require('../freeze').isFrozen(interaction.user.id)) return interaction.reply({ content: '🔒 **통묶** 상태입니다. (아이템 사용 불가)', flags: 64 }).catch(() => {});
    return titleOps.startEnhance(interaction);
  },
};
