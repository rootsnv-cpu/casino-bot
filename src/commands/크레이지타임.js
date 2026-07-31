'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('크레이지타임')
    .setDescription('🎡 크레이지타임 라이브 패널을 이 채널에 설치합니다 (관리자)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction, poller, panel, rewardManager, adminPanel, horse, crazyPoller, crazyPanel) {
    if (!crazyPanel) return interaction.reply({ content: '❌ 크레이지타임 모듈 로드 실패.', flags: 64 }).catch(() => {});
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    try {
      await crazyPanel.setChannel(interaction.guildId, interaction.channelId);
      return interaction.editReply('🎡 이 채널에 **크레이지타임** 패널을 설치했어요!\n곧 라운드가 자동으로 표시됩니다. (30초 베팅 → 스핀 → 보너스 반복)');
    } catch (e) {
      return interaction.editReply('❌ 설치 실패: ' + e.message);
    }
  },
};