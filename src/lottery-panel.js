'use strict';

// 통합복권(unified) 관리 GUI — 관리자패널 🎰 복권관리 버튼에서 사용
// 프로그레시브처럼 버튼으로 상품(탐아권/방어권/역할/환급) 추가·삭제, 리필, 생성/수정/삭제

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db, queries } = require('./database');
const lottery = require('./lottery');

function getUnifiedItems() {
  return db.prepare("SELECT * FROM shop_items WHERE item_type = 'unified' ORDER BY id").all();
}
function parseBands(it) { try { const b = JSON.parse(it.prize_config || '[]'); return Array.isArray(b) ? b : []; } catch { return []; } }

function bandLabel(b, guild) {
  if (b.t === 'timeout') { const s = queries.getShopItemAny.get(b.item); return `⏱️ 탐아권 ${b.pct}% → ${s ? s.name : '#' + b.item}`; }
  if (b.t === 'defense') { const s = queries.getShopItemAny.get(b.item); return `🛡️ 방어권 ${b.pct}% → ${s ? s.name : '#' + b.item}`; }
  if (b.t === 'role')    { const r = guild && guild.roles && guild.roles.cache.get(b.role); return `🎭 ${r ? r.name : b.role} ${b.pct}% (${b.days || 7}일${b.max ? `, 정원 ${b.max}` : ''})`; }
  if (b.t === 'refund')  return `💰 환급 ${b.pct}% (구매액의 ${b.back}%)`;
  return `${b.t} ${b.pct}%`;
}

function statusEmbed(guild) {
  const items = getUnifiedItems();
  const embed = new EmbedBuilder().setColor(0xa855f7).setTitle('🎰 통합복권 관리').setTimestamp();
  if (!items.length) {
    embed.setDescription('등록된 통합복권이 없어요.\n**➕ 복권생성**으로 새로 만든 뒤, 아래 상품 버튼으로 채우면 돼요!');
    return embed;
  }
  const blocks = items.map(it => {
    const bands = parseBands(it);
    const sum   = bands.reduce((s, b) => s + (parseFloat(b.pct) || 0), 0);
    const sold  = lottery.getSoldToday(it.id);
    const lim   = it.lotto_daily_limit || 0;
    const bl    = bands.length ? bands.map((b, i) => `　\`${i + 1}\` ${bandLabel(b, guild)}`).join('\n') : '　_(상품 없음 — 아래 버튼으로 추가)_';
    return `${it.is_enabled ? '✅' : '❌'} **#${it.id} ${it.name}** — ${it.price.toLocaleString()}P · ${lim === 0 ? `오늘 ${sold}장(무제한)` : `오늘 ${sold}/${lim}장`}\n${bl}\n　🎫 꽝 ${(100 - sum).toFixed(0)}%`;
  });
  embed.setDescription(blocks.join('\n\n'));
  embed.setFooter({ text: '상품 추가: 하단 버튼 · 삭제/수정/리필: 상단 버튼' });
  return embed;
}

function buildRows() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('lotto_new').setLabel('복권생성').setEmoji('➕').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('lotto_delprize').setLabel('상품삭제').setEmoji('🗑️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lotto_edit').setLabel('이름/가격').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lotto_toggle').setLabel('활성토글').setEmoji('🔘').setStyle(ButtonStyle.Secondary),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('lotto_refill_g').setLabel('리필').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lotto_delete').setLabel('복권삭제').setEmoji('❌').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('lotto_refresh').setLabel('새로고침').setEmoji('🔃').setStyle(ButtonStyle.Primary),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('lotto_add_timeout').setLabel('탐아권 추가').setEmoji('⏱️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lotto_add_defense').setLabel('방어권 추가').setEmoji('🛡️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lotto_add_role').setLabel('역할 추가').setEmoji('🎭').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lotto_add_refund').setLabel('환급 추가').setEmoji('💰').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

// 상품(밴드) 추가 — 확률 합 100 초과/아이템 없음 검증
function addBand(itemId, band) {
  const it = queries.getShopItemAny.get(itemId);
  if (!it || it.item_type !== 'unified') return { ok: false, error: `#${itemId}은(는) 통합복권이 아니에요.` };
  if ((band.t === 'timeout' || band.t === 'defense')) {
    const s = queries.getShopItemAny.get(band.item);
    if (!s) return { ok: false, error: `지급 아이템 #${band.item}이(가) 없어요.` };
  }
  const bands  = parseBands(it);
  const newSum = bands.reduce((s, b) => s + (parseFloat(b.pct) || 0), 0) + (parseFloat(band.pct) || 0);
  if (newSum > 100) return { ok: false, error: `확률 합이 100%를 넘어요. (현재 합 ${newSum}%)` };
  bands.push(band);
  db.prepare('UPDATE shop_items SET prize_config = ? WHERE id = ?').run(JSON.stringify(bands), itemId);
  return { ok: true, band, item: it };
}

function removeBand(itemId, idx) {
  const it = queries.getShopItemAny.get(itemId);
  if (!it || it.item_type !== 'unified') return { ok: false, error: `#${itemId}은(는) 통합복권이 아니에요.` };
  const bands = parseBands(it);
  if (!Number.isInteger(idx) || idx < 1 || idx > bands.length) return { ok: false, error: `상품 번호는 1~${bands.length} 범위여야 해요.` };
  const removed = bands.splice(idx - 1, 1)[0];
  db.prepare('UPDATE shop_items SET prize_config = ? WHERE id = ?').run(JSON.stringify(bands), itemId);
  return { ok: true, removed, item: it };
}

module.exports = { statusEmbed, buildRows, addBand, removeBand, bandLabel, parseBands, getUnifiedItems };
