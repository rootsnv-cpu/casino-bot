'use strict';
// 바카라 배팅 버튼→모달 — index.js에서 추출
const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const { queries } = require('../database');
const { BET_TYPE_KO } = require('../panel');
module.exports.handle = async (interaction, ctx) => {
  const customId = interaction.customId;
  const { poller } = ctx;
        const [action, gameId] = customId.split('|');
        if (!gameId || gameId === 'idle') return;
        const betType = action.replace('bet_', '');
        const state   = poller.getGameState(gameId);
        if (!state || !state.bettingOpen) { await interaction.reply({ content: '❌ 배팅이 마감되었습니다.', flags: 64 }).catch(() => {}); return; }
        const user = queries.getUser.get(interaction.user.id);
        if (!user) { await interaction.reply({ content: '❌ 계정이 없습니다. `/register`로 먼저 가입하세요.', flags: 64 }).catch(() => {}); return; }
        const game   = queries.getPragGame.get(gameId);
        const minBet = game ? game.min_bet : 500;
        const maxBet = game ? game.max_bet : 5000000;
        const isMain = (betType === 'player' || betType === 'banker' || betType === 'tie');
        const modal = new ModalBuilder()
          .setCustomId(`modal|${betType}|${gameId}`)
          .setTitle(`${BET_TYPE_KO[betType] || betType} 배팅`)
          .addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('amount')
              .setLabel(isMain ? `쏠 금액(⚡수수료 포함) · 잔액 ${user.balance.toLocaleString()}` : `배팅 금액 (P) · 잔액 ${user.balance.toLocaleString()}`)
              .setStyle(TextInputStyle.Short)
              .setPlaceholder(isMain ? `입력액의 2/3가 배팅 (예:750→배팅500) · 잔액껏 쏴도 OK` : `${minBet.toLocaleString()} ~ ${maxBet.toLocaleString()}`)
              .setRequired(true),
          ));
        await interaction.showModal(modal).catch(() => {});
        return;
};
