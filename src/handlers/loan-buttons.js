'use strict';
// 대출 승인/거절/수락/철회 버튼 — index.js에서 추출
const { EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { approveLoan } = require('../loans');
const OWNER_ID = '1476855845454217399';
module.exports.handle = async (interaction, ctx) => {
  const customId = interaction.customId;
        const [action, loanIdStr] = customId.split('|');
        const loanId = parseInt(loanIdStr);
        const loan   = queries.getLoan.get(loanId);

        if (!loan) {
          await interaction.reply({ content: '❌ 대출을 찾을 수 없습니다.', flags: 64 }).catch(() => {}); return;
        }
        if (loan.status !== 'pending') {
          await interaction.reply({ content: '❌ 이미 처리된 대출입니다.', flags: 64 }).catch(() => {}); return;
        }

        const userId   = interaction.user.id;
        const isOwner  = (userId === OWNER_ID || userId === '1513191828629884981');
        const isAdmin  = interaction.member?.permissions.has('Administrator');
        const isLender   = loan.lender_id && loan.lender_id === userId;
        const isBorrower = loan.borrower_id === userId;

        if (!isOwner && !isAdmin && !isLender && !isBorrower) {
          const who = loan.lender_id ? `<@${loan.lender_id}>님(대출자) 또는 ` : '';
          await interaction.reply({ content: `❌ ${who}관리자만 승인/거절할 수 있습니다.`, flags: 64 }).catch(() => {}); return;
        }

        try { await interaction.deferUpdate(); } catch { return; }

        if (action === 'loan_approve') {
          // 대출 승인은 대출자(lender)/관리자/오너만 — 신청 본인(borrower)의 자가승인 차단
          if (isBorrower && !isLender && !isAdmin && !isOwner) {
            await interaction.followUp({ content: '❌ 본인이 신청한 대출은 스스로 승인할 수 없습니다. 대출자(빌려주는 쪽) 또는 관리자가 승인해야 합니다.', flags: 64 }).catch(() => {}); return;
          }
          const { ok, msg } = approveLoan(loanId);
          if (!ok) {
            await interaction.followUp({ content: `❌ ${msg}`, flags: 64 }).catch(() => {}); return;
          }
          const embed = new EmbedBuilder()
            .setColor(0x22c55e)
            .setTitle('💳 대출 승인됨')
            .setDescription(`<@${userId}>님이 승인했습니다. <@${loan.borrower_id}>님에게 **${loan.principal.toLocaleString()}P** 지급 완료!`)
            .addFields(
              { name: '대출 ID', value: `#${loanId}`, inline: true },
              { name: '금액',    value: `${loan.principal.toLocaleString()}P`, inline: true },
              { name: '상태',    value: '✅ 승인됨', inline: true },
            ).setTimestamp();
          await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        }

        if (action === 'loan_reject') {
          queries.updateLoanStatus.run('cancelled', loanId);
          const embed = new EmbedBuilder()
            .setColor(0xef4444)
            .setTitle('💳 대출 거절됨')
            .setDescription(`<@${userId}>님이 거절했습니다.`)
            .addFields(
              { name: '대출 ID', value: `#${loanId}`, inline: true },
              { name: '금액',    value: `${loan.principal.toLocaleString()}P`, inline: true },
              { name: '상태',    value: '⛔ 거절됨', inline: true },
            ).setTimestamp();
          await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        }

        // ── 대출 제의 수락 (차용인이 수락) ──
        if (action === 'loan_accept') {
          if (loan.borrower_id !== userId) {
            await interaction.followUp({ content: '❌ 대출 제의를 받은 본인만 수락할 수 있습니다.', flags: 64 }).catch(() => {}); return;
          }
          const { ok, msg, payout, frontFee } = approveLoan(loanId);
          if (!ok) {
            await interaction.followUp({ content: `❌ ${msg}`, flags: 64 }).catch(() => {}); return;
          }
          const actualPayout = payout  ?? loan.principal;
          const actualFee    = frontFee ?? 0;
          const embedFields  = [
            { name: '대출 ID',   value: `#${loanId}`,                              inline: true },
            { name: '대출 원금', value: `${loan.principal.toLocaleString()}P`,      inline: true },
            { name: '상태',      value: '✅ 수락됨',                                inline: true },
          ];
          if (actualFee > 0) {
            embedFields.push({ name: '선이자 (운영기금)', value: `${actualFee.toLocaleString()}P`, inline: true });
            embedFields.push({ name: '실수령액',          value: `**${actualPayout.toLocaleString()}P**`, inline: true });
          }
          const embed = new EmbedBuilder()
            .setColor(0x22c55e)
            .setTitle('💳 대출 제의 수락됨')
            .setDescription(`<@${userId}>님이 수락했습니다. **${actualPayout.toLocaleString()}P** 지급 완료!`)
            .addFields(...embedFields)
            .setTimestamp();
          await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        }

        // ── 대출 제의 거절/철회 (차용인 거절 OR 제의자 철회 → 제의자에게 예치금 반환) ──
        if (action === 'loan_decline') {
          const isBorrower = loan.borrower_id === userId;
          // isLender(제의한 본인)도 허용 → 자기 제의 철회 가능(예치금 묶임 방지)
          if (!isBorrower && !isLender && !isOwner && !isAdmin) {
            await interaction.followUp({ content: '❌ 제의를 받은 본인, 제의한 본인(철회), 또는 관리자만 처리할 수 있습니다.', flags: 64 }).catch(() => {}); return;
          }
          const byLender = isLender && !isBorrower; // 제의자 본인이 누른 경우 = 철회
          queries.updateLoanStatus.run('cancelled', loanId);
          // 제의자에게 예치금 반환
          if (loan.lender_id) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(loan.principal, loan.lender_id);
            const lender = queries.getUser.get(loan.lender_id);
            if (lender) queries.logTransaction.run(lender.id, 'loan_offer_refund', loan.principal, lender.balance, `대출 제의 ${byLender ? '철회' : '거절'} — 반환 (ID:${loanId})`, `loan_${loanId}`);
          }
          const embed = new EmbedBuilder()
            .setColor(0xef4444)
            .setTitle(byLender ? '💳 대출 제의 철회됨' : '💳 대출 제의 거절됨')
            .setDescription(`<@${userId}>님이 ${byLender ? '제의를 철회했습니다' : '거절했습니다'}. 예치금이 반환되었습니다.`)
            .addFields(
              { name: '대출 ID', value: `#${loanId}`, inline: true },
              { name: '금액',    value: `${loan.principal.toLocaleString()}P`, inline: true },
              { name: '상태',    value: byLender ? '↩️ 철회됨' : '⛔ 거절됨', inline: true },
            ).setTimestamp();
          await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        }
        return;
};
