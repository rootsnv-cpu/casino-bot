'use strict';

const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { queries } = require('../database');
const { gatherProfile } = require('../profile-data');
const { drawProfile } = require('../profile-canvas');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('내정보')
    .setDescription('종합 프로필 — 잔액·랭킹·레벨·칭호·부스트·대출·출석·인벤토리·전적')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('확인할 유저 (미입력 시 본인)')
      .setRequired(false)),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const target = interaction.options.getUser('유저') || interaction.user;
    const member = interaction.options.getMember('유저') || interaction.member;
    const nick   = (member && member.displayName) || target.username;

    const data = gatherProfile(interaction, target, member);
    if (!data) return interaction.editReply(`❌ **${nick}** 계정이 없습니다.`);

    try {
      const buf = await drawProfile(data);
      return interaction.editReply({ files: [new AttachmentBuilder(buf, { name: 'profile.png' })] });
    } catch (e) {
      console.error('[내정보] 캔버스 실패:', e.message);
      const lvlTxt = data.level ? ` · Lv.${data.level.level}` : '';
      const rankTxt = data.rank > 0 ? `${data.rank}위` : '권외';
      return interaction.editReply(
        `👤 **${nick}**\n💰 ${data.balance.toLocaleString()} P · 랭킹 ${rankTxt}${lvlTxt}\n📦 아이템 ${data.items.length}종 · 역할 ${data.roles.length}개`,
      );
    }
  },
};
