'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { BANK_BOT_ID, ensureBankAccount } = require('../bank');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('송금')
    .setDescription('다른 유저에게 포인트 송금 (수수료 차감)')
    .addUserOption(o => o.setName('유저').setDescription('받을 유저').setRequired(true))
    .addIntegerOption(o => o.setName('금액').setDescription('송금할 금액 (P)').setRequired(true).setMinValue(1)),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const target   = interaction.options.getUser('유저');
    const amount   = interaction.options.getInteger('금액');
    const senderId = interaction.user.id;
    if (require('../freeze').isFrozen(senderId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });

    if (target.id === senderId) return interaction.editReply('❌ 본인에게 송금할 수 없습니다.');
    if (target.bot)             return interaction.editReply('❌ 봇에게 송금할 수 없습니다.');

    const sender   = queries.getUser.get(senderId);
    if (!sender)   return interaction.editReply('❌ 계정이 없습니다. 패널에서 가입 먼저 하세요.');

    const receiver = queries.getUser.get(target.id);
    if (!receiver) return interaction.editReply(`❌ **${target.username}** 계정이 없습니다.`);

    // 수수료 조회 (기본 5%)
    const feeRow  = queries.getSetting.get('transfer_fee');
    let feeRate = feeRow ? (parseFloat(feeRow.value) || 0.05) : 0.05;
    try { feeRate *= (1 - Math.min(1, require('../title-badge').effval(db, senderId, 'transfer_fee_waive') || 0)); } catch (_) {} // 칭호 송금 수수료 면제
    const fee      = Math.ceil(amount * feeRate);
    const received = amount - fee;

    if (received <= 0) return interaction.editReply('❌ 수수료 차감 후 금액이 0 이하입니다.');

    try {
      db.transaction(() => {
        const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?')
          .run(amount, senderId, amount);
        if (r.changes === 0) throw new Error('잔액이 부족합니다.');

        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?')
          .run(received, target.id);

        // 수수료 → 은행봇 적립 (세금 처리)
        ensureBankAccount(db, queries);
        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(fee, BANK_BOT_ID);

        const senderAfter   = queries.getUser.get(senderId);
        const receiverAfter = queries.getUser.get(target.id);
        const bankAfter     = queries.getUser.get(BANK_BOT_ID);

        queries.logTransaction.run(sender.id,  'transfer_out', -amount,  senderAfter.balance,  `송금 → ${target.username} (수수료 ${fee.toLocaleString()}P)`, null);
        queries.logTransaction.run(receiver.id, 'transfer_in',  received, receiverAfter.balance, `송금 ← ${interaction.user.username}`, null);
        if (bankAfter) queries.logTransaction.run(bankAfter.id, 'bank_transfer_tax', fee, bankAfter.balance, `송금세 수취 (${senderId}→${target.id})`, null);
      })();

      try { require('../bank-panel').refresh(); } catch (_) {}

      const senderAfter = queries.getUser.get(senderId);
      return interaction.editReply(
        `✅ **${target.username}**에게 송금 완료!\n` +
        `송금액: **${amount.toLocaleString()}P** | 수수료: **${fee.toLocaleString()}P** (${(feeRate * 100).toFixed(1)}%) | 수령액: **${received.toLocaleString()}P**\n` +
        `내 잔액: **${senderAfter.balance.toLocaleString()}P**`
      );
    } catch (e) {
      return interaction.editReply(`❌ ${e.message}`);
    }
  },
};
