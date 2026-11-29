'use strict';

const { SlashCommandBuilder } = require('discord.js');
const music = require('../music');

module.exports = {
  _data: new SlashCommandBuilder() // 통합 /음악 정지 로 이전 — 로더가 등록 건너뜀(execute만 위임용 보존)
    .setName('ㅂㅂ')
    .setDescription('🎵 재생을 멈추고 음악봇을 음성 채널에서 내보냅니다'),
  async execute(interaction) {
    const ok = music.leaveGuild(interaction.guildId);
    return interaction.reply({
      content: ok ? '👋 재생을 멈추고 음성 채널에서 나갔어요!' : '❌ 지금 음성 채널에 들어가 있지 않아요.',
      flags: 64,
    }).catch(() => {});
  },
};
