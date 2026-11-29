'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const quiz = require('../quiz');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('퀴즈')
    .setDescription('상식·게임 선착순 정답 퀴즈 — 많이 맞힌 1·2·3등에게 포인트 지급')
    // 디스코드 UI 레벨에서 비관리자에게 명령어 숨김 (서버 통합 설정으로 역할 오버라이드 가능)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    // 길드 전용 — DM에서 사용 불가
    .setDMPermission(false)
    .addIntegerOption(opt =>
      opt.setName('문제수')
        .setDescription('출제할 문제 수 (5~20, 기본 10)')
        .setMinValue(5)
        .setMaxValue(20)
        .setRequired(false)),

  async execute(interaction) {
    // 런타임 가드: 재등록 전파 지연/통합설정 오버라이드와 무관하게 즉시 차단 (fail-closed)
    if (!interaction.guild) {
      return interaction.reply({ content: '❌ 서버에서만 사용할 수 있어요.', flags: 64 });
    }
    if (!interaction.member || !interaction.member.permissions || !interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: '❌ 이 명령어는 관리자만 사용할 수 있어요.', flags: 64 });
    }
    return quiz.createGame(interaction);
  },
};
