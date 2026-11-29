'use strict';

// 통합 음악 커맨드 — 음악채널(설치)/ㅂㅂ(정지)/쿠키상태(쿠키)를 서브커맨드로 묶음.
// 로직은 각 모듈 execute에 위임. '설치'만 관리자 게이트(원본 음악채널의 기본권한 제약 대체).
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const channelCmd = require('./음악채널');
const leaveCmd   = require('./ㅂㅂ');
const cookieCmd  = require('./쿠키상태');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('음악')
    .setDescription('🎵 음악봇 제어 (채널 설치 / 정지 / 쿠키 상태)')
    .addSubcommand(s => s.setName('설치').setDescription('이 채널을 음악 전용 채널로 지정하고 플레이어 패널 설치 (관리자)'))
    .addSubcommand(s => s.setName('정지').setDescription('재생을 멈추고 음성 채널에서 내보냅니다'))
    .addSubcommand(s => s.setName('쿠키').setDescription('🍪 유튜브 쿠키 유효성 확인 (오너 전용)')),

  async execute(interaction, ...rest) {
    const sub = interaction.options.getSubcommand();
    if (sub === '설치') {
      // 원본 음악채널은 setDefaultMemberPermissions(Administrator)로 가렸으므로 여기서 직접 검사
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ 관리자만 설치할 수 있어요.', flags: 64 }).catch(() => {});
      }
      return channelCmd.execute(interaction, ...rest);
    }
    if (sub === '정지') return leaveCmd.execute(interaction, ...rest);
    if (sub === '쿠키') return cookieCmd.execute(interaction, ...rest);
  },
};
