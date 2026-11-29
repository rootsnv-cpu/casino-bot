'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const security = require('../security');

function gate(interaction) {
  return security.isOwnerOrCo(interaction.guild, interaction.user.id) || interaction.member.permissions.has('Administrator');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('화이트리스트')
    .setDescription('자동검열·테러방지 예외 대상 관리 (소유주/공동소유주)')
    .addSubcommand(s => s.setName('추가').setDescription('예외 추가')
      .addMentionableOption(o => o.setName('멤버_또는_역할').setDescription('예외로 둘 멤버 또는 역할').setRequired(false))
      .addChannelOption(o => o.setName('채널_또는_카테고리').setDescription('자동검열 예외 채널/카테고리').setRequired(false)))
    .addSubcommand(s => s.setName('제거').setDescription('예외 제거')
      .addMentionableOption(o => o.setName('멤버_또는_역할').setDescription('대상').setRequired(false))
      .addChannelOption(o => o.setName('채널_또는_카테고리').setDescription('대상').setRequired(false)))
    .addSubcommand(s => s.setName('목록').setDescription('화이트리스트 목록')),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만.');
    if (!gate(interaction)) return interaction.editReply('❌ 소유주·공동소유주만.');
    const sub = interaction.options.getSubcommand();

    if (sub === '목록') {
      const rows = security.listWhitelist();
      if (!rows.length) return interaction.editReply('화이트리스트가 비어있어요.');
      const fmt = r => {
        if (r.type === 'member') return `👤 <@${r.target_id}>`;
        if (r.type === 'role') return `🎭 <@&${r.target_id}>`;
        if (r.type === 'category') return `📁 <#${r.target_id}>`;
        return `#️⃣ <#${r.target_id}>`;
      };
      const e = new EmbedBuilder().setColor(0x2fbf84).setTitle(`✅ 화이트리스트 (${rows.length})`)
        .setDescription(rows.map(fmt).join('\n').slice(0, 4000));
      return interaction.editReply({ embeds: [e] });
    }

    const men = interaction.options.getMentionable('멤버_또는_역할');
    const ch = interaction.options.getChannel('채널_또는_카테고리');
    if (!men && !ch) return interaction.editReply('❌ 멤버/역할 또는 채널/카테고리 중 하나는 지정해줘.');

    const acts = [];
    const apply = (id, type) => {
      if (sub === '추가') { security.addWhitelist(id, type, interaction.user.id); acts.push(`추가: ${type}`); }
      else { security.removeWhitelist(id, type); acts.push(`제거: ${type}`); }
    };
    if (men) {
      // 역할이면 .members 존재 / 유저면 .user 또는 id
      const isRole = men.constructor && men.constructor.name && men.constructor.name.includes('Role');
      apply(men.id, isRole ? 'role' : 'member');
    }
    if (ch) {
      const isCat = ch.type === 4; // GuildCategory
      apply(ch.id, isCat ? 'category' : 'channel');
    }
    return interaction.editReply(`✅ 완료 (${acts.join(', ')})`);
  },
};
