'use strict';

const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
} = require('discord.js');
const { db, queries } = require('../database');
const { chargeGameTax, bankDeposit } = require('../bank');
const fairness = require('../fairness');

// 승리 배당 1.95x — 세전 RTP 97.5%, 세금(순익 5%) 반영 세후 ≈ 95.1%
const PAYOUT_X = 1.95;
const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

function roll(rng) { return 1 + Math.floor((rng || Math.random)() * 6); }

function choiceRow(userId, bet) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`oe_h|${userId}|${bet}`).setLabel('🔴 홀').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`oe_e|${userId}|${bet}`).setLabel('🔵 짝').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('fair_what').setLabel('🔒 이건 뭔가요?').setStyle(ButtonStyle.Secondary),
  );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('홀짝')
    .setDescription('주사위 두 개 합의 홀/짝을 맞히면 1.95배!')
    .addIntegerOption(o =>
      o.setName('금액').setDescription('베팅 금액 (P)').setRequired(true).setMinValue(100)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const userId = interaction.user.id;
    if (require('../freeze').isFrozen(userId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.' });
    const bet = interaction.options.getInteger('금액');

    const user = queries.getUser.get(userId);
    if (!user) return interaction.editReply({ content: '❌ 계정이 없습니다. `/register`로 가입하세요.' });
    if (user.balance < bet) return interaction.editReply({ content: `❌ 잔액 부족. 필요: ${bet.toLocaleString()}P | 현재: ${user.balance.toLocaleString()}P` });

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🎲 홀짝')
      .setDescription(`주사위 두 개 합의 **홀/짝**을 맞히면 **${PAYOUT_X}배**!\n버튼을 눌러 선택하세요.`)
      .addFields(
        { name: '베팅', value: `${bet.toLocaleString()}P`, inline: true },
        { name: '잔액', value: `${user.balance.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: `배당 ${PAYOUT_X}x · 순익 5% 세금` })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed], components: [choiceRow(userId, bet)] });
  },

  // index.js 버튼 라우팅: oe_h|<uid>|<bet> / oe_e|<uid>|<bet>
  async handleButton(interaction, customId) {
    const [tag, ownerId, betStr] = customId.split('|');
    if (interaction.user.id !== ownerId) {
      return interaction.reply({ content: '❌ 본인 게임 버튼만 누를 수 있습니다. `/홀짝`으로 직접 시작하세요!', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferUpdate(); } catch { return; }

    const userId = ownerId;
    const bet = parseInt(betStr, 10);
    if (!Number.isFinite(bet) || bet <= 0) return;

    if (require('../freeze').isFrozen(userId)) {
      return interaction.followUp({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 }).catch(() => {});
    }

    const pick = tag === 'oe_h' ? 'odd' : 'even';
    const pickKo = pick === 'odd' ? '🔴 홀' : '🔵 짝';

    // 원자적 차감 (잔액 부족 시 실패)
    const res = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(bet, userId, bet);
    if (res.changes === 0) {
      const u = queries.getUser.get(userId);
      return interaction.followUp({ content: `❌ 잔액 부족. 필요: ${bet.toLocaleString()}P | 현재: ${(u ? u.balance : 0).toLocaleString()}P`, flags: 64 }).catch(() => {});
    }
    let user = queries.getUser.get(userId);
    queries.logTransaction.run(user.id, 'oddeven_bet', -bet, user.balance, `홀짝 베팅 (${pick === 'odd' ? '홀' : '짝'})`, null);

    const fair = fairness.draw(userId); // 이 판의 공정성 시드 (주사위 2개 같은 nonce)
    const d1 = roll(fair.rng), d2 = roll(fair.rng);
    const sum = d1 + d2;
    const isOdd = sum % 2 === 1;
    const win = (pick === 'odd') === isOdd;
    const payout = win ? Math.floor(bet * PAYOUT_X) : 0;

    if (win) {
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payout, userId);
      user = queries.getUser.get(userId);
      queries.logTransaction.run(user.id, 'oddeven_win', payout, user.balance, `홀짝 당첨 (합 ${sum} ${isOdd ? '홀' : '짝'})`, null);
      chargeGameTax(db, queries, userId, payout - bet);
    } else {
      bankDeposit(db, queries, Math.floor(bet * 0.5), '홀짝 패배 50%');
    }
    queries.logGameStat.run(userId, 'oddeven', win ? 'win' : 'lose', bet, payout);

    user = queries.getUser.get(userId);
    const net = payout - bet;
    const embed = new EmbedBuilder()
      .setColor(win ? 0x22c55e : 0xef4444)
      .setTitle('🎲 홀짝 결과')
      .setDescription(`# ${DICE[d1]} ${DICE[d2]}\n**합 ${sum} → ${isOdd ? '🔴 홀' : '🔵 짝'}**`)
      .addFields(
        { name: '선택', value: pickKo, inline: true },
        { name: '결과', value: win ? '🏆 승리!' : '💸 패배', inline: true },
        { name: '손익', value: `${net >= 0 ? '+' : ''}${net.toLocaleString()}P`, inline: true },
        { name: '베팅', value: `${bet.toLocaleString()}P`, inline: true },
        { name: '상금', value: `${payout.toLocaleString()}P`, inline: true },
        { name: '잔액', value: `${user.balance.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: `${win ? `배당 ${PAYOUT_X}x · 순익 5% 세금 · 버튼으로 연타 가능!` : `배당 ${PAYOUT_X}x · 순익 5% 세금 · /홀짝 으로 재도전`}\n${fairness.footer(fair)}` })
      .setTimestamp();

    // 승리 시에만 버튼 유지 (연타 재베팅), 패배 시 제거
    await interaction.editReply({ embeds: [embed], components: win ? [choiceRow(userId, bet)] : [] }).catch(() => {});
  },

  PAYOUT_X,
};
