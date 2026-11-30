'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { purgeUserMessages } = require('../cleanup');

const OWNER_ID = '1476855845454217399';
const CO_OWNER = '1513191828629884981';

function canManage(i) {
  if (i.user.id === OWNER_ID || i.user.id === CO_OWNER) return true;
  return !!(i.memberPermissions && i.memberPermissions.has(PermissionFlagsBits.Administrator));
}

function textChannels(guild, only) {
  if (only) return [only];
  return [...guild.channels.cache.values()].filter(
    c => c && c.isTextBased && c.isTextBased() && c.viewable && c.messages,
  );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('채팅삭제')
    .setDescription('유저의 채팅 메시지를 채널(또는 서버 전체)에서 일괄 삭제 (관리진 전용)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption(o => o.setName('유저').setDescription('대상 유저 (비우면 본인)'))
    .addChannelOption(o => o.setName('채널').setDescription('특정 채널만 (비우면 서버 전체 채널)'))
    .addBooleanOption(o => o.setName('실행').setDescription('true=실제 삭제 / 비우면 미리보기(삭제 안 함)')),

  async execute(interaction) {
    if (!canManage(interaction)) {
      return interaction.reply({ content: '🔒 서버 관리진 전용입니다.', flags: 64 }).catch(() => {});
    }
    const target = interaction.options.getUser('유저') || interaction.user;
    const onlyCh = interaction.options.getChannel('채널');
    const run = interaction.options.getBoolean('실행') || false;
    if (onlyCh && !(onlyCh.isTextBased && onlyCh.isTextBased())) {
      return interaction.reply({ content: '❌ 메시지가 있는 텍스트 채널을 지정해줘.', flags: 64 }).catch(() => {});
    }
    const channels = textChannels(interaction.guild, onlyCh);
    if (!channels.length) {
      return interaction.reply({ content: '❌ 스캔할 채널이 없어요.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    await interaction.editReply(
      `🔎 ${channels.length}개 채널에서 <@${target.id}> 메시지 ${run ? '삭제' : '집계'} 중… (채널·양이 많으면 몇 분 걸려요)`,
    ).catch(() => {});

    const onProgress = run
      ? (done) => interaction.editReply(`🧹 삭제 중… **${done}개** 처리`).catch(() => {})
      : null;

    let r;
    try {
      r = await purgeUserMessages(channels, target.id, { dryRun: !run, onProgress });
    } catch (e) {
      console.error('[삭제] 오류:', e);
      return interaction.editReply('❌ 삭제 중 오류: ' + e.message).catch(() => {});
    }

    const pc = r.perChannel.slice(0, 15).map(p => `• #${p.channel}: ${p.count}`).join('\n') +
      (r.perChannel.length > 15 ? `\n…외 ${r.perChannel.length - 15}개 채널` : '');

    if (r.dryRun) {
      if (!r.found) {
        return interaction.editReply(`🔍 <@${target.id}> 님의 메시지를 찾지 못했어요. (스캔 ${r.scanned}개)`).catch(() => {});
      }
      return interaction.editReply(
        `🔍 **미리보기** (삭제 안 함)\n` +
        `대상 <@${target.id}> · 채널 ${channels.length}개 스캔(${r.scanned}개)\n` +
        `🗑 삭제 대상: **${r.found}개** (${r.perChannel.length}개 채널)\n${pc}\n\n` +
        `실제로 지우려면 \`실행:True\` 옵션으로 다시 실행하세요.`,
      ).catch(() => {});
    }
    return interaction.editReply(
      `✅ **삭제 완료**\n대상 <@${target.id}>\n` +
      `삭제 **${r.deleted}개** (벌크 ${r.bulk} · 개별 ${r.individual})` + (r.failed ? ` · 실패 ${r.failed}개` : ''),
    ).catch(() => {});
  },
};
