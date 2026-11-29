'use strict';

const { AttachmentBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db, queries, runWithGuild, currentGuild, listGuildDbIds } = require('./database');
const { BANK_BOT_ID, ensureBankAccount } = require('./bank');
const { drawBankCanvas } = require('./bank-canvas');

// 멀티테넌트: 길드별 패널 채널/메시지는 각 길드 bot_settings 에 저장
const CHANNEL_KEY = 'bank_panel_channel';      // 길드별: 운영기금 패널 채널 ID
const MSG_KEY     = 'bank_panel_message_id';   // 길드별: 패널 메시지 ID
const REFRESH_MS  = 30_000;

let _client = null;
let _timer  = null;
const _messages  = new Map(); // guildId → message
const _debounces = new Map(); // guildId → timer

function kstTodayStart() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return Math.floor(new Date(`${y}-${m}-${d}T00:00:00+09:00`).getTime() / 1000);
}

// ── 현재 컨텍스트(길드) 기준 운영기금 통계 ──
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
    todayGameTax:     get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_income' AND created_at>=?`,      uid, today),
    todayBjLoss:      get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_bj_loss' AND created_at>=?`,     uid, today),
    todayTransferTax: get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_transfer_tax' AND created_at>=?`, uid, today),
    todayPobchi: get(`SELECT COALESCE(SUM(-amount),0) v FROM transactions WHERE user_id=? AND type='bank_pobchi_out' AND created_at>=?`,  uid, today),
    todayLoan:   get(`SELECT COALESCE(SUM(-amount),0) v FROM transactions WHERE user_id=? AND type='bank_loan_out' AND created_at>=?`,    uid, today),
    totalGameTax:     get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_income'`,      uid),
    totalBjLoss:      get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_bj_loss'`,     uid),
    totalTransferTax: get(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE user_id=? AND type='bank_transfer_tax'`, uid),
    totalOut: get(`SELECT COALESCE(SUM(-amount),0) v FROM transactions WHERE user_id=? AND type IN ('bank_pobchi_out','bank_loan_out')`, uid),
  };
}

function buildImage() {
  const s = getStats();
  const kstNow  = new Date(Date.now() + 9 * 3600 * 1000);
  const timeStr = kstNow.toISOString().slice(0, 19).replace('T', ' ');
  const buf = drawBankCanvas({ balance: s.balance, timeStr });
  return new AttachmentBuilder(buf, { name: 'bank.png' });
}

function buildImageEmbed() {
  return new EmbedBuilder().setColor(0x2d5a2d).setImage('attachment://bank.png');
}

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
          '🤑 **/뽀찌** — 포인트가 부족한 유저에게 하루 5회 · 회당 300P 무료 지급\n' +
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
      { name: '📊 신용등급표', value: credit.tierTableText() },
    );
}

function buildButtons() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('bankloan_take').setLabel('🏦 대출받기').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('bankloan_repay').setLabel('💳 상환하기').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('bankloan_credit').setLabel('📊 신용도').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

// 현재 컨텍스트 길드의 패널 채널 ID
function panelChannelId() { const r = queries.getSetting.get(CHANNEL_KEY); return r && r.value ? r.value : null; }

async function _sendOrFetch(gid) {
  const channelId = runWithGuild(gid, panelChannelId);
  if (!channelId) return;
  let fetchErr = null;
  const ch = await _client.channels.fetch(channelId).catch((e) => { fetchErr = e; return null; });
  if (!ch) {
    // 영구 실패(채널 삭제·접근불가)면 패널 설정을 비워 _activeGuilds에서 제외 → 30초 재시도 스팸 종료.
    if (fetchErr && [10003 /*Unknown Channel*/, 50001 /*Missing Access*/].includes(fetchErr.code)) {
      console.error(`[BankPanel] ${gid} 죽은 채널 자동 해제: ${channelId} (${fetchErr.message})`);
      runWithGuild(gid, () => { try { queries.setSetting.run(CHANNEL_KEY, ''); queries.setSetting.run(MSG_KEY, ''); } catch (_) {} });
      _messages.delete(gid);
    } else {
      console.error(`[BankPanel] ${gid} 채널 못찾음: ${channelId}${fetchErr ? ': ' + fetchErr.message : ''}`);
    }
    return;
  }

  const savedId = runWithGuild(gid, () => { const r = queries.getSetting.get(MSG_KEY); return r && r.value ? r.value : null; });
  if (savedId) {
    const msg = await ch.messages.fetch(savedId).catch(() => null);
    if (msg && msg.author.id === _client.user.id) { _messages.set(gid, msg); return; }
  }
  const payload = runWithGuild(gid, () => ({ files: [buildImage()], embeds: [buildImageEmbed(), buildInfoEmbed()], components: buildButtons() }));
  const msg = await ch.send(payload);
  _messages.set(gid, msg);
  runWithGuild(gid, () => queries.setSetting.run(MSG_KEY, msg.id));
  console.log(`[BankPanel] ${gid} 패널 신규 생성: ${msg.id}`);
}

async function _edit(gid) {
  const msg = _messages.get(gid);
  if (!msg) return;
  try {
    const payload = runWithGuild(gid, () => ({ content: '', files: [buildImage()], embeds: [buildImageEmbed(), buildInfoEmbed()], components: buildButtons(), attachments: [] }));
    await msg.edit(payload);
  } catch (e) { console.error(`[BankPanel] ${gid} 편집 실패:`, e.message); _messages.delete(gid); }
}

// 패널 채널이 설정된 길드 목록
function _activeGuilds() {
  const out = [];
  for (const gid of listGuildDbIds()) {
    try { if (runWithGuild(gid, panelChannelId)) out.push(gid); } catch (_) {}
  }
  return out;
}

async function _cycle() {
  for (const gid of _activeGuilds()) {
    if (!_messages.get(gid)) await _sendOrFetch(gid);
    await _edit(gid);
  }
}

async function init(client) {
  _client = client;
  await _cycle();
  _timer = setInterval(() => { _cycle().catch(() => {}); }, REFRESH_MS);
  console.log('[BankPanel] 운영기금 패널 시작 (멀티테넌트, 30초 자동 갱신)');
}

// 이벤트 발생 길드(현재 컨텍스트)의 패널만 debounce 갱신
function refresh() {
  const gid = currentGuild();
  if (_debounces.get(gid)) return;
  _debounces.set(gid, setTimeout(async () => {
    _debounces.delete(gid);
    try {
      if (!_messages.get(gid)) await _sendOrFetch(gid);
      await _edit(gid);
    } catch (_) {}
  }, 3000));
}

// 관리자패널 등에서 패널 채널 지정 (현재 컨텍스트 길드)
async function setChannel(guildId, channelId) {
  runWithGuild(guildId, () => queries.setSetting.run(CHANNEL_KEY, String(channelId)));
  _messages.delete(guildId); // 새 채널에 재생성 유도
  if (_client) { await _sendOrFetch(guildId); await _edit(guildId); }
  return true;
}

function stop() {
  if (_timer) { clearInterval(_timer); _timer = null; }
  for (const t of _debounces.values()) clearTimeout(t);
  _debounces.clear();
}

module.exports = { init, stop, refresh, setChannel };
