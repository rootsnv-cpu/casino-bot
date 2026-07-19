'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { queries } = require('../database');

const OWNER_ID = '1476855845454217399';

const FEATURE_KEYS = {
  '상점':     'shop_enabled',
  '태그보너스': 'tag_bonus_enabled',
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('비활성화')
    .setDescription('봇 기능 비활성화 (소유자 전용)')
    .addStringOption(o => o
      .setName('기능')
      .setDescription('비활성화할 기능')
      .setRequired(true)
      .addChoices(
        { name: '상점',     value: '상점' },
        { name: '태그보너스', value: '태그보너스' },
      )
    ),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 봇 소유자 전용입니다.', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const feature = interaction.options.getString('기능');
    const key     = FEATURE_KEYS[feature];
    queries.setSetting.run(key, '0');
    return interaction.editReply(`🔒 **${feature}** 기능을 비활성화했습니다.`);
  },
};
