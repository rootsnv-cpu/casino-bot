'use strict';

const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const macaron = require('../economy/macaron');
const market = require('../economy/market');
const prof = require('../economy/profile');
const { fmtRemain } = require('../economy/cooldown');

const BUY_CHOICES = [
  { name: '일반', value: 'common' }, { name: '슈퍼', value: 'super' }, { name: '전설', value: 'legend' },
];
const ALL_CHOICES = [
  { name: '일반', value: 'common' }, { name: '슈퍼', value: 'super' }, { name: '전설', value: 'legend' },
  { name: '천상', value: 'heaven' }, { name: '다이아', value: 'dia' },
];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('마카롱')
    .setDescription('마카롱 굽기 / 개수 / 시세 / 구매 / 판매')
    .addSubcommand(s => s.setName('굽기').setDescription('마카롱을 굽는다 (하루 20회, 100초 쿨)'))
    .addSubcommand(s => s.setName('개수').setDescription('내 마카롱 보유 현황'))
    .addSubcommand(s => s.setName('시세').setDescription('마카롱 등급별 시세 + 24시간 그래프'))
    .addSubcommand(s => s.setName('구매').setDescription('마카롱 구매 (부가세 5%, 천상·다이아 제외)')
      .addStringOption(o => o.setName('등급').setDescription('등급').setRequired(true).addChoices(...BUY_CHOICES))
      .addIntegerOption(o => o.setName('수량').setDescription('수량').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName('판매').setDescription('마카롱 판매 (현재 시세)')
      .addStringOption(o => o.setName('등급').setDescription('등급').setRequired(true).addChoices(...ALL_CHOICES))
      .addIntegerOption(o => o.setName('수량').setDescription('수량').setRequired(true).setMinValue(1))),

  async execute(interaction) {
    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(discordId, interaction.user.username);
    const sub = interaction.options.getSubcommand();
    const LBL = macaron.GRADE_LABEL();

    if (sub === '굽기') {
      const r = macaron.bake(discordId);
      if (!r.ok) {
        if (r.reason === 'limit')    return interaction.reply({ content: `🧁 오늘 마카롱 ${r.limit}회를 다 구웠어요. 내일 또!`, flags: 64 });
        if (r.reason === 'cooldown') return interaction.reply({ content: `⏳ 오븐이 식는 중 — ${fmtRemain(r.remainMs)} 후에.`, flags: 64 });
        return interaction.reply({ content: '❌ 오류', flags: 64 });
      }
      const foot = `오늘 ${r.count}/${r.limit}회 · 마카롱 Lv.${r.level}`;
      const embed = r.success
        ? new EmbedBuilder().setColor(0xec4899).setTitle('🧁 마카롱 완성!')
            .setDescription(`${r.label} 마카롱 **${r.qty}개** 획득! (경험치 +${r.exp})`)
            .setFooter({ text: foot })
        : new EmbedBuilder().setColor(0xef4444).setTitle('🔥 마카롱 실패...')
            .setDescription(`반죽을 망쳐 **-${r.lossMoney.toLocaleString()}P**`)
            .addFields({ name: '현재 잔액', value: `${r.balance.toLocaleString()}P`, inline: true })
            .setFooter({ text: foot });
      return interaction.reply({ embeds: [embed] });
    }

    if (sub === '개수') {
      const c = macaron.counts(discordId);
      const embed = new EmbedBuilder().setColor(0xec4899).setTitle('🧁 내 마카롱')
        .setDescription(market.GRADES.map(g => `${LBL[g]} — **${(c[g] || 0).toLocaleString()}개**`).join('\n'));
      return interaction.reply({ embeds: [embed], flags: 64 });
    }

    if (sub === '시세') {
      await interaction.deferReply();
      const buf = require('../economy/macaron-canvas').renderMarket();
      const file = new AttachmentBuilder(buf, { name: 'market.png' });
      const prices = market.getPrices();
      const embed = new EmbedBuilder().setColor(0xec4899).setTitle('🧁 마카롱 시세')
        .setDescription(market.GRADES.map(g => `${LBL[g]} — **${prices[g].toLocaleString()}P**`).join('\n'))
        .setImage('attachment://market.png')
        .setFooter({ text: '시세는 수시로 변동돼요 (랜덤워크)' });
      return interaction.editReply({ embeds: [embed], files: [file] });
    }

    if (sub === '구매') {
      const grade = interaction.options.getString('등급');
      const qty = interaction.options.getInteger('수량');
      const r = macaron.buy(discordId, grade, qty);
      if (!r.ok) {
        if (r.reason === 'not_buyable') return interaction.reply({ content: '❌ 천상·다이아는 구매할 수 없어요.', flags: 64 });
        if (r.reason === 'hold_limit')  return interaction.reply({ content: `❌ 보유 한도 ${r.limit.toLocaleString()}개를 초과해요. (현재 ${r.have.toLocaleString()}개)`, flags: 64 });
        if (r.reason === 'insufficient') return interaction.reply({ content: `❌ 잔액 부족 — ${r.cost.toLocaleString()}P 필요해요.`, flags: 64 });
        return interaction.reply({ content: '❌ 오류', flags: 64 });
      }
      const embed = new EmbedBuilder().setColor(0x22c55e).setTitle('🛒 마카롱 구매')
        .setDescription(`${LBL[grade]} **${r.qty}개** 구매 (개당 ${r.unit.toLocaleString()}P, 부가세 포함)\n총 **-${r.cost.toLocaleString()}P**`)
        .addFields({ name: '보유', value: `${r.have.toLocaleString()}개`, inline: true }, { name: '잔액', value: `${r.balance.toLocaleString()}P`, inline: true });
      return interaction.reply({ embeds: [embed] });
    }

    if (sub === '판매') {
      const grade = interaction.options.getString('등급');
      const qty = interaction.options.getInteger('수량');
      const r = macaron.sell(discordId, grade, qty);
      if (!r.ok) return interaction.reply({ content: `❌ ${LBL[grade]} 보유가 부족해요. (현재 ${r.have.toLocaleString()}개)`, flags: 64 });
      const embed = new EmbedBuilder().setColor(0xf59e0b).setTitle('💰 마카롱 판매')
        .setDescription(`${LBL[grade]} **${r.qty}개** 판매 (개당 ${r.unit.toLocaleString()}P)\n총 **+${r.revenue.toLocaleString()}P**`)
        .addFields({ name: '남은 수량', value: `${r.left.toLocaleString()}개`, inline: true }, { name: '잔액', value: `${r.balance.toLocaleString()}P`, inline: true });
      return interaction.reply({ embeds: [embed] });
    }
  },
};
