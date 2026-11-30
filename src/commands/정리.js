'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { scanLeftMembers } = require('../cleanup');

const OWNER_ID = '1476855845454217399';
const CO_OWNER = '1513191828629884981';

function canManage(i) {
  if (i.user.id === OWNER_ID || i.user.id === CO_OWNER) return true;
  return !!(i.memberPermissions && i.memberPermissions.has(PermissionFlagsBits.Administrator));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('정리')
    .setDescription('채널에서 서버를 나간 사람의 메시지를 정리합니다 (관리진 전용)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption(o => o.setName('채널').setDescription('정리할 채널 (비우면 현재 채널)'))
    .addBooleanOption(o => o.setName('실행').setDescription('true=실제 삭제 / 비우면 미리보기(삭제 안 함)')),

  async execute(interaction) {
    if (!canManage(interaction)) {
      return interaction.reply({ content: '🔒 서버 관리진 전용입니다.', flags: 64 }).catch(() => {});
    }
    const channel = interaction.options.getChannel('채널') || interaction.channel;
    const run = interaction.options.getBoolean('실행') || false;
    if (!channel || !channel.messages) {
      return interaction.reply({ content: '❌ 메시지가 있는 텍스트 채널을 지정해줘.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const onProgress = run
      ? (done, total) => interaction.editReply(`🧹 정리 중… ${done}/${total}`).catch(() => {})
      : null;

    let r;
    try {
      r = await scanLeftMembers(channel, interaction.guild, { dryRun: !run, onProgress });
    } catch (e) {
      console.error('[정리] 오류:', e);
      return interaction.editReply('❌ 정리 중 오류: ' + e.message).catch(() => {});
    }
    if (!r.ok) {
      const msg = r.error === 'member_fetch_failed' || String(r.error).startsWith('member_fetch')
        ? '❌ 멤버 목록을 불러오지 못했어요 (봇 권한/인텐트 확인).'
        : '❌ 실패: ' + r.error;
      return interaction.editReply(msg).catch(() => {});
    }

    const sampleTxt = r.sample.length
      ? '\n' + r.sample.map(s => `• \`${s.tag}\` (${s.id})`).join('\n') +
        (r.leftUserCount > r.sample.length ? `\n…외 ${r.leftUserCount - r.sample.length}명` : '')
      : '';

    if (r.dryRun) {
      return interaction.editReply(
        `🔍 **미리보기** (삭제 안 함)\n` +
        `채널 ${channel} · 스캔 **${r.scanned}개** · 현재 멤버 ${r.memberCount}명\n` +
        `🗑 삭제 대상: **${r.candidates}개** (서버 나간 유저 **${r.leftUserCount}명**)` + sampleTxt +
        `\n\n실제로 지우려면 \`/정리 채널:${channel} 실행:True\` 로 다시 실행하세요.`,
      ).catch(() => {});
    }
    return interaction.editReply(
      `✅ **정리 완료**\n` +
      `채널 ${channel} · 스캔 ${r.scanned}개\n` +
      `삭제 **${r.deleted}개**` + (r.failed ? ` · 실패 ${r.failed}개` : '') +
      ` (서버 나간 유저 ${r.leftUserCount}명)`,
    ).catch(() => {});
  },
};
