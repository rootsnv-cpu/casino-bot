'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');

const OWNER_ID = '1476855845454217399';

const TYPE_LABEL = {
  general: '일반',
  timeout: '⏱️ 타임아웃',
  defense: '🛡️ 방어',
  admin:   '🔒 관리자',
};

function isAdmin(interaction) {
  return interaction.user.id === OWNER_ID || interaction.member?.permissions.has('Administrator');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('상점수정')
    .setDescription('상점 아이템 관리 (관리자 전용)')

    // ── 추가 (SubcommandGroup) ──
    .addSubcommandGroup(group => group
      .setName('추가')
      .setDescription('새 아이템 추가')
      .addSubcommand(sub => sub
        .setName('일반')
        .setDescription('일반 아이템 추가')
        .addStringOption(o => o.setName('이름').setDescription('아이템 이름').setRequired(true))
        .addIntegerOption(o => o.setName('가격').setDescription('포인트 가격').setRequired(true).setMinValue(1))
        .addStringOption(o => o.setName('설명').setDescription('아이템 설명').setRequired(false))
        .addIntegerOption(o => o.setName('재고').setDescription('재고 수량 (-1=무제한)').setRequired(false).setMinValue(-1))
      )
      .addSubcommand(sub => sub
        .setName('타임아웃')
        .setDescription('타임아웃권 추가')
        .addStringOption(o => o.setName('이름').setDescription('아이템 이름').setRequired(true))
        .addIntegerOption(o => o.setName('가격').setDescription('포인트 가격').setRequired(true).setMinValue(1))
        .addIntegerOption(o => o.setName('분').setDescription('타임아웃 지속 시간 (분)').setRequired(true).setMinValue(1))
        .addStringOption(o => o.setName('설명').setDescription('아이템 설명').setRequired(false))
        .addIntegerOption(o => o.setName('재고').setDescription('재고 수량 (-1=무제한)').setRequired(false).setMinValue(-1))
      )
      .addSubcommand(sub => sub
        .setName('방어')
        .setDescription('방어권 추가')
        .addStringOption(o => o.setName('이름').setDescription('아이템 이름').setRequired(true))
        .addIntegerOption(o => o.setName('가격').setDescription('포인트 가격').setRequired(true).setMinValue(1))
        .addIntegerOption(o => o.setName('분').setDescription('방어 지속 시간 (분)').setRequired(true).setMinValue(1))
        .addStringOption(o => o.setName('설명').setDescription('아이템 설명').setRequired(false))
        .addIntegerOption(o => o.setName('재고').setDescription('재고 수량 (-1=무제한)').setRequired(false).setMinValue(-1))
      )
      .addSubcommand(sub => sub
        .setName('관리자')
        .setDescription('관리자 탐아 추가 (봇 소유자 전용)')
        .addStringOption(o => o.setName('이름').setDescription('아이템 이름').setRequired(true))
        .addIntegerOption(o => o.setName('분').setDescription('지속 시간 (분) — 초와 중복 입력 불가').setRequired(false).setMinValue(1))
        .addIntegerOption(o => o.setName('초').setDescription('지속 시간 (초) — 분과 중복 입력 불가, 최대 3599초').setRequired(false).setMinValue(1).setMaxValue(3599))
        .addIntegerOption(o => o.setName('재고').setDescription('재고 수량 (-1=무제한)').setRequired(false).setMinValue(-1))
      )
    )

    // ── 수정 ──
    .addSubcommand(sub => sub
      .setName('수정')
      .setDescription('기존 아이템 수정')
      .addIntegerOption(o => o.setName('번호').setDescription('아이템 번호').setRequired(true).setMinValue(1))
      .addStringOption(o => o.setName('이름').setDescription('새 이름').setRequired(false))
      .addIntegerOption(o => o.setName('가격').setDescription('새 가격').setRequired(false).setMinValue(1))
      .addStringOption(o => o.setName('설명').setDescription('새 설명').setRequired(false))
      .addStringOption(o => o.setName('타입').setDescription('아이템 타입 변경').setRequired(false)
        .addChoices(
          { name: '일반',   value: 'general' },
          { name: '타임아웃', value: 'timeout' },
          { name: '방어',   value: 'defense' },
          { name: '관리자', value: 'admin' },
        ))
      .addIntegerOption(o => o.setName('분').setDescription('지속 시간 (분) — 초와 중복 불가').setRequired(false).setMinValue(1))
      .addIntegerOption(o => o.setName('초').setDescription('지속 시간 (초) — 관리자 탐아 전용, 분과 중복 불가').setRequired(false).setMinValue(1).setMaxValue(3599))
      .addIntegerOption(o => o.setName('재고').setDescription('재고 (-1=무제한)').setRequired(false).setMinValue(-1))
      .addBooleanOption(o => o.setName('활성화').setDescription('활성(true) / 비활성(false)').setRequired(false))
    )

    // ── 삭제 ──
    .addSubcommand(sub => sub
      .setName('삭제')
      .setDescription('아이템 삭제')
      .addIntegerOption(o => o.setName('번호').setDescription('아이템 번호').setRequired(true).setMinValue(1))
    )

    // ── 목록 ──
    .addSubcommand(sub => sub
      .setName('목록')
      .setDescription('전체 아이템 목록 (비활성 포함)')
    )

    // ── 태그배율 ──
    .addSubcommand(sub => sub
      .setName('태그배율')
      .setDescription('서버 태그 포인트 배율 설정')
      .addNumberOption(o => o.setName('배율').setDescription('배율 값 (예: 1.5)').setRequired(true).setMinValue(1).setMaxValue(10))
    ),

  async execute(interaction) {
    if (!isAdmin(interaction)) {
      return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const group = interaction.options.getSubcommandGroup(false);
    const sub   = interaction.options.getSubcommand();

    // ─── 추가 ───
    if (group === '추가') {
      // 관리자 타입은 봇 소유자만
      if (sub === '관리자' && interaction.user.id !== OWNER_ID) {
        return interaction.editReply('❌ 관리자 타입 아이템은 봇 소유자만 추가할 수 있습니다.');
      }

      const name  = interaction.options.getString('이름');
      const price = sub === '관리자' ? 0 : interaction.options.getInteger('가격');
      const desc  = interaction.options.getString('설명') || '';
      const stock = interaction.options.getInteger('재고') ?? -1;

      let mins = interaction.options.getInteger('분') || 0;
      let secs = sub === '관리자' ? (interaction.options.getInteger('초') || 0) : 0;

      if (sub === '관리자') {
        if (mins === 0 && secs === 0) {
          return interaction.editReply('❌ **분** 또는 **초** 중 하나를 입력해주세요.');
        }
        if (mins > 0 && secs > 0) {
          return interaction.editReply('❌ **분**과 **초**를 동시에 입력할 수 없습니다. 하나만 입력해주세요.');
        }
      }

      const typeMap = { 일반: 'general', 타임아웃: 'timeout', 방어: 'defense', 관리자: 'admin' };
      const type = typeMap[sub];

      const result    = queries.addShopItem.run(name, desc, price, type, mins, stock, secs);
      const typeLabel = TYPE_LABEL[type];
      const durText   = secs > 0 ? ` (${secs}초)` : mins > 0 ? ` (${mins}분)` : '';
      const stockText = stock === -1 ? '무제한' : `${stock}개`;
      return interaction.editReply(
        `✅ 아이템 추가 완료!\n**#${result.lastInsertRowid}. ${name}${durText}** — ${typeLabel} | 재고: ${stockText}${price > 0 ? ` | ${price.toLocaleString()}P` : ''}`
      );
    }

    // ─── 수정 ───
    if (sub === '수정') {
      const id   = interaction.options.getInteger('번호');
      const items = queries.getAllShopItems.all();
      const item  = items.find(i => i.id === id);
      if (!item) return interaction.editReply(`❌ **${id}번** 아이템이 없습니다.`);

      const newType = interaction.options.getString('타입') ?? item.item_type;
      if (newType === 'admin' && interaction.user.id !== OWNER_ID) {
        return interaction.editReply('❌ 관리자 타입으로 변경은 봇 소유자만 가능합니다.');
      }

      const name   = interaction.options.getString('이름')    ?? item.name;
      const price  = interaction.options.getInteger('가격')   ?? item.price;
      const desc   = interaction.options.getString('설명')    ?? item.description;
      const stock  = interaction.options.getInteger('재고')   ?? item.stock;
      const active = interaction.options.getBoolean('활성화') ?? (item.is_enabled === 1);

      const newMins = interaction.options.getInteger('분');
      const newSecs = interaction.options.getInteger('초');

      if (newMins !== null && newSecs !== null) {
        return interaction.editReply('❌ **분**과 **초**를 동시에 입력할 수 없습니다.');
      }

      let mins = newMins ?? item.duration_minutes;
      let secs = newSecs ?? (item.duration_seconds || 0);
      if (newMins !== null) secs = 0;
      if (newSecs !== null) mins = 0;

      queries.updateShopItem.run(name, desc, price, newType, mins, secs, stock, active ? 1 : 0, id);
      return interaction.editReply(`✅ **#${id}. ${name}** 수정 완료! (타입: ${TYPE_LABEL[newType]})`);
    }

    // ─── 삭제 ───
    if (sub === '삭제') {
      const id   = interaction.options.getInteger('번호');
      const items = queries.getAllShopItems.all();
      const item  = items.find(i => i.id === id);
      if (!item) return interaction.editReply(`❌ **${id}번** 아이템이 없습니다.`);
      db.transaction(() => {
        db.prepare('DELETE FROM user_inventory WHERE item_id = ?').run(id);
        queries.deleteShopItem.run(id);
      })();
      return interaction.editReply(`✅ **#${id}. ${item.name}** 삭제 완료.`);
    }

    // ─── 목록 ───
    if (sub === '목록') {
      const items = queries.getAllShopItems.all();
      if (!items.length) return interaction.editReply('📭 등록된 아이템이 없습니다.');
      const lines = items.map(item => {
        const status    = item.is_enabled ? '✅' : '❌';
        const typeLabel = TYPE_LABEL[item.item_type] || item.item_type;
        const durText   = item.duration_seconds > 0 ? ` (${item.duration_seconds}초)` : item.duration_minutes > 0 ? ` (${item.duration_minutes}분)` : '';
        const stockText = item.stock === -1 ? '무제한' : `${item.stock}개`;
        const descText  = item.description ? ` — ${item.description}` : '';
        return `${status} **#${item.id}** ${item.name}${durText}${descText}\n  └ ${typeLabel} | ${item.price.toLocaleString()}P | 재고: ${stockText}`;
      });
      const embed = new EmbedBuilder()
        .setColor(0xfee75c)
        .setTitle('🛒 상점 아이템 목록 (관리자)')
        .setDescription(lines.join('\n\n'))
        .setTimestamp();
      return interaction.editReply({ embeds: [embed] });
    }

    // ─── 태그배율 ───
    if (sub === '태그배율') {
      const mult = interaction.options.getNumber('배율');
      queries.setSetting.run('tag_bonus_multiplier', String(mult));
      return interaction.editReply(`✅ 서버 태그 포인트 배율을 **${mult}배**로 설정했습니다.`);
    }
  },
};
