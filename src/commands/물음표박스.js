'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const qbox = require('../economy/qbox');
const prof = require('../economy/profile');
const { fmtRemain } = require('../economy/cooldown');

const idle = new Map(); // uid → { interaction, timer }

function clearIdle(uid) { const o = idle.get(uid); if (o) { clearTimeout(o.timer); idle.delete(uid); } }
function armIdle(uid, interaction) {
  clearIdle(uid);
  const timer = setTimeout(() => {
    idle.delete(uid);
    const s = qbox.destroy(uid);
    if (s) {
      const embed = new EmbedBuilder().setColor(0x6b7280).setTitle('💥 물음표박스 파괴 (방치)')
        .setDescription(`1분간 조작이 없어 박스가 사라졌어요. (입장료 ${s.price.toLocaleString()}P 소멸)`);
      interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
    }
  }, qbox.qcfg().idle_destroy_sec * 1000);
  idle.set(uid, { interaction, timer });
}

function playView(s) {
  const nx = qbox.stageCfg(s.stage + 1);
  const cur = qbox.rewardAt(s.price, s.stage);
  const embed = new EmbedBuilder().setColor(0xa855f7).setTitle(`❓ 물음표박스 — ${s.label}`)
    .setDescription(
      `현재 단계: **${s.stage} / ${qbox.qcfg().max_stage}**\n` +
      `지금 스톱하면: **${cur.toLocaleString()}P**\n\n` +
      `다음 두드리기 성공확률 **${(nx.advance * 100).toFixed(0)}%** → 보상 **${Math.floor(s.price * nx.mult).toLocaleString()}P**\n` +
      `실패하면 박스 파괴 (보상 없음)`)
    .setFooter({ text: '1분 무조작 시 파괴돼요' });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('qbox_knock').setLabel('두드리기').setEmoji('👊').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('qbox_stop').setLabel('스톱').setEmoji('✋').setStyle(ButtonStyle.Success).setDisabled(s.stage === 0),
  );
  return { embeds: [embed], components: [row] };
}

module.exports = {
  data: new SlashCommandBuilder().setName('물음표박스').setDescription('박스를 두드려 단계를 올리고 스톱으로 보상 수령 (1분 쿨)'),

  async execute(interaction) {
    const uid = interaction.user.id;
    if (require('../freeze').isFrozen(uid)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(uid, interaction.user.username);
    if (qbox.getSession(uid)) return interaction.reply({ content: '❓ 이미 진행 중인 박스가 있어요.', flags: 64 });

    const bal = prof.getBalance(uid);
    const embed = new EmbedBuilder().setColor(0xa855f7).setTitle('❓ 물음표박스')
      .setDescription(`구매할 박스를 고르세요. (잔액 ${bal.toLocaleString()}P)\n두드려서 단계를 올리고, 스톱으로 보상을 받아요!`);
    const row = new ActionRowBuilder().addComponents(
      qbox.qcfg().boxes.map(b => new ButtonBuilder().setCustomId(`qbox_buy_${b.key}`).setLabel(b.label).setStyle(ButtonStyle.Secondary))
    );
    return interaction.reply({ embeds: [embed], components: [row], flags: 64 });
  },

  async handleButton(interaction) {
    const uid = interaction.user.id;
    const id = interaction.customId;

    if (id.startsWith('qbox_buy_')) {
      const r = qbox.buy(uid, id.replace('qbox_buy_', ''));
      if (!r.ok) {
        const msg = r.reason === 'active' ? '이미 진행 중인 박스가 있어요.'
          : r.reason === 'cooldown' ? `⏳ ${fmtRemain(r.remainMs)} 후에 다시.`
          : r.reason === 'insufficient' ? `잔액 부족 — ${r.price.toLocaleString()}P 필요.`
          : '오류';
        return interaction.reply({ content: msg, flags: 64 });
      }
      await interaction.update(playView(r.session));
      armIdle(uid, interaction);
      return;
    }

    if (id === 'qbox_knock') {
      const r = qbox.knock(uid);
      if (r.result === 'none') { clearIdle(uid); return interaction.update({ content: '세션이 만료됐어요.', embeds: [], components: [] }).catch(() => {}); }
      if (r.result === 'fail') {
        clearIdle(uid);
        const embed = new EmbedBuilder().setColor(0xef4444).setTitle('💥 박스 파괴!')
          .setDescription(`단계 ${r.stage}에서 실패... 입장료 **${r.lost.toLocaleString()}P** 소멸.`);
        return interaction.update({ embeds: [embed], components: [] });
      }
      if (r.result === 'max') {
        clearIdle(uid);
        const embed = new EmbedBuilder().setColor(0xfbbf24).setTitle('🏆 최대 단계 달성!')
          .setDescription(`10단계까지 뚫고 **+${r.reward.toLocaleString()}P** 획득!`)
          .addFields({ name: '잔액', value: `${r.balance.toLocaleString()}P`, inline: true });
        return interaction.update({ embeds: [embed], components: [] });
      }
      // advance
      await interaction.update(playView(qbox.getSession(uid)));
      armIdle(uid, interaction);
      return;
    }

    if (id === 'qbox_stop') {
      clearIdle(uid);
      const r = qbox.stop(uid);
      if (!r.ok) return interaction.update({ content: '세션이 만료됐어요.', embeds: [], components: [] }).catch(() => {});
      const embed = new EmbedBuilder().setColor(0x22c55e).setTitle('✋ 스톱!')
        .setDescription(`단계 ${r.stage}에서 멈춰 **+${r.reward.toLocaleString()}P** 수령!`)
        .addFields({ name: '잔액', value: `${r.balance.toLocaleString()}P`, inline: true });
      return interaction.update({ embeds: [embed], components: [] });
    }
  },
};
