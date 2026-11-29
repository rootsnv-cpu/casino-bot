'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const dig = require('../economy/dig');
const prof = require('../economy/profile');
const inv = require('../economy/inventory');
const { fmtRemain } = require('../economy/cooldown');

// 막대기 발견 메시지 → 클릭 대기 (messageId → uid). 재시작 시 소멸(희귀/무해).
const pendingStick = new Map();

module.exports = {
  data: new SlashCommandBuilder()
    .setName('땅파기')
    .setDescription('땅을 파서 돈·경험치·유물·막대기를 캔다 (하루 200회, 5초 쿨)'),

  async execute(interaction) {
    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(discordId, interaction.user.username);

    const r = dig.dig(discordId);
    if (!r.ok) {
      if (r.reason === 'locked') return interaction.reply({ content: `🔒 먼저 **${r.need}** 하루 횟수를 모두 사용해야 땅파기가 열려요.`, flags: 64 });
      if (r.reason === 'limit')  return interaction.reply({ content: `⛏️ 오늘 땅파기 ${r.limit}회를 모두 썼어요. 내일 다시!`, flags: 64 });
      if (r.reason === 'cooldown') return interaction.reply({ content: `⏳ 삽이 뜨거워요 — ${fmtRemain(r.remainMs)} 후에 다시.`, flags: 64 });
      return interaction.reply({ content: '❌ 오류', flags: 64 });
    }

    const foot = `오늘 ${r.count}/${r.limit}회 · 땅파기 Lv.${r.level}${r.leveled ? ` (⬆️ Lv.${r.prevLv}→${r.level})` : ''}`;
    let embed;

    if (r.kind === 'stick') {
      embed = new EmbedBuilder().setColor(0x8b5cf6).setTitle('🥢 막대기 발견!')
        .setDescription('땅속에서 막대기를 발견했어요! 아래에서 하나를 골라 캐내세요. (경험치 +30)')
        .setFooter({ text: foot });
      const row = new ActionRowBuilder().addComponents(
        [0, 1, 2, 3].map(i => new ButtonBuilder().setCustomId(`dig_stick_${i}`).setEmoji('⛏️').setStyle(ButtonStyle.Secondary))
      );
      const msg = await interaction.reply({ embeds: [embed], components: [row], fetchReply: true });
      pendingStick.set(msg.id, discordId);
      // 2분 후 미선택 방치 정리
      setTimeout(() => pendingStick.delete(msg.id), 120000);
      return;
    }

    if (r.kind === 'relic') {
      embed = new EmbedBuilder().setColor(0xf59e0b).setTitle(`💎 ${r.relic.label} 발견!`)
        .setDescription(`유물을 캐내 **+${r.money.toLocaleString()}P** 획득!`)
        .addFields({ name: '현재 잔액', value: `${r.balance.toLocaleString()}P`, inline: true })
        .setFooter({ text: foot });
    } else if (r.kind === 'success') {
      embed = new EmbedBuilder().setColor(0x22c55e).setTitle('⛏️ 땅파기 성공')
        .setDescription(`**+${r.money.toLocaleString()}P** 획득!`)
        .addFields({ name: '현재 잔액', value: `${r.balance.toLocaleString()}P`, inline: true })
        .setFooter({ text: foot });
    } else { // fail
      embed = new EmbedBuilder().setColor(0xef4444).setTitle('💥 땅파기 실패')
        .setDescription(`돌에 걸려 **${r.money.toLocaleString()}P** 손실...`)
        .addFields({ name: '현재 잔액', value: `${r.balance.toLocaleString()}P`, inline: true })
        .setFooter({ text: foot });
    }

    const payload = { embeds: [embed] };
    if (r.sugo) payload.content = '🏅 오늘 땅파기 200회 달성! **오늘도 수고박스** 1개 지급!';
    return interaction.reply(payload);
  },

  async handleButton(interaction) {
    const uid = pendingStick.get(interaction.message.id);
    if (!uid) return interaction.reply({ content: '⌛ 만료된 막대기예요.', flags: 64 }).catch(() => {});
    if (interaction.user.id !== uid) return interaction.reply({ content: '🙅 본인이 캔 막대기가 아니에요.', flags: 64 });
    pendingStick.delete(interaction.message.id);

    const reward = dig.rollStick();
    inv.add(uid, reward.code, reward.qty);
    const embed = new EmbedBuilder().setColor(0x8b5cf6).setTitle('🥢 막대기 캐기 완료!')
      .setDescription(`**${reward.label}** 을(를) 획득했어요!`)
      .setFooter({ text: `${inv.label(reward.code)} 보유: ${inv.count(uid, reward.code)}개` });
    return interaction.update({ embeds: [embed], components: [] }).catch(() => {});
  },
};
