'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const security = require('../security');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('시작하기')
    .setDescription('보안 시스템 초기 설정 마법사 (소유주/공동소유주 전용)'),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만 사용할 수 있어요.');
    if (!security.isOwnerOrCo(interaction.guild, interaction.user.id) && !interaction.member.permissions.has('Administrator'))
      return interaction.editReply('❌ 서버 소유주·공동소유주만 사용할 수 있어요.');

    const me = interaction.guild.members.me;
    const topPos = interaction.guild.roles.highest.position;
    const botPos = me.roles.highest.position;
    const lowWarn = botPos < topPos - 2
      ? `\n\n⚠️ 봇 역할이 역할 리스트에서 낮은 편이에요(봇 ${botPos} / 최상위 ${topPos}). 격리·처벌이 상위 유저에겐 안 먹힐 수 있으니 **봇 역할을 가능한 위로** 올려주세요.`
      : '';

    const embed = new EmbedBuilder().setColor(0x2fbf84).setTitle('🛡️ 보안 시스템 초기 설정')
      .setDescription(
        '아래 버튼을 누르면 설정을 진행해요:\n' +
        '• `🔒 격리` 역할 + `격리방` 채널 생성, 전 채널 격리 차단 적용\n' +
        '• `솔이-보안로그` 채널 생성(운영진 전용)\n' +
        '• 테러방지 기본 **ON** / 자동검열 기본 **OFF** (`/설정`으로 조절)\n' +
        '• 필요 권한: 관리자(역할/채널 관리 포함)' + lowWarn)
      .setTimestamp();
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('sec_setup_go').setLabel('설정 진행').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('sec_setup_cancel').setLabel('취소').setStyle(ButtonStyle.Secondary),
    );
    const msg = await interaction.editReply({ embeds: [embed], components: [row] });

    let click;
    try {
      click = await msg.awaitMessageComponent({ filter: i => i.user.id === interaction.user.id, time: 60000 });
    } catch { return interaction.editReply({ content: '⌛ 시간 초과로 취소됐어요.', embeds: [], components: [] }); }

    if (click.customId === 'sec_setup_cancel') return click.update({ content: '취소했어요.', embeds: [], components: [] });
    await click.update({ content: '⏳ 설정 진행 중... (채널 수에 따라 몇 초 걸려요)', embeds: [], components: [] });

    try {
      const r = await security.setup(interaction.guild);
      const done = new EmbedBuilder().setColor(0x2fbf84).setTitle('✅ 초기 설정 완료')
        .setDescription(
          `· 격리 역할: <@&${r.role.id}>\n· 격리방: <#${r.quarantineChannel.id}>\n· 보안 로그: <#${r.logChannel.id}>\n` +
          `· 채널 차단 적용 ${r.blocked}개${r.failed ? ` (실패 ${r.failed}개 — 봇 권한/위계 확인)` : ''}\n\n` +
          '다음 단계:\n• `/공동소유주 추가` 로 신뢰 운영진 등록\n• `/설정 자동검열` 로 필요한 검열 켜기\n• `/화이트리스트 추가` 로 홍보채널·유사관리자 예외 등록')
        .setTimestamp();
      return interaction.editReply({ content: '', embeds: [done] });
    } catch (e) {
      return interaction.editReply({ content: '❌ 설정 실패: ' + (e.message || e.code) + '\n봇에 관리자 권한이 있는지, 봇 역할이 충분히 위인지 확인해주세요.', embeds: [] });
    }
  },
};
