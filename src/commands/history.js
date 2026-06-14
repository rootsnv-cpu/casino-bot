'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');

const BET_TYPE_KO = {
  player:      '플레이어',
  banker:      '뱅커',
  tie:         '타이',
  player_pair: 'P 페어',
  banker_pair: 'B 페어',
};
const RESULT_EMOJI = { win: '🏆', lose: '💸', push: '↩️', pending: '⏳' };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('history')
    .setDescription('배팅 내역 조회')
    .addIntegerOption(o => o
      .setName('limit')
      .setDescription('조회 개수 (기본 10, 최대 20)')
      .setRequired(false)
      .setMinValue(1)
      .setMaxValue(20)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const user = queries.getUser.get(interaction.user.id);
    if (!user) {
      return interaction.editReply('❌ 계정이 없습니다. `/register`로 먼저 가입하세요.');
    }

    const limit = interaction.options.getInteger('limit') || 10;
    const bets  = queries.getUserHistory.all(interaction.user.id, limit);

    if (bets.length === 0) {
      return interaction.editReply('📭 배팅 내역이 없습니다.');
    }

    const lines = bets.map(b => {
      const emoji  = RESULT_EMOJI[b.result] || '❓';
      const type   = BET_TYPE_KO[b.bet_type] || b.bet_type;
      const payout = b.payout > 0 ? ` → +${b.payout.toLocaleString()}P` : '';
      return `${emoji} **${type}** ${b.amount.toLocaleString()}P${payout} | ${b.game_name}`;
    });

    const embed = new EmbedBuilder()
      .setColor(0x6366f1)
      .setTitle('📋 배팅 내역')
      .setDescription(lines.join('\n'))
      .setFooter({ text: `최근 ${bets.length}건` })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
