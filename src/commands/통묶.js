'use strict';
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { isFrozen, freeze, unfreeze } = require('../freeze');

const OWNERS = ['1476855845454217399', '1513191828629884981'];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('통묶')
    .setDescription('유저의 포인트 적립/사용/게임 차단(통묶) 및 해제(소명) — 관리자 전용')
    .addSubcommand(s => s.setName('설정').setDescription('유저를 5분간 통묶 (적립/사용/게임 차단)')
      .addUserOption(o => o.setName('유저').setDescription('차단할 유저').setRequired(true)))
    .addSubcommand(s => s.setName('해제').setDescription('통묶 해제 (소명)')
      .addUserOption(o => o.setName('유저').setDescription('해제할 유저').setRequired(true))),

  async execute(interaction) {
    if (!OWNERS.includes(interaction.user.id)) {
      return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferReply(); } catch { return; }

    const sub    = interaction.options.getSubcommand();
    const target = interaction.options.getUser('유저');

    if (sub === '설정') {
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
    }

    // 해제 (소명)
    if (!isFrozen(target.id)) return interaction.editReply('⚠️ **' + target.username + '**님은 통묶 상태가 아닙니다.');
    unfreeze(target.id);
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🔓 소명')
      .setDescription('<@' + target.id + '>님의 통묶이 **즉시 해제**되었습니다.')
      .addFields({ name: '대상', value: '<@' + target.id + '> (' + target.username + ')', inline: true })
      .setFooter({ text: '해제: ' + interaction.user.username })
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  },
};
