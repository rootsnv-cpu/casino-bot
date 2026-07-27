'use strict';

const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { queries } = require('../database');
const { drawInventory } = require('../ui-canvas');

const TYPE_LABEL = { general: '일반', timeout: '타임아웃', defense: '방어', admin: '타임아웃' };
const OWNER_ID = '1476855845454217399'; // 봇 오너 — 타임아웃권 무제한(∞) 표시

module.exports = {
  data: new SlashCommandBuilder()
    .setName('인벤토리')
    .setDescription('보유 아이템 목록 확인')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('확인할 유저 (미입력 시 본인)')
      .setRequired(false)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const target = interaction.options.getUser('유저') || interaction.user;
    const member = interaction.options.getMember('유저') || interaction.member;
    const nick   = (member && member.displayName) || target.username;
    const items  = queries.getInventory.all(target.id);
    const now    = Math.floor(Date.now() / 1000);
    const roles  = queries.getUserActiveRoleGrants.all(target.id, now);
    const cTitles = queries.getInvCustomTitles.all(target.id);

    if (!items.length && !roles.length && !cTitles.length) {
      return interaction.editReply(`📦 **${nick}** 의 인벤토리가 비어있습니다.`);
    }

    try {
      const guild = interaction.guild;
      const roleData = roles.map(g => {
        const r = guild ? guild.roles.cache.get(g.role_id) : null;
        return { name: r ? r.name : '역할', color: (r && r.color) ? r.hexColor : null, expiresSec: g.expires_at, tradeCount: g.trade_count || 0 };
      });
      const itemData = items.map(it => ({
        name: it.name, typeLabel: TYPE_LABEL[it.item_type] || it.item_type, itemType: it.item_type,
        dur: it.item_type === 'timeout' ? it.duration_minutes : null, qty: it.quantity,
      }));
      const avatarUrl = (member && member.displayAvatarURL)
        ? member.displayAvatarURL({ extension: 'png', size: 128 })
        : target.displayAvatarURL({ extension: 'png', size: 128 });
      // 적립 부스트 (24h 시간제 /부스트 × 상시 역할 부스트, 곱연산)
      const BOOST_ROLE_ID = '1527118770722570360';
      const roleActive = !!(member && member.roles && member.roles.cache.has(BOOST_ROLE_ID));
      let roleMult = 1;
      if (roleActive) {
        const rs = queries.getSetting.get('boost_multiplier');
        roleMult = (rs && parseFloat(rs.value)) || 3;
      }
      const boostRow = queries.getBoost.get(target.id);
      let timeMult = 1, remainSec = 0;
      if (boostRow && boostRow.expires_at > now) {
        timeMult = parseFloat(boostRow.multiplier) || 3;
        remainSec = boostRow.expires_at - now;
      }
      const totalMult = roleMult * timeMult;
      const fmtM = (m) => Number.isInteger(m) ? String(m) : m.toFixed(1);
      let boost = null;
      if (totalMult > 1) boost = { multLabel: fmtM(totalMult), remainSec, roleActive, timeActive: remainSec > 0 };
      const isOwner = target.id === OWNER_ID;
      const isAdmin = !!(member && ['1513554970316898530','1513554970316898532','1513554970316898533','1513554970316898528'].some(r => member.roles.cache.has(r)));
      const buf = await drawInventory({ discord_id: target.id, titles: require('../challenge').getTitles(target.id), customTitles: cTitles, username: nick, avatarUrl, items: itemData, roles: roleData, boost, isOwner, isAdmin });
      return interaction.editReply({ files: [new AttachmentBuilder(buf, { name: 'inventory.png' })] });
    } catch (e) {
      console.error('[인벤토리] 캔버스 실패:', e.message);
      const lines = items.map(it => `• **${it.name}** — ${TYPE_LABEL[it.item_type] || it.item_type} | ${it.quantity}개`);
      for (const g of roles) lines.push(`• <@&${g.role_id}> — 역할 | 만료 <t:${g.expires_at}:R>`);
      return interaction.editReply(`📦 **${nick}** 의 인벤토리\n${lines.join('\n')}`);
    }
  },
};
