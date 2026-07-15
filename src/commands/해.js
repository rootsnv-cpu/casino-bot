'use strict';

const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const path = require('path');

const GIF_PATH = path.join(__dirname, '../../assets/해.gif');

// 해 사용 화이트리스트 (/해·!해 공유)
const HAE_WHITELIST = new Set([
  '1476855845454217399', // 오너
  '1513191828629884981',
  '1220722215293550644',
  '444770674708316160',
]);
const HAE_COOLDOWN_MS = 60_000;              // 쿨타임 1분 (!해와 공유: client._haeLastUse)

module.exports = {
  HAE_WHITELIST,
  data: new SlashCommandBuilder()
    .setName('해')
    .setDescription('세상이 갈라집니다'),

  async execute(interaction) {
    if (!HAE_WHITELIST.has(interaction.user.id)) {
      return interaction.reply({ content: '❌ 사용 권한이 없습니다.', flags: 64 }).catch(() => {});
    }

    const haeRemain = HAE_COOLDOWN_MS - (Date.now() - (interaction.client._haeLastUse || 0));
    if (haeRemain > 0) {
      return interaction.reply({ content: `⏳ 해 쿨타임 **${Math.ceil(haeRemain / 1000)}초** 남았습니다.`, flags: 64 }).catch(() => {});
    }

    // 확인 프롬프트 (나만 보임)
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('hae_confirm').setLabel('✅ 사용').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('hae_cancel').setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
    );

    const prompt = await interaction.reply({
      content: '⚡ **해**를 사용하시겠습니까? 랜덤 유저에게 10초 타임아웃이 적용됩니다.',
      components: [row],
      flags: 64,
    }).catch(() => {});
    if (!prompt) return;

    let btn;
    try {
      btn = await prompt.awaitMessageComponent({ filter: i => i.user.id === interaction.user.id, time: 15_000 });
    } catch {
      return interaction.editReply({ content: '⏱️ 시간 초과로 취소됐어요.', components: [] }).catch(() => {});
    }

    if (btn.customId === 'hae_cancel') {
      return btn.update({ content: '취소됐어요.', components: [] }).catch(() => {});
    }

    await btn.update({ content: '⏳ 실행 중...', components: [] }).catch(() => {});

    // 타임아웃 가능한 멤버 수집 (봇·자신·어드민·매니저 제외)
    await interaction.guild.members.fetch().catch(() => {});
    const eligible = [...interaction.guild.members.cache.values()].filter(m => {
      if (m.user.bot) return false;
      if (m.id === interaction.user.id) return false;
      if (m.permissions.has('Administrator')) return false;
      if (m.permissions.has('ModerateMembers')) return false;
      return true;
    });

    if (eligible.length === 0) {
      return interaction.editReply({ content: '❌ 타임아웃 가능한 멤버가 없습니다.', components: [] }).catch(() => {});
    }

    const target = eligible[Math.floor(Math.random() * eligible.length)];

    try {
      await target.timeout(10_000, '해 - 랜덤 타임아웃');
    } catch (e) {
      console.error('[해] 타임아웃 실패:', e.message);
      return interaction.editReply({ content: `❌ <@${target.id}>에게 타임아웃 적용 실패 (봇 권한 확인)`, components: [] }).catch(() => {});
    }

    interaction.client._haeLastUse = Date.now(); // 성공 시에만 쿨타임 소모

    await interaction.editReply({ content: '✅ 완료!', components: [] }).catch(() => {});

    const file  = new AttachmentBuilder(GIF_PATH, { name: '해.gif' });
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setDescription(`# 解\n<@${target.id}>, 세상이 갈라집니다`)
      .setImage('attachment://해.gif')
      .setFooter({ text: '랜덤 타임아웃 10초 적용' })
      .setTimestamp();

    return interaction.channel.send({ embeds: [embed], files: [file] }).catch(() => {});
  },
};
