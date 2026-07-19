'use strict';

const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('관리자패널')
    .setDescription('관리자 컨트롤 패널 생성 (버튼으로 모든 관리 기능 사용)')
    .addChannelOption(o => o.setName('채널').setDescription('패널을 표시할 채널 (기본: 현재 채널)').setRequired(false)),

  async execute(interaction, poller, panel, rewardManager, adminPanel) {
    const isOwner = (interaction.user.id === '1476855845454217399' || interaction.user.id === '1513191828629884981');
    const isAdmin = interaction.member?.permissions.has('Administrator');
    if (!isOwner && !isAdmin) {
      await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
      return;
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const ch = interaction.options.getChannel('채널') || interaction.channel;
    const msg = await adminPanel.create(ch.id);
    if (!msg) return interaction.editReply('❌ 패널 생성 실패. 채널 권한을 확인하세요.');
    return interaction.editReply(`✅ 관리자 패널 생성 완료! <#${ch.id}>`);
  },
};
