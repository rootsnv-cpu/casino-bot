'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const prof = require('../economy/profile');
const config = require('../economy/config');
const cd = require('../economy/cooldown');

const TRACK_KO = { macaron: '🧁 마카롱', alba: '💼 알바', dig: '⛏️ 땅파기' };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('경험치')
    .setDescription('12시간마다 마카롱/알바/땅파기 중 하나를 골라 경험치를 받는다'),

  async execute(interaction) {
    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.reply({ content: '🔒 통묶 상태입니다.', flags: 64 });
    prof.ensureUser(discordId, interaction.user.username);

    const g = config.load('general').exp_command;
    const cool = cd.cooldownConsume(discordId, 'exp', g.cooldown_hours * 3600);
    if (!cool.ok) return interaction.reply({ content: `⏳ 경험치 보너스는 ${cd.fmtRemain(cool.remainMs)} 후에 받을 수 있어요.`, flags: 64 });

    const embed = new EmbedBuilder().setColor(0x3b82f6).setTitle('📘 경험치 보너스')
      .setDescription('경험치를 몰아줄 분야를 하나 고르세요!');
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('exp_pick_macaron').setLabel('마카롱').setEmoji('🧁').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('exp_pick_alba').setLabel('알바').setEmoji('💼').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('exp_pick_dig').setLabel('땅파기').setEmoji('⛏️').setStyle(ButtonStyle.Primary),
    );
    const msg = await interaction.reply({ embeds: [embed], components: [row], fetchReply: true });
    // 선택 소유권: 이 메시지는 이 유저만 (버튼 핸들러에서 검증)
    module.exports._pending.set(msg.id, discordId);
    setTimeout(() => module.exports._pending.delete(msg.id), 120000);
  },

  _pending: new Map(),

  async handleButton(interaction) {
    const uid = module.exports._pending.get(interaction.message.id);
    if (!uid) return interaction.reply({ content: '⌛ 만료됐어요. /경험치 다시 쳐주세요.', flags: 64 }).catch(() => {});
    if (interaction.user.id !== uid) return interaction.reply({ content: '🙅 본인 것이 아니에요.', flags: 64 });
    module.exports._pending.delete(interaction.message.id);

    const track = interaction.customId.replace('exp_pick_', '');
    const g = config.load('general').exp_command;
    const gain = g.exp[0] + Math.floor(Math.random() * (g.exp[1] - g.exp[0] + 1));
    const e = prof.addExp(uid, track, gain);

    const embed = new EmbedBuilder().setColor(0x3b82f6).setTitle('📘 경험치 획득!')
      .setDescription(`${TRACK_KO[track]} 경험치 **+${gain}** 획득!`)
      .addFields({ name: '현재 레벨', value: `Lv.${e.lv}${e.leveled ? ` (⬆️ ${e.prevLv}→${e.lv})` : ''}`, inline: true });
    return interaction.update({ embeds: [embed], components: [] }).catch(() => {});
  },
};
