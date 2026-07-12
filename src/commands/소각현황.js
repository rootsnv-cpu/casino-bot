'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { BANK_BOT_ID } = require('../bank');

const OWNER_ID = '1476855845454217399';

// KST(Asia/Seoul, UTC+9) 오늘 자정의 unix timestamp
function kstMidnightUnix() {
  const KST = 9 * 3600 * 1000;
  const kNow = new Date(Date.now() + KST);
  const kMid = Date.UTC(kNow.getUTCFullYear(), kNow.getUTCMonth(), kNow.getUTCDate()); // KST 자정을 UTC ms로
  return Math.floor((kMid - KST) / 1000);
}

function fmt(n) { return Math.round(n).toLocaleString() + 'P'; }

module.exports = {
  data: new SlashCommandBuilder()
    .setName('소각현황')
    .setDescription('운영기금 포인트 소각(차감) 현황 — 봇 소유자 전용'),

  async execute(interaction) {
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '🔒 봇 소유자 전용입니다.', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const bank = queries.getUser.get(BANK_BOT_ID);
    if (!bank) return interaction.editReply('❌ 운영기금 계정을 찾을 수 없습니다.');

    const now       = Math.floor(Date.now() / 1000);
    const since24   = now - 86400;
    const kstMid    = kstMidnightUnix();

    // 소각 = 운영기금에서 admin_take 로 뺀 금액 (amount 음수 → -합산)
    const burnQ = (from) => db.prepare(
      "SELECT COALESCE(SUM(-amount),0) s, COUNT(*) n FROM transactions WHERE user_id=? AND type='admin_take' AND created_at>=?"
    ).get(bank.id, from);
    // 유입 = 운영기금으로 들어온 양수 트랜잭션 (세금/손실적립/뽀찌회수 등)
    const inQ = (from) => db.prepare(
      "SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE user_id=? AND amount>0 AND created_at>=?"
    ).get(bank.id, from).s;

    const b24 = burnQ(since24), bToday = burnQ(kstMid);
    const in24 = inQ(since24),  inToday = inQ(kstMid);

    // 전체 누적 소각
    const bAll = db.prepare("SELECT COALESCE(SUM(-amount),0) s, COUNT(*) n FROM transactions WHERE user_id=? AND type='admin_take'").get(bank.id);

    // 유입 대비 소각률 (얼마나 회수·소멸시키고 있나)
    const rate24 = in24 > 0 ? (b24.s / in24 * 100) : 0;

    // 최근 소각 내역 8건
    const recent = db.prepare(
      "SELECT amount, created_at, description FROM transactions WHERE user_id=? AND type='admin_take' ORDER BY id DESC LIMIT 8"
    ).all(bank.id);
    const recentText = recent.length
      ? recent.map(r => `🔥 ${fmt(-r.amount)} · <t:${r.created_at}:R>`).join('\n')
      : '(소각 내역 없음)';

    const embed = new EmbedBuilder()
      .setColor(0xf97316)
      .setTitle('🔥 포인트 소각 현황')
      .setDescription('운영기금(운영기금 봇 계정)에서 `/admin take` 로 소멸시킨 포인트 집계입니다.')
      .addFields(
        { name: '📅 오늘 소각 (KST)', value: `**${fmt(bToday.s)}** (${bToday.n}건)`, inline: true },
        { name: '🕘 최근 24h 소각', value: `**${fmt(b24.s)}** (${b24.n}건)`, inline: true },
        { name: '​', value: '​', inline: true },
        { name: '💧 오늘 유입', value: fmt(inToday), inline: true },
        { name: '💧 24h 유입', value: fmt(in24), inline: true },
        { name: '♻️ 24h 소각률', value: `${rate24.toFixed(0)}% (유입 대비)`, inline: true },
        { name: '🏦 현재 운영기금 잔액', value: `**${fmt(bank.balance)}**`, inline: true },
        { name: '📊 누적 총 소각', value: `**${fmt(bAll.s)}** (${bAll.n}건)`, inline: true },
        { name: '​', value: '​', inline: true },
        { name: '🧾 최근 소각 내역', value: recentText, inline: false },
      )
      .setFooter({ text: '소각 = 운영기금에서 admin take로 차감한 포인트 · 유입 = 세금·손실 등 적립분' })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
