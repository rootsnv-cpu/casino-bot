'use strict';

const {
  SlashCommandBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} = require('discord.js');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('공지')
    .setDescription('전체 서버에 공지를 발송합니다. (봇 소유자 전용)'),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '🔒 봇 소유자 전용 명령어입니다.', flags: 64 });
    }

    const modal = new ModalBuilder()
      .setCustomId('announce_modal')
      .setTitle('📢 공지 발송');

    const titleInput = new TextInputBuilder()
      .setCustomId('announce_title')
      .setLabel('공지 제목')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('제목을 입력하세요')
      .setRequired(true)
      .setMaxLength(100);

    const contentInput = new TextInputBuilder()
      .setCustomId('announce_content')
      .setLabel('공지 내용')
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder('공지 내용을 입력하세요')
      .setRequired(true)
      .setMaxLength(1800);

    const channelInput = new TextInputBuilder()
      .setCustomId('announce_channel')
      .setLabel('채널 ID (비우면 각 서버 공지채널 자동 탐색)')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('채널 ID 직접 입력 (선택)')
      .setRequired(false)
      .setMaxLength(25);

    modal.addComponents(
      new ActionRowBuilder().addComponents(titleInput),
      new ActionRowBuilder().addComponents(contentInput),
      new ActionRowBuilder().addComponents(channelInput),
    );

    await interaction.showModal(modal);
  },
};
