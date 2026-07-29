'use strict';

const {
  SlashCommandBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const { db, queries } = require('../database');
const { drawRpsCanvas } = require('../rps-canvas');

const CHOICES = { scissors: '✂️ 가위', rock: '🪨 바위', paper: '📄 보' };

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
    .setName('가위바위보')
    .setDescription('다른 유저 또는 봇과 1:1 베팅 가위바위보')
    .addUserOption(o => o.setName('상대').setDescription('도전할 유저 (봇 선택 시 봇 대전)').setRequired(true))
    .addIntegerOption(o => o.setName('금액').setDescription('베팅 금액 (P)').setRequired(true).setMinValue(10)),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const challenger = interaction.user;
    if (require('../freeze').isFrozen(challenger.id)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });
    const opponent   = interaction.options.getUser('상대');
    const bet        = interaction.options.getInteger('금액');

    if (opponent.id === challenger.id) return interaction.editReply('❌ 자기 자신에게 도전할 수 없습니다.');
    if (opponent.bot && opponent.id !== interaction.client.user.id) return interaction.editReply('❌ 봇에게는 도전할 수 없습니다.');

    const cUser = queries.getUser.get(challenger.id);
    if (!cUser) return interaction.editReply('❌ 계정이 없습니다. `/register`로 가입하세요.');
    if (cUser.balance < bet) return interaction.editReply('❌ 잔액 부족. 현재: ' + cUser.balance.toLocaleString() + 'P');

    // ── 봇 대전 ──────────────────────────────────────────
    if (opponent.id === interaction.client.user.id) {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(bet, challenger.id, bet);

      const info   = queries.createRPSGame.run(challenger.id, opponent.id, interaction.channelId, bet);
      const gameId = info.lastInsertRowid;

      const choiceRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('rps_choose|' + gameId + '|scissors').setLabel('✂️ 가위').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('rps_choose|' + gameId + '|rock').setLabel('🪨 바위').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('rps_choose|' + gameId + '|paper').setLabel('📄 보').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('fair_what').setLabel('🔒 이건 뭔가요?').setStyle(ButtonStyle.Secondary),
      );
      const playBuf = new AttachmentBuilder(
        drawRpsCanvas({ bgId: require('../owner-bg').pickBg(challenger.id, opponent.id), phase: 'playing', challengerName: challenger.username, opponentName: opponent.username, bet }),
        { name: 'rps.png' }
      );
      const msg = await interaction.editReply({ content: '🤖 카지노 봇에게 도전! 선택하세요 (60초)', files: [playBuf], components: [choiceRow] });
      queries.updateRPSGame.run(null, null, 'playing', null, msg.id, gameId);

      // 60초 타임아웃
      setTimeout(async () => {
        const game = queries.getRPSGame.get(gameId);
        if (!game || game.status !== 'playing') return;
        queries.updateRPSGame.run(null, null, 'cancelled', null, game.message_id, gameId);
        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(bet, challenger.id);
        const timeoutBuf = drawRpsCanvas({ bgId: require('../owner-bg').pickBg(challenger.id, opponent.id), phase: 'result', challengerName: challenger.username, opponentName: opponent.username, bet, winner: 'draw' });
        await interaction.editReply({ content: '⏰ 시간 초과. 베팅금 반환.', files: [new AttachmentBuilder(timeoutBuf, { name: 'rps.png' })], components: [] }).catch(() => {});
      }, 60_000);
      return;
    }

    // ── 유저 대전 ────────────────────────────────────────
    const oUser = queries.getUser.get(opponent.id);
    if (!oUser) return interaction.editReply('❌ ' + opponent.username + '님은 계정이 없습니다.');
    if (oUser.balance < bet) return interaction.editReply('❌ ' + opponent.username + '님의 잔액이 부족합니다.');

    // 베팅 임시 차감 (도전자)
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(bet, challenger.id, bet);

    const info   = queries.createRPSGame.run(challenger.id, opponent.id, interaction.channelId, bet);
    const gameId = info.lastInsertRowid;

    const inviteContent = '<@' + opponent.id + '> 님, 도전장이 도착했습니다!';
    const makeInviteBuf = (remainSec) => new AttachmentBuilder(
      drawRpsCanvas({ bgId: require('../owner-bg').pickBg(challenger.id, opponent.id), phase: 'invite', challengerName: challenger.username, opponentName: opponent.username, bet, timerRemain: remainSec }),
      { name: 'rps.png' }
    );

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('rps_accept|' + gameId).setLabel('✅ 수락').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('rps_reject|' + gameId).setLabel('❌ 거절').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('rps_cancel|' + gameId).setLabel('🚫 취소').setStyle(ButtonStyle.Secondary),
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
      const timeoutBuf = drawRpsCanvas({ bgId: require('../owner-bg').pickBg(challenger.id, opponent.id),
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
