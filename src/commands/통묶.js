'use strict';
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { isFrozen, freeze } = require('../freeze');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('통묶')
    .setDescription('유저의 포인트 적립/사용/게임을 5분간 차단 (관리자 전용)')
    .addUserOption(o => o.setName('유저').setDescription('차단할 유저').setRequired(true)),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply(); } catch { return; }

    const target = interaction.options.getUser('유저');
    if (target.bot) return interaction.editReply('❌ 봇에게는 사용할 수 없습니다.');
    if (target.id === interaction.user.id) return interaction.editReply('❌ 본인에게는 사용할 수 없습니다.');

    if (isFrozen(target.id)) return interaction.editReply('⚠️ **' + target.username + '**님은 이미 통묶 상태입니다.');

    const expiresAt = freeze(target.id, interaction.user.id, 300);

    const embed = new EmbedBuilder()
      .setColor(0xef4444)
      .setTitle('🔒 통묶')
      .setDescription('<@' + target.id + '>님의 포인트 적립/사용/게임이 **5분간 차단**됩니다.')
      .addFields(
        { name: '대상', value: '<@' + target.id + '> (' + target.username + ')', inline: true },
        { name: '해제 시각', value: '<t:' + expiresAt + ':R>', inline: true },
      )
      .setFooter({ text: '집행: ' + interaction.user.username })
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
