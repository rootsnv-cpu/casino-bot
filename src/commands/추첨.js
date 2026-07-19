'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const airdrop = require('../airdrop');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('추첨')
    .setDescription('수집된 풀에서 랜덤 추첨 후 포인트 에어드랍 (봇 소유자 전용)')
    .addIntegerOption(o => o
      .setName('인원수')
      .setDescription('당첨 인원수')
      .setRequired(true)
      .setMinValue(1)
    )
    .addIntegerOption(o => o
      .setName('포인트')
      .setDescription('전체에게 랜덤 분배할 총 포인트')
      .setRequired(true)
      .setMinValue(1)
    ),

  async execute(interaction, poller, panel, rewardManager) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply(); } catch { return; }

    const n     = interaction.options.getInteger('인원수');
    const total = interaction.options.getInteger('포인트');

    const res = airdrop.draw(interaction.client, n, total);

    if (!res.ok) {
      if (res.error === 'empty') {
        return interaction.editReply('❌ 수집된 대상이 없습니다. 먼저 `/추첨대기` 로 수집을 시작하세요.');
      }
      if (res.error === 'too_small') {
        return interaction.editReply(`❌ 포인트가 너무 적어요. **${res.actualN}명**에게 최소 1P씩 주려면 포인트가 **${res.actualN}P 이상**이어야 합니다.`);
      }
      if (res.error === 'insufficient_bank') {
        return interaction.editReply(`❌ 운영기금 잔액 부족
현재: **${(res.bankBalance || 0).toLocaleString()}P** | 필요: **${total.toLocaleString()}P**`);
      }
      return interaction.editReply('❌ 추첨 중 오류가 발생했습니다.');
    }

    // 당첨자 목록 (금액 내림차순)
    const sorted = res.winners.slice().sort((a, b) => b.amount - a.amount);
    const lines = sorted.map((w, i) => `${i + 1}. <@${w.id}> — **+${w.amount.toLocaleString()} P**`);

    const tax = Math.floor(res.total * 0.05);
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🎉 에어드랍 추첨 결과!')
      .setDescription(
        `총 **${res.total.toLocaleString()} P** 를 **${res.actualN}명**에게 랜덤 분배했어요! 🪂\n\n` +
        lines.join('\n')
      )
      .setFooter({ text: `💼 5% (${tax.toLocaleString()}P)는 서버 운영기금에 적립됩니다` })
      .setTimestamp();

    if (res.actualN < res.requested) {
      embed.setFooter({ text: `요청 ${res.requested}명 > 풀 ${res.actualN}명 → 풀 인원만큼만 추첨됨 | 💼 5% (${tax.toLocaleString()}P)는 서버 운영기금에 적립됩니다` });
    }

    const repayField = require('../bank-loan').autoRepaySummaryField(res.loanRepays);
    if (repayField) embed.addFields(repayField);

    return interaction.editReply({
      embeds: [embed],
      allowedMentions: { users: sorted.map(w => w.id) },
    });
  },
};
