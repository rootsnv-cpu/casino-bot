'use strict';
// 블랙잭 버튼(hit/stand/double/split) — index.js interactionCreate에서 추출
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { handValue, isBust, dealerPlay, resolveGame } = require('../blackjack');
const { chargeGameTax, bankSettle } = require('../bank');
const { drawBlackjackCanvas } = require('../blackjack-canvas');
module.exports.handle = async (interaction, ctx) => {
  const customId = interaction.customId;
        const [action, gameIdStr] = customId.split('|');
        const gameId = parseInt(gameIdStr);
        const game   = queries.getBJGameById.get(gameId);
        if (!game || game.discord_id !== interaction.user.id) {
          await interaction.reply({ content: '❌ 본인 게임만 조작할 수 있습니다.', flags: 64 }).catch(() => {});
          return;
        }
        if (game.status !== 'playing') {
          await interaction.reply({ content: '❌ 이미 종료된 게임입니다.', flags: 64 }).catch(() => {});
          return;
        }

        try { await interaction.deferUpdate(); } catch { return; }

        let playerHand = JSON.parse(game.player_hand);
        let dealerHand = JSON.parse(game.dealer_hand);
        let deck       = JSON.parse(game.deck);
        const user     = queries.getUser.get(game.discord_id);
        let bet        = game.bet;

        const inSplit   = game.split_hand !== null && game.split_hand !== undefined;
        const activeHnd = inSplit ? (game.active_hand || 0) : -1;

        const splitBtns = () => [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`bj_hit|${gameId}`).setLabel('Hit +1').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId(`bj_stand|${gameId}`).setLabel('Stand 멈춤').setStyle(ButtonStyle.Secondary),
        )];

        const resolveSplit = async (ph, sh, dh, dk) => {
          const { hand: dFinal } = dealerPlay(dh, dk);
          const r1 = resolveGame(ph, dFinal, bet);
          const r2 = resolveGame(sh, dFinal, bet);
          // 칭호 게임 배당 보너스 (스플릿 H1/H2 순익 증액)
          try { const p1 = require('../bank').applyPayoutBonus(db, game.discord_id, r1.payout, bet); if (p1 !== r1.payout) r1.payout = p1; } catch (_) {}
          try { const p2 = require('../bank').applyPayoutBonus(db, game.discord_id, r2.payout, bet); if (p2 !== r2.payout) r2.payout = p2; } catch (_) {}
          if (r1.payout > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(r1.payout, game.discord_id);
            if (r1.payout - bet > 0) chargeGameTax(db, queries, game.discord_id, r1.payout - bet);
            bankSettle(db, queries, r1.payout - bet, '블랙잭 스플릿 정산 (H1)');
          } else {
            bankSettle(db, queries, -bet, '블랙잭 스플릿 패배 정산 (H1)');
          }
          if (r2.payout > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(r2.payout, game.discord_id);
            if (r2.payout - bet > 0) chargeGameTax(db, queries, game.discord_id, r2.payout - bet);
            bankSettle(db, queries, r2.payout - bet, '블랙잭 스플릿 정산 (H2)');
          } else {
            bankSettle(db, queries, -bet, '블랙잭 스플릿 패배 정산 (H2)');
          }
          const fu1 = queries.getUser.get(game.discord_id);
          if (fu1) queries.logTransaction.run(fu1.id, 'blackjack_' + r1.result, r1.payout - bet, fu1.balance, r1.text + ' (H1)', null);
          const fu2 = queries.getUser.get(game.discord_id);
          if (fu2) queries.logTransaction.run(fu2.id, 'blackjack_' + r2.result, r2.payout - bet, fu2.balance, r2.text + ' (H2)', null);
          queries.logGameStat.run(game.discord_id, 'blackjack', r1.result, bet, r1.payout);
          queries.logGameStat.run(game.discord_id, 'blackjack', r2.result, bet, r2.payout);
          queries.updateBJGameSplit.run(
            JSON.stringify(ph), JSON.stringify(dFinal), JSON.stringify(dk),
            'done', game.message_id, JSON.stringify(sh), 0, gameId
          );
          const fu3 = queries.getUser.get(game.discord_id);
          const resBuf = drawBlackjackCanvas({ bgId: game.discord_id,
            phase: 'result', playerHand: ph, dealerHand: dFinal,
            playerScore: handValue(ph), dealerScore: handValue(dFinal),
            bet, balance: fu3 ? fu3.balance : 0,
            result: r1.result, resultText: r1.text,
            splitHand: sh, splitScore: handValue(sh),
            splitResult: r2.result, splitResultText: r2.text,
            activeHand: -1,
          });
          await interaction.editReply({ files: [new AttachmentBuilder(resBuf, { name: 'blackjack.png' })], embeds: [], components: [] }).catch(() => {});
        };

        // ════ SPLIT ════
        if (action === 'bj_split') {
          if (!user || user.balance < bet) {
            await interaction.followUp({ content: '❌ 스플릿 추가 베팅 잔액 부족', flags: 64 }).catch(() => {});
            return;
          }
          db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(bet, game.discord_id);
          const hand1     = [playerHand[0], deck.pop()];
          const splitHand = [playerHand[1], deck.pop()];
          queries.updateBJGameSplit.run(
            JSON.stringify(hand1), JSON.stringify(dealerHand), JSON.stringify(deck),
            'playing', game.message_id, JSON.stringify(splitHand), 0, gameId
          );
          const cu = queries.getUser.get(game.discord_id);
          const sBuf = drawBlackjackCanvas({ bgId: game.discord_id,
            phase: 'playing', playerHand: hand1, dealerHand,
            playerScore: handValue(hand1), dealerScore: handValue(dealerHand),
            bet, balance: cu ? cu.balance : 0,
            splitHand, splitScore: handValue(splitHand), activeHand: 0,
          });
          await interaction.editReply({ files: [new AttachmentBuilder(sBuf, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
          return;
        }

        // ════ HIT ════
        if (action === 'bj_hit') {
          if (inSplit) {
            if (activeHnd === 0) {
              playerHand.push(deck.pop());
              const sh = JSON.parse(game.split_hand);
              const done1 = isBust(playerHand) || handValue(playerHand) === 21;
              if (done1) {
                queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 1, gameId);
                const cu = queries.getUser.get(game.discord_id);
                const b = drawBlackjackCanvas({ bgId: game.discord_id,
                  phase: 'playing', playerHand, dealerHand,
                  playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                  bet, balance: cu ? cu.balance : 0,
                  splitHand: sh, splitScore: handValue(sh), activeHand: 1,
                });
                await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
              } else {
                queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 0, gameId);
                const cu = queries.getUser.get(game.discord_id);
                const b = drawBlackjackCanvas({ bgId: game.discord_id,
                  phase: 'playing', playerHand, dealerHand,
                  playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                  bet, balance: cu ? cu.balance : 0,
                  splitHand: sh, splitScore: handValue(sh), activeHand: 0,
                });
                await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
              }
              return;
            }
            let sh = JSON.parse(game.split_hand);
            sh.push(deck.pop());
            if (isBust(sh) || handValue(sh) === 21) {
              await resolveSplit(playerHand, sh, dealerHand, deck);
            } else {
              queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 1, gameId);
              const cu = queries.getUser.get(game.discord_id);
              const b = drawBlackjackCanvas({ bgId: game.discord_id,
                phase: 'playing', playerHand, dealerHand,
                playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                bet, balance: cu ? cu.balance : 0,
                splitHand: sh, splitScore: handValue(sh), activeHand: 1,
              });
              await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
            }
            return;
          }
          playerHand.push(deck.pop());
          if (isBust(playerHand)) {
            queries.updateBJGame.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'bust', game.message_id, gameId);
            bankSettle(db, queries, -bet, '블랙잭 버스트 패배 정산');
            if (user) queries.logTransaction.run(user.id, 'blackjack_bust', -bet, user.balance, '블랙잭 버스트', null);
            queries.logGameStat.run(game.discord_id, 'blackjack', 'bust', bet, 0);
            {
              const bustBuf = drawBlackjackCanvas({ bgId: game.discord_id,
                phase: 'bust', playerHand, dealerHand,
                playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                bet: game.bet, balance: user ? user.balance : 0,
                result: 'bust', resultText: '💥 BUST!',
              });
              await interaction.editReply({ files: [new AttachmentBuilder(bustBuf, { name: 'blackjack.png' })], embeds: [], components: [] }).catch(() => {});
            }
            return;
          }
          const currentUser = queries.getUser.get(game.discord_id);
          const canDouble   = currentUser && currentUser.balance >= bet;
          const rows = [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`bj_hit|${gameId}`).setLabel('Hit +1').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`bj_stand|${gameId}`).setLabel('Stand 멈춤').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`bj_double|${gameId}`).setLabel('Double 2배').setStyle(ButtonStyle.Danger).setDisabled(!canDouble),
          )];
          queries.updateBJGame.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, gameId);
          {
            const playBuf = drawBlackjackCanvas({ bgId: game.discord_id,
              phase: 'playing', playerHand, dealerHand,
              playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
              bet: game.bet, balance: currentUser ? currentUser.balance : 0,
            });
            await interaction.editReply({ files: [new AttachmentBuilder(playBuf, { name: 'blackjack.png' })], embeds: [], components: rows }).catch(() => {});
          }
          return;
        }

        // ════ DOUBLE ════
        if (action === 'bj_double') {
          if (inSplit) {
            await interaction.followUp({ content: '❌ 스플릿 진행 중에는 더블다운 불가', flags: 64 }).catch(() => {});
            return;
          }
          if (!user || user.balance < bet) {
            await interaction.followUp({ content: '❌ 잔액 부족으로 더블 불가', flags: 64 }).catch(() => {});
            return;
          }
          db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(bet, game.discord_id);
          bet = bet * 2;
          playerHand.push(deck.pop());
          const dealerResult = dealerPlay(dealerHand, deck);
          dealerHand = dealerResult.hand; deck = dealerResult.deck;
        }

        // ════ STAND / DOUBLE 결과 ════
        if (action === 'bj_stand' || action === 'bj_double') {
          if (inSplit && action === 'bj_stand') {
            if (activeHnd === 0) {
              const sh = JSON.parse(game.split_hand);
              queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 1, gameId);
              const cu = queries.getUser.get(game.discord_id);
              const b = drawBlackjackCanvas({ bgId: game.discord_id,
                phase: 'playing', playerHand, dealerHand,
                playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                bet, balance: cu ? cu.balance : 0,
                splitHand: sh, splitScore: handValue(sh), activeHand: 1,
              });
              await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
              return;
            }
            const sh = JSON.parse(game.split_hand);
            await resolveSplit(playerHand, sh, dealerHand, deck);
            return;
          }
          if (action === 'bj_stand') {
            const dr = dealerPlay(dealerHand, deck);
            dealerHand = dr.hand; deck = dr.deck;
          }
          const { result, payout, text } = resolveGame(playerHand, dealerHand, action === 'bj_double' ? bet : game.bet);
          const bjBet = action === 'bj_double' ? bet : game.bet;
          const payBj = require('../bank').applyPayoutBonus(db, game.discord_id, payout, bjBet); // 칭호 게임 배당 보너스
          if (payBj > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payBj, game.discord_id);
            if (payBj - bjBet > 0) chargeGameTax(db, queries, game.discord_id, payBj - bjBet);
            bankSettle(db, queries, payBj - bjBet, '블랙잭 정산'); // push는 net=0 no-op
          } else {
            bankSettle(db, queries, -bjBet, '블랙잭 패배 정산');
          }
          const finalUser = queries.getUser.get(game.discord_id);
          if (finalUser) {
            const netChange = payBj - bjBet;
            queries.logTransaction.run(finalUser.id, 'blackjack_' + result, netChange, finalUser.balance, text, null);
          }
          queries.logGameStat.run(game.discord_id, 'blackjack', result, game.bet, payBj);
          queries.updateBJGame.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), result, game.message_id, gameId);
          {
            const gLabel = payBj > bjBet ? require('../bank').titleGameLabel(db, game.discord_id) : '';
            const resBuf = drawBlackjackCanvas({ bgId: game.discord_id,
              phase: result === 'bust' ? 'bust' : 'result',
              playerHand, dealerHand,
              playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
              bet: action === 'bj_double' ? bet : game.bet,
              balance: finalUser ? finalUser.balance : 0,
              result, resultText: text,
            });
            await interaction.editReply({ content: gLabel || undefined, files: [new AttachmentBuilder(resBuf, { name: 'blackjack.png' })], embeds: [], components: [] }).catch(() => {});
          }
          return;
        }
};
