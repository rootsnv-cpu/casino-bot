'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const items = require('../economy/items');
const inv = require('../economy/inventory');
const prof = require('../economy/profile');
const config = require('../economy/config');

function view(uid) {
  const shop = config.load('boxes').shop;
  const embed = new EmbedBuilder().setColor(0x8b5cf6).setTitle('🧰 박스 상점')
    .setDescription(Object.entries(shop).map(([code, s]) =>
      `${inv.meta(code).emoji} **${inv.meta(code).name}** — ${s.price.toLocaleString()}P (보유 ${inv.count(uid, code)}/${s.hold_max})`).join('\n'))
    .setFooter({ text: '소형/대형 각 하루 1회 · 소·대 중 하루 한 종류만' });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('shopbox_box_small').setLabel('소형 구매').setEmoji('📦').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('shopbox_box_large').setLabel('대형 구매').setEmoji('🎁').setStyle(ButtonStyle.Primary),
  );
  return { embeds: [embed], components: [row], flags: 64 };
}

module.exports = {
  data: new SlashCommandBuilder().setName('상자').setDescription('랜덤박스를 구매한다 (가방에서 개봉)'),

  async execute(interaction) {
    prof.ensureUser(interaction.user.id, interaction.user.username);
    return interaction.reply(view(interaction.user.id));
  },

  async handleButton(interaction) {
    const uid = interaction.user.id;
    const code = interaction.customId.replace('shopbox_', '');
    const r = items.buyBox(uid, code);
    let msg;
    if (r.ok) msg = `✅ ${inv.label(code)} 구매 완료! (-${r.price.toLocaleString()}P, 보유 ${r.have}개)`;
    else if (r.reason === 'daily')      msg = '오늘 이 박스는 이미 구매했어요.';
    else if (r.reason === 'other_kind') msg = '오늘은 소형/대형 중 한 종류만 살 수 있어요.';
    else if (r.reason === 'hold_max')   msg = `보유 한도(${r.max}개)를 초과했어요.`;
    else if (r.reason === 'insufficient') msg = `잔액 부족 — ${r.price.toLocaleString()}P 필요.`;
    else msg = '구매 실패';
    const v = view(uid);
    v.embeds[0].setDescription(`> ${msg}\n\n` + v.embeds[0].data.description);
    return interaction.update({ embeds: v.embeds, components: v.components });
  },
};
