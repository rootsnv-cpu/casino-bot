'use strict';

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const security = require('../security');
const kkang = require('../kkang');

function gate(i) {
  return security.isOwnerOrCo(i.guild, i.user.id) || i.member.permissions.has('Administrator');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('깡계')
    .setDescription('신규계정(깡계) 자동강퇴')
    .addSubcommand(s => s.setName('컷').setDescription('깡계 자동강퇴 감시 켜기/끄기 (토글, 채팅 공개 공지)'))
    .addSubcommand(s => s.setName('설정').setDescription('기준 일수 설정')
      .addIntegerOption(o => o.setName('일수').setDescription('계정 생성 N일 미만이면 강퇴 (기본 7)').setRequired(true).setMinValue(1).setMaxValue(365)))
    .addSubcommand(s => s.setName('공지채널').setDescription('강퇴 공개 알림을 띄울 채널 지정')
      .addChannelOption(o => o.setName('채널').setDescription('메인채팅 등 공개 채널').addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand(s => s.setName('로그채널').setDescription('깡계 강퇴/차단 로그를 띄울 채널 지정')
      .addChannelOption(o => o.setName('채널').setDescription('운영 로그 채널').addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand(s => s.setName('상태').setDescription('현재 상태 보기')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const ephemeral = sub !== '컷'; // 컷만 전체공개
    try { await interaction.deferReply(ephemeral ? { flags: 64 } : {}); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만 사용할 수 있어요.');
    if (!gate(interaction)) return interaction.editReply('❌ 소유주·공동소유주·관리자만 사용할 수 있어요.');

    if (sub === '설정') {
      const n = interaction.options.getInteger('일수');
      security.sv('kkang_days', String(n));
      return interaction.editReply(`✅ 깡계 기준을 **계정 생성 ${n}일 미만**으로 설정했어요.`);
    }

    if (sub === '공지채널') {
      const ch = interaction.options.getChannel('채널');
      security.sv('kkang_announce_channel', ch.id);
      return interaction.editReply(`✅ 강퇴 공개 알림 채널을 <#${ch.id}> 로 지정했어요.`);
    }

    if (sub === '로그채널') {
      const ch = interaction.options.getChannel('채널');
      security.sv('kkang_log_channel', ch.id);
      return interaction.editReply(`✅ 깡계 강퇴/차단 로그 채널을 <#${ch.id}> 로 지정했어요.`);
    }

    if (sub === '상태') {
      const ann = kkang.announceChannelId();
      const logCh = kkang.logChannelId();
      const e = new EmbedBuilder().setColor(kkang.enabled() ? 0x22c55e : 0x6b7280).setTitle('🚫 깡계 컷 상태')
        .setDescription(
          `· 감시: ${kkang.enabled() ? 'ON ✅' : 'OFF ❌'}\n· 기준: 계정 생성 **${kkang.days()}일 미만**\n` +
          `· 차단 격상: 누적 입장 **${kkang.banAt()}회 이상** 시 강퇴→차단\n` +
          `· 오늘 집행: ${kkang.todayCount(interaction.guild.id)}명\n` +
          `· 공개 알림 채널: ${ann ? `<#${ann}>` : '없음 (`/깡계 공지채널`)'}\n` +
          `· 로그 채널: ${logCh ? `<#${logCh}>` : '없음 (`/깡계 로그채널`, 미지정 시 보안로그)'}\n` +
          `· 보안 로그: ${security.logChannelId() ? `<#${security.logChannelId()}>` : '없음 (`/시작하기` 권장)'}`)
        .setTimestamp();
      return interaction.editReply({ embeds: [e] });
    }

    // ── 컷 토글 (전체공개 공지) ──
    const now = !kkang.enabled();
    security.sv('kkang_enabled', now ? '1' : '0');
    const me = interaction.guild.members.me;
    const lacks = [];
    if (!me.permissions.has(PermissionFlagsBits.KickMembers)) lacks.push('멤버 추방');
    if (!me.permissions.has(PermissionFlagsBits.BanMembers)) lacks.push('멤버 차단');
    const warn = lacks.length ? `\n\n⚠️ 봇에 **${lacks.join('·')}** 권한이 없어요 — 해당 집행이 실패합니다. 권한을 부여해주세요.` : '';
    const e = new EmbedBuilder().setColor(now ? 0xb91c1c : 0x6b7280).setTitle(now ? '🚨 깡계 컷 가동' : '⏹️ 깡계 컷 중단')
      .setDescription(now
        ? `🛡️ **신규계정 감시 가동 중**\n이제부터 입장하는 유저 중 **계정 생성 ${kkang.days()}일 미만**은 자동 강퇴됩니다.\n· 강퇴 사유 개인 DM 발송\n· **누적 입장 ${kkang.banAt()}회 이상이면 차단(ban)으로 격상**\n· 환영 메시지 스킵\n· 면제: 화이트리스트·소유주·공동소유주·봇${warn}`
        : '깡계 자동강퇴 감시를 중단했어요.')
      .setFooter({ text: `집행 ${interaction.user.tag}` })
      .setTimestamp();
    return interaction.editReply({ embeds: [e] });
  },
};
