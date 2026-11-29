'use strict';
// 로또(스크래치) 긁기 버튼 — index.js에서 추출
const { EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { chargeGameTax } = require('../bank');
module.exports.handle = async (interaction, ctx) => {
  const customId = interaction.customId;
  const { client } = ctx;
        const ticketOwnerId = customId.split('|')[1];
        if (interaction.user.id !== ticketOwnerId) {
          await interaction.reply({ content: '❌ 본인 복권만 긁을 수 있습니다.', flags: 64 }).catch(() => {});
          return;
        }
        try { await interaction.deferUpdate(); } catch { return; }

        const scratchCmd = client.commands.get('로또');
        const ticketRow = queries.getScratchTicket.get(ticketOwnerId);

        if (!ticketRow) {
          await interaction.editReply({ content: '⏰ 복권이 만료됐거나 이미 긁었습니다.', components: [], embeds: [] }).catch(() => {});
          return;
        }

        queries.deleteScratchTicket.run(ticketOwnerId);
        const bet = ticketRow.bet;
        const parsed = JSON.parse(ticketRow.symbols);
        // 신규 포맷: 티켓 배열 [[s,s,s],...] / 레거시: 단일 티켓 [s,s,s]
        const tickets = Array.isArray(parsed[0]) ? parsed : [parsed];
        const { calcPrize } = scratchCmd;

        const totalBet = bet * tickets.length;
        let totalPrize = 0;
        let tripleCount = 0;
        const lines = tickets.map(syms => {
          const prize = calcPrize(bet, syms);
          totalPrize += prize;
          const symRow = syms.map(s => s.emoji).join(' ');
          const [a, b, c] = syms;
          if (a.emoji === b.emoji && b.emoji === c.emoji) {
            tripleCount++;
            return `${symRow} → 🎉 **×${a.tripleX}  +${prize.toLocaleString()}P**`;
          }
          if (prize > 0) return `${symRow} → ✨ +${prize.toLocaleString()}P`;
          return `${symRow} → 😢 꽝`;
        });

        if (totalPrize > 0) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(totalPrize, ticketOwnerId);
          const scratchNet = totalPrize - totalBet;
          if (scratchNet > 0) chargeGameTax(db, queries, ticketOwnerId, scratchNet);
        }

        const user = queries.getUser.get(ticketOwnerId);
        if (totalPrize > 0 && user) {
          queries.logTransaction.run(user.id, 'scratch_win', totalPrize, user.balance, `로또 당첨 x${tickets.length}`, null);
        }
        const net = totalPrize - totalBet;

        const summary = tickets.length > 1
          ? `\n**총 상금 ${totalPrize.toLocaleString()}P**${tripleCount > 0 ? ` (3개 일치 ${tripleCount}장! 🎉)` : ''}`
          : '';
        const color = totalPrize > totalBet ? 0x22c55e : totalPrize > 0 ? 0xf59e0b : 0xef4444;

        const embed = new EmbedBuilder()
          .setColor(color)
          .setTitle(`🎟️ 로또 결과${tickets.length > 1 ? ` (${tickets.length}장)` : ''}`)
          .setDescription(lines.join('\n') + summary)
          .addFields(
            { name: '베팅', value: tickets.length > 1 ? `${bet.toLocaleString()}P × ${tickets.length}장 = ${totalBet.toLocaleString()}P` : `${totalBet.toLocaleString()}P`, inline: true },
            { name: '상금', value: `${totalPrize.toLocaleString()}P`,                       inline: true },
            { name: '손익', value: `${net >= 0 ? '+' : ''}${net.toLocaleString()}P`,        inline: true },
            { name: '잔액', value: `${user?.balance?.toLocaleString() ?? '?'}P`,            inline: true },
          )
          .setTimestamp();

        await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        return;
};
