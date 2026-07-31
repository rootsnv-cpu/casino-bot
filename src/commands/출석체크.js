'use strict';

const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { queries } = require('../database');
const attendance = require('../attendance');
const { drawAttendance } = require('../ui-canvas');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('출석체크')
    .setDescription('오늘의 출석체크하고 포인트 받기'),

  async execute(interaction) {
    // 출석체크 전용 채널 제한 (길드별 attend_channel 설정 기반, 미설정 신규 테넌트는 제한 없음)
    const requiredCh = attendance.getRequiredChannelId(interaction.guildId);
    if (requiredCh && interaction.channelId !== requiredCh) {
      const guide = new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle('❌ 출석체크 불가')
        .setDescription(`출석체크는 <#${requiredCh}> 채널에서만 가능해요!`)
        .setTimestamp();
      return interaction.reply({ embeds: [guide], flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply(); } catch { return; }

    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });
    const username  = interaction.user.username;
    const nick      = (interaction.member && interaction.member.displayName) || username;
    const avatarUrl = (interaction.member && interaction.member.displayAvatarURL)
      ? interaction.member.displayAvatarURL({ extension: 'png', size: 128 })
      : interaction.user.displayAvatarURL({ extension: 'png', size: 128 });

    if (!queries.getUser.get(discordId)) queries.createUser.run(discordId, username);

    const res = attendance.doCheckIn(discordId, username);

    try {
      const buf = await drawAttendance({ discord_id: discordId, titles: require('../challenge').getTitles(discordId),
        username: nick, avatarUrl, isOwner: discordId === '1476855845454217399', isAdmin: !!(interaction.member?.permissions.has('Administrator')),
        already: !!res.already,
        reward: res.reward, rank: res.rank, balance: res.balance,
        streak: res.streak, streakBonus: res.streakBonus, credit: res.credit,
        loan: res.loanRepay,
      });
      let atLabel = '';
      if (!res.already) { try { const am = require('../title-badge').effval(require('../database').db, discordId, 'attend_mult') || 1; if (am > 1) atLabel = `🎖️ 칭호 출석 보너스 +${Math.round((am - 1) * 100)}% 적용!`; } catch (_) {} }
      if (res.bankShort) return interaction.editReply({ content: `💸 운영기금이 부족해 출석 보상을 지급하지 못했어요! 게임·활동으로 자금이 채워지면 다시 지급됩니다. (출석 자체는 정상 처리됐어요)` });
      return interaction.editReply({ content: atLabel || undefined, files: [new AttachmentBuilder(buf, { name: 'attendance.png' })] });
    } catch (e) {
      console.error('[출석체크] 캔버스 실패:', e.message);
      if (res.already) return interaction.editReply(`✅ 이미 출석했어요! 현재 잔액 ${res.balance.toLocaleString()}P`);
      return interaction.editReply(`🎉 출석 완료! +${res.reward.toLocaleString()}P (${res.rank}번째)`);
    }
  },
};
