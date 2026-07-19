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
      .setDescription('분배받을 당첨 인원수 (유저 지정 시 무시됨)')
      .setRequired(false)
      .setMinValue(1)
    )
    .addUserOption(o => o
      .setName('유저')
      .setDescription('지정 시 몰수 포인트 전액을 이 유저에게 몰빵 지급')
      .setRequired(false)
    ),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const targetUser = interaction.options.getUser('유저');
    const n          = interaction.options.getInteger('인원수') ?? 1;

    // 현재 길드 멤버 목록 → 서버 탈퇴자 감지용
    let memberIdSet = null;
    try { memberIdSet = await redistribute.fetchMemberIdSet(interaction.guild); }
    catch (e) { console.error('[Redist] cmd 멤버조회 실패:', e.message); }

    const p = redistribute.preview(memberIdSet);

    if (p.seizeCount === 0 || p.seizeTotal === 0) {
      return interaction.editReply(`📭 몰수 대상이 없습니다.\n(최근 ${p.seizeDays}일 무활동 & 잔액 보유자 + 탈퇴자 없음)`);
    }

    redistribute.rememberMembers(interaction.user.id, memberIdSet);

    // ── 몰빵 모드 ──
    if (targetUser) {
      const embed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('⚠️ 포인트 재분배 미리보기 (몰빵)')
        .setDescription('아래 내용으로 실행할까요? **되돌릴 수 없습니다.**')
        .addFields(
          { name: '🔻 몰수 대상', value: `**${p.seizeCount}명** / **${p.seizeTotal.toLocaleString()} P**\n_(무활동 ${p.inactiveCount}명 · 서버탈퇴 ${p.leftCount}명)_`, inline: false },
          { name: '🎯 지급 대상', value: `<@${targetUser.id}> (**${targetUser.username}**)`, inline: true },
          { name: '💰 지급 총액', value: `**${p.seizeTotal.toLocaleString()} P** 전액`, inline: true },
        )
        .setTimestamp();

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`redist_confirm|1|${targetUser.id}`).setLabel('✅ 실행').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('redist_cancel').setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
      );

      return interaction.editReply({ embeds: [embed], components: [row] });
    }

    // ── 랜덤 분배 모드 ──
    if (p.candCount === 0) {
      return interaction.editReply(`📭 분배 대상이 없습니다. (최근 ${p.activeDays}일 채팅 활동자 없음)`);
    }

    const actualN = Math.min(n, p.candCount);
    const avg     = Math.floor(p.seizeTotal / actualN);

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('⚠️ 포인트 재분배 미리보기')
      .setDescription('아래 내용으로 실행할까요? **되돌릴 수 없습니다.**')
      .addFields(
        { name: '🔻 몰수 대상', value: `**${p.seizeCount}명** / **${p.seizeTotal.toLocaleString()} P**\n_(무활동 ${p.inactiveCount}명 · 서버탈퇴 ${p.leftCount}명)_`, inline: false },
        { name: `🎯 분배 대상 (최근 ${p.activeDays}일 활동)`, value: `${p.candCount}명 중 **${actualN}명** 추첨`, inline: true },
        { name: '👤 1인당 평균', value: `약 ${avg.toLocaleString()} P`, inline: true },
      )
      .setTimestamp();

    if (actualN < n) {
      embed.setFooter({ text: `요청 ${n}명 > 활동자 ${p.candCount}명 → ${actualN}명만 추첨` });
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`redist_confirm|${actualN}|`).setLabel('✅ 실행').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('redist_cancel').setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
    );

    return interaction.editReply({ embeds: [embed], components: [row] });
  },
};
