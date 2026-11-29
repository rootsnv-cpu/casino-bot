'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const alba = require('../economy/alba');
const prof = require('../economy/profile');
const { fmtRemain } = require('../economy/cooldown');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('알바')
    .setDescription('알바를 뛰어 돈과 경험치를 번다 (하루 50회, 30초 쿨)'),

  async execute(interaction) {
    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(discordId, interaction.user.username);

    const r = alba.work(discordId);
    if (!r.ok) {
      if (r.reason === 'locked')   return interaction.reply({ content: `🔒 먼저 **${r.need}** 하루 횟수를 모두 써야 알바가 열려요.`, flags: 64 });
      if (r.reason === 'limit')    return interaction.reply({ content: `💼 오늘 알바 ${r.limit}회를 모두 뛰었어요. 내일 또!`, flags: 64 });
      if (r.reason === 'cooldown') return interaction.reply({ content: `⏳ 숨 좀 돌리고 — ${fmtRemain(r.remainMs)} 후에 다시.`, flags: 64 });
      return interaction.reply({ content: '❌ 오류', flags: 64 });
    }

    const foot = `오늘 ${r.count}/${r.limit}회 · 알바 Lv.${r.level}`;
    const lines = [];
    if (r.money > 0) lines.push(`💰 **+${r.money.toLocaleString()}P**`);
    else if (r.money < 0) lines.push(`💸 **${r.money.toLocaleString()}P**`);
    else lines.push('💰 수입 없음');
    if (r.exp) lines.push(`⭐ 경험치 ${r.exp > 0 ? '+' : ''}${r.exp}`);
    if (r.itemLabel) lines.push(`🎁 ${r.itemLabel} 획득!`);

    const embed = new EmbedBuilder()
      .setColor(r.success ? 0x22c55e : 0xef4444)
      .setTitle(`${r.success ? '✅' : '❌'} 알바 — ${r.label}`)
      .setDescription(lines.join('\n'))
      .addFields({ name: '현재 잔액', value: `${r.balance.toLocaleString()}P`, inline: true })
      .setFooter({ text: foot });
    return interaction.reply({ embeds: [embed] });
  },
};
