'use strict';

const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const progressive = require('../progressive');
const { drawProgRank } = require('../ui-canvas');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('등수')
    .setDescription('프로그레시브 잭팟 순위 · 상금 풀 · 내 예상 수령액 확인'),

  helpCategory: '게임',

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }
    const uid = interaction.user.id;
    const data = progressive.rankData(uid);

    try {
      let top = [];
      if (data.running && Array.isArray(data.top)) {
        const guild = interaction.guild;
        for (const r of data.top) {
          let name = r.did;
          if (guild) {
            try {
              const m = guild.members.cache.get(r.did) || await guild.members.fetch(r.did);
              if (m && m.displayName) name = m.displayName;
            } catch (_) { /* 이탈 등 → id 유지 */ }
          }
          top.push({ name, turnover: r.turnover, payout: r.payout, pos: r.pos, isMe: r.did === uid, titles: require('../challenge').getTitles(r.did) });
        }
      }
      const buf = await drawProgRank({
        bgId: uid, running: data.running, pool: data.pool, remainSec: data.remainSec, me: data.me, top, isOwner: uid === '1476855845454217399', isAdmin: !!(interaction.member && ['1513554970316898530','1513554970316898532','1513554970316898533','1513554970316898528'].some(r => interaction.member.roles.cache.has(r))),
      });
      return interaction.editReply({ files: [new AttachmentBuilder(buf, { name: 'rank.png' })] });
    } catch (e) {
      console.error('[등수] 캔버스 실패:', e.message);
      return interaction.editReply({ embeds: [progressive.userRankEmbed(uid)] });
    }
  },
};
