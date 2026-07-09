'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');
const attendance = require('../attendance');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('출석체크')
    .setDescription('오늘의 출석체크하고 포인트 받기'),

  async execute(interaction) {
    // 출석체크 전용 채널 제한
    if (interaction.channelId !== attendance.ANNOUNCE_CHANNEL_ID) {
      const guide = new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle('❌ 출석체크 불가')
        .setDescription(`출석체크는 <#${attendance.ANNOUNCE_CHANNEL_ID}> 채널에서만 가능해요!`)
        .setTimestamp();
      return interaction.reply({ embeds: [guide], flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply(); } catch { return; }

    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });
    const username  = interaction.user.username;

    // 계정 없으면 자동 생성 (doCheckIn 내부에서도 보장하지만 안전하게)
    if (!queries.getUser.get(discordId)) {
      queries.createUser.run(discordId, username);
    }

    const res = attendance.doCheckIn(discordId, username);

    if (res.already) {
      const streakLine = res.streak > 1 ? `🔥 연속 출석 **${res.streak}일째** 유지 중!\n` : '';
      const embed = new EmbedBuilder()
        .setColor(0x94a3b8)
        .setTitle('✅ 이미 출석했어요!')
        .setDescription(
          `오늘은 이미 출석체크를 완료했어요.\n` +
          `내일 다시 만나요! 👋\n\n` +
          streakLine +
          `💰 현재 잔액: **${res.balance.toLocaleString()} P**`
        )
        .setTimestamp();
      return interaction.editReply({ embeds: [embed] });
    }

    const fields = [
      { name: '지급 포인트', value: `+${res.reward.toLocaleString()} P`, inline: true },
      { name: '오늘 출석 순번', value: `${res.rank}번째`,                inline: true },
      { name: '현재 잔액', value: `${res.balance.toLocaleString()} P`,    inline: true },
    ];
    if (res.streak > 0) {
      fields.push({ name: '🔥 연속 출석', value: `${res.streak}일째`, inline: true });
    }
    if (res.streakBonus > 0) {
      fields.push({ name: '🎁 연속 출석 보너스', value: `+${res.streakBonus.toLocaleString()} P`, inline: true });
    }
    if (res.credit) {
      fields.push({ name: '📊 신용점수', value: `+2 → **${res.credit.after}점**`, inline: true });
    }
    if (res.loanRepay) {
      const r = res.loanRepay;
      fields.push({
        name: '💳 대출 자동상환',
        value: r.done
          ? `-${r.paid.toLocaleString()} P → 🎉 **전액 상환 완료!**` + (r.credit ? ` (신용 +${r.credit.delta} → ${r.credit.after}점)` : '')
          : `-${r.paid.toLocaleString()} P (잔여 **${r.owedAfter.toLocaleString()} P**)`,
        inline: false,
      });
    }

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🎉 출석체크 완료!')
      .setDescription(`**${username}**님, 출석 보상이 지급됐어요!`)
      .addFields(fields)
      .setThumbnail(interaction.user.displayAvatarURL())
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
