'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('역할조회')
    .setDescription('복권으로 획득한 역할 보유자 목록 (누가 · 어떤 역할 · 남은 기간)'),

  async execute(interaction) {
    const now  = Math.floor(Date.now() / 1000);
    const rows = queries.getActiveRoleGrants.all(now);
    if (!rows.length) {
      return interaction.reply({ content: '🎭 현재 복권으로 획득한 활성 역할 보유자가 없습니다.', flags: 64 }).catch(() => {});
    }
    const lines = rows.slice(0, 50).map(g => `• <@${g.discord_id}> → <@&${g.role_id}> (만료 <t:${g.expires_at}:R>)`);
    const embed = new EmbedBuilder()
      .setColor(0xa855f7)
      .setTitle(`🎭 역할 보유 현황 (${rows.length}명)`)
      .setDescription(lines.join('\n'))
      .setTimestamp();
    if (rows.length > 50) embed.setFooter({ text: `외 ${rows.length - 50}명 더 있음` });
    return interaction.reply({ embeds: [embed], flags: 64, allowedMentions: { parse: [] } }).catch(() => {});
  },
};
