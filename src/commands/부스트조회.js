'use strict';

const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { fmt, boostBreakdown } = require('../boost-format');
const { drawBoostStatus } = require('../ui-canvas');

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

    // ── 부스트 배율 체크 (/부스트 24h + 상시 부스트 역할, 곱연산 중복) ──
    const BOOST_ROLE_ID = '1527118770722570360';
    const boost       = db.prepare('SELECT * FROM boosts WHERE discord_id = ? AND expires_at > ?').get(userId, now);
    const activeBoost = boost ? (parseFloat(boost.multiplier) || 3) : 1;
    let   roleBoost   = 1;
    if (interaction.member?.roles?.cache?.has(BOOST_ROLE_ID)) {
      const mr = queries.getSetting.get('boost_multiplier');
      roleBoost = mr ? (parseFloat(mr.value) || 3) : 3;
    }
    const boostMult = activeBoost * roleBoost;
    const totalMult = tagMult * boostMult;

    const nick = (interaction.member && interaction.member.displayName) || interaction.user.username;
    const avatarUrl = (interaction.member && interaction.member.displayAvatarURL)
      ? interaction.member.displayAvatarURL({ extension: 'png', size: 128 })
      : interaction.user.displayAvatarURL({ extension: 'png', size: 128 });

    try {
      const buf = await drawBoostStatus({ titles: require('../challenge').getTitles(userId),
        username: nick, avatarUrl, isOwner: userId === '1476855845454217399', isAdmin: !!(interaction.member && ['1513554970316898530','1513554970316898532','1513554970316898533','1513554970316898528'].some(r => interaction.member.roles.cache.has(r))),
        totalMult, totalMultLabel: fmt(totalMult),
        tagActive: tagMult > 1, tagMultLabel: fmt(tagMult),
        boostActive: !!boost || roleBoost > 1, boostMultLabel: fmt(boostMult),
        boostRemainSec: boost ? boost.expires_at - now : 0,
      });
      return interaction.editReply({ files: [new AttachmentBuilder(buf, { name: 'boost-status.png' })] }).catch(() => {});
    } catch (e) {
      console.error('[부스트조회] 캔버스 실패:', e.message);
      const embed = new EmbedBuilder()
        .setColor(totalMult > 1 ? 0xa855f7 : 0x6b7280)
        .setTitle('⚡ 내 적립 배율 현황')
        .setDescription(`현재 배율 **${fmt(totalMult)}배**${boostBreakdown(tagMult, activeBoost, roleBoost) ? `\n${boostBreakdown(tagMult, activeBoost, roleBoost)}` : ''}`)
        .setTimestamp();
      return interaction.editReply({ embeds: [embed] }).catch(() => {});
    }
  },
};
