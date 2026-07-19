'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const airdrop = require('../airdrop');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('추첨대기')
    .setDescription('에어드랍 추첨 대상 수집 시작 (봇 소유자 전용)')
    .addIntegerOption(o => o
      .setName('활동일수')
      .setDescription('최근 며칠 내 채팅 활동자를 대상으로 할지 (기본 7일)')
      .setRequired(false)
      .setMinValue(1)
      .setMaxValue(90)
    )
    .addIntegerOption(o => o
      .setName('최소채팅수')
      .setDescription('해당 기간 내 최소 채팅 횟수 (기본 5회, 미달 시 수집 제외)')
      .setRequired(false)
      .setMinValue(1)
      .setMaxValue(1000)
    ),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    const activeDays = interaction.options.getInteger('활동일수') ?? 7;
    const minChats   = interaction.options.getInteger('최소채팅수') ?? 5;
    const result = airdrop.startCollect(interaction.guild, activeDays, minChats);

    // 전체 공개 (참여 유도) — 이후 실시간으로 인원 갱신
    await interaction.reply({
      content: `✅ 최근 **${activeDays}일** 채팅 **${minChats}회 이상** 활동자 **${result.active}명** 기준으로 수집 시작!`,
      embeds: [airdrop.getStatusEmbed()],
    }).catch(() => {});
    try {
      const msg = await interaction.fetchReply();
      airdrop.attachStatusMessage(msg);
    } catch (_) { /* noop */ }
  },
};
