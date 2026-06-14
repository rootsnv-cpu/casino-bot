'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const airdrop = require('../airdrop');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('추첨대기')
    .setDescription('에어드랍 추첨 대상 수집 시작 (봇 소유자 전용)'),

  async execute(interaction) {
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    airdrop.startCollect(interaction.guild);

    // 전체 공개 (참여 유도) — 이후 실시간으로 인원 갱신
    await interaction.reply({ embeds: [airdrop.getStatusEmbed()] }).catch(() => {});
    try {
      const msg = await interaction.fetchReply();
      airdrop.attachStatusMessage(msg);
    } catch (_) { /* noop */ }
  },
};
