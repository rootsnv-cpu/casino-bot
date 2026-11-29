'use strict';
// 카지노 홀덤 버튼(Call/Fold) — index.js interactionCreate에서 추출
const { AttachmentBuilder } = require('discord.js');
const { db, queries } = require('../database');
const holdem = require('../casino-holdem');
const { drawHoldemCanvas } = require('../holdem-canvas');

module.exports.handle = async (interaction, ctx) => {
  const customId = interaction.customId;
        const BANK_BOT_ID = '1504131193157849118';
        const [action, gameIdStr] = customId.split('|');
        const gameId = parseInt(gameIdStr);
        const game   = queries.getHoldemGameById.get(gameId);
        if (!game || game.discord_id !== interaction.user.id) {
          await interaction.reply({ content: '❌ 본인 게임만 조작할 수 있습니다.', flags: 64 }).catch(() => {});
          return;
        }
        if (game.status !== 'await_call') {
          await interaction.reply({ content: '❌ 이미 종료된 게임입니다.', flags: 64 }).catch(() => {});
          return;
        }
        try { await interaction.deferUpdate(); } catch { return; }

        const playerHole = JSON.parse(game.player_hand);
        const dealerHole = JSON.parse(game.dealer_hand);
        const community  = JSON.parse(game.community);
        const called     = (action === 'holdem_call');

        // Call 시 추가 베팅(Ante×2) 차감
        if (called) {
          const callBet = game.ante * 2;
          const u2 = queries.getUser.get(game.discord_id);
          if (!u2 || u2.balance < callBet) {
            await interaction.followUp({ content: '❌ Call 추가 베팅(' + callBet.toLocaleString() + 'P) 잔액이 부족합니다. Fold 해주세요.', flags: 64 }).catch(() => {});
            return;
          }
          db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(callBet, game.discord_id, callBet);
        }

        const r = holdem.resolve({ ante: game.ante, aa: game.aa, called, playerHole, dealerHole, community });
        // 칭호 게임 배당 보너스 — 순익 증액 (payout/net 동시 갱신)
        try { const bp = require('../bank').applyPayoutBonus(db, game.discord_id, r.payout, r.staked); if (bp !== r.payout) { r.payout = bp; r.net = bp - r.staked; } } catch (_) {}

        // 정산: payout 지급 + 운영기금(BANK) net 역방향 (총량중립)
        if (r.payout > 0) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(r.payout, game.discord_id);
        }
        db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(r.net, BANK_BOT_ID);

        const gameResult = (r.outcome === 'win' || r.outcome === 'no_qualify') ? 'win' : (r.outcome === 'push' ? 'push' : 'lose');
        const line = holdem.resultLine(r);
        const finalUser = queries.getUser.get(game.discord_id);
        if (finalUser) queries.logTransaction.run(finalUser.id, 'holdem_' + r.outcome, r.net, finalUser.balance, line, null);
        queries.logGameStat.run(game.discord_id, 'casino_holdem', gameResult, game.ante, r.payout);
        queries.updateHoldemGame.run('done', game.message_id, gameId);

        const buf = drawHoldemCanvas({ bgId: game.discord_id,
          phase: 'result', playerHole, dealerHole, community,
          ante: game.ante, call: called ? game.ante * 2 : 0, aa: game.aa,
          balance: finalUser ? finalUser.balance : 0,
          outcome: r.outcome, resultText: line,
          playerName: r.playerName, dealerName: r.dealerName, dealerQual: r.dealerQual,
          aaName: r.aaName, aaWin: r.aaWin, aaMult: r.aaMult, net: r.net, tieNote: r.tieNote,
        });
        const gLabelH = r.net > 0 ? require('../bank').titleGameLabel(db, game.discord_id) : '';
        await interaction.editReply({ content: gLabelH || undefined, files: [new AttachmentBuilder(buf, { name: 'holdem.png' })], embeds: [], components: [] }).catch(() => {});
        return;
};
