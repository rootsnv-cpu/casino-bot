'use strict';
// /음성초기화 — 설정 항목별 초기화. 관리자(ManageGuild) 전용.
// JTC 셋업·임시채널은 건드리지 않는다(설정값만 초기화).
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const vdb = require('../voice/db');

const EPHE = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('음성초기화')
    .setDescription('임시 음성채널 설정 초기화 — 관리자')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addStringOption(o => o.setName('항목').setDescription('초기화할 항목').setRequired(true)
      .addChoices(
        { name: '비트레이트', value: 'bitrate' },
        { name: '채널(로그/구인)', value: 'channel' },
        { name: '역할', value: 'role' },
        { name: '텍스트 안내문', value: 'text' },
        { name: '기능설정', value: 'feature' },
        { name: '전체', value: 'all' },
      )),

  async execute(interaction) {
    const gid = interaction.guild.id;
    const item = interaction.options.getString('항목');
    const s = vdb.stmts(gid);

    const del = (...keys) => keys.forEach(k => s.delSetting.run(k));

    switch (item) {
      case 'bitrate': del('voice_default_bitrate'); break;
      case 'channel': del('voice_log_channel', 'voice_lfm_channel'); break;
      case 'role':    del('voice_role_staff', 'voice_role_member', 'voice_role_text', 'voice_role_join'); break;
      case 'text':    del('voice_text_template'); break;
      case 'feature': s.delSettingsLike.run('voice_feat_%'); break;
      case 'all':
        s.delSettingsLike.run('voice_%');
        break;
    }
    const label = { bitrate: '비트레이트', channel: '채널', role: '역할', text: '텍스트 안내문', feature: '기능설정', all: '전체 설정' }[item];
    return interaction.reply({ content: `${label} 초기화했다. (JTC 셋업·임시채널은 그대로)`, ...EPHE });
  },
};
