'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');

const TYPE_LABEL = {
  general: '일반',
  timeout: '⏱️ 타임아웃',
  defense: '🛡️ 방어',
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('인벤토리')
    .setDescription('보유 아이템 목록 확인')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('확인할 유저 (미입력 시 본인)')
      .setRequired(false)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const target    = interaction.options.getUser('유저') || interaction.user;
    const items     = queries.getInventory.all(target.id);
    const now       = Math.floor(Date.now() / 1000);
    const roles     = queries.getUserActiveRoleGrants.all(target.id, now);

    if (!items.length && !roles.length) {
      return interaction.editReply(`📦 **${target.username}** 의 인벤토리가 비어있습니다.`);
    }

    const lines = items.map(item => {
      const typeLabel = TYPE_LABEL[item.item_type] || item.item_type;
      const durText   = item.item_type === 'timeout' ? ` (${item.duration_minutes}분)` : '';
      return `• **${item.name}**${durText} — ${typeLabel} | **${item.quantity}개**`;
    });

    for (const g of roles) {
      lines.push(`• <@&${g.role_id}> — 🎭 역할 | 만료 <t:${g.expires_at}:R>`);
    }

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle(`📦 ${target.username} 의 인벤토리`)
      .setDescription(lines.join('\n'))
      .setThumbnail(target.displayAvatarURL())
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
