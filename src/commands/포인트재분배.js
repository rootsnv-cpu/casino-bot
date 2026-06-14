'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const redistribute = require('../redistribute');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('포인트재분배')
    .setDescription('잠수 유저 포인트 몰수 → 활동 유저에게 추첨 분배 (봇 소유자 전용)')
    .addIntegerOption(o => o
      .setName('인원수')
      .setDescription('분배받을 당첨 인원수')
      .setRequired(true)
      .setMinValue(1)
    ),

  async execute(interaction) {
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const n = interaction.options.getInteger('인원수');

    // 현재 길드 멤버 목록 → 서버 탈퇴자 감지용 (실패 시 무활동 기준만)
    let memberIdSet = null;
    try { memberIdSet = await redistribute.fetchMemberIdSet(interaction.guild); }
    catch (e) { console.error('[Redist] cmd 멤버조회 실패:', e.message); }

    const p = redistribute.preview(memberIdSet);

    if (p.seizeCount === 0 || p.seizeTotal === 0) {
      return interaction.editReply(`📭 몰수 대상이 없습니다.\n(최근 ${p.seizeDays}일 무활동 & 잔액 보유자 + 탈퇴자 없음)`);
    }
    if (p.candCount === 0) {
      return interaction.editReply(`📭 분배 대상이 없습니다. (최근 ${p.activeDays}일 채팅 활동자 없음)`);
    }

    const actualN  = Math.min(n, p.candCount);
    const avg      = Math.floor(p.seizeTotal / actualN);

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('⚠️ 포인트 재분배 미리보기')
      .setDescription('아래 내용으로 실행할까요? **되돌릴 수 없습니다.**')
      .addFields(
        { name: `🔻 몰수 대상`, value: `**${p.seizeCount}명** / **${p.seizeTotal.toLocaleString()} P**\n_(무활동 ${p.inactiveCount}명 · 서버탈퇴 ${p.leftCount}명)_`, inline: false },
        { name: `🎯 분배 대상 (최근 ${p.activeDays}일 활동)`, value: `${p.candCount}명 중 **${actualN}명** 추첨`, inline: true },
        { name: '👤 1인당 평균', value: `약 ${avg.toLocaleString()} P`, inline: true },
      )
      .setTimestamp();

    if (actualN < n) {
      embed.setFooter({ text: `요청 ${n}명 > 활동자 ${p.candCount}명 → ${actualN}명만 추첨` });
    }

    // 미리보기에서 잡은 멤버 스냅샷 저장 → 실행 시 동일 데이터 사용
    redistribute.rememberMembers(interaction.user.id, memberIdSet);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`redist_confirm|${actualN}`).setLabel('✅ 실행').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('redist_cancel').setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
    );

    return interaction.editReply({ embeds: [embed], components: [row] });
  },
};
