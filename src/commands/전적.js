'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');

const GAME_LABEL = {
  baccarat:  '🎰 바카라',
  blackjack: '🃏 블랙잭',
  rps:       '✂️ 가위바위보',
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('전적')
    .setDescription('게임별 전적 통계 조회')
    .addUserOption(o => o.setName('유저').setDescription('조회할 유저 (미입력 시 본인)').setRequired(false)),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const target    = interaction.options.getUser('유저') || interaction.user;
    const discordId = target.id;

    const user = queries.getUser.get(discordId);
    if (!user) return interaction.editReply(`❌ ${target.username}님은 계정이 없습니다.`);

    const stats = queries.getStatsByGame.all(discordId);
    if (stats.length === 0) return interaction.editReply('📭 게임 기록이 없습니다.');

    // 게임별로 그룹핑
    const grouped = {};
    for (const row of stats) {
      if (!grouped[row.game_type]) grouped[row.game_type] = { win: 0, lose: 0, push: 0, bust: 0, blackjack: 0, draw: 0, totalBet: 0, totalPayout: 0 };
      grouped[row.game_type][row.result] = (grouped[row.game_type][row.result] || 0) + row.cnt;
      grouped[row.game_type].totalBet    += row.total_bet;
      grouped[row.game_type].totalPayout += row.total_payout;
    }

    const embed = new EmbedBuilder()
      .setColor(0x6366f1)
      .setTitle(`📊 ${target.username}님의 전적`)
      .setTimestamp();

    for (const [gameType, s] of Object.entries(grouped)) {
      const wins   = (s.win || 0) + (s.blackjack || 0);
      const losses = (s.lose || 0) + (s.bust || 0);
      const draws  = (s.push || 0) + (s.draw || 0);
      const total  = wins + losses + draws;
      const winRate = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
      const profit  = s.totalPayout - s.totalBet;
      const label   = GAME_LABEL[gameType] || gameType;

      embed.addFields({
        name: label,
        value: [
          `승 **${wins}** | 패 **${losses}** | 무 **${draws}** | 총 **${total}판**`,
          `승률 **${winRate}%** | 수익: **${profit >= 0 ? '+' : ''}${profit.toLocaleString()}P**`,
        ].join('\n'),
        inline: false,
      });
    }

    return interaction.editReply({ embeds: [embed] });
  },
};
