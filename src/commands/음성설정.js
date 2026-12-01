'use strict';
// /음성설정 — 임시 음성채널 서버 설정. 관리자(ManageGuild) 전용.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, ChannelType,
        ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const vdb = require('../voice/db');

const EPHE = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('음성설정')
    .setDescription('임시 음성채널 서버 설정 — 관리자')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('비트레이트').setDescription('임시채널 기본 비트레이트(kbps)')
      .addIntegerOption(o => o.setName('kbps').setDescription('8~384').setRequired(true).setMinValue(8).setMaxValue(384)))
    .addSubcommand(s => s.setName('채널').setDescription('로그/구인 채널 지정')
      .addStringOption(o => o.setName('종류').setDescription('로그 또는 구인').setRequired(true)
        .addChoices({ name: '로그', value: 'log' }, { name: '구인', value: 'lfm' }))
      .addChannelOption(o => o.setName('채널').setDescription('지정할 채널').setRequired(true)))
    .addSubcommand(s => s.setName('역할').setDescription('스태프/멤버/텍스트/입장 역할 지정')
      .addStringOption(o => o.setName('종류').setDescription('역할 용도').setRequired(true)
        .addChoices(
          { name: '스태프(잠긴방 입장+관리)', value: 'staff' },
          { name: '멤버(기본 접근)', value: 'member' },
          { name: '텍스트(임시 텍스트채널 접근)', value: 'text' },
          { name: '입장(JTC 사용 가능)', value: 'join' },
        ))
      .addRoleOption(o => o.setName('역할').setDescription('지정할 역할').setRequired(true)))
    .addSubcommand(s => s.setName('텍스트').setDescription('임시 텍스트채널 첫 안내문 설정 (모달)')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const gid = interaction.guild.id;

    if (sub === '비트레이트') {
      const kbps = interaction.options.getInteger('kbps');
      vdb.setSetting(gid, 'voice_default_bitrate', kbps * 1000);
      const tier = interaction.guild.premiumTier || 0;
      const max = require('../voice/config').BITRATE_TIERS[tier] / 1000;
      return interaction.reply({ content: `기본 비트레이트 ${kbps}kbps로 설정했다.${kbps > max ? ` (부스트 ${tier}레벨 한도 ${max}kbps라 실제론 그걸로 맞춰진다)` : ''}`, ...EPHE });
    }

    if (sub === '채널') {
      const kind = interaction.options.getString('종류');
      const ch = interaction.options.getChannel('채널');
      vdb.setSetting(gid, kind === 'log' ? 'voice_log_channel' : 'voice_lfm_channel', ch.id);
      return interaction.reply({ content: `${kind === 'log' ? '로그' : '구인'} 채널 → <#${ch.id}> 지정했다.`, ...EPHE });
    }

    if (sub === '역할') {
      const kind = interaction.options.getString('종류');
      const role = interaction.options.getRole('역할');
      const key = { staff: 'voice_role_staff', member: 'voice_role_member', text: 'voice_role_text', join: 'voice_role_join' }[kind];
      vdb.setSetting(gid, key, role.id);
      return interaction.reply({ content: `${kind} 역할 → <@&${role.id}> 지정했다.`, ...EPHE });
    }

    if (sub === '텍스트') {
      const cur = vdb.getSetting(gid, 'voice_text_template', '');
      const modal = new ModalBuilder().setCustomId('vc_cfgtext_modal').setTitle('임시 텍스트채널 안내문');
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('tpl').setLabel('첫 메시지로 보낼 안내문')
          .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)
          .setValue(cur || '여긴 이 음성채널 사람만 보이는 임시 채팅방이다. 나가면 안 보인다.'),
      ));
      return interaction.showModal(modal);
    }
  },
};
