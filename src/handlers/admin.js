'use strict';
// index.js 하단 헬퍼 일괄 이관: 프로그레시브/셀프대출/관리자패널 (+ 내부 resolveUser)
const { EmbedBuilder, ModalBuilder, ActionRowBuilder, TextInputBuilder, TextInputStyle, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { approveLoan, forceCollect, loanStatusText, calcInterest } = require('../loans');
const lottery = require('../lottery');
const redistribute = require('../redistribute');
const airdrop = require('../airdrop');
const progressive = require('../progressive');
const bankLoan = require('../bank-loan');
const creditSys = require('../credit');
const OWNER_ID = '1476855845454217399';
let H = {};
function bind(ctx) { H = ctx || {}; }

async function handleProgButton(interaction, customId) {
  const isOwner = (interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981');
  const isAdmin = interaction.member?.permissions.has('Administrator');
  if (!isOwner && !isAdmin) {
    await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    return;
  }

  const gv = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
  const mk = (id, title, fields) => {
    const modal = new ModalBuilder().setCustomId(`progm_${id}`).setTitle(title);
    for (const f of fields) {
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId(f.id).setLabel(f.label).setStyle(f.style || TextInputStyle.Short)
          .setPlaceholder(f.placeholder || '').setRequired(false)
      ));
    }
    return modal;
  };

  if (customId === 'prog_cfg_basic') {
    return interaction.showModal(mk('basic', '⚙️ 프로그레시브 기본 설정', [
      { id: 'days',   label: '기간 (일)',        placeholder: gv('prog_period_days', '7') },
      { id: 'seed',   label: '시작 상금/시드 (P)', placeholder: gv('prog_seed', '100000') },
      { id: 'minBet', label: '최소 베팅 (랭크 자격, P)', placeholder: gv('prog_min_bet', '0') },
    ])).catch(() => {});
  }

  if (customId === 'prog_cfg_rates') {
    return interaction.showModal(mk('rates', '📊 적립률 — 테이블 게임 (%)', [
      { id: 'blackjack', label: '블랙잭 적립률 %',   placeholder: gv('prog_rate_blackjack', '1') },
      { id: 'rps',       label: '가위바위보 적립률 %', placeholder: gv('prog_rate_rps', '1') },
      { id: 'baccarat',  label: '바카라 적립률 %',    placeholder: gv('prog_rate_baccarat', '1') },
    ])).catch(() => {});
  }

  if (customId === 'prog_cfg_rates2') {
    return interaction.showModal(mk('rates2', '🎲 적립률 — 미니게임 (%)', [
      { id: 'lotto',   label: '로또 적립률 %',    placeholder: gv('prog_rate_lotto', '1') },
      { id: 'oddeven', label: '홀짝 적립률 %',    placeholder: gv('prog_rate_oddeven', '1') },
      { id: 'highlow', label: '하이로우 적립률 %', placeholder: gv('prog_rate_highlow', '1') },
      { id: 'slot',    label: '슬롯 적립률 %',    placeholder: gv('prog_rate_slot', '1') },
    ])).catch(() => {});
  }

  if (customId === 'prog_cfg_dist') {
    return interaction.showModal(mk('dist', '🏆 등수 분배 비율', [
      { id: 'dist', label: '분배식 (합 100)', style: TextInputStyle.Paragraph, placeholder: gv('prog_dist', '1-3:50,4-5:25,6-10:25') },
    ])).catch(() => {});
  }

  if (customId === 'prog_adjust') {
    return interaction.showModal(mk('adjust', '⚖️ 상금 풀 수동 조정', [
      { id: 'amount', label: '가감액 (+추가 / -차감)', placeholder: '예: -500000' },
      { id: 'reason', label: '사유 (선택)', placeholder: '인플레 조절' },
    ])).catch(() => {});
  }

  if (customId === 'prog_start') {
    if (progressive.isRunning()) {
      await interaction.reply({ content: '⚠️ 이미 라운드가 진행 중이야. 종료/정산 후 다시 시작해줘.', flags: 64 }).catch(() => {});
      return;
    }
    const no = progressive.startRound();
    await progressive.announceStart(interaction.client, interaction.guildId);
    await interaction.reply({
      content: `▶️ **프로그레시브 라운드 #${no} 시작!**\n기간 **${gv('prog_period_days', '7')}일** · 시드 **${parseInt(gv('prog_seed', '100000')).toLocaleString()}P**\n기간 종료 시 자동 정산돼.\n📢 시작 공지를 채널에 전송했어.`,
      flags: 64,
    }).catch(() => {});
    return;
  }

  if (customId === 'prog_end') {
    if (!isOwner) {
      await interaction.reply({ content: '🔒 즉시 종료/정산은 봇 소유자 전용입니다.', flags: 64 }).catch(() => {});
      return;
    }
    if (!progressive.isRunning()) {
      await interaction.reply({ content: '⚠️ 진행 중인 라운드가 없어.', flags: 64 }).catch(() => {});
      return;
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const s = progressive.settleRound();
    await progressive.announce(interaction.client, s, interaction.guildId);
    await interaction.editReply(
      `✅ 라운드 #${s.roundNo} 정산 완료 — **${s.count}명**에게 **${s.totalPaid.toLocaleString()}P** 지급 (풀 ${s.pool.toLocaleString()}P). 공지 전송됨.`
    );
    return;
  }

  if (customId === 'prog_refresh') {
    return interaction.update({ embeds: [progressive.statusEmbed()] }).catch(() => {});
  }
}

async function handleProgModal(interaction, rawId) {
  try { await interaction.deferReply({ flags: 64 }); } catch { return; }
  const type = rawId.replace('progm_', '');
  const get  = key => { try { return interaction.fields.getTextInputValue(key).trim(); } catch { return ''; } };
  const gv   = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
  const sv   = (k, v) => queries.setSetting.run(k, String(v));
  const num  = s => parseInt(String(s).replace(/,/g, ''));

  if (type === 'basic') {
    const days = num(get('days')), seed = num(get('seed')), minBet = num(get('minBet'));
    if (get('days')   !== '' && Number.isFinite(days)   && days   > 0)  sv('prog_period_days', days);
    if (get('seed')   !== '' && Number.isFinite(seed)   && seed   >= 0) sv('prog_seed', seed);
    if (get('minBet') !== '' && Number.isFinite(minBet) && minBet >= 0) sv('prog_min_bet', minBet);
    return interaction.editReply(
      `✅ 기본 설정 저장됨.\n기간 **${gv('prog_period_days', '7')}일** · 시드 **${parseInt(gv('prog_seed', '100000')).toLocaleString()}P** · 최소베팅 **${parseInt(gv('prog_min_bet', '0')).toLocaleString()}P**`
    );
  }

  if (type === 'rates') {
    for (const g of ['blackjack', 'rps', 'baccarat']) {
      const v = parseFloat(get(g));
      if (get(g) !== '' && Number.isFinite(v) && v >= 0) sv('prog_rate_' + g, v);
    }
    return interaction.editReply(
      `✅ 테이블 게임 적립률 저장됨.\n블랙잭 **${gv('prog_rate_blackjack', '1')}%** · 가위바위보 **${gv('prog_rate_rps', '1')}%** · 바카라 **${gv('prog_rate_baccarat', '1')}%**`
    );
  }

  if (type === 'rates2') {
    for (const g of ['lotto', 'oddeven', 'highlow', 'slot']) {
      const v = parseFloat(get(g));
      if (get(g) !== '' && Number.isFinite(v) && v >= 0) sv('prog_rate_' + g, v);
    }
    return interaction.editReply(
      `✅ 미니게임 적립률 저장됨.\n로또 **${gv('prog_rate_lotto', '1')}%** · 홀짝 **${gv('prog_rate_oddeven', '1')}%** · 하이로우 **${gv('prog_rate_highlow', '1')}%** · 슬롯 **${gv('prog_rate_slot', '1')}%**`
    );
  }

  if (type === 'dist') {
    const d = get('dist');
    if (d === '') return interaction.editReply('❌ 분배식을 입력해줘. 예: `1-3:50,4-5:25,6-10:25`');
    const parsed = progressive.parseDist(d);
    if (!parsed) return interaction.editReply('❌ 형식 오류. 예: `1-3:50,4-5:25,6-10:25` (등수범위:비율, 쉼표로 구분)');
    const sum = progressive.distSum(parsed);
    if (Math.round(sum) !== 100) return interaction.editReply(`❌ 비율 합이 100이 아니야 (현재 ${sum}%). 다시 입력해줘.`);
    sv('prog_dist', d);
    return interaction.editReply(`✅ 등수 분배 저장: \`${d}\` (합계 ${sum}%)`);
  }

  if (type === 'adjust') {
    const amt = num(get('amount'));
    if (get('amount') === '' || !Number.isFinite(amt)) return interaction.editReply('❌ 가감액 숫자를 입력해줘 (예: -500000).');
    const cur = parseInt(gv('prog_adjust', '0')) || 0;
    sv('prog_adjust', cur + amt);
    return interaction.editReply(
      `✅ 상금 **${amt >= 0 ? '+' : ''}${amt.toLocaleString()}P** 조정.\n현재 상금 풀: **${progressive.getPool().toLocaleString()}P** (누적 조정 ${(cur + amt).toLocaleString()}P)`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// 관리자 패널 버튼 핸들러
// ──────────────────────────────────────────────────────────────────────────────
// ──────────────────────────────────────────────────────────────────────────────
// 운영기금 셀프 대출 버튼 처리 (대출받기 / 상환하기 / 신용도)
// ──────────────────────────────────────────────────────────────────────────────
async function handleBankLoanButton(interaction, customId) {
  const discordId = interaction.user.id;

  // 📊 신용도 조회
  if (customId === 'bankloan_credit') {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const { score, tier, amount, ratePerDay, cfg } = bankLoan.getTerms(discordId);
    const loan = bankLoan.getActiveBankLoan(discordId);

    const fields = [
      { name: '📊 내 신용점수', value: `**${score}점** — ${tier.emoji} **${tier.name}**`, inline: true },
      {
        name: '🏦 내 대출 조건',
        value: tier.limitMult === 0
          ? '🔴 대출 불가 (300점 이상 필요)'
          : `한도 **${amount.toLocaleString()}P** · 일 이자 **${(ratePerDay * 100).toFixed(2)}%**`,
        inline: true,
      },
    ];

    if (loan) {
      const owed = bankLoan.owedOf(loan);
      const daysHeld = Math.floor((Date.now() / 1000 - loan.created_at) / 86400);
      const overdue = bankLoan.isOverdue(discordId);
      fields.push({
        name: overdue ? '🔴 진행 중 대출 (연체!)' : '🟢 진행 중 대출',
        value:
          `원금 **${loan.principal.toLocaleString()}P** · 총 상환액 **${owed.toLocaleString()}P**\n` +
          `경과 **${daysHeld}일** / 권장기한 **${cfg.dueDays}일**` +
          (overdue ? `\n⚠️ 연체 중 — 신용점수 매일 **-${creditSys.OVERDUE_DAILY_PENALTY}** 차감!` : ''),
        inline: false,
      });
    }

    const logs = creditSys.getRecentLog(discordId, 5);
    if (logs.length > 0) {
      fields.push({
        name: '📜 최근 신용 변동',
        value: logs.map(l => `${l.delta >= 0 ? '🟢 +' : '🔴 '}${l.delta} — ${l.reason} <t:${l.created_at}:R>`).join('\n'),
        inline: false,
      });
    }

    fields.push({ name: '📋 신용등급표', value: creditSys.tierTableText(), inline: false });

    const embed = new EmbedBuilder()
      .setColor(tier.grade <= 2 ? 0x22c55e : tier.grade === 3 ? 0x3b82f6 : tier.grade === 4 ? 0xf59e0b : 0xef4444)
      .setTitle(`📊 ${interaction.user.username}님의 신용도`)
      .addFields(fields)
      .setFooter({ text: '출석 +2/일 · 자동상환 +2/회 · 완납 +10~50 (1일↑ 보유·주1회) · 대출실행 -10 · 연체 -10/일' })
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  }

  // 💳 상환하기 → 금액 입력 모달 (모달은 defer 없이 바로)
  if (customId === 'bankloan_repay') {
    if (require('../freeze').isFrozen(discordId)) {
      return interaction.reply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 }).catch(() => {});
    }
    const loan = bankLoan.getActiveBankLoan(discordId);
    if (!loan) {
      return interaction.reply({ content: '📭 진행 중인 셀프 대출이 없습니다. **🏦 대출받기** 버튼으로 이용해보세요!', flags: 64 }).catch(() => {});
    }
    const owed = bankLoan.owedOf(loan);
    const modal = new ModalBuilder().setCustomId('bankloan_repay_modal').setTitle('💳 셀프 대출 상환');
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('amount')
        .setLabel(`상환 금액 — 총 상환액 ${owed.toLocaleString()}P`)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('비우면 전액 상환')
        .setRequired(false)
    ));
    return interaction.showModal(modal).catch(() => {});
  }

  // 🏦 대출받기 → 조건/유의사항 확인 화면 (동의 후 실행)
  if (customId === 'bankloan_take') {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (require('../freeze').isFrozen(discordId)) {
      return interaction.editReply('🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.');
    }
    const pre = bankLoan.precheckLoan(discordId);
    if (!pre.ok) return interaction.editReply(pre.msg);

    const { cfg, score, tier, amount, ratePerDay } = pre.terms;
    const confirmEmbed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🏦 셀프 대출 신청 확인')
      .setDescription('아래 조건과 유의사항을 확인하고 **동의하고 대출받기**를 눌러주세요.')
      .addFields(
        {
          name: '📋 내 대출 조건',
          value:
            `📊 신용등급 **${tier.emoji} ${tier.name}** (${score}점)\n` +
            `💰 대출금 **${amount.toLocaleString()}P** · 일 이자 **${(ratePerDay * 100).toFixed(2)}%** (단리 누적)\n` +
            `⏰ 상환 권장기한 **${cfg.dueDays}일**`,
          inline: false,
        },
        {
          name: '⚠️ 유의사항',
          value:
            `• 대출 실행 즉시 신용점수 **-10**\n` +
            `• 상환 완료 전까지 잭팟·범프·출석 등 **모든 이벤트 적립의 ${Math.round(cfg.autoRepayRatio * 100)}%**가 자동 상환됩니다\n` +
            `• 권장기한 초과 시 🔴 **연체** — 신용점수 매일 **-${creditSys.OVERDUE_DAILY_PENALTY}** + 뽀찌 하루 3회 제한\n` +
            `• 이자는 매일 계속 쌓입니다 — 오래 끌수록 손해!\n` +
            `• 🚫 **어뷰징 방지**: 완납 신용 보너스는 **1일 이상 보유 + 주 1회**만 지급 — 즉시상환 반복 시 신용점수만 깎입니다\n` +
            `• **1인 1대출** — 완납 전 추가 대출 불가`,
          inline: false,
        },
      )
      .setFooter({ text: '이 화면은 본인에게만 보여요 · 취소해도 불이익 없음' })
      .setTimestamp();

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('bankloan_confirm').setLabel('✅ 동의하고 대출받기').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('bankloan_cancel').setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
    );
    return interaction.editReply({ embeds: [confirmEmbed], components: [confirmRow] });
  }

  // ❌ 대출 신청 취소 (확인 화면)
  if (customId === 'bankloan_cancel') {
    return interaction.update({ content: '❌ 대출 신청을 취소했어요. 필요할 때 언제든 다시 눌러주세요!', embeds: [], components: [] }).catch(() => {});
  }

  // ✅ 동의 → 대출 실행 (확인 화면)
  if (customId === 'bankloan_confirm') {
    try { await interaction.deferUpdate(); } catch { return; }
    if (require('../freeze').isFrozen(discordId)) {
      return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', embeds: [], components: [] });
    }
    const res = bankLoan.takeLoan(discordId, interaction.user.username);
    if (!res.ok) return interaction.editReply({ content: res.msg, embeds: [], components: [] });

    const dueTs = Math.floor(Date.now() / 1000) + res.dueDays * 86400;
    const user = queries.getUser.get(discordId);
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🏦 셀프 대출 실행 완료!')
      .setDescription(`운영기금에서 **${res.amount.toLocaleString()}P**가 즉시 지급되었습니다.`)
      .addFields(
        { name: '💰 대출금',   value: `${res.amount.toLocaleString()}P`, inline: true },
        { name: '📈 일 이자',  value: `${(res.ratePerDay * 100).toFixed(2)}%/일 (단리)`, inline: true },
        { name: '📊 신용등급', value: `${res.tier.emoji} ${res.tier.name} (${res.score}점, 대출 -10)`, inline: true },
        { name: '⏰ 상환 권장기한', value: `**${res.dueDays}일** — <t:${dueTs}:D>까지\n초과 시 🔴 연체: 신용점수 매일 -${creditSys.OVERDUE_DAILY_PENALTY}`, inline: false },
        {
          name: '⚡ 자동 상환',
          value: `대출 상환 완료 전까지 **채팅 잭팟 · 범프 · 출석체크** 적립의 **${Math.round(res.autoRepayRatio * 100)}%**가 자동으로 상환됩니다.`,
          inline: false,
        },
        { name: '💼 현재 잔액', value: `${user.balance.toLocaleString()}P`, inline: false },
      )
      .setFooter({ text: '💳 상환하기 버튼으로 언제든 조기 상환 가능 — 빨리 갚을수록 신용 보너스 UP! (1일 이상 보유·주 1회)' })
      .setTimestamp();
    return interaction.editReply({ content: '', embeds: [embed], components: [] });
  }
}

