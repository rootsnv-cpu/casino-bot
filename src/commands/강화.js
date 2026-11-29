'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const weapon = require('../economy/weapon');
const prof = require('../economy/profile');

const pending = new Map(); // messageId → uid

function resultEmbed(uid, r) {
  if (!r.ok) {
    if (r.reason === 'max') return { embed: new EmbedBuilder().setColor(0xfbbf24).setTitle('🏆 최종 단계!').setDescription(`**[Lv.${r.level}] ${r.name}** — 이미 최강이에요. 더 강화할 수 없어요.`), max: true };
    if (r.reason === 'insufficient') return { embed: new EmbedBuilder().setColor(0xef4444).setTitle('❌ 잔액 부족').setDescription(`강화 비용 **${r.cost.toLocaleString()}P** 이 필요해요.`), err: true };
    return { embed: new EmbedBuilder().setColor(0xef4444).setTitle('❌ 오류'), err: true };
  }
  const OUT = {
    success: { c: 0x22c55e, t: '⬆️ 강화 성공!', d: `**[Lv.${r.fromLevel}] ${r.fromName}** → **[Lv.${r.toLevel}] ${r.toName}**` },
    keep:    { c: 0x94a3b8, t: '➖ 강화 유지',  d: `**[Lv.${r.fromLevel}] ${r.fromName}** — 레벨 변화 없음` },
    down:    { c: 0xf59e0b, t: '⬇️ 강화 하락...', d: `**[Lv.${r.fromLevel}] ${r.fromName}** → **[Lv.${r.toLevel}] ${r.toName}**` },
    destroy: { c: 0xef4444, t: '💥 무기 파괴!!', d: `**${r.fromName}** 가 산산조각! → **[Lv.1] ${r.toName}**\n🔩 무기조각 **+${r.shardsGained}** (보유 ${r.shards})` },
  }[r.outcome];
  const embed = new EmbedBuilder().setColor(OUT.c).setTitle(OUT.t).setDescription(OUT.d)
    .addFields(
      { name: '강화 비용', value: `-${r.cost.toLocaleString()}P`, inline: true },
      { name: '내구도', value: `${r.dur}/${r.maxdur}`, inline: true },
      { name: '잔액', value: `${r.balance.toLocaleString()}P`, inline: true },
    );
  return { embed, max: r.toLevel >= weapon.maxLevel() };
}

function buttons(disabled) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('wpn_enhance').setLabel('강화').setEmoji('🔨').setStyle(ButtonStyle.Primary).setDisabled(disabled),
  );
}

module.exports = {
  data: new SlashCommandBuilder().setName('강화').setDescription('무기를 강화한다 (성공/유지/하락/파괴)'),

  async execute(interaction) {
    const uid = interaction.user.id;
    if (require('../freeze').isFrozen(uid)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(uid, interaction.user.username);
    const r = weapon.enhance(uid);
    const { embed, max, err } = resultEmbed(uid, r);
    const msg = await interaction.reply({ embeds: [embed], components: (max || err) ? [] : [buttons(false)], fetchReply: true });
    if (!max && !err) { pending.set(msg.id, uid); setTimeout(() => pending.delete(msg.id), 300000); }
  },

  async handleButton(interaction) {
    const uid = pending.get(interaction.message.id);
    if (!uid) return interaction.reply({ content: '⌛ 만료됐어요. /강화 다시 쳐주세요.', flags: 64 }).catch(() => {});
    if (interaction.user.id !== uid) return interaction.reply({ content: '🙅 본인 무기가 아니에요.', flags: 64 });
    const r = weapon.enhance(uid);
    const { embed, max, err } = resultEmbed(uid, r);
    if (max || err) pending.delete(interaction.message.id);
    return interaction.update({ embeds: [embed], components: (max || err) ? [] : [buttons(false)] }).catch(() => {});
  },
};
