'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');

const OWNER_ID = '1476855845454217399';

const TYPE_LABEL = {
  general: '일반',
  timeout: '⏱️ 타임아웃',
  defense: '🛡️ 방어',
  admin:   '🔒 관리자',
  lottery: '🎟️ 복권',
  role_lottery: '🎭 역할복권',
  unified: '🎰 통합복권',
};

function isAdmin(interaction) {
  return (interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981') || interaction.member?.permissions.has('Administrator');
}

// 통합복권 확률표(JSON bands) 사람이 읽는 요약
function describeBands(bands, price) {
  return (bands || []).map(b => {
    if (b.t === 'timeout') return `· ⏱️ 탐아권 ${b.pct}% (#${b.item})`;
    if (b.t === 'defense') return `· 🛡️ 방어권 ${b.pct}% (#${b.item})`;
    if (b.t === 'role')    return `· 🎭 <@&${b.role}> ${b.pct}% (${b.days}일${b.max ? `, 정원 ${b.max}` : ''})`;
    if (b.t === 'refund')  return `· 💰 환급 ${b.pct}% (구매금액의 ${b.back}%${price ? ` ≈ ${Math.floor(price * b.back / 100).toLocaleString()}P` : ''})`;
    return `· ${b.t} ${b.pct}%`;
  }).join('\n');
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
      .addSubcommand(sub => sub
        .setName('복권')
        .setDescription('복권 추가 (당첨 시 탐아권/방어권 지급)')
        .addStringOption(o => o.setName('이름').setDescription('복권 이름').setRequired(true))
        .addIntegerOption(o => o.setName('가격').setDescription('1장 가격 (P)').setRequired(true).setMinValue(1))
        .addNumberOption(o => o.setName('탐아권확률').setDescription('탐아권 당첨 % (0~100)').setRequired(true).setMinValue(0).setMaxValue(100))
        .addNumberOption(o => o.setName('방어권확률').setDescription('방어권 당첨 % (0~100)').setRequired(true).setMinValue(0).setMaxValue(100))
        .addIntegerOption(o => o.setName('탐아권번호').setDescription('당첨 시 지급할 탐아권 아이템 번호').setRequired(true).setMinValue(1))
        .addIntegerOption(o => o.setName('방어권번호').setDescription('당첨 시 지급할 방어권 아이템 번호').setRequired(true).setMinValue(1))
        .addIntegerOption(o => o.setName('하루한정').setDescription('서버 전체 하루 판매 한도 (0=무제한)').setRequired(false).setMinValue(0))
        .addStringOption(o => o.setName('설명').setDescription('복권 설명').setRequired(false))
      )
      .addSubcommand(sub => sub
        .setName('역할복권')
        .setDescription('역할 뽑기 복권 추가 (당첨 시 역할 부여)')
        .addStringOption(o => o.setName('이름').setDescription('복권 이름').setRequired(true))
        .addIntegerOption(o => o.setName('가격').setDescription('1장 가격 (P)').setRequired(true).setMinValue(1))
        .addRoleOption(o => o.setName('역할').setDescription('당첨 시 부여할 역할').setRequired(true))
        .addNumberOption(o => o.setName('당첨확률').setDescription('당첨 % (0~100)').setRequired(true).setMinValue(0).setMaxValue(100))
        .addIntegerOption(o => o.setName('지속일').setDescription('역할 지속 일수 (기본 7)').setRequired(false).setMinValue(1))
        .addIntegerOption(o => o.setName('최대중복').setDescription('최대 누적 배수 (기본 2 → 최대 2주)').setRequired(false).setMinValue(1))
        .addIntegerOption(o => o.setName('하루한정').setDescription('서버 전체 하루 판매 한도 (0=무제한)').setRequired(false).setMinValue(0))
        .addIntegerOption(o => o.setName('최대인원').setDescription('역할 동시 보유 정원 (0=무제한)').setRequired(false).setMinValue(0))
        .addStringOption(o => o.setName('설명').setDescription('복권 설명').setRequired(false))
      )
      .addSubcommand(sub => sub
        .setName('통합복권')
        .setDescription('통합 복권 추가 (한 장에서 탐아권/방어권/역할2개/포인트환급/꽝)')
        .addStringOption(o => o.setName('이름').setDescription('복권 이름').setRequired(true))
        .addIntegerOption(o => o.setName('가격').setDescription('1장 가격 (P)').setRequired(true).setMinValue(1))
        .addNumberOption(o => o.setName('탐아권확률').setDescription('탐아권 당첨 % (미입력=0)').setRequired(false).setMinValue(0).setMaxValue(100))
        .addIntegerOption(o => o.setName('탐아권번호').setDescription('지급할 탐아권 아이템 번호').setRequired(false).setMinValue(1))
        .addNumberOption(o => o.setName('방어권확률').setDescription('방어권 당첨 % (미입력=0)').setRequired(false).setMinValue(0).setMaxValue(100))
        .addIntegerOption(o => o.setName('방어권번호').setDescription('지급할 방어권 아이템 번호').setRequired(false).setMinValue(1))
        .addRoleOption(o => o.setName('역할').setDescription('당첨 역할 ①').setRequired(false))
        .addNumberOption(o => o.setName('역할확률').setDescription('역할 ① 당첨 %').setRequired(false).setMinValue(0).setMaxValue(100))
        .addRoleOption(o => o.setName('역할2').setDescription('당첨 역할 ②').setRequired(false))
        .addNumberOption(o => o.setName('역할2확률').setDescription('역할 ② 당첨 %').setRequired(false).setMinValue(0).setMaxValue(100))
        .addNumberOption(o => o.setName('환급확률').setDescription('포인트 환급 당첨 %').setRequired(false).setMinValue(0).setMaxValue(100))
        .addNumberOption(o => o.setName('환급비율').setDescription('환급 당첨 시 구매금액의 몇 % 환급 (예: 50)').setRequired(false).setMinValue(0).setMaxValue(1000))
        .addIntegerOption(o => o.setName('지속일').setDescription('역할 지속 일수 (기본 7)').setRequired(false).setMinValue(1))
        .addIntegerOption(o => o.setName('최대인원').setDescription('역할 동시 보유 정원 (0=무제한)').setRequired(false).setMinValue(0))
        .addIntegerOption(o => o.setName('하루한정').setDescription('서버 전체 하루 판매 한도 (0=무제한)').setRequired(false).setMinValue(0))
        .addStringOption(o => o.setName('설명').setDescription('복권 설명').setRequired(false))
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
    )

    // ── 복권수정 ──
    .addSubcommand(sub => sub
      .setName('복권수정')
      .setDescription('기존 복권의 가격/확률/물품/하루한정/활성화 수정')
      .addIntegerOption(o => o.setName('번호').setDescription('복권 아이템 번호').setRequired(true).setMinValue(1))
      .addStringOption(o => o.setName('이름').setDescription('새 이름').setRequired(false))
      .addIntegerOption(o => o.setName('가격').setDescription('새 가격 (P)').setRequired(false).setMinValue(1))
      .addNumberOption(o => o.setName('탐아권확률').setDescription('탐아권 당첨 % (0~100)').setRequired(false).setMinValue(0).setMaxValue(100))
      .addNumberOption(o => o.setName('방어권확률').setDescription('방어권 당첨 % (0~100)').setRequired(false).setMinValue(0).setMaxValue(100))
      .addIntegerOption(o => o.setName('탐아권번호').setDescription('탐아권 아이템 번호').setRequired(false).setMinValue(1))
      .addIntegerOption(o => o.setName('방어권번호').setDescription('방어권 아이템 번호').setRequired(false).setMinValue(1))
      .addIntegerOption(o => o.setName('하루한정').setDescription('하루 판매 한도 (0=무제한)').setRequired(false).setMinValue(0))
      .addBooleanOption(o => o.setName('활성화').setDescription('활성(true)/비활성(false)').setRequired(false))
    )

    // ── 역할복권수정 ──
    .addSubcommand(sub => sub
      .setName('역할복권수정')
      .setDescription('기존 역할복권 수정 (역할/확률/지속일/하루한정/활성화)')
      .addIntegerOption(o => o.setName('번호').setDescription('역할복권 아이템 번호').setRequired(true).setMinValue(1))
      .addStringOption(o => o.setName('이름').setDescription('새 이름').setRequired(false))
      .addIntegerOption(o => o.setName('가격').setDescription('새 가격 (P)').setRequired(false).setMinValue(1))
      .addRoleOption(o => o.setName('역할').setDescription('부여할 역할').setRequired(false))
      .addNumberOption(o => o.setName('당첨확률').setDescription('당첨 % (0~100)').setRequired(false).setMinValue(0).setMaxValue(100))
      .addIntegerOption(o => o.setName('지속일').setDescription('역할 지속 일수').setRequired(false).setMinValue(1))
      .addIntegerOption(o => o.setName('최대중복').setDescription('최대 누적 배수').setRequired(false).setMinValue(1))
      .addIntegerOption(o => o.setName('하루한정').setDescription('하루 판매 한도 (0=무제한)').setRequired(false).setMinValue(0))
      .addIntegerOption(o => o.setName('최대인원').setDescription('역할 동시 보유 정원 (0=무제한)').setRequired(false).setMinValue(0))
      .addBooleanOption(o => o.setName('활성화').setDescription('활성(true)/비활성(false)').setRequired(false))
    )

    // ── 통합복권수정 ──
    .addSubcommand(sub => sub
      .setName('통합복권수정')
      .setDescription('통합복권 수정 (이름/가격/하루한정/활성화 · 확률옵션 입력 시 확률표 전체 재설정)')
      .addIntegerOption(o => o.setName('번호').setDescription('통합복권 아이템 번호').setRequired(true).setMinValue(1))
      .addStringOption(o => o.setName('이름').setDescription('새 이름').setRequired(false))
      .addIntegerOption(o => o.setName('가격').setDescription('새 가격 (P)').setRequired(false).setMinValue(1))
      .addIntegerOption(o => o.setName('하루한정').setDescription('하루 판매 한도 (0=무제한)').setRequired(false).setMinValue(0))
      .addBooleanOption(o => o.setName('활성화').setDescription('활성(true)/비활성(false)').setRequired(false))
      .addNumberOption(o => o.setName('탐아권확률').setDescription('[확률표 재설정] 탐아권 %').setRequired(false).setMinValue(0).setMaxValue(100))
      .addIntegerOption(o => o.setName('탐아권번호').setDescription('탐아권 아이템 번호').setRequired(false).setMinValue(1))
      .addNumberOption(o => o.setName('방어권확률').setDescription('방어권 %').setRequired(false).setMinValue(0).setMaxValue(100))
      .addIntegerOption(o => o.setName('방어권번호').setDescription('방어권 아이템 번호').setRequired(false).setMinValue(1))
      .addRoleOption(o => o.setName('역할').setDescription('역할 ①').setRequired(false))
      .addNumberOption(o => o.setName('역할확률').setDescription('역할 ① %').setRequired(false).setMinValue(0).setMaxValue(100))
      .addRoleOption(o => o.setName('역할2').setDescription('역할 ②').setRequired(false))
      .addNumberOption(o => o.setName('역할2확률').setDescription('역할 ② %').setRequired(false).setMinValue(0).setMaxValue(100))
      .addNumberOption(o => o.setName('환급확률').setDescription('포인트 환급 %').setRequired(false).setMinValue(0).setMaxValue(100))
      .addNumberOption(o => o.setName('환급비율').setDescription('환급 시 구매금액의 몇 %').setRequired(false).setMinValue(0).setMaxValue(1000))
      .addIntegerOption(o => o.setName('지속일').setDescription('역할 지속 일수').setRequired(false).setMinValue(1))
      .addIntegerOption(o => o.setName('최대인원').setDescription('역할 정원 (0=무제한)').setRequired(false).setMinValue(0))
    ),

  async execute(interaction) {
    if (!isAdmin(interaction)) {
      return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const group = interaction.options.getSubcommandGroup(false);
    const sub   = interaction.options.getSubcommand();

    // ─── 추가: 복권 ───
    if (group === '추가' && sub === '복권') {
      const name    = interaction.options.getString('이름');
      const price   = interaction.options.getInteger('가격');
      const tChance = interaction.options.getNumber('탐아권확률');
      const dChance = interaction.options.getNumber('방어권확률');
      const tItem   = interaction.options.getInteger('탐아권번호');
      const dItem   = interaction.options.getInteger('방어권번호');
      const daily   = interaction.options.getInteger('하루한정') ?? 0;
      const desc    = interaction.options.getString('설명') || '';

      if (tChance + dChance > 100) {
        return interaction.editReply(`❌ 확률 합이 100%를 넘을 수 없어요. (탐아권 ${tChance}% + 방어권 ${dChance}% = ${tChance + dChance}%)`);
      }
      const items = queries.getAllShopItems.all();
      if (!items.find(i => i.id === tItem)) return interaction.editReply(`❌ 탐아권 아이템 **#${tItem}**이(가) 없습니다. \`/상점수정 목록\`으로 번호를 확인하세요.`);
      if (!items.find(i => i.id === dItem)) return interaction.editReply(`❌ 방어권 아이템 **#${dItem}**이(가) 없습니다.`);

      const result = queries.addLotteryItem.run(name, desc, price, tChance, dChance, tItem, dItem, daily);
      return interaction.editReply(
        `✅ 복권 추가 완료!\n**#${result.lastInsertRowid}. ${name}** — 🎟️ 복권 | **${price.toLocaleString()}P**\n` +
        `└ 탐아권 ${tChance}% (지급 #${tItem}) · 방어권 ${dChance}% (지급 #${dItem}) · 하루한정 ${daily === 0 ? '무제한' : daily + '장'}`
      );
    }

    // ─── 추가: 역할복권 ───
    if (group === '추가' && sub === '역할복권') {
      const name     = interaction.options.getString('이름');
      const price    = interaction.options.getInteger('가격');
      const role     = interaction.options.getRole('역할');
      const chance   = interaction.options.getNumber('당첨확률');
      const days       = interaction.options.getInteger('지속일') ?? 7;
      const maxStack   = interaction.options.getInteger('최대중복') ?? 2;
      const daily      = interaction.options.getInteger('하루한정') ?? 0;
      const maxHolders = interaction.options.getInteger('최대인원') ?? 0;
      const desc       = interaction.options.getString('설명') || '';

      const result = queries.addRoleLotteryItem.run(name, desc, price, role.id, chance, days, maxStack, daily, maxHolders);
      return interaction.editReply(
        `✅ 역할복권 추가 완료!\n**#${result.lastInsertRowid}. ${name}** — 🎭 역할복권 | **${price.toLocaleString()}P**\n` +
        `└ 역할 <@&${role.id}> · 당첨 ${chance}% · ${days}일 · 최대 ${maxStack}회 누적 · 하루한정 ${daily === 0 ? '무제한' : daily + '장'} · 정원 ${maxHolders === 0 ? '무제한' : maxHolders + '명'}`
      );
    }

    // ─── 추가: 통합복권 ───
    if (group === '추가' && sub === '통합복권') {
      const name     = interaction.options.getString('이름');
      const price    = interaction.options.getInteger('가격');
      const tChance  = interaction.options.getNumber('탐아권확률') ?? 0;
      const tItem    = interaction.options.getInteger('탐아권번호') ?? 0;
      const dChance  = interaction.options.getNumber('방어권확률') ?? 0;
      const dItem    = interaction.options.getInteger('방어권번호') ?? 0;
      const role1    = interaction.options.getRole('역할');
      const r1Chance = interaction.options.getNumber('역할확률') ?? 0;
      const role2    = interaction.options.getRole('역할2');
      const r2Chance = interaction.options.getNumber('역할2확률') ?? 0;
      const refChance= interaction.options.getNumber('환급확률') ?? 0;
      const refBack  = interaction.options.getNumber('환급비율') ?? 0;
      const days     = interaction.options.getInteger('지속일') ?? 7;
      const maxH     = interaction.options.getInteger('최대인원') ?? 0;
      const daily    = interaction.options.getInteger('하루한정') ?? 0;
      const desc     = interaction.options.getString('설명') || '';

      const items = queries.getAllShopItems.all();
      const bands = [];
      if (tChance > 0) {
        if (!tItem) return interaction.editReply('❌ 탐아권확률이 있으면 **탐아권번호**를 입력하세요.');
        if (!items.find(i => i.id === tItem)) return interaction.editReply(`❌ 탐아권 아이템 **#${tItem}**이(가) 없습니다.`);
        bands.push({ t: 'timeout', item: tItem, pct: tChance });
      }
      if (dChance > 0) {
        if (!dItem) return interaction.editReply('❌ 방어권확률이 있으면 **방어권번호**를 입력하세요.');
        if (!items.find(i => i.id === dItem)) return interaction.editReply(`❌ 방어권 아이템 **#${dItem}**이(가) 없습니다.`);
        bands.push({ t: 'defense', item: dItem, pct: dChance });
      }
      if (r1Chance > 0) {
        if (!role1) return interaction.editReply('❌ 역할확률이 있으면 **역할**을 선택하세요.');
        bands.push({ t: 'role', role: role1.id, pct: r1Chance, days, max: maxH });
      }
      if (r2Chance > 0) {
        if (!role2) return interaction.editReply('❌ 역할2확률이 있으면 **역할2**를 선택하세요.');
        bands.push({ t: 'role', role: role2.id, pct: r2Chance, days, max: maxH });
      }
      if (refChance > 0) {
        if (refBack <= 0) return interaction.editReply('❌ 환급확률이 있으면 **환급비율**(예: 50)을 입력하세요.');
        bands.push({ t: 'refund', pct: refChance, back: refBack });
      }
      if (!bands.length) return interaction.editReply('❌ 최소 하나의 당첨(탐아권/방어권/역할/환급)을 설정하세요.');
      const sum = bands.reduce((s, b) => s + b.pct, 0);
      if (sum > 100) return interaction.editReply(`❌ 확률 합이 100%를 넘을 수 없어요. (현재 ${sum}%)`);

      const result = queries.addUnifiedLotteryItem.run(name, desc, price, JSON.stringify(bands), daily);
      return interaction.editReply(
        `✅ 통합복권 추가 완료!\n**#${result.lastInsertRowid}. ${name}** — 🎰 통합복권 | **${price.toLocaleString()}P**\n` +
        describeBands(bands, price) + `\n· 꽝 ${(100 - sum).toFixed(0)}% · 하루한정 ${daily === 0 ? '무제한' : daily + '장'}`
      );
    }

    // ─── 추가 ───
    if (group === '추가') {
      // 관리자 타입은 봇 소유자만
      if (sub === '관리자' && (interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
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
      if (newType === 'admin' && (interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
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

    // ─── 복권수정 ───
    if (sub === '복권수정') {
      const id    = interaction.options.getInteger('번호');
      const items = queries.getAllShopItems.all();
      const item  = items.find(i => i.id === id);
      if (!item) return interaction.editReply(`❌ **${id}번** 아이템이 없습니다.`);
      if (item.item_type !== 'lottery') return interaction.editReply(`❌ **#${id}**는 복권이 아닙니다. (타입: ${item.item_type})`);

      const name    = interaction.options.getString('이름')       ?? item.name;
      const tChance = interaction.options.getNumber('탐아권확률')  ?? item.lotto_timeout_chance;
      const dChance = interaction.options.getNumber('방어권확률')  ?? item.lotto_defense_chance;
      const tItem   = interaction.options.getInteger('탐아권번호') ?? item.lotto_timeout_item;
      const dItem   = interaction.options.getInteger('방어권번호') ?? item.lotto_defense_item;
      const daily   = interaction.options.getInteger('하루한정')   ?? item.lotto_daily_limit;
      const price   = interaction.options.getInteger('가격')       ?? item.price;
      const active  = interaction.options.getBoolean('활성화')     ?? (item.is_enabled === 1);

      if (tChance + dChance > 100) {
        return interaction.editReply(`❌ 확률 합이 100%를 넘을 수 없어요. (${tChance}% + ${dChance}% = ${tChance + dChance}%)`);
      }
      db.transaction(() => {
        queries.updateLotteryMeta.run(tChance, dChance, tItem, dItem, daily, id);
        db.prepare('UPDATE shop_items SET name = ?, price = ?, is_enabled = ? WHERE id = ?').run(name, price, active ? 1 : 0, id);
      })();
      return interaction.editReply(
        `✅ **#${id}. ${name}** 복권 수정 완료!\n` +
        `└ **${price.toLocaleString()}P** · 탐아권 ${tChance}% (#${tItem}) · 방어권 ${dChance}% (#${dItem}) · 하루한정 ${daily === 0 ? '무제한' : daily + '장'} · ${active ? '활성 ✅' : '비활성 ❌'}`
      );
    }

    // ─── 역할복권수정 ───
    if (sub === '역할복권수정') {
      const id    = interaction.options.getInteger('번호');
      const items = queries.getAllShopItems.all();
      const item  = items.find(i => i.id === id);
      if (!item) return interaction.editReply(`❌ **${id}번** 아이템이 없습니다.`);
      if (item.item_type !== 'role_lottery') return interaction.editReply(`❌ **#${id}**는 역할복권이 아닙니다. (타입: ${item.item_type})`);

      const name     = interaction.options.getString('이름')     ?? item.name;
      const role     = interaction.options.getRole('역할');
      const roleId   = role ? role.id : item.role_id;
      const chance     = interaction.options.getNumber('당첨확률')  ?? item.role_win_chance;
      const days       = interaction.options.getInteger('지속일')   ?? item.role_days;
      const maxStack   = interaction.options.getInteger('최대중복') ?? item.role_max_stack;
      const daily      = interaction.options.getInteger('하루한정') ?? item.lotto_daily_limit;
      const maxHolders = interaction.options.getInteger('최대인원') ?? (item.role_max_holders || 0);
      const price      = interaction.options.getInteger('가격')     ?? item.price;
      const active     = interaction.options.getBoolean('활성화')   ?? (item.is_enabled === 1);

      db.transaction(() => {
        queries.updateRoleLotteryMeta.run(roleId, chance, days, maxStack, daily, maxHolders, id);
        db.prepare('UPDATE shop_items SET name = ?, price = ?, is_enabled = ? WHERE id = ?').run(name, price, active ? 1 : 0, id);
      })();
      return interaction.editReply(
        `✅ **#${id}. ${name}** 역할복권 수정 완료!\n` +
        `└ **${price.toLocaleString()}P** · <@&${roleId}> · 당첨 ${chance}% · ${days}일 · 최대 ${maxStack}회 · 하루한정 ${daily === 0 ? '무제한' : daily + '장'} · 정원 ${maxHolders === 0 ? '무제한' : maxHolders + '명'} · ${active ? '활성 ✅' : '비활성 ❌'}`
      );
    }

    // ─── 통합복권수정 ───
    if (sub === '통합복권수정') {
      const id    = interaction.options.getInteger('번호');
      const items = queries.getAllShopItems.all();
      const item  = items.find(i => i.id === id);
      if (!item) return interaction.editReply(`❌ **${id}번** 아이템이 없습니다.`);
      if (item.item_type !== 'unified') return interaction.editReply(`❌ **#${id}**는 통합복권이 아닙니다. (타입: ${item.item_type})`);

      const name  = interaction.options.getString('이름')    ?? item.name;
      const price = interaction.options.getInteger('가격')   ?? item.price;
      const daily = interaction.options.getInteger('하루한정') ?? item.lotto_daily_limit;
      const active= interaction.options.getBoolean('활성화') ?? (item.is_enabled === 1);

      // 프라이즈 옵션이 하나라도 있으면 확률표 전체 재구성, 없으면 기존 유지
      const tChance = interaction.options.getNumber('탐아권확률');
      const dChance = interaction.options.getNumber('방어권확률');
      const r1Chance= interaction.options.getNumber('역할확률');
      const r2Chance= interaction.options.getNumber('역할2확률');
      const refChance= interaction.options.getNumber('환급확률');
      const anyPrize = [tChance, dChance, r1Chance, r2Chance, refChance].some(v => v !== null);

      let prizeJson = item.prize_config || '[]';
      if (anyPrize) {
        const tItem   = interaction.options.getInteger('탐아권번호') ?? 0;
        const dItem   = interaction.options.getInteger('방어권번호') ?? 0;
        const role1   = interaction.options.getRole('역할');
        const role2   = interaction.options.getRole('역할2');
        const refBack = interaction.options.getNumber('환급비율') ?? 0;
        const days    = interaction.options.getInteger('지속일') ?? item.role_days ?? 7;
        const maxH    = interaction.options.getInteger('최대인원') ?? 0;
        const bands = [];
        if ((tChance ?? 0) > 0) { if (!tItem || !items.find(i => i.id === tItem)) return interaction.editReply('❌ 탐아권확률엔 유효한 **탐아권번호**가 필요해요.'); bands.push({ t: 'timeout', item: tItem, pct: tChance }); }
        if ((dChance ?? 0) > 0) { if (!dItem || !items.find(i => i.id === dItem)) return interaction.editReply('❌ 방어권확률엔 유효한 **방어권번호**가 필요해요.'); bands.push({ t: 'defense', item: dItem, pct: dChance }); }
        if ((r1Chance ?? 0) > 0) { if (!role1) return interaction.editReply('❌ 역할확률엔 **역할**이 필요해요.'); bands.push({ t: 'role', role: role1.id, pct: r1Chance, days, max: maxH }); }
        if ((r2Chance ?? 0) > 0) { if (!role2) return interaction.editReply('❌ 역할2확률엔 **역할2**가 필요해요.'); bands.push({ t: 'role', role: role2.id, pct: r2Chance, days, max: maxH }); }
        if ((refChance ?? 0) > 0) { if (refBack <= 0) return interaction.editReply('❌ 환급확률엔 **환급비율**이 필요해요.'); bands.push({ t: 'refund', pct: refChance, back: refBack }); }
        const s = bands.reduce((a, b) => a + b.pct, 0);
        if (s > 100) return interaction.editReply(`❌ 확률 합이 100%를 넘을 수 없어요. (현재 ${s}%)`);
        prizeJson = JSON.stringify(bands);
      }

      queries.updateUnifiedLotteryMeta.run(name, price, prizeJson, daily, active ? 1 : 0, id);
      let bandsShow = [];
      try { bandsShow = JSON.parse(prizeJson); } catch { /* noop */ }
      const sum = bandsShow.reduce((a, b) => a + (parseFloat(b.pct) || 0), 0);
      return interaction.editReply(
        `✅ **#${id}. ${name}** 통합복권 수정 완료!\n**${price.toLocaleString()}P** · 하루한정 ${daily === 0 ? '무제한' : daily + '장'} · ${active ? '활성 ✅' : '비활성 ❌'}\n` +
        describeBands(bandsShow, price) + `\n· 꽝 ${(100 - sum).toFixed(0)}%`
      );
    }

    // ─── 태그배율 ───
    if (sub === '태그배율') {
      const mult = interaction.options.getNumber('배율');
      queries.setSetting.run('tag_bonus_multiplier', String(mult));
      return interaction.editReply(`✅ 서버 태그 포인트 배율을 **${mult}배**로 설정했습니다.`);
    }
  },
};
