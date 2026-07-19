'use strict';
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { isFrozen, unfreeze } = require('../freeze');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('소명')
    .setDescription('통묶 해제 (관리자 전용)')
    .addUserOption(o => o.setName('유저').setDescription('해제할 유저').setRequired(true)),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply(); } catch { return; }

    const target = interaction.options.getUser('유저');

    if (!isFrozen(target.id)) return interaction.editReply('⚠️ **' + target.username + '**님은 통묶 상태가 아닙니다.');

    unfreeze(target.id);

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🔓 소명')
      .setDescription('<@' + target.id + '>님의 통묶이 **즉시 해제**되었습니다.')
      .addFields(
        { name: '대상', value: '<@' + target.id + '> (' + target.username + ')', inline: true },
      )
      .setFooter({ text: '해제: ' + interaction.user.username })
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
