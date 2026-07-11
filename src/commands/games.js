'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('games')
    .setDescription('활성 게임 목록 및 현재 상태'),

  async execute(interaction, poller) {
    try { await interaction.deferReply(); } catch { return; }

    const games = queries.getPragGames.all();

    if (games.length === 0) {
      return interaction.editReply('❌ 활성화된 게임이 없습니다. 관리자에게 문의하세요.');
    }

    const fields = games.map(g => {
      const state  = poller.getGameState(g.game_id);
      const status = state
        ? (state.bettingOpen ? '🟢 배팅 오픈' : '🔴 배팅 마감')
        : '⚫ 연결 안됨';
      const dealer = state && state.dealer ? ` | 딜러: ${state.dealer}` : '';
      const round  = state && state.currentRound ? ` | 라운드: \`${state.currentRound}\`` : '';

      return {
        name:   g.name,
        value:  `${status}${dealer}${round}\n` +
                `ID: \`${g.game_id}\` | 한도: ${g.min_bet.toLocaleString()}~${g.max_bet.toLocaleString()}P`,
        inline: false,
      };
    });

    const embed = new EmbedBuilder()
      .setColor(0x6366f1)
      .setTitle('🎰 게임 목록')
      .addFields(...fields)
      .addFields({
        name: '🕹️ 셀프 게임 (슬래시 커맨드)',
        value: [
          '🎰 `/슬롯` — 프라그마틱 스타일 슬롯 5종 (오토스핀·프리스핀 구매)',
          '🃏 `/블랙잭` · ✊ `/가위바위보` · 🎲 `/홀짝` · 🪜 `/하이로우`',
          '🎟️ `/로또` · 🏇 `/경마` · 🏆 `/등수` (프로그레시브 잭팟)',
        ].join('\n'),
        inline: false,
      })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
