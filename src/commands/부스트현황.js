'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');

const OWNER_ID = '1476855845454217399';
function isAdmin(i) { return i.user.id === OWNER_ID || i.member?.permissions.has('Administrator'); }

module.exports = {
  data: new SlashCommandBuilder()
    .setName('부스트현황')
    .setDescription('현재 적립률 부스트가 켜진 유저 목록 (관리자 전용)'),

  async execute(interaction) {
    if (!isAdmin(interaction)) {
      return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    }
    const now  = Math.floor(Date.now() / 1000);
    const rows = db.prepare('SELECT * FROM boosts WHERE expires_at > ? ORDER BY expires_at').all(now);
    if (!rows.length) {
      return interaction.reply({ content: '⚡ 현재 활성 부스트가 없습니다.', flags: 64 }).catch(() => {});
    }
    const lines = rows.map(b => {
      const u = queries.getUser.get(b.discord_id);
      const name = u?.username || b.discord_id;
      const remain = b.expires_at - now;
      const h = Math.floor(remain / 3600), m = Math.floor((remain % 3600) / 60);
      return `• <@${b.discord_id}> \`${name}\` — **${b.multiplier}배** · ${h}시간 ${m}분 남음 (<t:${b.expires_at}:R>)`;
    });
    const embed = new EmbedBuilder()
      .setColor(0xa855f7)
      .setTitle(`⚡ 활성 부스트 현황 (${rows.length}명)`)
      .setDescription(lines.join('\n'))
      .setFooter({ text: '무효화: /부스트비활 @유저' })
      .setTimestamp();
    return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
  },
};
