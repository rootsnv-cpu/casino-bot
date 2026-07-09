'use strict';

const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
} = require('discord.js');
const { db, queries } = require('../database');

// 세후 RTP ≈ 76.5% (2026-07-08 상향: 🎰페어 1.5→1.8, 🍋페어 1.2→1.5, 🍊페어 0→0.5 위로금)
const SYMBOLS = [
  { emoji: '💎', weight: 3,  tripleX: 100, pairX: 8   },
  { emoji: '7️⃣', weight: 5,  tripleX: 50,  pairX: 5   },
  { emoji: '🍀', weight: 8,  tripleX: 20,  pairX: 3   },
  { emoji: '⭐', weight: 12, tripleX: 10,  pairX: 2   },
  { emoji: '🎰', weight: 17, tripleX: 5,   pairX: 1.8 },
  { emoji: '🍋', weight: 25, tripleX: 3,   pairX: 1.5 },
  { emoji: '🍊', weight: 30, tripleX: 2,   pairX: 0.5 },
];

const TOTAL_WEIGHT = SYMBOLS.reduce((s, sym) => s + sym.weight, 0);

function pickSymbol() {
  let r = Math.random() * TOTAL_WEIGHT;
  for (const sym of SYMBOLS) {
    r -= sym.weight;
    if (r <= 0) return sym;
  }
  return SYMBOLS[SYMBOLS.length - 1];
}

function calcPrize(bet, symbols) {
  const [a, b, c] = symbols;
  if (a.emoji === b.emoji && b.emoji === c.emoji) {
    return Math.floor(bet * a.tripleX);
  }
  let pairSym = null;
  if (a.emoji === b.emoji)      pairSym = a;
  else if (a.emoji === c.emoji) pairSym = a;
  else if (b.emoji === c.emoji) pairSym = b;
  if (pairSym && pairSym.pairX > 0) {
    return Math.floor(bet * pairSym.pairX);
  }
  return 0;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('로또')
    .setDescription('로또를 구매하고 긁어서 상금을 받으세요!')
    .addIntegerOption(o =>
      o.setName('금액').setDescription('장당 베팅 금액 (P)').setRequired(true).setMinValue(100)
    )
    .addIntegerOption(o =>
      o.setName('수량').setDescription('구매 장수 (기본 1, 최대 20)').setRequired(false).setMinValue(1).setMaxValue(20)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const userId = interaction.user.id;
    if (require('../freeze').isFrozen(userId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });
    const bet   = interaction.options.getInteger('금액');
    const qty   = interaction.options.getInteger('수량') ?? 1;
    const total = bet * qty;

    const user = queries.getUser.get(userId);
    if (!user) return interaction.editReply({ content: '❌ 계정이 없습니다. `/register`로 가입하세요.', flags: 64 });
    if (user.balance < total) return interaction.editReply({ content: `❌ 잔액 부족. 필요: ${total.toLocaleString()}P (${bet.toLocaleString()}P × ${qty}장) | 현재: ${user.balance.toLocaleString()}P`, flags: 64 });

    if (queries.hasScratchTicket.get(userId)) {
      return interaction.editReply({ content: '⚠️ 아직 긁지 않은 복권이 있어요! 먼저 긁어주세요.', flags: 64 });
    }

    // 베팅금 차감 (장수만큼 일괄)
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(total, userId, total);
    const newUser = queries.getUser.get(userId);
    queries.logTransaction.run(user.id, 'scratch_lose', -total, newUser.balance, `로또 구매 x${qty}`, null);

    // 심볼 미리 결정 (복권 구매 시 결과 확정) — 티켓 배열로 저장
    const tickets = Array.from({ length: qty }, () => [pickSymbol(), pickSymbol(), pickSymbol()]);
    queries.setScratchTicket.run(userId, bet, JSON.stringify(tickets));

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('scratch_reveal|' + userId)
        .setLabel(qty > 1 ? `🎟️ ${qty}장 한번에 긁기!` : '🎟️ 긁기!')
        .setStyle(ButtonStyle.Primary)
    );

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🎟️ 즉석복권')
      .setDescription(`버튼을 눌러 복권 ${qty > 1 ? `**${qty}장**을 한번에` : '을'} 긁어보세요!\n\n🎴  🎴  🎴${qty > 1 ? `  × ${qty}` : ''}`)
      .addFields(
        { name: '베팅', value: qty > 1 ? `${bet.toLocaleString()}P × ${qty}장 = **${total.toLocaleString()}P**` : `${bet.toLocaleString()}P`, inline: true },
        { name: '잔액', value: `${newUser.balance.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: '💎 3개=100x │ 7️⃣ 3개=50x │ 🍀 3개=20x │ ⭐ 3개=10x │ 🎰 3개=5x' })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [row] });

  },

  calcPrize,
  SYMBOLS,
};
