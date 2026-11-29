'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const weapon = require('../economy/weapon');
const prof = require('../economy/profile');

const pending = new Map(); // messageId → uid

module.exports = {
  data: new SlashCommandBuilder().setName('강화판매').setDescription('현재 무기를 팔고 Lv.1로 초기화한다'),

  async execute(interaction) {
    const uid = interaction.user.id;
    if (require('../freeze').isFrozen(uid)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(uid, interaction.user.username);
    const w = prof.getWeapon(uid);
    const row = weapon.rowAt(w.level);
    const embed = new EmbedBuilder().setColor(0xf59e0b).setTitle('🏷️ 무기 판매')
      .setDescription(`**[Lv.${w.level}] ${row.name}**\n판매가: **${row.sell_price.toLocaleString()}P**\n\n판매하면 무기가 **Lv.1** 로 초기화돼요.`);
    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('wpnsell_yes').setLabel('판매하기').setEmoji('💰').setStyle(ButtonStyle.Danger),
    );
    const msg = await interaction.reply({ embeds: [embed], components: [row2], fetchReply: true });
    pending.set(msg.id, uid);
    setTimeout(() => pending.delete(msg.id), 120000);
  },

  async handleButton(interaction) {
    const uid = pending.get(interaction.message.id);
    if (!uid) return interaction.reply({ content: '⌛ 만료됐어요.', flags: 64 }).catch(() => {});
    if (interaction.user.id !== uid) return interaction.reply({ content: '🙅 본인 무기가 아니에요.', flags: 64 });
    pending.delete(interaction.message.id);
    const r = weapon.sellWeapon(uid);
    const embed = new EmbedBuilder().setColor(0x22c55e).setTitle('💰 무기 판매 완료')
      .setDescription(`**[Lv.${r.soldLevel}] ${r.soldName}** 판매 → **+${r.price.toLocaleString()}P**\n무기가 Lv.1로 초기화됐어요.`)
      .addFields({ name: '잔액', value: `${r.balance.toLocaleString()}P`, inline: true });
    return interaction.update({ embeds: [embed], components: [] }).catch(() => {});
  },
};
