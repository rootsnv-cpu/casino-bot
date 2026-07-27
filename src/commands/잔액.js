'use strict';

const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { queries } = require('../database');
const { BANK_BOT_ID } = require('../bank');
const { drawBalanceCard } = require('../ui-canvas');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('잔액')
    .setDescription('포인트 잔액 확인')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('확인할 유저 (미입력 시 본인)')
      .setRequired(false)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const target = interaction.options.getUser('유저') || interaction.user;
    const member = interaction.options.getMember('유저') || interaction.member;
    const user   = queries.getUser.get(target.id);
    let nick     = (member && member.displayName) || target.username;
    if (target.id === BANK_BOT_ID) nick = '운영기금';
    if (!user) return interaction.editReply(`❌ **${nick}** 계정이 없습니다.`);

    const top10 = queries.getBalanceRank.all();
    const rank  = top10.findIndex(u => u.discord_id === target.id) + 1;
    const avatarUrl = (member && member.displayAvatarURL)
      ? member.displayAvatarURL({ extension: 'png', size: 128 })
      : target.displayAvatarURL({ extension: 'png', size: 128 });

    // 적립 부스트 (24h 시간제 /부스트 × 상시 역할 부스트, 곱연산)
    const nowSec = Math.floor(Date.now() / 1000);
    const BOOST_ROLE_ID = '1527118770722570360';
    const roleActive = !!(member && member.roles && member.roles.cache.has(BOOST_ROLE_ID));
    let roleMult = 1;
    if (roleActive) {
      const rs = queries.getSetting.get('boost_multiplier');
      roleMult = (rs && parseFloat(rs.value)) || 3;
    }
    const boostRow = queries.getBoost.get(target.id);
    let timeMult = 1, remainSec = 0;
    if (boostRow && boostRow.expires_at > nowSec) {
      timeMult = parseFloat(boostRow.multiplier) || 3;
      remainSec = boostRow.expires_at - nowSec;
    }
    const totalMult = roleMult * timeMult;
    const fmtM = (m) => Number.isInteger(m) ? String(m) : m.toFixed(1);
    let boost = null;
    if (totalMult > 1) boost = { multLabel: fmtM(totalMult), remainSec, roleActive, timeActive: remainSec > 0 };

    try {
      const buf = await drawBalanceCard({ discord_id: target.id, titles: require('../challenge').getTitles(target.id), username: nick, avatarUrl, balance: user.balance, rank, boost, isOwner: target.id === '1476855845454217399', isAdmin: !!(member && ['1513554970316898530','1513554970316898532','1513554970316898533','1513554970316898528'].some(r => member.roles.cache.has(r))) });
      return interaction.editReply({ files: [new AttachmentBuilder(buf, { name: 'balance.png' })] });
    } catch (e) {
      console.error('[잔액] 캔버스 실패:', e.message);
      const rankText = rank > 0 ? `${rank}위` : 'TOP 10 밖';
      return interaction.editReply(`💰 **${nick}** 잔액: **${user.balance.toLocaleString()} P** · 랭킹 ${rankText}`);
    }
  },
};
