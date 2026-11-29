'use strict';
// 크레이지타임 버튼(프리셋/베팅/보너스/내역/공정성) — index.js에서 추출
const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const { db, queries } = require('../database');

module.exports.handle = async (interaction, ctx) => {
  const customId = interaction.customId;
  const { crazyPoller } = ctx;
      if (customId.startsWith('ctpre_')) {
        const [ctpact, ctpgame] = customId.split('|');
        const ctppreset = ctpact.replace('ctpre_', '');
        const ctpst = crazyPoller.getGameState(ctpgame);
        if (!ctpst || !ctpst.bettingOpen) { await interaction.reply({ content: '❌ 베팅이 마감되었습니다.', flags: 64 }).catch(() => {}); return; }
        const ctpuser = queries.getUser.get(interaction.user.id);
        if (!ctpuser) { await interaction.reply({ content: '❌ 계정이 없습니다.', flags: 64 }).catch(() => {}); return; }
        const ctplabel = ctppreset === 'bonus' ? '🎁 보너스 4칸' : ctppreset === 'num' ? '🔢 숫자 4칸' : '💎 5·10·보너스 6칸';
        const ctpmodal = new ModalBuilder().setCustomId('ctpremodal|' + ctppreset + '|' + ctpgame).setTitle('올인 베팅 · ' + ctplabel).addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('칸당 베팅 금액 · 잔액 ' + ctpuser.balance.toLocaleString()).setStyle(TextInputStyle.Short).setPlaceholder('각 칸에 이 금액씩 베팅됩니다').setRequired(true)));
        await interaction.showModal(ctpmodal).catch(() => {});
        return;
      }
      if (customId.startsWith('ctbet_')) {
        const [ctact, ctgame] = customId.split('|');
        const ctspot = ctact.replace('ctbet_', '');
        const ctstate = crazyPoller.getGameState(ctgame);
        if (!ctstate || !ctstate.bettingOpen) { await interaction.reply({ content: '❌ 베팅이 마감되었습니다.', flags: 64 }).catch(() => {}); return; }
        const ctuser = queries.getUser.get(interaction.user.id);
        if (!ctuser) { await interaction.reply({ content: '❌ 계정이 없습니다.', flags: 64 }).catch(() => {}); return; }
        const ctg = queries.getPragGame.get(ctgame);
        const ctmodal = new ModalBuilder().setCustomId(`ctmodal|${ctspot}|${ctgame}`).setTitle('🎡 크레이지타임 베팅').addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('베팅 금액 · 잔액 ' + ctuser.balance.toLocaleString()).setStyle(TextInputStyle.Short).setPlaceholder((ctg ? ctg.min_bet : 10) + ' ~ ' + (ctg ? ctg.max_bet : 5000000)).setRequired(true)));
        await interaction.showModal(ctmodal).catch(() => {});
        return;
      }
      if (customId.startsWith('ctbonus_')) {
        const [ctbact, ctbrid] = customId.split('|');
        const ctbpp = ctbact.split('_');
        const ctbseg = ctbpp[1], ctbchoice = ctbpp.slice(2).join('_');
        const ctbok = crazyPoller.setBonusChoice(interaction.guildId, interaction.user.id, ctbrid, ctbseg, ctbchoice);
        await interaction.reply({ content: ctbok ? '✅ 선택 완료!' : '❌ 선택 실패 (베팅 없음/마감)', flags: 64 }).catch(() => {});
        return;
      }
      if (customId === 'ctinfo') {
        const ctig = 'crazy-time-1';
        const ctist = crazyPoller.getGameState(ctig);
        const ctirid = ctist ? ctist.currentRound : null;
        const ctidid = interaction.user.id;
        const cticur = ctirid ? db.prepare(`SELECT bet_type, amount, bonus_choice FROM prag_bets WHERE game_id = ? AND round_id = ? AND discord_id = ? AND result = 'pending'`).all(ctig, ctirid, ctidid) : [];
        const ctirec = db.prepare(`SELECT bet_type, amount, result, payout FROM prag_bets WHERE game_id = ? AND discord_id = ? AND result != 'pending' ORDER BY id DESC LIMIT 6`).all(ctig, ctidid);
        let ctimsg = '🎡 **내 크레이지타임 베팅**';
        if (cticur.length) ctimsg += '\n\n**⏳ 이번 라운드 (진행 중)**\n' + cticur.map(b => '· ' + b.bet_type + ' ' + b.amount.toLocaleString() + 'P' + (b.bonus_choice ? ' (보너스: ' + b.bonus_choice + ')' : '')).join('\n');
        else ctimsg += '\n\n이번 라운드 베팅 없음 — 휠 아래 버튼으로 베팅하세요!';
        if (ctirec.length) ctimsg += '\n\n**📊 최근 결과**\n' + ctirec.map(b => '· ' + b.bet_type + ' ' + b.amount.toLocaleString() + 'P → ' + (b.result === 'win' ? '✅ +' + (b.payout || 0).toLocaleString() + 'P' : '❌ 꽝')).join('\n');
        await interaction.reply({ content: ctimsg, flags: 64 }).catch(() => {});
        return;
      }
      if (customId === 'ctfair') {
        await interaction.reply({ content: '🔒 크레이지타임은 라운드마다 서버시드 해시를 공개합니다 (Provably Fair). 라운드 종료 시 시드 공개로 검증돼요.', flags: 64 }).catch(() => {});
        return;
      }
};
