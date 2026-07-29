'use strict';

const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { queries } = require('../database');
const { BANK_BOT_ID } = require('../bank');
const { drawLeaderboard } = require('../ui-canvas');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('리더보드')
    .setDescription('포인트 TOP 10 리더보드'),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const top10 = queries.getBalanceRank.all();
    if (!top10.length) return interaction.editReply('📭 등록된 유저가 없습니다.');

    // 서버 닉네임 해석 (봇=운영기금 고정, 없으면 계정 유저네임 폴백)
    const guild = interaction.guild;
    const entries = [];
    for (const u of top10) {
      let name = u.username;
      if (u.discord_id === BANK_BOT_ID) {
        name = '운영기금';
      } else if (guild) {
        try {
          const m = guild.members.cache.get(u.discord_id) || await guild.members.fetch(u.discord_id);
          if (m && m.displayName) name = m.displayName;
        } catch (_) { /* 서버 이탈 등 → username 유지 */ }
      }
      entries.push({ username: name, balance: u.balance, titles: require('../challenge').getTitles(u.discord_id) });
    }

    try {
      const buf = await drawLeaderboard({ entries, bgId: interaction.user.id, isOwner: interaction.user.id === '1476855845454217399', isAdmin: !!(interaction.member && ['1513554970316898530','1513554970316898532','1513554970316898533','1513554970316898528'].some(r => interaction.member.roles.cache.has(r))) });
      return interaction.editReply({ files: [new AttachmentBuilder(buf, { name: 'leaderboard.png' })] });
    } catch (e) {
      console.error('[리더보드] 캔버스 실패:', e.message);
      const MEDALS = ['🥇', '🥈', '🥉'];
      const lines  = entries.map((u, i) => `${MEDALS[i] || `${i + 1}.`} ${u.username} — ${u.balance.toLocaleString()} P`);
      return interaction.editReply(lines.join('\n'));
    }
  },
};
