'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const bankruptcy = require('../economy/bankruptcy');
const prof = require('../economy/profile');
const { fmtRemain } = require('../economy/cooldown');

module.exports = {
  data: new SlashCommandBuilder().setName('파산').setDescription('빚을 전액 탕감한다 (신용 바닥 + 1일 격리 + 공개공지)'),

  async execute(interaction) {
    const uid = interaction.user.id;
    if (require('../freeze').isFrozen(uid)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(uid, interaction.user.username);

    const pre = bankruptcy.canDeclare(uid);
    if (!pre.ok) {
      if (pre.reason === 'no_debt') return interaction.reply({ content: '🟢 빚이 없어요. 파산은 잔액이 마이너스일 때만 가능해요.', flags: 64 });
      if (pre.reason === 'cooldown') return interaction.reply({ content: `⏳ 파산은 주 1회예요. ${fmtRemain(pre.remainMs)} 후에 가능 (또는 파산신청서 사용).`, flags: 64 });
    }

    await interaction.deferReply();
    const r = bankruptcy.declare(uid);
    if (!r.ok) {
      if (r.reason === 'no_debt') return interaction.editReply('🟢 빚이 없어요.');
      if (r.reason === 'cooldown') return interaction.editReply(`⏳ 주 1회예요. ${fmtRemain(r.remainMs)} 후에.`);
      return interaction.editReply('❌ 오류');
    }

    // 24h 네이티브 타임아웃 (방어권 무시 — 직접 타임아웃)
    let timedOut = false;
    try {
      if (interaction.member && interaction.member.moderatable) {
        await interaction.member.timeout(r.timeoutHours * 3600 * 1000, '파산 선언 — 1일 격리');
        timedOut = true;
      }
    } catch (_) {}

    const embed = new EmbedBuilder().setColor(0x111827).setTitle('💥 파산 선언')
      .setDescription(`<@${uid}> 님이 **파산**을 선언했습니다. 빚이 사라진 대신 모든 걸 잃었어요.`)
      .addFields(
        { name: '🧾 탕감된 빚', value: `${r.wiped.toLocaleString()}P`, inline: true },
        { name: '📉 신용점수', value: `${r.scoreBefore} → **${r.scoreAfter}** (바닥)`, inline: true },
        { name: '⛔ 제재', value: timedOut ? `**${r.timeoutHours}시간 격리**` : '격리 실패(봇 권한 확인)', inline: true },
      )
      .setFooter({ text: r.usedForm ? '파산신청서 사용 (쿨타임 무시)' : '파산은 주 1회' })
      .setTimestamp();

    // 공개 공지 (설정 채널 → 없으면 현재 채널)
    const chId = bankruptcy.announceChannelId();
    let announced = false;
    if (chId && chId !== interaction.channelId) {
      try { const ch = await interaction.client.channels.fetch(chId); if (ch) { await ch.send({ embeds: [embed] }); announced = true; } } catch (_) {}
    }
    if (!announced) return interaction.editReply({ embeds: [embed] });
    return interaction.editReply({ content: '💥 파산 처리됐어요. 메인 채팅에 공지됐습니다.', embeds: [embed] });
  },
};
