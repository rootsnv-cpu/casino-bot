'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');

const GAME_TYPES = [
  'blackjack_lose', 'blackjack_bust', 'blackjack_double_extra',
  'blackjack_win', 'blackjack_blackjack', 'blackjack_push',
  'rps_lose', 'rps_win', 'rps_draw', 'rps_refund',
  'prag_bet', 'prag_settle',
  'scratch_lose', 'scratch_win',
];
const COOLDOWN_SEC = 86400;

function fmtRemain(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}시간 ${m}분`;
  return `${m}분`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('페이백')
    .setDescription('지난 24시간 게임 순손실의 10%를 돌려받으세요!'),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const userId = interaction.user.id;
    const user = queries.getUser.get(userId);
    if (!user) return interaction.editReply('❌ 계정이 없습니다. `/register`로 가입하세요.');

    const now    = Math.floor(Date.now() / 1000);
    const lastAt = user.payback_last_at || 0;
    const elapsed = now - lastAt;

    // ── 쿨다운 체크 ──
    if (elapsed < COOLDOWN_SEC) {
      const remain = COOLDOWN_SEC - elapsed;
      const embed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('⏰ 페이백 쿨타임')
        .setDescription(
          `**${interaction.user.username}**님, 아직 페이백을 받을 수 없어요.\n` +
          `**${fmtRemain(remain)}** 후에 다시 받을 수 있습니다.`
        )
        .setTimestamp();
      return interaction.editReply({ embeds: [embed] });
    }

    // ── 24h 게임 순손익 집계 ──
    const dayAgo    = now - COOLDOWN_SEC;
    const gtHolders = GAME_TYPES.map(() => '?').join(',');

    const gameRow = db.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS net FROM transactions
       WHERE user_id = ? AND type IN (${gtHolders}) AND created_at >= ?`
    ).get(user.id, ...GAME_TYPES, dayAgo);

    const gameNet   = gameRow.net;       // 음수 = 손실
    const grossLoss = Math.max(0, -gameNet);

    const capRow = queries.getSetting.get('payback_max_cap');
    const cap    = capRow ? (parseInt(capRow.value) || 5_000_000) : 5_000_000;

    const payback = Math.min(Math.floor(grossLoss * 0.10), cap);

    // ── 손실 없음 ──
    if (payback <= 0) {
      const embed = new EmbedBuilder()
        .setColor(0x94a3b8)
        .setTitle('📊 페이백 대상 아님')
        .setDescription(
          `**${interaction.user.username}**님, 지난 24시간 게임 순손실이 없어서 페이백 대상이 아니에요.`
        )
        .addFields(
          { name: '게임 순손익', value: `${gameNet >= 0 ? '+' : ''}${gameNet.toLocaleString()}P`, inline: true },
        )
        .setTimestamp();
      return interaction.editReply({ embeds: [embed] });
    }

    // ── 지급 ──
    db.prepare('UPDATE users SET balance = balance + ?, payback_last_at = ? WHERE discord_id = ?')
      .run(payback, now, userId);
    const newUser = queries.getUser.get(userId);
    queries.logTransaction.run(user.id, 'payback_receive', payback, newUser.balance, '페이백 10%', null);

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('💰 페이백 수령!')
      .setDescription(`**${interaction.user.username}**님의 페이백이 지급됐어요!`)
      .addFields(
        { name: '게임 순손실',  value: `-${grossLoss.toLocaleString()}P`,      inline: true },
        { name: '페이백 (10%)', value: `+${payback.toLocaleString()}P`,        inline: true },
        { name: '현재 잔액',    value: `${newUser.balance.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: '다음 페이백까지 24시간' })
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
