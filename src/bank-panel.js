'use strict';

const { AttachmentBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db, queries } = require('./database');
const { BANK_BOT_ID, ensureBankAccount } = require('./bank');
const { drawBankCanvas } = require('./bank-canvas');

const PANEL_CHANNEL_ID  = '1523149889515552769';
const PANEL_SETTING_KEY = 'bank_panel_message_id';
const REFRESH_MS        = 30_000;

let _client   = null;
let _message  = null;
let _timer    = null;
let _debounce = null;

function kstTodayStart() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return Math.floor(new Date(`${y}-${m}-${d}T00:00:00+09:00`).getTime() / 1000);
}

function getStats() {
  ensureBankAccount(db, queries);
  const bank    = queries.getUser.get(BANK_BOT_ID);
  const balance = bank ? bank.balance : 0;
  const uid     = bank ? bank.id : 0;
  const today   = kstTodayStart();

  const get = (sql, ...p) => {
    try { return db.prepare(sql).get(...p).v || 0; } catch { return 0; }
  };

  return {
    balance,
    // 오늘 수입
    todayGameTax:     get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_income' AND created_at>=?`,      uid, today),
    todayBjLoss:      get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_bj_loss' AND created_at>=?`,     uid, today),
    todayTransferTax: get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_transfer_tax' AND created_at>=?`, uid, today),
    // 오늘 지출
    todayPobchi: get(`SELECT COALESCE(SUM(-amount),0) v FROM transactions WHERE user_id=? AND type='bank_pobchi_out' AND created_at>=?`,  uid, today),
    todayLoan:   get(`SELECT COALESCE(SUM(-amount),0) v FROM transactions WHERE user_id=? AND type='bank_loan_out' AND created_at>=?`,    uid, today),
    // 누적 수입
    totalGameTax:     get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_income'`,      uid),
    totalBjLoss:      get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_bj_loss'`,     uid),
    totalTransferTax: get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_transfer_tax'`, uid),
    // 누적 지출
    totalOut: get(`SELECT COALESCE(SUM(-amount),0) v FROM transactions WHERE user_id=? AND type IN ('bank_pobchi_out','bank_loan_out')`, uid),
  };
}

const fmt = (n) => n.toLocaleString();

// 표시 폭 계산 (한글 등 CJK 전각 = 2칸, ASCII = 1칸)
function dispWidth(str) {
  let w = 0;
  for (const ch of str) {
    const c = ch.codePointAt(0);
    if (
      (c >= 0x1100 && c <= 0x115F) ||   // 한글 자모
      (c >= 0x2E80 && c <= 0xA4CF) ||   // CJK 부수~한자
      (c >= 0xAC00 && c <= 0xD7A3) ||   // 한글 음절
      (c >= 0xF900 && c <= 0xFAFF) ||   // CJK 호환 한자
      (c >= 0xFE30 && c <= 0xFE4F) ||   // CJK 호환 기호
      (c >= 0xFF00 && c <= 0xFF60) ||   // 전각 영숫자
      (c >= 0xFFE0 && c <= 0xFFE6)      // 전각 기호
    ) w += 2; else w += 1;
  }
  return w;
}

function buildImage() {
  const s = getStats();
  const kstNow  = new Date(Date.now() + 9 * 3600 * 1000);
  const timeStr = kstNow.toISOString().slice(0, 19).replace('T', ' ');

  const buf = drawBankCanvas({ balance: s.balance, timeStr });
  return new AttachmentBuilder(buf, { name: 'bank.png' });
}

// 잔액 이미지를 담는 임베드 (위)
function buildImageEmbed() {
  return new EmbedBuilder()
    .setColor(0x2d5a2d)
    .setImage('attachment://bank.png');
}

