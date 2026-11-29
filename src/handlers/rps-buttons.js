'use strict';
// 가위바위보 버튼(취소/수락/거절/선택, 봇대전 포함) — index.js에서 추출
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { chargeGameTax } = require('../bank');
const { drawRpsCanvas } = require('../rps-canvas');
const { getWinner: rpsWinner } = require('../commands/가위바위보');
const fairness = require('../fairness');
const OG = require('../owner-bg');
module.exports.handle = async (interaction, ctx) => {
  const customId = interaction.customId;
  const { client } = ctx;
        const [action, gameIdStr] = customId.split('|');
        const gameId = parseInt(gameIdStr);
        const rpsGame = queries.getRPSGame.get(gameId);
        if (!rpsGame) { await interaction.reply({ content: '❌ 게임을 찾을 수 없습니다.', flags: 64 }).catch(() => {}); return; }

        // 취소 (도전자 본인만)
        if (action === 'rps_cancel') {
          if (interaction.user.id !== rpsGame.challenger_id) {
            await interaction.reply({ content: '❌ 도전자 본인만 취소할 수 있습니다.', flags: 64 }).catch(() => {}); return;
          }
          if (rpsGame.status !== 'pending') {
            await interaction.reply({ content: '❌ 이미 수락된 게임은 취소할 수 없습니다.', flags: 64 }).catch(() => {}); return;
          }
          queries.updateRPSGame.run(null, null, 'cancelled', null, rpsGame.message_id, gameId);
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
          {
            const oCancelUser = await interaction.client.users.fetch(rpsGame.opponent_id).catch(() => null);
            const cancelBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
              phase: 'result', winner: 'draw',
              challengerName: interaction.user.username,
              opponentName: oCancelUser?.username || rpsGame.opponent_id,
              bet: rpsGame.bet,
            });
            await interaction.update({ content: '🚫 도전자가 취소했습니다. 베팅금 반환.', files: [new AttachmentBuilder(cancelBuf, { name: 'rps.png' })], embeds: [], components: [] }).catch(() => {});
          }
          return;
        }

        // 수락/거절
        if (action === 'rps_accept' || action === 'rps_reject') {
          if (rpsGame.opponent_id === client.user.id) {
            await interaction.reply({ content: '❌ 봇 대전에는 수락/거절이 없습니다.', flags: 64 }).catch(() => {}); return;
          }
          if (interaction.user.id !== rpsGame.opponent_id) {
            await interaction.reply({ content: '❌ 도전 대상이 아닙니다.', flags: 64 }).catch(() => {}); return;
          }
          if (rpsGame.status !== 'pending') { await interaction.reply({ content: '❌ 이미 처리된 게임입니다.', flags: 64 }).catch(() => {}); return; }

          if (action === 'rps_reject') {
            queries.updateRPSGame.run(null, null, 'cancelled', null, rpsGame.message_id, gameId);
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
            {
              const cUserR = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
              const rejectBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
                phase: 'result', winner: 'draw',
                challengerName: cUserR?.username || rpsGame.challenger_id,
                opponentName: interaction.user.username,
                bet: rpsGame.bet,
              });
              await interaction.update({ files: [new AttachmentBuilder(rejectBuf, { name: 'rps.png' })], embeds: [], components: [] }).catch(() => {});
            }
            return;
          }

          // 수락: 상대방 잔액 차감 + 선택 버튼 표시
          const oUser = queries.getUser.get(rpsGame.opponent_id);
          if (!oUser || oUser.balance < rpsGame.bet) {
            await interaction.reply({ content: '❌ 잔액이 부족합니다.', flags: 64 }).catch(() => {}); return;
          }
          db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(rpsGame.bet, rpsGame.opponent_id, rpsGame.bet);
          queries.updateRPSGame.run(null, null, 'playing', null, rpsGame.message_id, gameId);

          const choiceRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`rps_choose|${gameId}|scissors`).setLabel('✂️ 가위').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`rps_choose|${gameId}|rock`).setLabel('🪨 바위').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`rps_choose|${gameId}|paper`).setLabel('📄 보').setStyle(ButtonStyle.Primary),
          );
          {
            const cUserA = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
            const playBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
              phase: 'playing',
              challengerName: cUserA?.username || rpsGame.challenger_id,
              opponentName: interaction.user.username,
              bet: rpsGame.bet,
            });
            await interaction.update({ files: [new AttachmentBuilder(playBuf, { name: 'rps.png' })], embeds: [], components: [choiceRow] }).catch(() => {});
          }
          return;
        }

        // 선택
        if (action === 'rps_choose') {
          const [, , choice] = customId.split('|');
          const isChallenger = interaction.user.id === rpsGame.challenger_id;
          const isOpponent   = interaction.user.id === rpsGame.opponent_id;
          if (!isChallenger && !isOpponent) {
            await interaction.reply({ content: '❌ 이 게임의 참가자가 아닙니다.', flags: 64 }).catch(() => {}); return;
          }
          if (rpsGame.status !== 'playing') { await interaction.reply({ content: '❌ 이미 종료된 게임입니다.', flags: 64 }).catch(() => {}); return; }

          // ── 봇 대전 즉시 처리 ─────────────────────────────
          if (rpsGame.opponent_id === client.user.id) {
            if (!isChallenger) {
              await interaction.reply({ content: '❌ 봇 대전 게임입니다.', flags: 64 }).catch(() => {}); return;
            }
            const rec = db.prepare("UPDATE rps_games SET challenger_choice = ? WHERE id = ? AND status = 'playing' AND challenger_choice IS NULL").run(choice, gameId);
            if (rec.changes === 0) {
              await interaction.reply({ content: '✅ 이미 선택했습니다.', flags: 64 }).catch(() => {}); return;
            }

            // 봇 손 = 1 nonce (유저가 손 낸 뒤 봇 손 확정 → commit-reveal)
            const rpsFair = fairness.draw(rpsGame.challenger_id);
            const BOT_CHOICES = ['rock', 'scissors', 'paper'];
            const botChoice = BOT_CHOICES[Math.floor(rpsFair.rng() * BOT_CHOICES.length)];
            const BANK_BOT_ID = '1504131193157849118';

            const claim = db.prepare("UPDATE rps_games SET status = 'revealing' WHERE id = ? AND status = 'playing'").run(gameId);
            if (claim.changes === 0) { await interaction.deferUpdate().catch(() => {}); return; }

            const outcome = rpsWinner(choice, botChoice); // a=유저승, b=봇승, draw
            if (outcome === 'a') {
              // 유저 승리: 2배 지급, 추가분은 운영기금에서
              db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet * 2, rpsGame.challenger_id);
              db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(rpsGame.bet, BANK_BOT_ID);
              chargeGameTax(db, queries, rpsGame.challenger_id, rpsGame.bet);
              const wUser = queries.getUser.get(rpsGame.challenger_id);
              if (wUser) queries.logTransaction.run(wUser.id, 'rps_win', rpsGame.bet, wUser.balance, '가위바위보 봇 승리', null);
              queries.logGameStat.run(rpsGame.challenger_id, 'rps', 'win', rpsGame.bet, rpsGame.bet * 2);
            } else if (outcome === 'b') {
              // 봇 승리: 유저 베팅금 운영기금으로
              db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, BANK_BOT_ID);
              const lUser = queries.getUser.get(rpsGame.challenger_id);
              if (lUser) queries.logTransaction.run(lUser.id, 'rps_lose', -rpsGame.bet, lUser.balance, '가위바위보 봇 패배', null);
              queries.logGameStat.run(rpsGame.challenger_id, 'rps', 'lose', rpsGame.bet, 0);
            } else {
              // 무승부: 환불
              db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
              queries.logGameStat.run(rpsGame.challenger_id, 'rps', 'draw', rpsGame.bet, rpsGame.bet);
            }
            db.prepare("UPDATE rps_games SET challenger_choice = ?, opponent_choice = ?, status = 'done', winner_id = ? WHERE id = ?")
              .run(choice, botChoice, outcome === 'a' ? rpsGame.challenger_id : null, gameId);

            await interaction.update({ content: '🥁 가위… 바위… 보! **3초 후 결과 공개** ⏳', embeds: [], components: [] }).catch(() => {});
            setTimeout(async () => {
              try {
                const cUserBot = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
                const resultBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
                  phase: 'result',
                  challengerName: cUserBot?.username || rpsGame.challenger_id,
                  opponentName:   interaction.client.user.username,
                  bet: rpsGame.bet,
                  challengerChoice: choice,
                  opponentChoice:   botChoice,
                  winner: outcome === 'draw' ? 'draw' : outcome === 'a' ? 'challenger' : 'opponent',
                });
                await interaction.editReply({ content: fairness.footer(rpsFair), files: [new AttachmentBuilder(resultBuf, { name: 'rps.png' })], attachments: [], embeds: [], components: [] }).catch(() => {});
              } catch (e) {
                console.error('[RPS] 봇 결과 공개 실패:', e.message);
              }
            }, 3000);
            return;
          }
          // ─────────────────────────────────────────────────

          // 내 선택만 원자적으로 기록 (동시 클릭 시 상대 선택 덮어쓰기/중복 방지)
          const rec = isChallenger
            ? db.prepare("UPDATE rps_games SET challenger_choice = ? WHERE id = ? AND status = 'playing' AND challenger_choice IS NULL").run(choice, gameId)
            : db.prepare("UPDATE rps_games SET opponent_choice = ? WHERE id = ? AND status = 'playing' AND opponent_choice IS NULL").run(choice, gameId);
          if (rec.changes === 0) {
            await interaction.reply({ content: '✅ 이미 선택했습니다. 상대를 기다리는 중...', flags: 64 }).catch(() => {}); return;
          }

          const fresh   = queries.getRPSGame.get(gameId);
          const cChoice = fresh.challenger_choice;
          const oChoice = fresh.opponent_choice;

          // 아직 한 명만 선택 → 메인 메시지는 그대로, 본인에게만 안내 (경쟁 편집 방지)
          if (!cChoice || !oChoice) {
            await interaction.deferUpdate().catch(() => {});
            await interaction.followUp({ content: '✅ 선택 완료! 상대방을 기다리는 중...', flags: 64 }).catch(() => {});
            return;
          }

          // 둘 다 선택 → 공개 권한을 원자적으로 클레임 (단 하나의 핸들러만 정산/공개)
          const claim = db.prepare("UPDATE rps_games SET status = 'revealing' WHERE id = ? AND status = 'playing'").run(gameId);
          if (claim.changes === 0) { await interaction.deferUpdate().catch(() => {}); return; }

          // 즉시 정산 + done 기록 (재시작 안전) — 시각적 공개만 3초 뒤
          const outcome  = rpsWinner(cChoice, oChoice);
          const winnerId = outcome === 'a' ? rpsGame.challenger_id : outcome === 'b' ? rpsGame.opponent_id : null;
          const prize    = rpsGame.bet * 2;
          if (winnerId) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(prize, winnerId);
            chargeGameTax(db, queries, winnerId, rpsGame.bet);
            const wUser = queries.getUser.get(winnerId);
            const loserId = winnerId === rpsGame.challenger_id ? rpsGame.opponent_id : rpsGame.challenger_id;
            const lUser  = queries.getUser.get(loserId);
            if (wUser) queries.logTransaction.run(wUser.id, 'rps_win', rpsGame.bet, wUser.balance, '가위바위보 승리', null);
            if (lUser) queries.logTransaction.run(lUser.id, 'rps_lose', -rpsGame.bet, lUser.balance, '가위바위보 패배', null);
            queries.logGameStat.run(rpsGame.challenger_id, 'rps', winnerId === rpsGame.challenger_id ? 'win' : 'lose', rpsGame.bet, winnerId === rpsGame.challenger_id ? prize : 0);
            queries.logGameStat.run(rpsGame.opponent_id,   'rps', winnerId === rpsGame.opponent_id   ? 'win' : 'lose', rpsGame.bet, winnerId === rpsGame.opponent_id   ? prize : 0);
          } else {
            // 무승부 — 반환
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.opponent_id);
            queries.logGameStat.run(rpsGame.challenger_id, 'rps', 'draw', rpsGame.bet, rpsGame.bet);
            queries.logGameStat.run(rpsGame.opponent_id,   'rps', 'draw', rpsGame.bet, rpsGame.bet);
          }
          db.prepare("UPDATE rps_games SET challenger_choice = ?, opponent_choice = ?, status = 'done', winner_id = ? WHERE id = ?").run(cChoice, oChoice, winnerId, gameId);

          // 3초 서스펜스 후 결과 공개
          await interaction.update({ content: '🥁 가위… 바위… 보! **3초 후 결과 공개** ⏳', embeds: [], components: [] }).catch(() => {});
          setTimeout(async () => {
            try {
              const cUserR2 = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
              const oUserR2 = await interaction.client.users.fetch(rpsGame.opponent_id).catch(() => null);
              const resultBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
                phase: 'result',
                challengerName: cUserR2?.username || rpsGame.challenger_id,
                opponentName:   oUserR2?.username || rpsGame.opponent_id,
                bet: rpsGame.bet,
                challengerChoice: cChoice,
                opponentChoice:   oChoice,
                winner: outcome === 'draw' ? 'draw' : outcome === 'a' ? 'challenger' : 'opponent',
              });
              await interaction.editReply({ content: '', files: [new AttachmentBuilder(resultBuf, { name: 'rps.png' })], attachments: [], embeds: [], components: [] }).catch(() => {});
            } catch (e) {
              console.error('[RPS] 결과 공개 실패:', e.message);
            }
          }, 3000);
          return;
        }
};
