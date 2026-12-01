'use strict';
// /음성점검 — 봇 권한/역할 위치/JTC·카테고리 상태 점검. 관리자(ManageGuild) 전용.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, EmbedBuilder } = require('discord.js');
const vdb = require('../voice/db');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('음성점검')
    .setDescription('임시 음성채널 설정/권한 상태 점검 — 관리자')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = interaction.guild;
    const me = guild.members.me;
    const lines = [];

    const need = [
      [PermissionFlagsBits.ManageChannels, '채널 관리'],
      [PermissionFlagsBits.MoveMembers,    '멤버 이동'],
      [PermissionFlagsBits.ManageRoles,    '권한 관리'],
      [PermissionFlagsBits.Connect,        '연결'],
      [PermissionFlagsBits.ViewChannel,    '채널 보기'],
    ];
    lines.push('__봇 권한__');
    for (const [flag, label] of need) {
      lines.push(`${me.permissions.has(flag) ? '✅' : '❌'} ${label}`);
    }

    const s = vdb.stmts(guild.id);
    const jtcs = s.listJtc.all();
    lines.push('', `__등록된 JTC: ${jtcs.length}개__`);
    for (const j of jtcs) {
      const ch = guild.channels.cache.get(j.jtc_channel_id);
      const catBad = j.category_id && !guild.channels.cache.get(j.category_id);
      lines.push(`${ch ? '✅' : '⚠️'} ${ch ? ch.name : '(삭제된 채널 ' + j.jtc_channel_id + ')'} — ${j.setup_type}${catBad ? ' · ⚠️카테고리 없음' : ''}`);
    }

    const temps = s.listTemp.all();
    lines.push('', `__살아있는 임시채널(DB 기준): ${temps.length}개__`);

    lines.push('', me.roles.highest.position <= 1
      ? '⚠️ 봇 역할 위치가 낮다 — 역할/권한 관리가 막힐 수 있다. 봇 역할을 위로 올려라.'
      : '✅ 봇 역할 위치 적정');

    const hasProblem = lines.some(l => l.startsWith('❌') || l.startsWith('⚠️'));
    const embed = new EmbedBuilder()
      .setTitle('🔧 음성채널 점검')
      .setDescription(lines.join('\n'))
      .setColor(hasProblem ? 0xE74C3C : 0x2FBF84);
    if (hasProblem) {
      embed.addFields({
        name: '해결',
        value: '❌/⚠️ 항목을 고쳐라.\n· 권한: 서버설정 → 역할에서 봇 역할에 부여\n· 역할 위치: 봇 역할을 관리할 역할보다 위로\n· 카테고리 없음: /음성셋업으로 다시 지정',
      });
    }
    await interaction.editReply({ embeds: [embed] });
  },
};