// 셀프 대출 상환 모달 제출 처리
async function handleBankLoanRepayModal(interaction) {
  try { await interaction.deferReply({ flags: 64 }); } catch { return; }
  const discordId = interaction.user.id;
  if (require('../freeze').isFrozen(discordId)) {
    return interaction.editReply('🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.');
  }

  const loan = bankLoan.getActiveBankLoan(discordId);
  if (!loan) return interaction.editReply('📭 진행 중인 셀프 대출이 없습니다.');

  const owed = bankLoan.owedOf(loan);
  const raw = (interaction.fields.getTextInputValue('amount') || '').replace(/,/g, '').trim();
  const amount = raw === '' ? owed : parseInt(raw);
  if (!Number.isFinite(amount) || amount <= 0) return interaction.editReply('❌ 올바른 금액을 입력하세요.');

  const r = bankLoan.repay(discordId, Math.min(amount, owed), '수동 상환');
  if (!r.ok) return interaction.editReply(`❌ ${r.msg}`);

  const user = queries.getUser.get(discordId);
  const embed = new EmbedBuilder()
    .setColor(r.done ? 0x22c55e : 0x3b82f6)
    .setTitle(r.done ? '🎉 대출 전액 상환 완료!' : '💳 대출 일부 상환 완료')
    .addFields(
      { name: '상환액', value: `${r.paid.toLocaleString()}P`, inline: true },
      { name: r.done ? '상태' : '잔여 상환액', value: r.done ? '✅ 상환 완료' : `${r.owedAfter.toLocaleString()}P`, inline: true },
      { name: '💼 현재 잔액', value: `${user.balance.toLocaleString()}P`, inline: true },
    )
    .setTimestamp();
  if (r.done && r.credit) {
    embed.addFields({
      name: '📊 신용점수 상승!',
      value: `+${r.credit.delta} → **${r.credit.after}점** (${creditSys.tierLabel(r.credit.after)})`,
      inline: false,
    });
  } else if (r.done && r.noBonusReason) {
    const reasonText = r.noBonusReason === 'min_hold'
      ? `당일 상환은 완납 보너스가 없어요 (${creditSys.REPAY_BONUS_MIN_DAYS}일 이상 보유 시 지급)`
      : `최근 ${creditSys.REPAY_BONUS_COOLDOWN_DAYS}일 내 완납 보너스를 이미 받았어요 (주 1회)`;
    embed.addFields({ name: '📊 완납 보너스 미지급', value: reasonText, inline: false });
  }
  return interaction.editReply({ embeds: [embed] });
}

