'use strict';
// /음성패널 — 컨트롤 패널 메시지 생성. 관리자(ManageGuild) 전용.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, ChannelType } = require('discord.js');
const panel = require('../voice/panel');

const EPHE = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('음성패널')
    .setDescription('임시 음성채널 컨트롤 패널 설치 — 관리자')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addChannelOption(o => o.setName('채널').setDescription('패널을 보낼 채널 (없으면 현재 채널)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildVoice).setRequired(false)),

  async execute(interaction) {
    const target = interaction.options.getChannel('채널') || interaction.channel;
    try {
      await target.send(panel.build());
      await interaction.reply({ content: `패널 설치했다 → <#${target.id}>`, ...EPHE });
    } catch (e) {
      await interaction.reply({ content: `패널을 못 보냈다. 그 채널에 봇 전송 권한이 있는지 확인해라.\n\`${e.message}\``, ...EPHE });
    }
  },
};
