'use strict';
// /음성기능 — 기능별 on/off. 관리자(ManageGuild) 전용.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, EmbedBuilder } = require('discord.js');
const vdb    = require('../voice/db');
const common = require('../voice/common');

const EPHE = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('음성기능')
    .setDescription('임시 음성채널 기능 켜기/끄기 — 관리자')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('설정').setDescription('기능 하나 켜기/끄기')
      .addStringOption(o => o.setName('기능').setDescription('대상 기능').setRequired(true)
        .addChoices(...common.FEATURES.map(f => ({ name: f, value: f }))))
      .addBooleanOption(o => o.setName('켜기').setDescription('켜기=true, 끄기=false').setRequired(true)))
    .addSubcommand(s => s.setName('목록').setDescription('전체 기능 on/off 상태 보기')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const gid = interaction.guild.id;

    if (sub === '설정') {
      const feat = interaction.options.getString('기능');
      const on = interaction.options.getBoolean('켜기');
      vdb.setSetting(gid, 'voice_feat_' + feat, on ? '1' : '0');
      return interaction.reply({ content: `기능 \`${feat}\` ${on ? '켰다 ✅' : '껐다 ⛔'}.`, ...EPHE });
    }

    // 목록
    const lines = common.FEATURES.map(f => `${common.featureEnabled(gid, f) ? '✅' : '⛔'} ${f}`);
    const embed = new EmbedBuilder().setTitle('🎛️ 음성 기능 상태').setColor(0x2FBF84)
      .setDescription(lines.join('\n'));
    return interaction.reply({ embeds: [embed], ...EPHE });
  },
};
