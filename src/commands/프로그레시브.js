'use strict';

const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits,
} = require('discord.js');
const progressive = require('../progressive');

const OWNER_ID = '1476855845454217399';

function buildRows() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('prog_cfg_basic').setLabel('기본설정').setEmoji('⚙️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('prog_cfg_rates').setLabel('적립률(테이블)').setEmoji('📊').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('prog_cfg_rates2').setLabel('적립률(미니게임)').setEmoji('🎲').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('prog_cfg_dist').setLabel('등수 분배').setEmoji('🏆').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('prog_adjust').setLabel('상금 조정').setEmoji('⚖️').setStyle(ButtonStyle.Secondary),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('prog_start').setLabel('시작').setEmoji('▶️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('prog_end').setLabel('종료/정산').setEmoji('⏹️').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('prog_refresh').setLabel('새로고침').setEmoji('🔄').setStyle(ButtonStyle.Primary),
    ),
  ];
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('프로그레시브')
    .setDescription('프로그레시브 잭팟 관리 (관리자 전용)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  // 외부(관리자패널 ap_prog 버튼)에서도 동일 GUI를 띄울 수 있게 export
  buildRows,

  async execute(interaction) {
    const isAdmin = interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
    if (!isAdmin && (interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    }
    return interaction.reply({
      embeds: [progressive.statusEmbed()],
      components: buildRows(),
      flags: 64,
    }).catch(() => {});
  },
};