async function handleAdminPanelButton(interaction, customId) {
  const makeModal = (id, title, fields) => {
    const modal = new ModalBuilder().setCustomId(`apm_${id}`).setTitle(title);
    for (const f of fields) {
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId(f.id).setLabel(f.label).setStyle(f.style || TextInputStyle.Short)
          .setPlaceholder(f.placeholder || '').setRequired(f.required !== false)
      ));
    }
    return modal;
  };

  // 통합복권이 1개면 그 번호를 placeholder로 힌트
  const _uni = require('../lottery-panel').getUnifiedItems();
  const _defLotto = _uni.length ? String(_uni[0].id) : '현황 #번호';

  const modals = {
    ap_give:         () => makeModal('give',         '💰 포인트 지급',    [{ id: 'userId', label: '유저 ID (Discord ID)', placeholder: '123456789...' }, { id: 'amount', label: '금액 (P)' }]),
    ap_take:         () => makeModal('take',         '💸 포인트 차감',    [{ id: 'userId', label: '유저 ID' }, { id: 'amount', label: '금액 (P)' }]),
    ap_adjust:       () => makeModal('adjust',       '⚖️ 잔액 직접 설정', [{ id: 'userId', label: '유저 ID' }, { id: 'amount', label: '설정 잔액 (P)' }]),
    ap_userinfo:     () => makeModal('userinfo',     '🔍 유저 조회',      [{ id: 'userId', label: '유저 ID' }]),
    ap_addgame:      () => makeModal('addgame',      '🎰 게임 추가',      [{ id: 'gameId', label: '게임 ID' }, { id: 'name', label: '게임 이름' }, { id: 'tableKey', label: 'PP 테이블 키' }]),
    ap_removegame:   () => makeModal('removegame',   '🗑️ 게임 제거',      [{ id: 'gameId', label: '게임 ID' }]),
    ap_commission:   () => makeModal('commission',   '📊 수수료 설정',    [{ id: 'gameId', label: '게임 ID' }, { id: 'rate', label: '수수료 % (예: 5)' }]),
    ap_panel:        () => makeModal('panel',        '📋 배팅패널 생성',  [{ id: 'gameId', label: '게임 ID' }, { id: 'channelId', label: '채널 ID' }]),
    ap_addch:        () => makeModal('addch',        '📣 채널 추가/제외',  [{ id: 'channelId', label: '채널 ID' }, { id: 'type', label: '타입 (chat/voice/both/제외)', placeholder: 'both' }]),
    ap_removech:     () => makeModal('removech',     '🚫 채널 제거',      [{ id: 'channelId', label: '채널 ID' }]),
    ap_setreward:    () => makeModal('setreward',    '⚙️ 보상 설정',      [{ id: 'type', label: '타입 (chat/voice)' }, { id: 'points', label: '포인트 (0=비활성화)' }]),
    ap_loanapprove:  () => makeModal('loanapprove',  '✅ 대출 승인',      [{ id: 'loanId', label: '대출 ID' }]),
    ap_loanreject:   () => makeModal('loanreject',   '❌ 대출 거절',      [{ id: 'loanId', label: '대출 ID' }]),
    ap_forcecollect: () => makeModal('forcecollect', '💪 강제 징수',      [{ id: 'userId', label: '유저 ID' }]),
    ap_adminloan:  () => makeModal('adminloan',  '💳 관리자 대출 제의', [{ id: 'userId', label: '유저 ID 또는 닉네임' }, { id: 'amount', label: '대출 금액 (P)' }, { id: 'rate', label: '이자율 % (기본 5)', placeholder: '5', required: false }, { id: 'days', label: '기간 (일, 미입력=무기한)', placeholder: '무기한', required: false }]),
    ap_itemgive:   () => makeModal('itemgive',   '🎁 아이템 지급', [{ id: 'userId', label: '유저 ID 또는 닉네임' }, { id: 'itemId', label: '아이템 ID (숫자)' }, { id: 'qty', label: '수량 (기본 1)', placeholder: '1', required: false }]),
    ap_itemdelete: () => makeModal('itemdelete', '🧹 인벤토리 삭제', [{ id: 'userId', label: '유저 ID 또는 닉네임' }, { id: 'itemId', label: '아이템 ID (all=전체)', placeholder: 'all' }]),
    ap_reset:        () => makeModal('reset',        '♻️ 경제 초기화',    [{ id: 'keep', label: '지급 시드 잔액 (기본 0)', placeholder: '0' }, { id: 'full', label: '전체초기화 Y (인벤/칭호/과제/역할)', placeholder: 'N — 비우면 잔액만' }, { id: 'confirm', label: '"경제초기화확인" 입력' }]),
    // ── 신규 기능 ──
    ap_air_draw:     () => makeModal('air_draw',     '🎉 에어드랍 추첨 실행', [{ id: 'count', label: '당첨 인원수' }, { id: 'total', label: '분배할 총 포인트 (P)' }]),
    ap_redist:       () => makeModal('redist',       '♻️ 포인트 재분배',  [{ id: 'count', label: '분배받을 당첨 인원수' }]),
    ap_attend_cfg:   () => makeModal('attend_cfg',   '📅 출석 설정',      [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'reward', label: '출석 보상 (P)', placeholder: '15', required: false }]),
    ap_bump_cfg:     () => makeModal('bump_cfg',     '🚀 범프 설정',      [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'reward', label: '범프 보상 (P)', placeholder: '100', required: false }, { id: 'streak_every', label: '연속보너스 기준 횟수 (0=끄기)', placeholder: '5', required: false }, { id: 'streak_bonus', label: '연속보너스 금액 (P)', placeholder: '300', required: false }]),
    ap_attend_rank_cfg:   () => makeModal('attend_rank_cfg',   '🏆 출석 등수보상 설정', [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'rank1', label: '1등 보상 (P)', placeholder: '100', required: false }, { id: 'rank2', label: '2등 보상 (P)', placeholder: '50', required: false }, { id: 'rank3', label: '3등 보상 (P)', placeholder: '30', required: false }]),
    ap_attend_streak_cfg: () => makeModal('attend_streak_cfg', '🔥 연속출석 보너스 설정', [{ id: 'days', label: '기준 연속일수 (0=끄기)', placeholder: '7', required: false }, { id: 'bonus', label: '보너스 금액 (P)', placeholder: '500', required: false }, { id: 'floor', label: '연속 초기화 기준일 (YYYY-MM-DD, 0=해제)', placeholder: '예: 2026-07-07 → 이전 기록 연속 제외', required: false }]),
    ap_payback_cfg:  () => makeModal('payback_cfg',  '💸 페이백 설정',    [{ id: 'enabled', label: '자동지급 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'hour', label: '지급 시각 (KST 0~23시)', placeholder: '10', required: false }, { id: 'cap', label: '페이백 최대 한도 (P)', placeholder: '50000', required: false }]),
    ap_comp_cfg:     () => makeModal('comp_cfg',     '💎 롤링 콤프 설정',  [{ id: 'enabled', label: '자동지급 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'rate', label: '콤프율 % (예: 3)', placeholder: '3', required: false }, { id: 'hour', label: '지급 시각 시 (KST 0~23)', placeholder: '10', required: false }, { id: 'minute', label: '지급 시각 분 (0~59)', placeholder: '30', required: false }]),
    ap_jackpot_cfg:  () => makeModal('jackpot_cfg',  '🎰 채팅 잭팟 설정', [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'chance', label: '당첨 확률 % (예: 2)', placeholder: '2', required: false }, { id: 'min', label: '최소 당첨금 (P)', placeholder: '1', required: false }, { id: 'max', label: '최대 당첨금 (P)', placeholder: '55', required: false }, { id: 'cooldown', label: '쿨다운 (초)', placeholder: '60', required: false }]),
    ap_jackpot_drop: () => makeModal('jackpot_drop', '🎁 잭팟 아이템 드랍', [{ id: 'timeout', label: '탐아권 1분 드랍 확률 % (0=끄기)', placeholder: '예: 10', required: false }, { id: 'defense', label: '방어권 1분 드랍 확률 % (0=끄기)', placeholder: '예: 10', required: false }]),
    ap_lotto_refill: () => makeModal('lotto_refill', '🔄 복권 리필',      [{ id: 'itemId', label: '복권 번호 (🎰 복권관리 참고)', placeholder: _defLotto }, { id: 'qty', label: '리필 수량 (비우면 오늘 판매량 전량 리셋)', placeholder: '예: 50', required: false }]),
    // ── 🎰 통합복권 관리 GUI 모달 ──
    lotto_new:         () => makeModal('lotto_new',         '➕ 통합복권 생성',    [{ id: 'name', label: '복권 이름' }, { id: 'price', label: '1장 가격 (P)', placeholder: '예: 300' }, { id: 'daily', label: '하루 판매 한도 (0=무제한)', placeholder: '0', required: false }]),
    lotto_edit:        () => makeModal('lotto_edit',        '✏️ 복권 이름/가격 수정', [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'name', label: '새 이름 (비우면 유지)', required: false }, { id: 'price', label: '새 가격 P (비우면 유지)', required: false }, { id: 'daily', label: '하루한정 (비우면 유지)', required: false }]),
    lotto_delprize:    () => makeModal('lotto_delprize',    '🗑️ 상품 삭제',       [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'idx', label: '삭제할 상품 번호 (현황의 1,2,3..)', placeholder: '예: 3' }]),
    lotto_delete:      () => makeModal('lotto_delete',      '❌ 복권 삭제',        [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'confirm', label: '"삭제" 입력 시 완전 삭제', placeholder: '삭제' }]),
    lotto_toggle:      () => makeModal('lotto_toggle',      '🔘 활성/비활성 토글',  [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }]),
    lotto_refill_g:    () => makeModal('lotto_refill',      '🔄 복권 리필',        [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'qty', label: '리필 수량 (비우면 전량 리셋)', required: false }]),
    lotto_add_timeout: () => makeModal('lotto_add_timeout', '⏱️ 탐아권 상품 추가',  [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'pct', label: '당첨 확률 % (예: 10)' }, { id: 'prize', label: '지급할 탐아권 아이템 번호', placeholder: '예: 7' }]),
    lotto_add_defense: () => makeModal('lotto_add_defense', '🛡️ 방어권 상품 추가',  [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'pct', label: '당첨 확률 % (예: 10)' }, { id: 'prize', label: '지급할 방어권 아이템 번호', placeholder: '예: 8' }]),
    lotto_add_role:    () => makeModal('lotto_add_role',    '🎭 역할 상품 추가',    [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'pct', label: '당첨 확률 % (예: 5)' }, { id: 'roleId', label: '역할 ID (역할 우클릭→ID 복사)' }, { id: 'days', label: '지속 일수 (기본 7)', required: false }, { id: 'max', label: '정원 (0=무제한)', required: false }]),
    lotto_add_refund:  () => makeModal('lotto_add_refund',  '💰 환급 상품 추가',    [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'pct', label: '당첨 확률 % (예: 20)' }, { id: 'back', label: '환급 비율 % — 구매액의 (예: 50)' }]),
    ap_boost_cfg:    () => makeModal('boost_cfg',    '⚡ 부스트 설정',     [{ id: 'cost', label: '사용 비용 (P)', placeholder: '100', required: false }, { id: 'mult', label: '적립 배율 (예: 3)', placeholder: '3', required: false }, { id: 'hours', label: '지속 시간 (시간)', placeholder: '24', required: false }]),
    ap_bankloan_cfg: () => makeModal('bankloan_cfg', '🏦 셀프대출 설정',   [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'amount', label: '기본 대출금액 (P, 3등급 기준)', placeholder: '10000', required: false }, { id: 'rate', label: '기본 일이자율 % (예: 1)', placeholder: '1', required: false }, { id: 'autorepay', label: '자동상환 비율 % (잭팟/범프/출석)', placeholder: '50', required: false }, { id: 'duedays', label: '상환 권장기한 (일, 초과 시 연체)', placeholder: '14', required: false }]),
    ap_credit_adjust:() => makeModal('credit_adjust','📊 신용도 조정',     [{ id: 'userId', label: '유저 ID 또는 닉네임' }, { id: 'adjust', label: '조정값 (+50 / -30 / =700 / 삭제)', placeholder: '삭제 입력 시 변동기록 전체 삭제 (점수 유지)' }, { id: 'reason', label: '사유', placeholder: '예: 이벤트 보상', required: false }]),
    ap_slot_rtp:     () => {
      const cur = k => { const r = queries.getSetting.get('slot_rtp_' + k); return (r && r.value) || '92'; };
      return makeModal('slot_rtp', '🎛️ 슬롯 RTP 설정 (80~99%)', [
        { id: 'sugarpop', label: '🍭 슈가팝 보난자 RTP %', placeholder: cur('sugarpop'), required: false },
        { id: 'thunder',  label: '⚡ 갓 오브 썬더 RTP %',  placeholder: cur('thunder'),  required: false },
        { id: 'wolfmoon', label: '🐺 와일드 문 RTP %',     placeholder: cur('wolfmoon'), required: false },
        { id: 'sevens',   label: '🔥 슈퍼 세븐 RTP %',     placeholder: cur('sevens'),   required: false },
        { id: 'gemrush',  label: '💎 젬 러시 RTP %',       placeholder: cur('gemrush'),  required: false },
      ]);
    },

    // ── 🎁 상점 아이템 CRUD ──
    ap_shopadd:   () => makeModal('shopadd',   '➕ 아이템 추가', [{ id: 'name', label: '아이템 이름' }, { id: 'price', label: '가격 (P)' }, { id: 'type', label: '타입 (general/timeout/defense)', placeholder: 'general', required: false }, { id: 'minutes', label: '지속 분 (timeout/defense 전용)', placeholder: '예: 10', required: false }, { id: 'stock', label: '재고 (-1=무제한)', placeholder: '-1', required: false }]),
    ap_shopedit:  () => makeModal('shopedit',  '✏️ 아이템 수정', [{ id: 'itemId', label: '아이템 번호 (#)' }, { id: 'name', label: '새 이름 (비우면 유지)', required: false }, { id: 'price', label: '새 가격 (비우면 유지)', required: false }, { id: 'stock', label: '새 재고 (-1=무제한, 비우면 유지)', required: false }, { id: 'enabled', label: '활성화 (1/0, 비우면 유지)', required: false }]),
    ap_shopdel:   () => makeModal('shopdel',   '🗑️ 아이템 삭제', [{ id: 'itemId', label: '아이템 번호 (#)' }, { id: 'confirm', label: '"삭제" 입력 시 완전 삭제', placeholder: '삭제' }]),
    ap_shoptoggle:() => makeModal('shoptoggle','🔘 활성/비활성 토글', [{ id: 'itemId', label: '아이템 번호 (#)' }]),

    // ── 🛡️ 보안 설정 ──
    ap_sec_automod: () => makeModal('sec_automod', '🤬 자동검열 (1=켜기/0=끄기/빈칸=유지)', [{ id: 'invite', label: '타서버 초대링크', placeholder: '1 또는 0', required: false }, { id: 'spam', label: '도배/스팸', required: false }, { id: 'mention', label: '전체멘션 시도', required: false }, { id: 'profanity', label: '욕설', required: false }, { id: 'phishing', label: '피싱/해킹', required: false }]),
    ap_sec_antinuke: () => makeModal('sec_antinuke', '💥 테러방지 설정', [{ id: 'enabled', label: '전체 활성화 (1/0, 빈칸=유지)', required: false }, { id: 'threshold', label: '임계 횟수 (예: 3)', required: false }, { id: 'window', label: '감지 시간창 (초, 예: 10)', required: false }, { id: 'suspicious_bot', label: '의심봇 감지 (1/0)', required: false }]),
    ap_sec_timeout_cfg: () => makeModal('sec_timeout_cfg', '⏱️ 자동검열 타임아웃(분)', [{ id: 'min', label: '적발 시 타임아웃 (분)', placeholder: '10' }]),
    ap_sec_logch: () => makeModal('sec_logch', '📋 로그채널 지정', [{ id: 'kind', label: '종류 (punish/chat/user/role)', placeholder: 'punish' }, { id: 'channelId', label: '채널 ID', placeholder: '현재 채널=비움', required: false }]),

    // ── 🛡️ 모더레이션 ──
    ap_mod_warn:      () => makeModal('mod_warn',      '⚠️ 경고 추가',   [{ id: 'userId', label: '유저 ID' }, { id: 'reason', label: '사유', required: false }]),
    ap_mod_warnlist:  () => makeModal('mod_warnlist',  '📜 경고 목록',   [{ id: 'userId', label: '유저 ID' }]),
    ap_mod_timeout:   () => makeModal('mod_timeout',   '⏱️ 타임아웃',    [{ id: 'userId', label: '유저 ID' }, { id: 'minutes', label: '시간(분) 최대 40320', placeholder: '10' }, { id: 'reason', label: '사유', required: false }]),
    ap_mod_untimeout: () => makeModal('mod_untimeout', '🔓 타임아웃 해제', [{ id: 'userId', label: '유저 ID' }]),
    ap_mod_purge:     () => makeModal('mod_purge',     '🧹 메시지 청소',  [{ id: 'count', label: '삭제 개수 (1~100)', placeholder: '50' }]),
    ap_mod_kick:      () => makeModal('mod_kick',      '👢 추방',        [{ id: 'userId', label: '유저 ID' }, { id: 'reason', label: '사유', required: false }]),
    ap_mod_ban:       () => makeModal('mod_ban',       '⛔ 차단(밴)',    [{ id: 'userId', label: '유저 ID' }, { id: 'reason', label: '사유', required: false }]),
    ap_mod_quar:      () => makeModal('mod_quar',      '🚷 격리',        [{ id: 'userId', label: '유저 ID' }, { id: 'reason', label: '사유', required: false }]),
    ap_mod_unquar:    () => makeModal('mod_unquar',    '✅ 격리 해제',    [{ id: 'userId', label: '유저 ID' }]),
    ap_mod_verbal:    () => makeModal('mod_verbal',    '🗯️ 구두경고(익명 DM)', [{ id: 'userId', label: '유저 ID' }, { id: 'text', label: '경고 내용', style: TextInputStyle.Paragraph }]),

    // ── ⚙️ 서버설정: 환영 메시지 ──
    ap_welcome_cfg: () => makeModal('welcome_cfg', '👋 환영 메시지 설정', [{ id: 'channelId', label: '환영 채널 ID' }, { id: 'message', label: '문구 ({유저}/{서버}/\\n, 비우면 기본)', style: TextInputStyle.Paragraph, required: false }, { id: 'roleId', label: '지정 역할 ID (비우면 입장 즉시)', required: false }]),
  };

  // ── 신규 이벤트 기능: 봇 소유자 전용 게이트 ──
  if (customId === 'ap_air_start' || customId === 'ap_air_draw' || customId === 'ap_redist') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      await interaction.reply({ content: '🔒 추첨/재분배는 봇 소유자 전용입니다.', flags: 64 }).catch(() => {});
      return;
    }
  }

  // 🎰 ap_prog: 프로그레시브 잭팟 관리 GUI 띄우기
  if (customId === 'ap_prog') {
    const progCmd = interaction.client.commands.get('프로그레시브');
    await interaction.reply({
      embeds: [progressive.statusEmbed()],
      components: progCmd ? progCmd.buildRows() : [],
      flags: 64,
    }).catch(() => {});
    return;
  }

  // 🪂 ap_air_start: 에어드랍 추첨 대상 수집 시작 (모달 없이 즉시)
  if (customId === 'ap_air_start') {
    const res = airdrop.startCollect(interaction.guild);
    const sent = await interaction.channel.send({ embeds: [airdrop.getStatusEmbed()] }).catch(() => null);
    if (sent) airdrop.attachStatusMessage(sent);   // 실시간 인원 갱신
    await interaction.reply({ content: `✅ 추첨 수집 시작 (온라인 ${res.online}명 / 풀 ${res.total}명). 인원은 실시간 갱신돼요. 마감하려면 **🎉 추첨 실행**.`, flags: 64 }).catch(() => {});
    return;
  }

  // 📊 ap_newstatus: 신규 기능 설정값 현황
  if (customId === 'ap_newstatus') {
    const gv = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const onoff = v => (v === '0' ? '🔴 OFF' : '🟢 ON');
    const air = airdrop.getStatus();
    const embed = new EmbedBuilder()
      .setColor(0x8b5cf6)
      .setTitle('📊 신규 기능 현황')
      .addFields(
        { name: '📅 출석체크', value: `${onoff(gv('attendance_enabled', '1'))} | 보상 **${parseInt(gv('attendance_reward', '1000')).toLocaleString()}P**`, inline: false },
        { name: '🏆 출석 등수보상', value: `${onoff(gv('attendance_rank_enabled', '0'))} | 1등 **${parseInt(gv('attend_rank1_reward', '5000')).toLocaleString()}P** · 2등 **${parseInt(gv('attend_rank2_reward', '3000')).toLocaleString()}P** · 3등 **${parseInt(gv('attend_rank3_reward', '2000')).toLocaleString()}P** | 그외 기본보상`, inline: false },
        { name: '🔥 연속출석 보너스', value: `${parseInt(gv('attend_streak_days', '7')) > 0 ? '🟢 ON' : '🔴 OFF'} | **${parseInt(gv('attend_streak_days', '7'))}일** 연속마다 **+${parseInt(gv('attend_streak_bonus', '5000')).toLocaleString()}P**${gv('attend_streak_floor_date', '') ? ` | 기준일 **${gv('attend_streak_floor_date', '')}**` : ''}`, inline: false },
        { name: '🚀 범프', value: `${onoff(gv('bump_enabled', '1'))} | 보상 **${parseInt(gv('bump_reward', '5000')).toLocaleString()}P** | 연속보너스 ${parseInt(gv('bump_streak_every', '5')) > 0 ? `🟢 누적 **${parseInt(gv('bump_streak_every', '5'))}회**마다 **+${parseInt(gv('bump_streak_bonus', '10000')).toLocaleString()}P**` : '🔴 OFF'}`, inline: false },
        { name: '💸 페이백', value: `${onoff(gv('payback_enabled', '1'))} | 매일 KST **${String(parseInt(gv('payback_hour', '10'))).padStart(2, '0')}:${String(parseInt(gv('payback_minute', '0'))).padStart(2, '0')}** 자동지급 | 손실 10% (최대 ${parseInt(gv('payback_max_cap', '5000000')).toLocaleString()}P)`, inline: false },
        { name: '💎 롤링 콤프', value: `${onoff(gv('comp_enabled', '1'))} | 매일 KST **${String(parseInt(gv('comp_hour', '10'))).padStart(2, '0')}:${String(parseInt(gv('comp_minute', '30'))).padStart(2, '0')}** 자동지급 | 베팅 턴오버의 **${+(parseFloat(gv('comp_rate', '0.5'))).toFixed(2)}%**`, inline: false },
        { name: '🎰 채팅 잭팟', value: `${onoff(gv('chat_jackpot_enabled', '1'))} | 확률 **${(parseFloat(gv('chat_jackpot_chance', '0.02')) * 100).toFixed(2)}%** | ${parseInt(gv('chat_jackpot_min', '1')).toLocaleString()}~${parseInt(gv('chat_jackpot_max', '1000')).toLocaleString()}P | 쿨다운 ${Math.round(parseInt(gv('chat_jackpot_cooldown_ms', '60000')) / 1000)}초`, inline: false },
        { name: '♻️ 포인트 재분배', value: `몰수 기준 **${gv('redist_seize_days', '7')}일** 무활동 | 분배 대상 최근 **${gv('redist_active_days', '2')}일** 활동자`, inline: false },
        { name: '🏦 셀프대출', value: `${onoff(gv('bank_loan_enabled', '1'))} | 기본 **${parseInt(gv('bank_loan_amount', '100000')).toLocaleString()}P** · 일이자 **${parseFloat(gv('bank_loan_rate', '1'))}%** | 자동상환 **${parseFloat(gv('bank_loan_autorepay', '50'))}%** | 권장기한 **${parseInt(gv('bank_loan_due_days', '14'))}일**`, inline: false },
        { name: '🪂 에어드랍 수집', value: air.active ? `🟢 수집중 (풀 ${air.size}명)` : '🔴 비활성', inline: false },
        { name: '🎰 슬롯 RTP', value: (() => {
          const se = require('../slot-engine');
          return se.GAME_ORDER.map(g => `${se.GAMES[g].emoji} **${gv('slot_rtp_' + g, '92')}%**`).join(' · ') + ' | 🎛️ 슬롯 RTP 버튼으로 변경 (기본 92)';
        })(), inline: false },
      )
      .setTimestamp();
    await interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    return;
  }

  // ── 🏅 레벨 · 🎫 티켓 · 💤 감쇠 (레벨·티켓 카테고리) ──
  if (customId === 'ap_lvl_status') {
    const gv = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const onoff = v => v === '0' ? '🔴 OFF' : '🟢 ON';
    const top = queries.rankLifetime.all(5, 0);
    const topStr = top.length ? top.map((u, i) => `${i + 1}. ${u.username || u.discord_id} — Lv.${level.levelOfXp(queries, u.lifetime_xp)} (${(u.lifetime_xp || 0).toLocaleString()}XP)`).join('\n') : '아직 없음';
    const emb = new EmbedBuilder().setColor(0x22d3ee).setTitle('🏅 레벨 현황').addFields(
      { name: '기능', value: `${onoff(gv('level_enabled', '1'))} | 공식 **${gv('level_formula', 'mee6')}** | 배수 **${gv('level_xp_mult', '1')}x**`, inline: false },
      { name: '누적 모드', value: gv('level_stack_mode', '1') === '0' ? '최고 역할만' : '누적(전부)', inline: true },
      { name: '알림', value: gv('level_announce_mode', 'current'), inline: true },
      { name: 'XP 집계', value: '`' + gv('level_xp_types', 'chat_reward,voice_reward,attendance,bump_reward,invite_reward,daily') + '`', inline: false },
      { name: 'TOP 5', value: topStr, inline: false },
    ).setFooter({ text: '세부 변경: 기능설정 탭(exe) 또는 /레벨관리 설정' });
    await interaction.reply({ embeds: [emb], flags: 64 }).catch(() => {});
    return;
  }
  if (customId === 'ap_lvl_rewards') {
    const rows = queries.listLevelRewards.all();
    const txt = rows.length ? rows.map(r => `• Lv.${r.level} → <@&${r.role_id}>`).join('\n') : '설정된 보상 역할이 없어요. `/레벨관리 보상추가`';
    await interaction.reply({ content: '🎁 **레벨 보상 역할**\n' + txt, flags: 64 }).catch(() => {});
    return;
  }
  if (customId === 'ap_lvl_sync') {
    await interaction.reply({ content: '⏳ 전원 역할 동기화 시작... (천천히 진행돼요)', flags: 64 }).catch(() => {});
    try {
      const res = await level.syncAllRoles(interaction.guild, async (d, t) => { try { await interaction.editReply(`⏳ 동기화 중... ${d}/${t}`); } catch (_) {} });
      await interaction.editReply(`✅ 역할 동기화 완료 — 대상 ${res.total}명, 변경 ${res.changed}명${res.warned ? `, ⚠️ 위계부족 ${res.warned}건` : ''}`).catch(() => {});
    } catch (e) { await interaction.editReply('❌ 동기화 실패: ' + e.message).catch(() => {}); }
    return;
  }
  if (customId === 'ap_tkt_stats') {
    const tkq = require('../ticket-db').tq(require('../database').getGuildBundle(interaction.guildId).db);
    const all = tkq.countAll.get().c, open = tkq.countOpen.get().c, st = tkq.avgStars.get();
    const dsec = s => s == null ? '-' : (s < 60 ? Math.round(s) + '초' : s < 3600 ? Math.round(s / 60) + '분' : (s / 3600).toFixed(1) + '시간');
    const emb = new EmbedBuilder().setColor(0x5865F2).setTitle('🎫 티켓 통계').addFields(
      { name: '전체', value: String(all), inline: true }, { name: '열림', value: String(open), inline: true }, { name: '닫힘', value: String(all - open), inline: true },
      { name: '평균 첫응답', value: dsec(tkq.avgFirstResp.get().a), inline: true }, { name: '평균 처리', value: dsec(tkq.avgHandle.get().a), inline: true },
      { name: '평균 별점', value: st.c ? `⭐${Number(st.a).toFixed(2)} (${st.c})` : '없음', inline: true });
    await interaction.reply({ embeds: [emb], flags: 64 }).catch(() => {});
    return;
  }
  if (customId === 'ap_tkt_panels') {
    const tkq = require('../ticket-db').tq(require('../database').getGuildBundle(interaction.guildId).db);
    const ps = tkq.listPanels.all();
    const txt = ps.length ? ps.map(p => `• #${p.id} **${p.name || '(이름없음)'}** — 인당 ${p.max_per_user} · 피드백 ${p.feedback ? 'ON' : 'OFF'}${p.form_id ? ' · 폼#' + p.form_id : ''}`).join('\n') : '패널 없음 — `/티켓설정 자동설치`';
    await interaction.reply({ content: '🎫 **티켓 패널**\n' + txt, flags: 64 }).catch(() => {});
    return;
  }
  if (customId === 'ap_decay_status') {
    const gv = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const on = gv('decay_enabled', '0') === '1';
    const emb = new EmbedBuilder().setColor(on ? 0xef4444 : 0x64748b).setTitle('💤 비활성 포인트 감쇠').addFields(
      { name: '상태', value: on ? '🟢 ON' : '🔴 OFF (기본)', inline: true },
      { name: '기준', value: `${gv('decay_days', '2')}일 무활동`, inline: true },
      { name: '감쇠량', value: parseFloat(gv('decay_pct', '5')) > 0 ? `잔액 ${gv('decay_pct', '5')}%` : `${parseInt(gv('decay_amount', '0')).toLocaleString()}P`, inline: true },
      { name: '주기', value: `${gv('decay_interval_hours', '24')}시간`, inline: true },
      { name: '최소/바닥', value: `min ${gv('decay_min', '1')} / floor ${gv('decay_floor', '0')}`, inline: true },
    ).setFooter({ text: '켜기/비율: 기능설정 탭(exe)의 「비활성 감쇠」 · 즉시 실행: exe 티켓·레벨 탭' });
    await interaction.reply({ embeds: [emb], flags: 64 }).catch(() => {});
    return;
  }

  // 버튼 → 정보 표시형 (모달 없이)
  if (customId === 'ap_chlist') {
    const channels = queries.getAllowedChannels.all();
    const typeLabel = { chat: '💬 채팅', voice: '🔊 보이스', both: '🔀 채팅+보이스' };

    const wl = channels.filter(c => c.channel_type !== 'blacklist');
    const bl = channels.filter(c => c.channel_type === 'blacklist');
    const chatChs  = wl.filter(c => c.channel_type === 'chat'  || c.channel_type === 'both');
    const voiceChs = wl.filter(c => c.channel_type === 'voice' || c.channel_type === 'both');

    const wlLines = wl.length
      ? wl.map(c => `${typeLabel[c.channel_type] || '?'} <#${c.channel_id}>`).join('\n')
      : '(없음 → 전체 채널 적립 허용)';
    const blLines = bl.length
      ? bl.map(c => `🚫 <#${c.channel_id}> \`${c.channel_name || c.channel_id}\``).join('\n')
      : '(없음)';

    const text =
      `**[적립 허용 화이트리스트]**\n${wlLines}\n` +
      `💬 채팅: ${chatChs.length === 0 ? '전체 허용' : `${chatChs.length}개만`} · 🔊 보이스: ${voiceChs.length === 0 ? '전체 허용' : `${voiceChs.length}개만`}\n\n` +
      `**[적립 제외 블랙리스트]** (이 채널은 적립 안 됨)\n${blLines}`;

    await interaction.reply({ content: `📋 **채널 목록**\n${text}`, flags: 64 }).catch(() => {});
    return;
  }

  if (customId === 'ap_rewards') {
    const chatRow  = queries.getSetting.get('chat_reward');
    const voiceRow = queries.getSetting.get('voice_reward');
    const text = [
      `💬 채팅 보상: **${chatRow ? chatRow.value : '0'}P** / 분`,
      `🔊 보이스 보상: **${voiceRow ? voiceRow.value : '0'}P** / 분`,
    ].join('\n');
    await interaction.reply({ content: text, flags: 64 }).catch(() => {});
    return;
  }

  if (customId === 'ap_loanlist') {
    const loans = queries.getAllActiveLoans.all();
    const text = loans.length === 0 ? '📭 활성 대출 없음' :
      loans.slice(0, 15).map(l => {
        const owed = l.remaining + calcInterest(l.principal, l.interest_rate, l.created_at, l.due_date, l.lender_id === '1504131193157849118');
        return `**#${l.id}** <@${l.borrower_id}> | ${loanStatusText(l)} | ${owed.toLocaleString()}P`;
      }).join('\n');
    await interaction.reply({ content: text, flags: 64 }).catch(() => {});
    return;
  }

  // 📦 ap_shoplist: 상점 목록
  if (customId === 'ap_shoplist') {
    const items = queries.getAllShopItems.all();
    if (!items.length) { await interaction.reply({ content: '📭 등록된 아이템이 없습니다.', flags: 64 }).catch(() => {}); return; }
    const TYPE_LABEL = { general: '일반', timeout: '⏱️TO', defense: '🛡️방', admin: '🔒관' };
    const itemLines = items.map(i => `\`#${i.id}\` ${i.name} — ${i.price.toLocaleString()}P [${TYPE_LABEL[i.item_type] || i.item_type}]${i.stock === -1 ? '' : ' 재고:' + i.stock}`).join('\n');
    const chunks = []; let cur = '📦 **상점 아이템 목록**\n';
    for (const ln of itemLines.split('\n')) { if (cur.length + ln.length + 1 > 1900) { chunks.push(cur); cur = ''; } cur += ln + '\n'; }
    if (cur.trim()) chunks.push(cur);
    await interaction.reply({ content: chunks[0], flags: 64 }).catch(() => {});
    for (let i = 1; i < chunks.length; i++) await interaction.followUp({ content: chunks[i], flags: 64 }).catch(() => {});
    return;
  }

  // 🎰 ap_lotto_status: 통합복권 관리 GUI (프로그레시브식 버튼 관리)
  if (customId === 'ap_lotto_status') {
    const lp = require('../lottery-panel');
    await interaction.reply({ embeds: [lp.statusEmbed(interaction.guild)], components: lp.buildRows(), flags: 64, allowedMentions: { parse: [] } }).catch(() => {});
    return;
  }
  // 🔃 복권관리 새로고침
  if (customId === 'lotto_refresh') {
    const lp = require('../lottery-panel');
    await interaction.update({ embeds: [lp.statusEmbed(interaction.guild)], components: lp.buildRows() }).catch(() => {});
    return;
  }

  // 📢 ap_announce: 공지 발송 (소유자 전용)
  if (customId === 'ap_announce') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      await interaction.reply({ content: '🔒 봇 소유자 전용입니다.', flags: 64 }).catch(() => {}); return;
    }
    const annModal = new ModalBuilder().setCustomId('apm_announce').setTitle('📢 공지 발송');
    annModal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('title').setLabel('공지 제목').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('content').setLabel('공지 내용').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(2000)),
    );
    await interaction.showModal(annModal).catch(() => {}); return;
  }

  // 📊 ap_sec_status: 보안 설정 현황 (자동검열/테러방지/로그채널)
  if (customId === 'ap_sec_status') {
    const security = require('../security');
    const gS = k => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : ''; };
    const amOn = k => security.automodOn(k) ? '✅' : '❌';
    const anOn = k => security.antinukeActionOn(k) ? '✅' : '❌';
    const logCh = k => { const v = gS(k); return v ? `<#${v}>` : '없음'; };
    const embed = new EmbedBuilder().setColor(0x2fbf84).setTitle('🛡️ 보안 설정 현황')
      .setDescription(
        `**초기설정**: ${security.isSetup() ? '완료 ✅' : '미완료 ❌ (`/시작하기` 먼저)'}\n\n` +
        `**로그 라우팅**\n· 처벌 ${logCh('sec_log_channel')} · 채팅 ${logCh('log_chat_channel')} · 유저 ${logCh('log_user_channel')} · 역할 ${logCh('log_role_channel')}\n\n` +
        `**자동검열** (타임아웃 ${Math.round(security.automodTimeoutMs() / 60000)}분)\n` +
        `· 초대링크 ${amOn('invite')} · 도배 ${amOn('spam')} · 전체멘션 ${amOn('mention')} · 욕설 ${amOn('profanity')} · 피싱 ${amOn('phishing')}\n\n` +
        `**테러방지**: 전체 ${security.antinukeOn() ? '✅' : '❌'} (임계 ${security.antinukeThreshold()}회/${Math.round(security.antinukeWindowMs() / 1000)}초)\n` +
        `· 채널삭제 ${anOn('channel_delete')} · 역할삭제 ${anOn('role_delete')} · 채널생성 ${anOn('channel_create')} · 차단 ${anOn('ban')} · 추방 ${anOn('kick')} · 웹훅 ${anOn('webhook')} · 의심봇 ${security.suspiciousBotOn() ? '✅' : '❌'}`)
      .setFooter({ text: '세부 감지항목(채널삭제/역할삭제 등) 개별 토글은 /설정 테러방지' })
      .setTimestamp();
    await interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    return;
  }

  // 🔕 ap_welcome_off: 환영 메시지 끄기
  if (customId === 'ap_welcome_off') {
    queries.setSetting.run('welcome_enabled', '0');
    await interaction.reply({ content: '🔕 환영 메시지를 껐습니다.', flags: 64 }).catch(() => {});
    return;
  }

  // 👁️ ap_welcome_preview: 환영 메시지 미리보기
  if (customId === 'ap_welcome_preview') {
    const gS = k => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : ''; };
    const tpl = gS('welcome_message') || '{유저}님, **{서버}** 에 오신 것을 환영합니다! 🎉';
    const rendered = tpl.replace(/\{유저\}/g, `<@${interaction.user.id}>`).replace(/\{서버\}/g, interaction.guild.name).replace(/\\n/g, '\n');
    const en = gS('welcome_enabled') === '1';
    const chId = gS('welcome_channel');
    const roleId = gS('welcome_role');
    const embed = new EmbedBuilder().setColor(0x8b5cf6).setTitle('👋 환영 메시지 미리보기')
      .setDescription(rendered)
      .addFields(
        { name: '상태', value: en ? '🟢 ON' : '🔴 OFF', inline: true },
        { name: '채널', value: chId ? `<#${chId}>` : '미설정', inline: true },
        { name: '트리거', value: roleId ? `역할 <@&${roleId}> 획득 시` : '입장 즉시', inline: true },
      );
    await interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    return;
  }

  const modalFn = modals[customId];
  if (modalFn) await interaction.showModal(modalFn()).catch(() => {});
}

