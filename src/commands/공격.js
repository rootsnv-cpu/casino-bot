'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const dungeon = require('../economy/dungeon');
const weapon = require('../economy/weapon');
const prof = require('../economy/profile');

const pending = new Map(); // messageId → uid

module.exports = {
  data: new SlashCommandBuilder().setName('공격').setDescription('무기로 던전을 토벌한다 (1일 1회, 1분 내 선택)'),

  async execute(interaction) {
    const uid = interaction.user.id;
    if (require('../freeze').isFrozen(uid)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(uid, interaction.user.username);

    const can = dungeon.canAttack(uid);
    if (!can.ok) {
      if (can.reason === 'used_today') return interaction.reply({ content: '⚔️ 오늘은 이미 공격했어요. 내일 다시!', flags: 64 });
      if (can.reason === 'broken')     return interaction.reply({ content: '🛠️ 무기 내구도가 0이에요. 대장장이의 망치로 수리하세요.', flags: 64 });
    }

    const w = prof.getWeapon(uid);
    const list = dungeon.eligible(w.level);
    if (!list.length) return interaction.reply({ content: '❌ 현재 무기로 입장 가능한 던전이 없어요.', flags: 64 });

    const desc = list.map(d => `${d.emoji} **${d.name}** — 성공률 ${(dungeon.successRate(d, w.level) * 100).toFixed(0)}% · 보상 판매가 ${(d.reward_pct * 100).toFixed(0)}%`).join('\n');
    const embed = new EmbedBuilder().setColor(0x8b5cf6).setTitle('⚔️ 던전 공격')
      .setDescription(`**[Lv.${w.level}] ${weapon.weaponName(w.level)}** (내구 ${w.dur}/${w.maxdur})\n\n1분 안에 던전을 고르세요:\n${desc}`)
      .setFooter({ text: '실패 시 무기 레벨 -1' });
    const row = new ActionRowBuilder().addComponents(
      list.map(d => new ButtonBuilder().setCustomId(`atk_${d.key}`).setLabel(d.name).setEmoji(d.emoji).setStyle(ButtonStyle.Primary))
    );
    const msg = await interaction.reply({ embeds: [embed], components: [row], fetchReply: true });
    pending.set(msg.id, uid);
    setTimeout(() => { if (pending.delete(msg.id)) interaction.editReply({ components: [] }).catch(() => {}); }, dungeon.dcfg().pick_timeout_sec * 1000);
  },

  async handleButton(interaction) {
    const uid = pending.get(interaction.message.id);
    if (!uid) return interaction.reply({ content: '⌛ 만료됐어요. /공격 다시 쳐주세요.', flags: 64 }).catch(() => {});
    if (interaction.user.id !== uid) return interaction.reply({ content: '🙅 본인 전투가 아니에요.', flags: 64 });
    pending.delete(interaction.message.id);

    const key = interaction.customId.replace('atk_', '');
    const r = dungeon.attack(uid, key);
    if (!r.ok) {
      const msg = r.reason === 'used_today' ? '⚔️ 오늘은 이미 공격했어요.'
        : r.reason === 'broken' ? '🛠️ 무기 내구도가 0이에요.'
        : r.reason === 'level' ? `❌ 이 던전은 무기 Lv.${r.min}~${r.max} 전용이에요.`
        : '❌ 오류';
      return interaction.update({ content: msg, embeds: [], components: [] }).catch(() => {});
    }

    const embed = r.win
      ? new EmbedBuilder().setColor(0x22c55e).setTitle(`${r.dungeon.emoji} ${r.dungeon.name} 토벌 성공!`)
          .setDescription(`**+${r.reward.toLocaleString()}P** 획득!`)
          .addFields(
            { name: '무기', value: `[Lv.${r.level}] ${r.name}`, inline: true },
            { name: '내구도', value: `${r.dur}/${r.maxdur} (-${r.durLoss})`, inline: true },
            { name: '잔액', value: `${r.balance.toLocaleString()}P`, inline: true },
          )
      : new EmbedBuilder().setColor(0xef4444).setTitle(`${r.dungeon.emoji} ${r.dungeon.name} 토벌 실패`)
          .setDescription(`무기가 부러졌어요... **[Lv.${r.fromLevel}] ${r.fromName}** → **[Lv.${r.toLevel}] ${r.toName}**`)
          .addFields({ name: '내구도', value: `${r.dur}/${r.maxdur} (회복)`, inline: true });
    return interaction.update({ embeds: [embed], components: [] }).catch(() => {});
  },
};
