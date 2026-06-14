'use strict';

const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const path = require('path');
const fs = require('fs');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('도움말')
    .setDescription('이용 가능한 명령어 목록을 확인합니다.'),

  async execute(interaction) {
    const imagePath = path.join(__dirname, '../../도움말.png');

    if (fs.existsSync(imagePath)) {
      try {
        const attachment = new AttachmentBuilder(imagePath, { name: '도움말.png' });
        await interaction.reply({ files: [attachment] });
        return;
      } catch (err) {
        // 채널 업로드 불가 등의 경우 임베드로 fallback
      }
    }

    const embed = new EmbedBuilder()
      .setColor(0x6366f1)
      .setTitle('📖 카지노봇 도움말')
      .setDescription('아래 명령어를 사용해 카지노를 즐겨보세요!')
      .addFields(
        {
          name: '👤 계정 관리',
          value: [
            '`/register` — 계정 가입 (초기 0P)',
            '`/balance` — 내 잔액 확인',
            '`/history [개수]` — 최근 배팅 내역',
          ].join('\n'),
        },
        {
          name: '🎰 바카라',
          value: [
            '`/games` — 활성 게임 목록',
            '`/bet [타입] [금액] [게임ID]` — 슬래시로 직접 배팅',
            '패널 버튼을 눌러 배팅할 수도 있어요!',
            '베팅 타입: 플레이어(1:1) / 뱅커(1:0.95) / 타이(1:8) / P·B 페어(1:11)',
          ].join('\n'),
        },
        {
          name: '🃏 블랙잭',
          value: [
            '`/블랙잭 [금액]` — 딜러와 1:1 블랙잭',
            '버튼으로 Hit / Stand / Double 선택',
            '블랙잭(21) 시 1.5배 지급!',
          ].join('\n'),
        },
        {
          name: '✂️ 가위바위보',
          value: [
            '`/가위바위보 @상대 [금액]` — 1:1 베팅 대결',
            '상대가 수락하면 게임 시작. 이기면 판돈 가져가기!',
          ].join('\n'),
        },
        {
          name: '💳 대출',
          value: [
            '`/대출 신청` — 대출 신청 (관리자/상대 승인 필요)',
            '`/대출 목록` — 내 대출 현황 확인',
            '`/대출 상환` — 대출 상환',
          ].join('\n'),
        },
        {
          name: '📊 전적',
          value: [
            '`/전적` — 내 게임별 전적 통계',
            '`/전적 @유저` — 특정 유저 전적 조회',
          ].join('\n'),
        },
        {
          name: '💡 TIP',
          value: [
            '• 채팅/음성 활동으로 포인트를 모을 수 있어요',
            '• 관리자에게 포인트 충전을 요청하세요',
          ].join('\n'),
        },
      )
      .setFooter({ text: '관리자 명령어는 /관리자도움말을 확인하세요 (관리자 전용)' })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  },
};
