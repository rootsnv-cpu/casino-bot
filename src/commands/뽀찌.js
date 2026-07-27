'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { BANK_BOT_ID, ensureBankAccount } = require('../bank');

const POBCHI_AMOUNT = 300;

function kstTodayStart() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return Math.floor(new Date(`${y}-${m}-${d}T00:00:00+09:00`).getTime() / 1000);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('뽀찌')
    .setDescription('포인트가 10P 이하일 때 하루 5번 운영기금에서 300P를 받을 수 있어요.'),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }
    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });

    const user = queries.getUser.get(discordId);
    if (!user) return interaction.editReply('❌ 계정이 없습니다. 먼저 가입하세요.');

    if (user.balance > 10)
      return interaction.editReply(`❌ 잔액이 10P 초과일 때는 사용할 수 없어요.\n현재 잔액: **${user.balance.toLocaleString()}P**`);

    // 오늘 KST 최대 5회 확인 (셀프대출 연체 중엔 3회로 제한)
    const todayStart = kstTodayStart();
    const isLoanOverdue = require('../bank-loan').isOverdue(discordId);
    const DAILY_LIMIT = isLoanOverdue ? 3 : 5;
    const todayCount = db.prepare(
      `SELECT COUNT(*) as cnt FROM transactions WHERE user_id = ? AND type = 'pobchi' AND created_at >= ?`
    ).get(user.id, todayStart).cnt;
    if (todayCount >= DAILY_LIMIT)
      return interaction.editReply(
        `❌ 오늘 뽀찌는 최대 ${DAILY_LIMIT}회까지예요. 내일 다시 시도하세요!\n오늘 사용: **${todayCount}/${DAILY_LIMIT}회**` +
        (isLoanOverdue ? '\n🔴 셀프대출 **연체 중**이라 하루 3회로 제한돼요. 대출을 상환하면 5회로 돌아와요!' : '')
      );

    // 뽀찌 보너스 효과(ppotji_mult)
    let amt = POBCHI_AMOUNT;
    try { amt = Math.floor(POBCHI_AMOUNT * (require('../title-badge').effval(db, discordId, 'ppotji_mult') || 1)); } catch (_) {}
    // 운영기금 잔액 확인
    ensureBankAccount(db, queries);
    const bank = queries.getUser.get(BANK_BOT_ID);
    if (!bank || bank.balance < amt)
      return interaction.editReply('😱 운영기금이 오링났습니다! 활동 열심히 해서 세금 내세요 🙏');

    // 지급
    db.transaction(() => {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(amt, BANK_BOT_ID);
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amt, discordId);
      const updatedBank = queries.getUser.get(BANK_BOT_ID);
      const updatedUser = queries.getUser.get(discordId);
      queries.logTransaction.run(bank.id, 'bank_pobchi_out', -amt, updatedBank.balance, `뽀찌 지급 → ${discordId}`, null);
      queries.logTransaction.run(user.id, 'pobchi', amt, updatedUser.balance, '뽀찌 (운영기금)', null);
    })();

    const updated = queries.getUser.get(discordId);
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🤑 뽀찌!')
      .setDescription(`<@${discordId}> 님, 운영기금에서 **${POBCHI_AMOUNT.toLocaleString()}P** 지급됐어요!`)
      .addFields({ name: '현재 잔액', value: `${updated.balance.toLocaleString()}P`, inline: true })
      .setFooter({ text: `하루 5회 · 잔액 10P 이하일 때만 사용 가능 (오늘 ${todayCount + 1}/${DAILY_LIMIT}회)` })
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
