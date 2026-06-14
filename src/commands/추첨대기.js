'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const airdrop = require('../airdrop');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('추첨대기')
    .setDescription('에어드랍 추첨 대상 수집 시작 (봇 소유자 전용)'),

  async execute(interaction) {
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    const guild = interaction.guild;
    const res = airdrop.startCollect(guild);

    const embed = new EmbedBuilder()
      .setColor(0x3b82f6)
      .setTitle('🎯 에어드랍 추첨 시작!')
      .setDescription(
        `지금부터 **채팅하는 사람**은 자동으로 추첨 대상에 포함돼요!\n` +
        `채팅 치고 포인트 에어드랍 받아가세요! 💸🪂`
      )
      .addFields({ name: '현재 참여 인원', value: `${res.total}명`, inline: true })
      .setFooter({ text: '활동중인 유저 + 지금부터 채팅하는 모두가 대상!' })
      .setTimestamp();

    // 전체 공개 (참여 유도)
    return interaction.reply({ embeds: [embed] }).catch(() => {});
  },
};
