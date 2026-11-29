'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const music = require('../music');

module.exports = {
  _data: new SlashCommandBuilder() // 통합 /음악 설치 로 이전 — 로더가 등록 건너뜀(execute만 위임용 보존)
    .setName('음악채널')
    .setDescription('🎵 이 채널을 음악 전용 채널로 지정하고 플레이어 패널을 설치합니다 (관리자)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    try {
      await music.setChannel(interaction.guildId, interaction.channelId);
      return interaction.editReply(
        '🎵 이 채널을 **음악 전용 채널**로 지정했어요!\n' +
        '이제 이 채널에 **노래 제목**이나 **유튜브/사운드클라우드 링크**를 입력하면 재생됩니다.\n' +
        '(먼저 음성 채널에 입장한 뒤 곡을 입력하세요. 하단 버튼으로 스킵·정지·볼륨·반복 조작 가능)',
      );
    } catch (e) {
      return interaction.editReply('❌ 설치 실패: ' + e.message);
    }
  },
};
