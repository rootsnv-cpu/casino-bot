'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { fmt, boostBreakdown } = require('../boost-format');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('부스트조회')
    .setDescription('내 적립 배율 현황 확인 (서버태그 + 부스트)'),

  async execute(interaction) {
    await interaction.deferReply().catch(() => {});

    const userId = interaction.user.id;
    const now    = Math.floor(Date.now() / 1000);

    // ── 서버태그 배율 체크 ──
    let tagMult = 1;
    try {
      const tagEnabled = queries.getSetting.get('tag_bonus_enabled');
      if (tagEnabled && tagEnabled.value !== '0') {
        const guildId = process.env.GUILD_ID;
        const fetched = await interaction.client.users.fetch(userId, { force: true }).catch(() => null);
        if (fetched?.primaryGuild?.identityEnabled === true &&
            fetched.primaryGuild.identityGuildId === guildId) {
          const mr = queries.getSetting.get('tag_bonus_multiplier');
          tagMult = mr ? (parseFloat(mr.value) || 1.5) : 1.5;
        }
      }
    } catch (_) {}

    // ── 부스트 배율 체크 ──
    const boost     = db.prepare('SELECT * FROM boosts WHERE discord_id = ? AND expires_at > ?').get(userId, now);
    const boostMult = boost ? boost.multiplier : 1;

    const totalMult = tagMult * boostMult;
    const breakdown = boostBreakdown(tagMult, boostMult);

    // ── 서버태그 필드 ──
    const tagField = tagMult > 1
      ? `✅ **${fmt(tagMult)}배** 적용 중`
      : `❌ 없음\n> 💡 서버 태그를 달면 적립률 **1.5배** 추가!`;

    // ── 부스트 필드 ──
    let boostField;
    if (boost) {
      const remain = boost.expires_at - now;
      const h = Math.floor(remain / 3600), m = Math.floor((remain % 3600) / 60);
      boostField = `✅ **${fmt(boostMult)}배** · ${h}시간 ${m}분 남음\n> 만료 <t:${boost.expires_at}:R>`;
    } else {
      boostField = `❌ 없음\n> /부스트 로 활성화 가능`;
    }

    const embed = new EmbedBuilder()
      .setColor(totalMult > 1 ? 0xa855f7 : 0x6b7280)
      .setTitle('⚡ 내 적립 배율 현황')
      .addFields(
        { name: '🏷️ 서버 태그', value: tagField,   inline: false },
        { name: '⚡ 부스트',    value: boostField, inline: false },
        { name: '🎯 현재 배율', value: `**${fmt(totalMult)}배**${breakdown ? `  ·  ${breakdown}` : ''}`, inline: false },
      )
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] }).catch(() => {});
  },
};
