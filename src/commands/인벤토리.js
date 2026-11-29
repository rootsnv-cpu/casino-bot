'use strict';

const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { queries } = require('../database');
const { drawInventory } = require('../ui-canvas');

const TYPE_LABEL = { general: '일반', timeout: '타임아웃', defense: '방어', admin: '타임아웃' };
const OWNER_ID = '1476855845454217399'; // 봇 오너 — 타임아웃 관련 아이템 무조건 무제한(∞) 노출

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
    const isOwnerTarget = target.id === OWNER_ID;

    // 오너는 타임아웃 관련 아이템을 항상 ∞로 띄우므로 '비어있음'으로 끝내지 않는다
    if (!isOwnerTarget && !items.length && !roles.length && !cTitles.length) {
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
      // 봇 오너: 타임아웃 관련(타임아웃/관리자탐아) 전 카탈로그를 보유 여부와 무관하게 ∞로 노출
      if (isOwnerTarget) {
        const owned = new Set(items.map(it => it.item_id));
        const catalog = queries.getAllShopItems.all().filter(si =>
          (si.item_type === 'timeout' || si.item_type === 'admin') &&
          (si.duration_minutes > 0 || si.duration_seconds > 0) &&
          !owned.has(si.id)
        );
        for (const si of catalog) {
          itemData.push({
            name: si.name, typeLabel: TYPE_LABEL[si.item_type] || si.item_type, itemType: si.item_type,
            dur: si.item_type === 'timeout' ? si.duration_minutes : null, qty: 0,
          });
        }
      }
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
      const isOwner = isOwnerTarget;
      const isAdmin = !!(member?.permissions.has('Administrator'));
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
