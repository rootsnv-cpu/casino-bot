'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('관리자도움말')
    .setDescription('관리자 전용 명령어 목록'),

  async execute(interaction) {
    const isOwner = interaction.user.id === '1476855845454217399';
    const isAdmin = interaction.member?.permissions.has('Administrator');
    if (!isOwner && !isAdmin) {
      await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
      return;
    }
    const embed = new EmbedBuilder()
      .setColor(0xef4444)
      .setTitle('🔐 관리자 도움말')
      .setDescription('관리자 전용 명령어입니다. 패널 버튼 또는 슬래시 커맨드로 사용 가능합니다.')
      .addFields(
        {
          name: '💰 포인트 관리 (`/admin`)',
          value: [
            '`give @유저 금액` — 포인트 지급',
            '`take @유저 금액` — 포인트 차감',
            '`userinfo @유저` — 유저 상세 정보',
            '`잔액조정 @유저 금액` — 잔액 직접 설정',
          ].join('\n'),
        },
        {
          name: '🎰 게임 관리 (`/admin`)',
          value: [
            '`addgame [ID] [이름] [테이블키]` — 바카라 게임 추가',
            '`removegame [ID]` — 게임 비활성화',
            '`panel [게임ID] [채널]` — 배팅 패널 생성',
            '`removepanel [게임ID]` — 패널 제거',
            '`수수료설정 [게임ID] [%]` — 뱅커 수수료 설정',
          ].join('\n'),
        },
        {
          name: '📣 채널 설정 (`/admin`)',
          value: [
            '`채널추가 [채널] [타입]` — 포인트 적립 허용 채널 추가',
            '  타입: `chat` / `voice` / `both`',
            '`채널제거 [채널]` — 채널 제거 (비허용)',
            '`채널목록` — 허용된 채널 전체 목록',
          ].join('\n'),
        },
        {
          name: '💳 대출 관리 (`/admin`)',
          value: [
            '`대출지급 @유저 금액 [이자율%] [기간일]` — 관리자가 직접 대출 지급',
            '`대출승인 [대출ID]` — 유저 신청 대출 승인',
            '`대출거절 [대출ID]` — 대출 거절',
            '`강제징수 @유저` — 해당 유저 전체 대출 강제 상환',
            '`대출삭제 [대출ID]` — 대출 기록 삭제',
            '`대출조회` — 전체 활성 대출 목록',
          ].join('\n'),
        },
        {
          name: '♻️ 경제 초기화 (`/admin`)',
          value: [
            '`경제초기화 [잔액유지]` — 전체 유저 잔액 초기화',
            '  `잔액유지`: 초기화 후 각 유저에게 줄 P (기본 0)',
          ].join('\n'),
        },
        {
          name: '⚙️ 보상 설정 (`/admin`)',
          value: [
            '`setreward [chat/voice] [P]` — 활동 포인트 설정',
            '`rewards` — 현재 보상 설정 확인',
          ].join('\n'),
        },
        {
          name: '🖥️ 패널 시스템',
          value: [
            '`/관리자패널 [채널]` — 모든 관리 기능을 버튼으로 컨트롤하는 패널 생성',
            '패널 버튼 → 입력창(모달) 자동 팝업',
          ].join('\n'),
        },
      )
      .setFooter({ text: '⚠️ 관리자 전용 — 무단 사용 금지' })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], flags: 64 });
  },
};