// 사용처 + 적립 출처 설명 임베드 (아래)
function buildInfoEmbed() {
  const bankLoan = require('./bank-loan');
  const credit   = require('./credit');
  const cfg = bankLoan.getConfig();
  return new EmbedBuilder()
    .setColor(0x2d5a2d)
    .addFields(
      {
        name: '💰 운영기금은 어디에 쓰이나요?',
        value:
          '🤑 **/뽀찌** — 포인트가 부족한 유저에게 하루 5회 · 회당 30,000P 무료 지급\n' +
          '🏦 **셀프 대출** — 아래 버튼으로 누구나 즉시 대출 (신용등급 기준)\n' +
          '🏦 **관리자 대출** — 운영진이 멤버에게 지원하는 긴급 대출 재원',
      },
      {
        name: '💸 어디서 적립되나요?',
        value:
          '🎰 **게임 수익 5%** — 블랙잭 · 가위바위보 · 바카라 · 경마 · 로또\n' +
          '💥 **패배분 적립** — 블랙잭 · 바카라 패배 시 **50%**, 봇과의 가위바위보 패배 베팅금\n' +
          '🎉 **이벤트 5%** — 채팅 잭팟 · 에어드랍 · 포인트 재분배 · 프로그레시브\n' +
          '📬 **송금 수수료 5%** — 유저 간 송금',
      },
      {
        name: '🏦 셀프 대출 안내',
        value:
          `기본 대출금 **${cfg.baseAmount.toLocaleString()}P** · 일 이자 **${(cfg.baseRate * 100).toFixed(1)}%** (3등급 기준, 등급별 차등)\n` +
          `상환 권장기한 **${cfg.dueDays}일** — 초과 시 🔴 연체 (신용점수 매일 -${credit.OVERDUE_DAILY_PENALTY})\n` +
          `⚡ 대출 중엔 잭팟 · 범프 · 출석 적립의 **${Math.round(cfg.autoRepayRatio * 100)}%**가 자동 상환됩니다\n` +
          `1인 1대출 · 📅 출석체크(+2) · 성실 상환으로 신용점수 UP`,
      },
      {
        name: '📊 신용등급표',
        value: credit.tierTableText(),
      },
    );
}

// 셀프 대출 버튼 행
function buildButtons() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('bankloan_take').setLabel('🏦 대출받기').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('bankloan_repay').setLabel('💳 상환하기').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('bankloan_credit').setLabel('📊 신용도').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

async function _edit() {
  if (!_message) return;
  try {
    await _message.edit({ content: '', files: [buildImage()], embeds: [buildImageEmbed(), buildInfoEmbed()], components: buildButtons(), attachments: [] });
  } catch (e) {
    console.error('[BankPanel] 편집 실패:', e.message);
    _message = null;
  }
}

async function _sendOrFetch() {
  try {
    const ch = await _client.channels.fetch(PANEL_CHANNEL_ID).catch(() => null);
    if (!ch) { console.error('[BankPanel] 채널을 찾을 수 없음:', PANEL_CHANNEL_ID); return; }

    const saved = queries.getSetting.get(PANEL_SETTING_KEY);
    if (saved && saved.value) {
      const msg = await ch.messages.fetch(saved.value).catch(() => null);
      if (msg && msg.author.id === _client.user.id) {
        _message = msg;
        console.log('[BankPanel] 기존 패널 메시지 복구:', saved.value);
        return;
      }
    }

    const msg = await ch.send({ files: [buildImage()], embeds: [buildImageEmbed(), buildInfoEmbed()], components: buildButtons() });
    _message = msg;
    queries.setSetting.run(PANEL_SETTING_KEY, msg.id);
    console.log('[BankPanel] 패널 메시지 신규 생성:', msg.id);
  } catch (e) {
    console.error('[BankPanel] 초기화 실패:', e.message);
  }
}

function refresh() {
  if (_debounce) return;
  _debounce = setTimeout(async () => {
    _debounce = null;
    if (!_message) await _sendOrFetch();
    await _edit();
  }, 3000);
}

async function init(client) {
  _client = client;
  await _sendOrFetch();
  await _edit();

  _timer = setInterval(async () => {
    if (!_message) await _sendOrFetch();
    await _edit();
  }, REFRESH_MS);

  console.log('[BankPanel] 운영기금 패널 시작 (30초 자동 갱신)');
}

function stop() {
  if (_timer)    { clearInterval(_timer);   _timer    = null; }
  if (_debounce) { clearTimeout(_debounce); _debounce = null; }
}

module.exports = { init, stop, refresh };