// ID(숫자) 또는 닉네임으로 유저 조회
function resolveUser(input) {
  if (!input) return null;
  if (/^\d+$/.test(input.trim())) return queries.getUser.get(input.trim());
  return queries.getUserByName.get(input.trim());
}

// ──────────────────────────────────────────────────────────────────────────────
// 관리자 패널 모달 처리
// ──────────────────────────────────────────────────────────────────────────────
async function handleAdminPanelModal(interaction, rawId) {
  try { await interaction.deferReply({ flags: 64 }); } catch { return; }
  const type = rawId.replace('apm_', '');
  const get  = key => { try { return interaction.fields.getTextInputValue(key).trim(); } catch { return ''; } };

  if (type === 'give') {
    const input = get('userId'), amount = parseInt(get('amount'));
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, user.discord_id);
    const u = queries.getUser.get(user.discord_id);
    queries.logTransaction.run(user.id, 'admin_give', amount, u.balance, '관리자 지급(패널)', null);
    return interaction.editReply(`✅ **${user.username}** 에게 **${amount.toLocaleString()}P** 지급. 잔액: **${u.balance.toLocaleString()}P**`);
  }

  if (type === 'take') {
    const input = get('userId'), amount = parseInt(get('amount'));
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');
    const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(amount, user.discord_id, amount);
    if (r.changes === 0) return interaction.editReply('❌ 잔액 부족');
    const u = queries.getUser.get(user.discord_id);
    queries.logTransaction.run(user.id, 'admin_take', -amount, u.balance, '관리자 차감(패널)', null);
    return interaction.editReply(`✅ **${user.username}** 에서 **${amount.toLocaleString()}P** 차감. 잔액: **${u.balance.toLocaleString()}P**`);
  }

  if (type === 'adjust') {
    const input = get('userId'), amount = parseInt(get('amount'));
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');
    db.prepare('UPDATE users SET balance = ? WHERE discord_id = ?').run(amount, user.discord_id);
    return interaction.editReply(`✅ **${user.username}** 잔액 → **${amount.toLocaleString()}P**`);
  }

  if (type === 'lotto_refill') {
    const itemId = parseInt(get('itemId'));
    if (!Number.isFinite(itemId)) return interaction.editReply('❌ 올바른 복권 번호를 입력하세요.');
    const item = db.prepare('SELECT * FROM shop_items WHERE id = ?').get(itemId);
    if (!item || (item.item_type !== 'lottery' && item.item_type !== 'role_lottery' && item.item_type !== 'unified')) return interaction.editReply(`❌ **#${itemId}**는 복권이 아닙니다. 🎟️ 복권 현황에서 번호를 확인하세요.`);
    const qtyRaw = get('qty');
    const qty = qtyRaw === '' ? null : parseInt(qtyRaw);
    if (qty !== null && (!Number.isFinite(qty) || qty < 1)) return interaction.editReply('❌ 리필 수량은 1 이상이거나 비워주세요(전량 리셋).');
    const res   = lottery.refill(itemId, qty);
    const limit = item.lotto_daily_limit || 0;
    const remainText = limit === 0 ? '무제한' : `${Math.max(0, limit - res.after)}장`;
    return interaction.editReply(
      `🔄 **#${itemId} ${item.name}** 리필 완료!\n` +
      `오늘 판매량 **${res.before} → ${res.after}장**` + (qty === null ? ' (전량 리셋)' : ` (${qty}장 충전)`) +
      `\n현재 구매 가능: **${remainText}**`
    );
  }

  if (type === 'userinfo') {
    const input = get('userId');
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');
    return interaction.editReply(`👤 **${user.username}** (<@${user.discord_id}>) | 잔액: **${user.balance.toLocaleString()}P** | 가입: <t:${user.created_at}:D>`);
  }

  if (type === 'slot_rtp') {
    // 슬롯 게임별 RTP 저장 (80~99%, 빈칸은 유지) — 다음 스핀부터 즉시 적용
    const slotEng = require('../slot-engine');
    const changed = [], invalid = [];
    for (const gid of slotEng.GAME_ORDER) {
      const raw = get(gid);
      if (raw === '') continue;
      const v = parseFloat(raw);
      if (!Number.isFinite(v) || v < 80 || v > 99) { invalid.push(`${slotEng.GAMES[gid].name}: "${raw}"`); continue; }
      queries.setSetting.run('slot_rtp_' + gid, String(v));
      changed.push(`${slotEng.GAMES[gid].emoji} ${slotEng.GAMES[gid].name} → **${v}%**`);
    }
    const cur = k => { const r = queries.getSetting.get('slot_rtp_' + k); return (r && r.value) || '92'; };
    const summary = slotEng.GAME_ORDER.map(gid => `${slotEng.GAMES[gid].emoji} ${cur(gid)}%`).join(' · ');
    let msg = changed.length ? `✅ 슬롯 RTP 변경됨 (다음 스핀부터 적용):\n${changed.join('\n')}` : 'ℹ️ 변경된 항목이 없습니다.';
    if (invalid.length) msg += `\n❌ 무시됨 (80~99 범위 밖): ${invalid.join(', ')}`;
    msg += `\n\n현재 설정: ${summary}\n프리스핀 구매는 구매 시점 RTP로 고정 · 배당표에 자동 반영`;
    return interaction.editReply(msg);
  }

  if (type === 'addgame') {
    const gameId = get('gameId'), name = get('name'), tableKey = get('tableKey');
    db.prepare('INSERT OR REPLACE INTO prag_games (game_id, name, table_key) VALUES (?, ?, ?)').run(gameId, name, tableKey);
    H.poller.addTable(gameId);
    return interaction.editReply(`✅ 게임 추가: **${name}** (\`${gameId}\`)`);
  }

  if (type === 'removegame') {
    const gameId = get('gameId');
    db.prepare('UPDATE prag_games SET is_enabled = 0 WHERE game_id = ?').run(gameId);
    H.poller.removeTable(gameId);
    return interaction.editReply(`✅ 게임 비활성화: \`${gameId}\``);
  }

  if (type === 'commission') {
    const gameId = get('gameId'), rate = parseFloat(get('rate')) / 100;
    db.prepare('UPDATE prag_games SET commission = ? WHERE game_id = ?').run(rate, gameId);
    return interaction.editReply(`✅ **${gameId}** 수수료: **${(rate * 100).toFixed(1)}%**`);
  }

  if (type === 'panel') {
    const gameId = get('gameId'), channelId = get('channelId');
    const game = queries.getPragGame.get(gameId);
    if (!game) return interaction.editReply('❌ 게임 없음');
    const msg = await panel.create(channelId, gameId, game.name);
    if (!msg) return interaction.editReply('❌ 패널 생성 실패');
    return interaction.editReply(`✅ 패널 생성: <#${channelId}>`);
  }

  if (type === 'addch') {
    const channelId = get('channelId').replace(/[<#>]/g, '').trim();
    if (!channelId) return interaction.editReply('❌ 채널 ID를 입력하세요.');
    let chType = (get('type') || 'both').toLowerCase();
    if (['제외', 'blacklist', 'block', '차단', '잠수'].includes(chType)) chType = 'blacklist';
    if (!['chat', 'voice', 'both', 'blacklist'].includes(chType)) chType = 'both';
    queries.addChannel.run(channelId, channelId, chType);
    const label = chType === 'blacklist' ? '🚫 적립 제외(블랙리스트) 등록' : `포인트 적립 허용 (${chType})`;
    return interaction.editReply(`✅ <#${channelId}> ${label}`);
  }

  if (type === 'removech') {
    const channelId = get('channelId');
    queries.removeChannel.run(channelId);
    return interaction.editReply(`✅ <#${channelId}> 적립 채널 제거`);
  }

  if (type === 'setreward') {
    const rewardType = get('type'), points = parseInt(get('points')) || 0;
    const key = rewardType === 'chat' ? 'chat_reward' : 'voice_reward';
    queries.setSetting.run(key, String(points));
    queries.setSetting.run(`${key}_enabled`, points > 0 ? '1' : '0');
    return interaction.editReply(`✅ ${rewardType === 'chat' ? '💬 채팅' : '🔊 보이스'} 보상: **${points.toLocaleString()}P**/분 ${points > 0 ? '활성화' : '비활성화'}`);
  }

  if (type === 'bankloan_cfg') {
    const enabled  = get('enabled');
    const amount   = parseInt(get('amount').replace(/,/g, ''));
    const rate     = parseFloat(get('rate'));
    const autorep  = parseFloat(get('autorepay'));
    const duedays  = parseInt(get('duedays'));
    if (enabled === '0' || enabled === '1') queries.setSetting.run('bank_loan_enabled', enabled);
    if (Number.isFinite(amount)  && amount  > 0)                  queries.setSetting.run('bank_loan_amount', String(amount));
    if (Number.isFinite(rate)    && rate    >= 0)                 queries.setSetting.run('bank_loan_rate', String(rate));
    if (Number.isFinite(autorep) && autorep >= 0 && autorep <= 100) queries.setSetting.run('bank_loan_autorepay', String(autorep));
    if (Number.isFinite(duedays) && duedays > 0)                  queries.setSetting.run('bank_loan_due_days', String(duedays));
    const cfg = bankLoan.getConfig();
    bankPanel.refresh(); // 패널 안내문 갱신
    return interaction.editReply(
      `✅ 🏦 셀프대출 설정 저장!\n` +
      `${cfg.enabled ? '🟢 활성화' : '🔴 비활성화'} | 기본 대출금 **${cfg.baseAmount.toLocaleString()}P** (3등급 기준)\n` +
      `일 이자율 **${(cfg.baseRate * 100).toFixed(2)}%** | 자동상환 **${Math.round(cfg.autoRepayRatio * 100)}%** | 권장기한 **${cfg.dueDays}일**`
    );
  }

  if (type === 'credit_adjust') {
    const input  = get('userId');
    const adjRaw = get('adjust').replace(/,/g, '').trim();
    const reason = get('reason') || '관리자 조정';
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');

    // 변동기록 전체 삭제 (점수는 유지)
    if (adjRaw === '삭제' || adjRaw.toLowerCase() === 'clear') {
      const deleted = creditSys.clearLog(user.discord_id);
      const score = creditSys.getScore(user.discord_id);
      return interaction.editReply(
        `🧹 **${user.username}** 신용 변동기록 **${deleted}건** 삭제 완료 (점수는 **${score}점** 유지)\n` +
        `점수도 초기화하려면 조정값에 \`=500\` 입력`
      );
    }

    let res;
    if (adjRaw.startsWith('=')) {
      const v = parseInt(adjRaw.slice(1));
      if (!Number.isFinite(v)) return interaction.editReply('❌ 조정값 형식: `+50` / `-30` / `=700`');
      res = creditSys.setScore(user.discord_id, v, `관리자 조정: ${reason}`);
    } else {
      const v = parseInt(adjRaw);
      if (!Number.isFinite(v) || v === 0) return interaction.editReply('❌ 조정값 형식: `+50` / `-30` / `=700`');
      res = creditSys.addScore(user.discord_id, v, `관리자 조정: ${reason}`);
    }
    if (!res) return interaction.editReply('❌ 신용점수 조정 실패 (계정 없음)');
    return interaction.editReply(
      `✅ **${user.username}** 신용점수 조정 완료\n` +
      `📊 **${res.before}점 → ${res.after}점** (${res.delta >= 0 ? '+' : ''}${res.delta}) — ${creditSys.tierLabel(res.after)}\n` +
      `사유: ${reason}`
    );
  }

  if (type === 'boost_cfg') {
    const cost = parseInt(get('cost')), mult = parseFloat(get('mult')), hours = parseInt(get('hours'));
    if (Number.isFinite(cost)  && cost  > 0) queries.setSetting.run('boost_cost', String(cost));
    if (Number.isFinite(mult)  && mult  >= 1) queries.setSetting.run('boost_multiplier', String(mult));
    if (Number.isFinite(hours) && hours > 0) queries.setSetting.run('boost_hours', String(hours));
    const gv = (k, d) => { const r = queries.getSetting.get(k); return r && r.value ? r.value : d; };
    return interaction.editReply(`⚡ 부스트 설정 저장!\n비용 **${parseInt(gv('boost_cost', '10000')).toLocaleString()}P** · 배율 **${gv('boost_multiplier', '3')}배** · 지속 **${gv('boost_hours', '24')}시간**`);
  }

  if (type === 'loanapprove') {
    const loanId = parseInt(get('loanId'));
    const { ok, msg } = approveLoan(loanId);
    if (!ok) return interaction.editReply(`❌ ${msg}`);
    const loan = queries.getLoan.get(loanId);
    return interaction.editReply(`✅ 대출 #${loanId} 승인 — <@${loan.borrower_id}>에게 **${loan.principal.toLocaleString()}P** 지급`);
  }

  if (type === 'loanreject') {
    const loanId = parseInt(get('loanId'));
    const loan = queries.getLoan.get(loanId);
    if (!loan || loan.status !== 'pending') return interaction.editReply('❌ 거절 불가');
    queries.updateLoanStatus.run('cancelled', loanId);
    return interaction.editReply(`✅ 대출 #${loanId} 거절됨`);
  }

  if (type === 'forcecollect') {
    const userId = get('userId');
    const { ok, msg, collected } = forceCollect(userId, interaction.user.id);
    if (!ok) return interaction.editReply(`❌ ${msg}`);
    return interaction.editReply(`✅ <@${userId}> 강제 징수: **${collected.toLocaleString()}P**`);
  }

  if (type === 'reset') {
    const keep    = parseInt(get('keep')) || 0;
    const confirm = get('confirm');
    const full    = /^\s*(y|yes|ㅇ|전체)/i.test(get('full') || '');
    if (confirm !== '경제초기화확인') return interaction.editReply('❌ 확인 문자열 틀림. "경제초기화확인" 입력 필수');
    const r = await require('../economy-reset').resetEconomy(db, queries, { keep, full, client, by: interaction.user.id });
    bankPanel.refresh();
    let msg = `♻️ 경제 초기화 완료 — **${r.count}명** → **${keep.toLocaleString()}P** (운영기금 유지)\n` +
              `💳 대출 **${r.loanCount}건** 전체 취소 · 📊 신용점수 전원 **500점** 초기화 · 변동기록 삭제`;
    if (r.full) msg += `\n🧹 **전체초기화**: 인벤 ${r.wiped.inventory} · 칭호 ${r.wiped.titles} · 도전과제 ${r.wiped.challenge} · 전적 ${r.wiped.stats} · 출석 ${r.wiped.attend} · 역할기록 ${r.wiped.roles}건 삭제 (디스코드 역할 ${r.rolesRemoved}개 회수)`;
    return interaction.editReply(msg);
  }

  // ── 관리자 대출 ──
  if (type === 'adminloan') {
    const input = get('userId'), amount = parseInt(get('amount'));
    const rate = !isNaN(parseFloat(get('rate'))) ? parseFloat(get('rate')) / 100 : 0.05;
    const daysN = parseInt(get('days'));
    const days = !isNaN(daysN) && daysN > 0 ? daysN : null;
    const dueDate = days ? Math.floor(Date.now() / 1000) + days * 86400 : null;
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
    if (!Number.isFinite(amount) || amount < 100) return interaction.editReply('❌ 금액은 100P 이상이어야 합니다.');
    const info = queries.createLoan.run(user.discord_id, null, amount, amount, rate, 1, dueDate, 'pending', '관리자패널 대출', 0);
    const loanId = info.lastInsertRowid;
    const loanEmbed = new EmbedBuilder()
      .setColor(0xf59e0b).setTitle('💳 관리자 대출 제의')
      .setDescription(`관리자가 <@${user.discord_id}>님에게 대출을 제의했습니다.`)
      .addFields(
        { name: '대출 ID', value: `#${loanId}`, inline: true },
        { name: '금액', value: `${amount.toLocaleString()}P`, inline: true },
        { name: '이자율', value: `${(rate*100).toFixed(1)}%${days ? '(총)' : '/일'}`, inline: true },
        { name: '기간', value: days ? `${days}일` : '무기한', inline: true },
      ).setTimestamp();
    const loanRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`loan_accept|${loanId}`).setLabel('✅ 수락').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`loan_decline|${loanId}`).setLabel('❌ 거절').setStyle(ButtonStyle.Danger),
    );
    await interaction.channel.send({ embeds: [loanEmbed], components: [loanRow] }).catch(() => {});
    return interaction.editReply(`✅ **${user.username}** 님에게 대출 제의 완료 (ID: **#${loanId}**)`);
  }

  // ── 아이템 지급 ──
  if (type === 'itemgive') {
    const input = get('userId'), itemId = parseInt(get('itemId')), qty = Math.max(1, parseInt(get('qty')) || 1);
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
    const item = queries.getShopItem.get(itemId);
    if (!item) return interaction.editReply(`❌ 아이템 ID ${itemId} 를 찾을 수 없습니다. 📦 상점 목록을 확인하세요.`);
    const existing = queries.getInventoryItem.get(user.discord_id, itemId);
    if (existing) {
      db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?').run(qty, user.discord_id, itemId);
    } else {
      db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)').run(user.discord_id, itemId, qty);
    }
    return interaction.editReply(`✅ **${user.username}** 에게 **${item.name}** × ${qty}개 지급`);
  }

  // ── 인벤토리 삭제 ──
  if (type === 'itemdelete') {
    const input = get('userId'), itemIdRaw = get('itemId').trim().toLowerCase();
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
    if (itemIdRaw === 'all') {
      const r = db.prepare('DELETE FROM user_inventory WHERE discord_id = ?').run(user.discord_id);
      return interaction.editReply(`✅ **${user.username}** 인벤토리 전체 삭제 (${r.changes}개 슬롯)`);
    }
    const itemId = parseInt(itemIdRaw);
    if (isNaN(itemId)) return interaction.editReply('❌ 아이템 ID는 숫자 또는 all 입니다.');
    const item = queries.getShopItem.get(itemId);
    const r = db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ?').run(user.discord_id, itemId);
    if (r.changes === 0) return interaction.editReply('❌ 해당 아이템을 보유하지 않습니다.');
    return interaction.editReply(`✅ **${user.username}** 의 **${item?.name || '아이템 #' + itemId}** 삭제 완료`);
  }

  // ── 공지 발송 ──
  if (type === 'announce') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) return interaction.editReply('🔒 봇 소유자 전용입니다.');
    const annEmbed = new EmbedBuilder()
      .setColor(0xf59e0b).setTitle(`📢 ${get('title')}`)
      .setDescription(get('content'))
      .setFooter({ text: `공지 by ${interaction.user.username}` }).setTimestamp();
    await interaction.channel.send({ embeds: [annEmbed] }).catch(() => {});
    return interaction.editReply('✅ 공지 발송 완료');
  }

  // ── 🎉 에어드랍 추첨 실행 ──
  if (type === 'air_draw') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) return interaction.editReply('🔒 봇 소유자 전용입니다.');
    const n     = parseInt(get('count'));
    const total = parseInt(get('total'));
    if (!Number.isFinite(n) || n < 1)     return interaction.editReply('❌ 인원수는 1 이상이어야 합니다.');
    if (!Number.isFinite(total) || total < 1) return interaction.editReply('❌ 포인트는 1 이상이어야 합니다.');

    const res = airdrop.draw(interaction.client, n, total);
    if (!res.ok) {
      if (res.error === 'empty')     return interaction.editReply('❌ 수집된 대상이 없습니다. 먼저 🪂 추첨 수집시작을 누르세요.');
      if (res.error === 'too_small') return interaction.editReply(`❌ 포인트가 너무 적어요. ${res.actualN}명에게 최소 1P씩 주려면 ${res.actualN}P 이상 필요합니다.`);
      return interaction.editReply('❌ 추첨 중 오류가 발생했습니다.');
    }
    const sorted = res.winners.slice().sort((a, b) => b.amount - a.amount);
    const lines  = sorted.map((w, i) => `${i + 1}. <@${w.id}> — **+${w.amount.toLocaleString()} P**`);
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🎉 에어드랍 추첨 결과!')
      .setDescription(`총 **${res.total.toLocaleString()} P** 를 **${res.actualN}명**에게 랜덤 분배했어요! 🪂\n\n${lines.join('\n')}`)
      .setTimestamp();
    if (res.actualN < res.requested) embed.setFooter({ text: `요청 ${res.requested}명 > 풀 ${res.actualN}명 → 풀 인원만큼만 추첨됨` });
    const airRepayField = bankLoan.autoRepaySummaryField(res.loanRepays);
    if (airRepayField) embed.addFields(airRepayField);
    await interaction.channel.send({ embeds: [embed], allowedMentions: { users: sorted.map(w => w.id) } }).catch(() => {});
    return interaction.editReply(`✅ 추첨 완료 — ${res.actualN}명에게 ${res.total.toLocaleString()}P 분배. 결과를 채널에 공개했어요.`);
  }

  // ── ♻️ 포인트 재분배 (미리보기 → redist_confirm 버튼) ──
  if (type === 'redist') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) return interaction.editReply('🔒 봇 소유자 전용입니다.');
    const n = parseInt(get('count'));
    if (!Number.isFinite(n) || n < 1) return interaction.editReply('❌ 인원수는 1 이상이어야 합니다.');

    // 현재 길드 멤버 목록 → 서버 탈퇴자 감지용 (실패 시 무활동 기준만)
    let memberIdSet = null;
    try { memberIdSet = await redistribute.fetchMemberIdSet(interaction.guild); }
    catch (e) { console.error('[Redist] panel 멤버조회 실패:', e.message); }

    const p = redistribute.preview(memberIdSet);
    if (p.seizeCount === 0 || p.seizeTotal === 0) {
      return interaction.editReply(`📭 몰수 대상이 없습니다.\n(최근 ${p.seizeDays}일 무활동 & 잔액 보유자 + 탈퇴자 없음)`);
    }
    if (p.candCount === 0) {
      return interaction.editReply(`📭 분배 대상이 없습니다. (최근 ${p.activeDays}일 채팅 활동자 없음)`);
    }
    const actualN = Math.min(n, p.candCount);
    const avg     = Math.floor(p.seizeTotal / actualN);
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('⚠️ 포인트 재분배 미리보기')
      .setDescription('아래 내용으로 실행할까요? **되돌릴 수 없습니다.**')
      .addFields(
        { name: `🔻 몰수 대상`, value: `**${p.seizeCount}명** / **${p.seizeTotal.toLocaleString()} P**\n_(무활동 ${p.inactiveCount}명 · 서버탈퇴 ${p.leftCount}명)_`, inline: false },
        { name: `🎯 분배 대상 (최근 ${p.activeDays}일 활동)`, value: `${p.candCount}명 중 **${actualN}명** 추첨`, inline: true },
        { name: '👤 1인당 평균', value: `약 ${avg.toLocaleString()} P`, inline: true },
      )
      .setTimestamp();
    if (actualN < n) embed.setFooter({ text: `요청 ${n}명 > 활동자 ${p.candCount}명 → ${actualN}명만 추첨` });
    redistribute.rememberMembers(interaction.user.id, memberIdSet); // 실행 시 동일 스냅샷 사용
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`redist_confirm|${actualN}`).setLabel('✅ 실행').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('redist_cancel').setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
    );
    return interaction.editReply({ embeds: [embed], components: [row] });
  }

  // ── 📅 출석 설정 ──
  if (type === 'attend_cfg') {
    const en = get('enabled'), rw = get('reward');
    if (en !== '') queries.setSetting.run('attendance_enabled', en === '0' ? '0' : '1');
    const rewardN = parseInt(rw);
    if (rw !== '' && Number.isFinite(rewardN) && rewardN >= 0) queries.setSetting.run('attendance_reward', String(rewardN));
    const cur = queries.getSetting.get('attendance_reward');
    const enCur = queries.getSetting.get('attendance_enabled');
    return interaction.editReply(`✅ 출석 설정 — ${(!enCur || enCur.value !== '0') ? '🟢 ON' : '🔴 OFF'} | 보상 **${parseInt(cur ? cur.value : '1000').toLocaleString()}P**`);
  }

  // ── 🚀 범프 설정 ──
  if (type === 'bump_cfg') {
    const en = get('enabled'), rw = get('reward');
    if (en !== '') queries.setSetting.run('bump_enabled', en === '0' ? '0' : '1');
    const rewardN = parseInt(rw);
    if (rw !== '' && Number.isFinite(rewardN) && rewardN >= 0) queries.setSetting.run('bump_reward', String(rewardN));
    const everyN = parseInt(get('streak_every'));
    if (get('streak_every') !== '' && Number.isFinite(everyN) && everyN >= 0) queries.setSetting.run('bump_streak_every', String(everyN));
    const bonusN = parseInt(get('streak_bonus'));
    if (get('streak_bonus') !== '' && Number.isFinite(bonusN) && bonusN >= 0) queries.setSetting.run('bump_streak_bonus', String(bonusN));
    const g = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const enOn = (g('bump_enabled', '1') !== '0') ? '🟢 ON' : '🔴 OFF';
    const evCur = parseInt(g('bump_streak_every', '5'));
    const streakTxt = evCur > 0 ? `누적 **${evCur}회**마다 **+${parseInt(g('bump_streak_bonus', '10000')).toLocaleString()}P**` : '🔴 OFF';
    return interaction.editReply(`✅ 범프 설정 — ${enOn} | 보상 **${parseInt(g('bump_reward', '5000')).toLocaleString()}P** | 연속보너스 ${streakTxt}`);
  }

  // ── 🏆 출석 등수보상 설정 ──
  if (type === 'attend_rank_cfg') {
    const en = get('enabled');
    if (en !== '') queries.setSetting.run('attendance_rank_enabled', en === '0' ? '0' : '1');
    for (const [field, key] of [['rank1', 'attend_rank1_reward'], ['rank2', 'attend_rank2_reward'], ['rank3', 'attend_rank3_reward']]) {
      const v = parseInt(get(field));
      if (get(field) !== '' && Number.isFinite(v) && v >= 0) queries.setSetting.run(key, String(v));
    }
    const g = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const enOn = (g('attendance_rank_enabled', '0') === '1') ? '🟢 ON' : '🔴 OFF';
    return interaction.editReply(
      `✅ 출석 등수보상 — ${enOn} | 1등 **${parseInt(g('attend_rank1_reward', '5000')).toLocaleString()}P** · ` +
      `2등 **${parseInt(g('attend_rank2_reward', '3000')).toLocaleString()}P** · 3등 **${parseInt(g('attend_rank3_reward', '2000')).toLocaleString()}P** | 그외 기본보상`
    );
  }

  // ── 🔥 연속출석 보너스 설정 ──
  if (type === 'attend_streak_cfg') {
    const daysN = parseInt(get('days'));
    if (get('days') !== '' && Number.isFinite(daysN) && daysN >= 0) queries.setSetting.run('attend_streak_days', String(daysN));
    const bonusN = parseInt(get('bonus'));
    if (get('bonus') !== '' && Number.isFinite(bonusN) && bonusN >= 0) queries.setSetting.run('attend_streak_bonus', String(bonusN));
    const fl = get('floor');
    if (fl === '0') queries.setSetting.run('attend_streak_floor_date', '');
    else if (/^\d{4}-\d{2}-\d{2}$/.test(fl)) queries.setSetting.run('attend_streak_floor_date', fl);
    else if (fl !== '') return interaction.editReply('❌ 기준일 형식 오류 — YYYY-MM-DD 또는 0(해제)으로 입력하세요.');
    const g = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const dCur = parseInt(g('attend_streak_days', '7'));
    const flCur = g('attend_streak_floor_date', '');
    const flTxt = flCur ? ` | 기준일 **${flCur}** (이전 기록 연속 제외)` : '';
    return interaction.editReply(
      dCur > 0
        ? `✅ 연속출석 보너스 — 🟢 ON | **${dCur}일** 연속마다 **+${parseInt(g('attend_streak_bonus', '5000')).toLocaleString()}P**${flTxt}`
        : `✅ 연속출석 보너스 — 🔴 OFF (기준일수 0)${flTxt}`
    );
  }

  // ── 💸 페이백 설정 (자동 일괄 지급) ──
  if (type === 'payback_cfg') {
    const en = get('enabled');
    if (en !== '') queries.setSetting.run('payback_enabled', en === '0' ? '0' : '1');
    const hourN = parseInt(get('hour'));
    if (get('hour') !== '' && Number.isFinite(hourN) && hourN >= 0 && hourN <= 23) queries.setSetting.run('payback_hour', String(hourN));
    const capN = parseInt(get('cap'));
    if (get('cap') !== '' && Number.isFinite(capN) && capN >= 0) queries.setSetting.run('payback_max_cap', String(capN));
    const g = k => { const r = queries.getSetting.get(k); return r ? r.value : null; };
    const enOn = (g('payback_enabled') !== '0') ? '🟢 ON' : '🔴 OFF';
    return interaction.editReply(
      `✅ 페이백 설정 — ${enOn} | 매일 KST **${String(parseInt(g('payback_hour') || '10')).padStart(2, '0')}:${String(parseInt(g('payback_minute') || '0')).padStart(2, '0')}** 자동지급 | ` +
      `손실 10% | 최대 **${parseInt(g('payback_max_cap') || '5000000').toLocaleString()}P**`
    );
  }

  // ── 💎 롤링 콤프 설정 (자동 일괄 지급) ──
  if (type === 'comp_cfg') {
    const en = get('enabled');
    if (en !== '') queries.setSetting.run('comp_enabled', en === '0' ? '0' : '1');
    const rateN = parseFloat(get('rate'));
    if (get('rate') !== '' && Number.isFinite(rateN) && rateN >= 0) queries.setSetting.run('comp_rate', String(rateN));
    const hourN = parseInt(get('hour'));
    if (get('hour') !== '' && Number.isFinite(hourN) && hourN >= 0 && hourN <= 23) queries.setSetting.run('comp_hour', String(hourN));
    const minN = parseInt(get('minute'));
    if (get('minute') !== '' && Number.isFinite(minN) && minN >= 0 && minN <= 59) queries.setSetting.run('comp_minute', String(minN));
    const g = k => { const r = queries.getSetting.get(k); return r ? r.value : null; };
    const enOn = (g('comp_enabled') !== '0') ? '🟢 ON' : '🔴 OFF';
    return interaction.editReply(
      `✅ 롤링 콤프 설정 — ${enOn} | 매일 KST **${String(parseInt(g('comp_hour') || '10')).padStart(2, '0')}:${String(parseInt(g('comp_minute') || '30')).padStart(2, '0')}** 자동지급 | ` +
      `베팅 턴오버의 **${+(parseFloat(g('comp_rate') || '3')).toFixed(2)}%**`
    );
  }

  // ── 🎰 채팅 잭팟 설정 ──
  if (type === 'jackpot_cfg') {
    const en = get('enabled');
    if (en !== '') queries.setSetting.run('chat_jackpot_enabled', en === '0' ? '0' : '1');
    const chance = parseFloat(get('chance'));
    if (get('chance') !== '' && Number.isFinite(chance) && chance >= 0) queries.setSetting.run('chat_jackpot_chance', String(chance / 100));
    const min = parseInt(get('min'));
    if (get('min') !== '' && Number.isFinite(min) && min >= 0) queries.setSetting.run('chat_jackpot_min', String(min));
    const max = parseInt(get('max'));
    if (get('max') !== '' && Number.isFinite(max) && max >= 0) queries.setSetting.run('chat_jackpot_max', String(max));
    const cd = parseInt(get('cooldown'));
    if (get('cooldown') !== '' && Number.isFinite(cd) && cd >= 0) queries.setSetting.run('chat_jackpot_cooldown_ms', String(cd * 1000));
    const g = k => { const r = queries.getSetting.get(k); return r ? r.value : null; };
    const enOn = (!g('chat_jackpot_enabled') || g('chat_jackpot_enabled') !== '0') ? '🟢 ON' : '🔴 OFF';
    return interaction.editReply(
      `✅ 잭팟 설정 — ${enOn} | 확률 **${(parseFloat(g('chat_jackpot_chance') || '0.02') * 100).toFixed(2)}%** | ` +
      `${parseInt(g('chat_jackpot_min') || '1').toLocaleString()}~${parseInt(g('chat_jackpot_max') || '1000').toLocaleString()}P | ` +
      `쿨다운 ${Math.round(parseInt(g('chat_jackpot_cooldown_ms') || '60000') / 1000)}초`
    );
  }

  // ── 🎁 잭팟 아이템 드랍 설정 ──
  if (type === 'jackpot_drop') {
    const t = parseFloat(get('timeout'));
    if (get('timeout') !== '' && Number.isFinite(t) && t >= 0) queries.setSetting.run('jackpot_timeout_chance', String(t));
    const d = parseFloat(get('defense'));
    if (get('defense') !== '' && Number.isFinite(d) && d >= 0) queries.setSetting.run('jackpot_defense_chance', String(d));
    const g = k => { const r = queries.getSetting.get(k); return r ? r.value : '0'; };
    return interaction.editReply(
      `✅ 잭팟 아이템 드랍 설정 — 잭팟 당첨 시 추가 확률\n` +
      `⏱️ 탐아권 1분 **${parseFloat(g('jackpot_timeout_chance') || '0')}%** · 🛡️ 방어권 1분 **${parseFloat(g('jackpot_defense_chance') || '0')}%**\n` +
      `(각각 독립 판정 · 0%면 꺼짐)`
    );
  }

  // ── 🎰 통합복권 관리 GUI ──
  if (type.startsWith('lotto_')) {
    const lp = require('../lottery-panel');
    if (type === 'lotto_new') {
      const name  = get('name');
      const price = parseInt(get('price'));
      const daily = get('daily') === '' ? 0 : parseInt(get('daily'));
      if (!name) return interaction.editReply('❌ 이름을 입력하세요.');
      if (!Number.isFinite(price) || price < 1) return interaction.editReply('❌ 가격은 1 이상이어야 해요.');
      const r = queries.addUnifiedLotteryItem.run(name, '', price, '[]', Number.isFinite(daily) ? daily : 0);
      return interaction.editReply(`✅ 통합복권 생성: **#${r.lastInsertRowid} ${name}** (${price.toLocaleString()}P)\n이제 하단 상품 버튼(⏱️🛡️🎭💰)으로 채워주세요! · 🔃 새로고침`);
    }
    if (type === 'lotto_edit') {
      const id = parseInt(get('itemId'));
      const it = queries.getShopItemAny.get(id);
      if (!it || it.item_type !== 'unified') return interaction.editReply(`❌ #${id}은(는) 통합복권이 아니에요.`);
      const name  = get('name') || it.name;
      const price = get('price') === '' ? it.price : parseInt(get('price'));
      const daily = get('daily') === '' ? it.lotto_daily_limit : parseInt(get('daily'));
      if (!Number.isFinite(price) || price < 1) return interaction.editReply('❌ 가격 오류.');
      db.prepare('UPDATE shop_items SET name = ?, price = ?, lotto_daily_limit = ? WHERE id = ?').run(name, price, Number.isFinite(daily) ? daily : 0, id);
      return interaction.editReply(`✅ **#${id} ${name}** 수정 완료 (${price.toLocaleString()}P · 하루한정 ${(Number.isFinite(daily) ? daily : 0) === 0 ? '무제한' : daily + '장'}) · 🔃 새로고침`);
    }
    if (type === 'lotto_toggle') {
      const id = parseInt(get('itemId'));
      const it = queries.getShopItemAny.get(id);
      if (!it || it.item_type !== 'unified') return interaction.editReply(`❌ #${id}은(는) 통합복권이 아니에요.`);
      const nv = it.is_enabled ? 0 : 1;
      db.prepare('UPDATE shop_items SET is_enabled = ? WHERE id = ?').run(nv, id);
      return interaction.editReply(`✅ **#${id} ${it.name}** → ${nv ? '활성 ✅ (상점 노출)' : '비활성 ❌ (상점 숨김)'} · 🔃 새로고침`);
    }
    if (type === 'lotto_delete') {
      const id = parseInt(get('itemId'));
      if (get('confirm') !== '삭제') return interaction.editReply('❌ 확인란에 "삭제"를 정확히 입력해야 삭제돼요.');
      const it = queries.getShopItemAny.get(id);
      if (!it || it.item_type !== 'unified') return interaction.editReply(`❌ #${id}은(는) 통합복권이 아니에요.`);
      db.transaction(() => { db.prepare('DELETE FROM user_inventory WHERE item_id = ?').run(id); queries.deleteShopItem.run(id); })();
      return interaction.editReply(`✅ **#${id} ${it.name}** 통합복권 삭제 완료. · 🔃 새로고침`);
    }
    if (type === 'lotto_delprize') {
      const id = parseInt(get('itemId'));
      const idx = parseInt(get('idx'));
      const res = lp.removeBand(id, idx);
      if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
      return interaction.editReply(`✅ **#${id} ${res.item.name}**에서 상품 \`${idx}\`번 삭제 완료. · 🔃 새로고침`);
    }
    if (type === 'lotto_add_timeout' || type === 'lotto_add_defense') {
      const id = parseInt(get('itemId'));
      const pct = parseFloat(get('pct'));
      const prize = parseInt(get('prize'));
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return interaction.editReply('❌ 확률은 0~100 사이여야 해요.');
      if (!Number.isFinite(prize)) return interaction.editReply('❌ 지급 아이템 번호를 입력하세요.');
      const res = lp.addBand(id, { t: type === 'lotto_add_timeout' ? 'timeout' : 'defense', item: prize, pct });
      if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
      return interaction.editReply(`✅ ${type === 'lotto_add_timeout' ? '⏱️ 탐아권' : '🛡️ 방어권'} 상품 추가! **${pct}%** → #${prize} · 🔃 새로고침`);
    }
    if (type === 'lotto_add_role') {
      const id = parseInt(get('itemId'));
      const pct = parseFloat(get('pct'));
      const roleId = get('roleId').replace(/[^0-9]/g, '');
      const days = get('days') === '' ? 7 : parseInt(get('days'));
      const max  = get('max') === '' ? 0 : parseInt(get('max'));
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return interaction.editReply('❌ 확률은 0~100 사이여야 해요.');
      if (!roleId) return interaction.editReply('❌ 역할 ID를 입력하세요.');
      const role = interaction.guild && interaction.guild.roles.cache.get(roleId);
      if (!role) return interaction.editReply(`❌ 역할 ID \`${roleId}\`를 이 서버에서 못 찾았어요.`);
      const res = lp.addBand(id, { t: 'role', role: roleId, pct, days: Number.isFinite(days) ? days : 7, max: Number.isFinite(max) ? max : 0 });
      if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
      return interaction.editReply(`✅ 🎭 역할 상품 추가! **${role.name}** ${pct}% (${Number.isFinite(days) ? days : 7}일) · 🔃 새로고침`);
    }
    if (type === 'lotto_add_refund') {
      const id = parseInt(get('itemId'));
      const pct = parseFloat(get('pct'));
      const back = parseFloat(get('back'));
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return interaction.editReply('❌ 확률은 0~100 사이여야 해요.');
      if (!Number.isFinite(back) || back <= 0) return interaction.editReply('❌ 환급 비율을 입력하세요.');
      const res = lp.addBand(id, { t: 'refund', pct, back });
      if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
      return interaction.editReply(`✅ 💰 환급 상품 추가! **${pct}%** (구매액의 ${back}%) · 🔃 새로고침`);
    }
  }

  // ─────────────────────────────────────────────────────────
  //  🎁 상점 아이템 CRUD
  // ─────────────────────────────────────────────────────────
  if (type === 'shopadd') {
    const name = get('name');
    const price = parseInt(get('price'));
    let itype = (get('type') || 'general').toLowerCase();
    if (!['general', 'timeout', 'defense'].includes(itype)) itype = 'general';
    const minutes = parseInt(get('minutes')) || 0;
    const stockRaw = get('stock');
    const stock = stockRaw === '' ? -1 : parseInt(stockRaw);
    if (!name) return interaction.editReply('❌ 이름을 입력하세요.');
    if (!Number.isFinite(price) || price < 1) return interaction.editReply('❌ 가격은 1 이상 숫자여야 합니다.');
    if ((itype === 'timeout' || itype === 'defense') && (!Number.isFinite(minutes) || minutes < 1))
      return interaction.editReply('❌ 타임아웃/방어 아이템은 지속 분(1 이상)이 필요합니다.');
    const r = db.prepare('INSERT INTO shop_items (name, description, price, item_type, duration_minutes, stock) VALUES (?,?,?,?,?,?)')
      .run(name, '', price, itype, (itype === 'timeout' || itype === 'defense') ? minutes : 0, Number.isFinite(stock) ? stock : -1);
    return interaction.editReply(`✅ 아이템 추가: **#${r.lastInsertRowid} ${name}** — ${price.toLocaleString()}P [${itype}]${(itype === 'timeout' || itype === 'defense') ? ` · ${minutes}분` : ''} · 재고 ${Number.isFinite(stock) ? stock : -1}`);
  }

  if (type === 'shopedit') {
    const id = parseInt(get('itemId'));
    const item = Number.isFinite(id) ? db.prepare('SELECT * FROM shop_items WHERE id=?').get(id) : null;
    if (!item) return interaction.editReply('❌ 해당 번호의 아이템이 없습니다.');
    const sets = [], vals = [];
    const name = get('name'); if (name !== '') { sets.push('name=?'); vals.push(name); }
    const priceRaw = get('price'); if (priceRaw !== '') { const p = parseInt(priceRaw); if (!Number.isFinite(p) || p < 1) return interaction.editReply('❌ 가격은 1 이상이어야 합니다.'); sets.push('price=?'); vals.push(p); }
    const stockRaw = get('stock'); if (stockRaw !== '') { const s = parseInt(stockRaw); if (!Number.isFinite(s) || s < -1) return interaction.editReply('❌ 재고는 -1 이상이어야 합니다.'); sets.push('stock=?'); vals.push(s); }
    const enRaw = get('enabled'); if (enRaw !== '') { sets.push('is_enabled=?'); vals.push(enRaw === '0' ? 0 : 1); }
    if (!sets.length) return interaction.editReply('ℹ️ 변경할 항목을 하나 이상 입력하세요.');
    vals.push(id);
    db.prepare(`UPDATE shop_items SET ${sets.join(', ')} WHERE id=?`).run(...vals);
    const u = db.prepare('SELECT * FROM shop_items WHERE id=?').get(id);
    return interaction.editReply(`✅ **#${id}** 수정됨 — ${u.name} · ${u.price.toLocaleString()}P · 재고 ${u.stock} · ${u.is_enabled ? '🟢활성' : '🔴비활성'}`);
  }

  if (type === 'shopdel') {
    const id = parseInt(get('itemId'));
    if (get('confirm') !== '삭제') return interaction.editReply('❌ 삭제하려면 확인란에 "삭제"를 입력하세요.');
    const item = Number.isFinite(id) ? db.prepare('SELECT * FROM shop_items WHERE id=?').get(id) : null;
    if (!item) return interaction.editReply('❌ 해당 번호의 아이템이 없습니다.');
    db.prepare('DELETE FROM shop_items WHERE id=?').run(id);
    return interaction.editReply(`🗑️ **#${id} ${item.name}** 삭제 완료.`);
  }

  if (type === 'shoptoggle') {
    const id = parseInt(get('itemId'));
    const item = Number.isFinite(id) ? db.prepare('SELECT * FROM shop_items WHERE id=?').get(id) : null;
    if (!item) return interaction.editReply('❌ 해당 번호의 아이템이 없습니다.');
    const nv = item.is_enabled ? 0 : 1;
    db.prepare('UPDATE shop_items SET is_enabled=? WHERE id=?').run(nv, id);
    return interaction.editReply(`🔘 **#${id} ${item.name}** → ${nv ? '🟢 활성화' : '🔴 비활성화'}`);
  }

  // ─────────────────────────────────────────────────────────
  //  🛡️ 보안 설정
  // ─────────────────────────────────────────────────────────
  if (type === 'sec_automod') {
    const security = require('../security');
    const changed = [];
    for (const [field, key] of Object.entries(security.AUTOMOD_KEYS)) {
      const v = get(field);
      if (v === '') continue;
      security.sv(key, v === '0' ? '0' : '1');
      changed.push(`${field} ${v === '0' ? '❌' : '✅'}`);
    }
    return interaction.editReply(changed.length ? `✅ 자동검열 변경: ${changed.join(' · ')}` : 'ℹ️ 변경된 항목이 없습니다.');
  }

  if (type === 'sec_antinuke') {
    const security = require('../security');
    const changed = [];
    const en = get('enabled'); if (en !== '') { security.sv('an_enabled', en === '0' ? '0' : '1'); changed.push(`전체 ${en === '0' ? '❌' : '✅'}`); }
    const th = parseInt(get('threshold')); if (get('threshold') !== '' && Number.isFinite(th) && th > 0) { security.sv('an_threshold', String(th)); changed.push(`임계 ${th}회`); }
    const win = parseInt(get('window')); if (get('window') !== '' && Number.isFinite(win) && win > 0) { security.sv('an_window', String(win * 1000)); changed.push(`시간창 ${win}초`); }
    const sb = get('suspicious_bot'); if (sb !== '') { security.sv('an_suspicious_bot', sb === '0' ? '0' : '1'); changed.push(`의심봇 ${sb === '0' ? '❌' : '✅'}`); }
    return interaction.editReply(changed.length ? `✅ 테러방지 변경: ${changed.join(' · ')}` : 'ℹ️ 변경된 항목이 없습니다.');
  }

  if (type === 'sec_timeout_cfg') {
    const security = require('../security');
    const min = parseInt(get('min'));
    if (!Number.isFinite(min) || min < 1) return interaction.editReply('❌ 1 이상 분을 입력하세요.');
    security.sv('am_timeout_ms', String(min * 60000));
    return interaction.editReply(`✅ 자동검열 타임아웃 → **${min}분**`);
  }

  if (type === 'sec_logch') {
    const security = require('../security');
    const LOG_KEY = { punish: 'sec_log_channel', chat: 'log_chat_channel', user: 'log_user_channel', role: 'log_role_channel' };
    const kind = (get('kind') || '').toLowerCase();
    if (!LOG_KEY[kind]) return interaction.editReply('❌ 종류는 punish/chat/user/role 중 하나여야 합니다.');
    const chId = (get('channelId') || interaction.channelId).replace(/[<#>]/g, '').trim();
    const ch = await interaction.client.channels.fetch(chId).catch(() => null);
    if (!ch || !ch.isTextBased || !ch.isTextBased()) return interaction.editReply('❌ 텍스트 채널 ID를 확인하세요.');
    security.sv(LOG_KEY[kind], chId);
    return interaction.editReply(`✅ ${kind} 로그 → <#${chId}>`);
  }

  // ─────────────────────────────────────────────────────────
  //  🛡️ 모더레이션
  // ─────────────────────────────────────────────────────────
  if (type.startsWith('mod_')) {
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만 가능합니다.');
    const mod = require('../mod');
    const quarantine = require('../quarantine');
    const { PermissionFlagsBits } = require('discord.js');
    const actor = interaction.member;
    const uid = (get('userId') || '').replace(/[<@!>]/g, '').trim();
    const reason = get('reason') || '관리자 패널';

    if (type === 'mod_purge') {
      const n = parseInt(get('count'));
      if (!Number.isFinite(n) || n < 1 || n > 100) return interaction.editReply('❌ 1~100 사이 개수를 입력하세요.');
      const r = await mod.purge(interaction.channel, n);
      if (!r.ok) return interaction.editReply('❌ 삭제 실패 (14일 지난 메시지는 벌크삭제 불가).');
      return interaction.editReply(`🧹 **${r.count}개** 메시지 삭제 완료.`);
    }

    if (!/^\d+$/.test(uid)) return interaction.editReply('❌ 유저 ID를 정확히 입력하세요.');

    if (type === 'mod_warnlist') {
      const list = mod.warnList(uid);
      if (!list.length) return interaction.editReply(`📭 <@${uid}> 경고 기록 없음.`);
      const lines = list.slice(0, 20).map(w => `\`#${w.id}\` <t:${w.created_at}:d> — ${w.reason} _(by <@${w.mod_id}>)_`);
      return interaction.editReply(`📜 <@${uid}> 경고 **${list.length}건**\n${lines.join('\n')}`);
    }

    if (type === 'mod_warn') {
      const user = await interaction.client.users.fetch(uid).catch(() => null);
      if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
      const r = mod.warnAdd(interaction.guild, actor, user, reason);
      return interaction.editReply(`⚠️ <@${uid}> 경고 추가 (누적 **${r.count}회**).`);
    }

    if (type === 'mod_verbal') {
      const user = await interaction.client.users.fetch(uid).catch(() => null);
      if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
      const txt = get('text'); if (!txt) return interaction.editReply('❌ 경고 내용을 입력하세요.');
      const r = await mod.verbalWarn(interaction.guild, actor, user, txt);
      return interaction.editReply(`🗯️ <@${uid}> 구두경고 전송 (DM ${r.dm ? '성공' : '실패'}).`);
    }

    if (type === 'mod_timeout') {
      const user = await interaction.client.users.fetch(uid).catch(() => null);
      if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
      const min = parseInt(get('minutes'));
      if (!Number.isFinite(min) || min < 1 || min > 40320) return interaction.editReply('❌ 1~40320분 사이로 입력하세요.');
      const r = await mod.timeout(interaction.guild, actor, user, min * 60000, reason).catch(e => ({ ok: false, error: e.message }));
      return interaction.editReply(r.ok ? `⏱️ <@${uid}> **${r.mins}분** 타임아웃.` : `❌ ${r.error}`);
    }

    if (type === 'mod_untimeout') {
      const user = await interaction.client.users.fetch(uid).catch(() => null);
      if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
      const r = await mod.clearTimeout(interaction.guild, actor, user).catch(e => ({ ok: false, error: e.message }));
      return interaction.editReply(r.ok ? `🔓 <@${uid}> 타임아웃 해제.` : `❌ ${r.error}`);
    }

    if (type === 'mod_kick') {
      const user = await interaction.client.users.fetch(uid).catch(() => null);
      if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
      const r = await mod.kick(interaction.guild, actor, user, reason).catch(e => ({ ok: false, error: e.message }));
      return interaction.editReply(r.ok ? `👢 <@${uid}> 추방 완료.` : `❌ ${r.error}`);
    }

    if (type === 'mod_ban') {
      const user = await interaction.client.users.fetch(uid).catch(() => null);
      if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
      const r = await mod.ban(interaction.guild, actor, user, reason).catch(e => ({ ok: false, error: e.message }));
      return interaction.editReply(r.ok ? `⛔ <@${uid}> 차단 완료.` : `❌ ${r.error}`);
    }

    if (type === 'mod_quar') {
      const member = await interaction.guild.members.fetch(uid).catch(() => null);
      if (!member) return interaction.editReply('❌ 서버에서 해당 멤버를 찾을 수 없습니다.');
      if (!mod.canAct(actor, member, PermissionFlagsBits.ModerateMembers))
        return interaction.editReply('❌ 권한 부족 또는 대상이 더 높습니다.');
      const r = await quarantine.quarantineUser(member, actor.id, reason).catch(e => ({ error: e.message }));
      if (r && r.error) return interaction.editReply(`❌ ${r.error}`);
      return interaction.editReply(`🚷 <@${uid}> 격리 완료 (역할 ${r.backup.length}개 회수).`);
    }

    if (type === 'mod_unquar') {
      const member = await interaction.guild.members.fetch(uid).catch(() => null);
      if (!member) return interaction.editReply('❌ 서버에서 해당 멤버를 찾을 수 없습니다.');
      const r = await quarantine.release(member).catch(e => ({ error: e.message }));
      if (r && r.error) return interaction.editReply(`❌ ${r.error}`);
      return interaction.editReply(r.hadRecord ? `✅ <@${uid}> 격리 해제 (역할 ${r.restored.length}개 복원).` : `ℹ️ <@${uid}> 격리 기록이 없었습니다.`);
    }
    return interaction.editReply('❌ 알 수 없는 모더레이션 동작');
  }

  // ─────────────────────────────────────────────────────────
  //  ⚙️ 환영 메시지 설정
  // ─────────────────────────────────────────────────────────
  if (type === 'welcome_cfg') {
    const chId = (get('channelId') || '').replace(/[<#>]/g, '').trim();
    if (!/^\d+$/.test(chId)) return interaction.editReply('❌ 환영 채널 ID를 정확히 입력하세요.');
    const ch = await interaction.client.channels.fetch(chId).catch(() => null);
    if (!ch || !ch.isTextBased || !ch.isTextBased()) return interaction.editReply('❌ 텍스트 채널을 지정하세요.');
    queries.setSetting.run('welcome_enabled', '1');
    queries.setSetting.run('welcome_channel', chId);
    const msg = get('message');
    if (msg !== '') queries.setSetting.run('welcome_message', msg);
    const roleId = (get('roleId') || '').replace(/[<@&>]/g, '').trim();
    queries.setSetting.run('welcome_role', /^\d+$/.test(roleId) ? roleId : '');
    return interaction.editReply(`✅ 환영 메시지 ON → <#${chId}>${/^\d+$/.test(roleId) ? ` · 역할 <@&${roleId}> 획득 시` : ' · 입장 즉시'}${msg !== '' ? ' · 문구 갱신' : ''}`);
  }

  return interaction.editReply('❌ 알 수 없는 동작');
}

module.exports = { bind, handleProgButton, handleProgModal, handleBankLoanButton, handleBankLoanRepayModal, handleAdminPanelButton, handleAdminPanelModal };
