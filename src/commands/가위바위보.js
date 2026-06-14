'use strict';

const {
  SlashCommandBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const { db, queries } = require('../database');
const { drawRpsCanvas } = require('../rps-canvas');

const CHOICES = { scissors: '\u2702\uFE0F \uAC00\uC704', rock: '\uD83E\uDEA8 \uBC14\uC704', paper: '\uD83D\uDCC4 \uBCF4' };

function getWinner(a, b) {
  if (a === b) return 'draw';
  if (
    (a === 'rock'     && b === 'scissors') ||
    (a === 'scissors' && b === 'paper')    ||
    (a === 'paper'    && b === 'rock')
  ) return 'a';
  return 'b';
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('\uAC00\uC704\uBC14\uC704\uBCF4')
    .setDescription('\uB2E4\uB978 \uC720\uC800\uC640 1:1 \uBCA0\uD305 \uAC00\uC704\uBC14\uC704\uBCF4')
    .addUserOption(o => o.setName('\uC0C1\uB300').setDescription('\uB3C4\uC804\uD560 \uC720\uC800').setRequired(true))
    .addIntegerOption(o => o.setName('\uAE08\uC561').setDescription('\uBCA0\uD305 \uAE08\uC561 (P)').setRequired(true).setMinValue(100)),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const challenger = interaction.user;
    const opponent   = interaction.options.getUser('\uC0C1\uB300');
    const bet        = interaction.options.getInteger('\uAE08\uC561');

    if (opponent.id === challenger.id) return interaction.editReply('\u274C \uC790\uAE30 \uC790\uC2E0\uC5D0\uAC8C \uB3C4\uC804\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.');
    if (opponent.bot)                  return interaction.editReply('\u274C \uBD07\uC5D0\uAC8C\uB294 \uB3C4\uC804\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.');

    const cUser = queries.getUser.get(challenger.id);
    if (!cUser) return interaction.editReply('\u274C \uACC4\uC815\uC774 \uC5C6\uC2B5\uB2C8\uB2E4. `/register`\uB85C \uAC00\uC785\uD558\uC138\uC694.');
    if (cUser.balance < bet) return interaction.editReply('\u274C \uC794\uC561 \uBD80\uC871. \uD604\uC7AC: ' + cUser.balance.toLocaleString() + 'P');

    const oUser = queries.getUser.get(opponent.id);
    if (!oUser) return interaction.editReply('\u274C ' + opponent.username + '\uB2D8\uC740 \uACC4\uC815\uC774 \uC5C6\uC2B5\uB2C8\uB2E4.');
    if (oUser.balance < bet) return interaction.editReply('\u274C ' + opponent.username + '\uB2D8\uC758 \uC794\uC561\uC774 \uBD80\uC871\uD569\uB2C8\uB2E4.');

    // 베팅 임시 차감 (도전자)
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(bet, challenger.id, bet);

    const info   = queries.createRPSGame.run(challenger.id, opponent.id, interaction.channelId, bet);
    const gameId = info.lastInsertRowid;

    const inviteContent = '<@' + opponent.id + '> 님, 도전장이 도착했습니다!';
    const makeInviteBuf = (remainSec) => new AttachmentBuilder(
      drawRpsCanvas({ phase: 'invite', challengerName: challenger.username, opponentName: opponent.username, bet, timerRemain: remainSec }),
      { name: 'rps.png' }
    );

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('rps_accept|' + gameId).setLabel('\u2705 수락').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('rps_reject|' + gameId).setLabel('\u274C 거절').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('rps_cancel|' + gameId).setLabel('\uD83D\uDEAB 취소').setStyle(ButtonStyle.Secondary),
    );

    const msg = await interaction.editReply({ content: inviteContent, files: [makeInviteBuf(60)], components: [row] });
    queries.updateRPSGame.run(null, null, 'pending', null, msg.id, gameId);

    // 30초 남았을 때 타이머 업데이트
    setTimeout(async () => {
      const game = queries.getRPSGame.get(gameId);
      if (!game || game.status !== 'pending') return;
      await interaction.editReply({ content: inviteContent, files: [makeInviteBuf(30)], components: [row] }).catch(() => {});
    }, 30_000);

    // 10초 남았을 때 타이머 업데이트
    setTimeout(async () => {
      const game = queries.getRPSGame.get(gameId);
      if (!game || game.status !== 'pending') return;
      await interaction.editReply({ content: inviteContent, files: [makeInviteBuf(10)], components: [row] }).catch(() => {});
    }, 50_000);

    // 60초 타임아웃 — 자동 취소
    setTimeout(async () => {
      const game = queries.getRPSGame.get(gameId);
      if (!game || game.status !== 'pending') return;
      queries.updateRPSGame.run(null, null, 'cancelled', null, game.message_id, gameId);
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(bet, challenger.id);
      const timeoutBuf = drawRpsCanvas({
        phase: 'result',
        challengerName: challenger.username,
        opponentName:   opponent.username,
        bet,
        winner: 'draw',
      });
      await interaction.editReply({ files: [new AttachmentBuilder(timeoutBuf, { name: 'rps.png' })], components: [], content: '⏰ ' + opponent.username + '님이 응답하지 않아 취소. 베팅금 반환.' }).catch(() => {});
    }, 60_000);
  },
};

module.exports.CHOICES   = CHOICES;
module.exports.getWinner = getWinner;
