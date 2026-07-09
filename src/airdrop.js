'use strict';

const { EmbedBuilder } = require('discord.js');
const { db, queries } = require('./database');
const { BANK_BOT_ID, chargeGameTax } = require('./bank');

// ─── 수집 상태 (메모리, 단발성) ───
const state = {
  active: false,
  pool: new Set(),     // discordId
  startedAt: 0,
};

// ─── 실시간 상태 메시지 (추첨대기 임베드 자동 갱신) ───
let _liveMsg   = null;
let _liveTimer = null;
let _lastSize  = -1;

// ─── 모집 현황 임베드 (실시간 갱신용) ───
function getStatusEmbed(closed = false) {
  return new EmbedBuilder()
    .setColor(closed ? 0x6b7280 : 0x3b82f6)
    .setTitle(closed ? '🏁 에어드랍 모집 마감' : '🎯 에어드랍 추첨 모집 중!')
    .setDescription(
      closed
        ? '모집이 마감됐어요. 추첨 결과를 확인하세요! 🎉'
        : '지금부터 **채팅하는 사람**은 자동으로 추첨 대상에 포함돼요!\n' +
          '채팅 치고 포인트 에어드랍 받아가세요! 💸🪂'
    )
    .addFields({ name: '현재 참여 인원', value: `**${state.pool.size}명**`, inline: true })
    .setFooter({ text: closed ? '추첨 실행됨' : '실시간 갱신 중 · 🎉 추첨 실행 시 마감' })
    .setTimestamp();
}

// ─── 상태 메시지 연결: 4초마다 인원 변동 시 임베드 자동 수정 ───
function attachStatusMessage(msg) {
  _liveMsg  = msg || null;
  _lastSize = -1;
  if (_liveTimer) clearInterval(_liveTimer);
  if (!_liveMsg) return;
  _liveTimer = setInterval(() => {
    if (!state.active || !_liveMsg) return;
    if (state.pool.size === _lastSize) return;   // 변동 없으면 스킵 (rate-limit 보호)
    _lastSize = state.pool.size;
    _liveMsg.edit({ embeds: [getStatusEmbed(false)] }).catch(() => {});
  }, 4000);
}

// ─── 갱신 중단 (closed=true면 마감 임베드로 최종 수정) ───
function _stopLiveStatus(closed = true) {
  if (_liveTimer) { clearInterval(_liveTimer); _liveTimer = null; }
  if (closed && _liveMsg) _liveMsg.edit({ embeds: [getStatusEmbed(true)] }).catch(() => {});
  _liveMsg  = null;
  _lastSize = -1;
}

// ─── 최근 N일 채팅 보상 받은 멤버 discord_id 집합 ───
function getActiveChatSet(activeDays, minChats = 1) {
  const since = Math.floor(Date.now() / 1000) - activeDays * 86400;
  const rows = db.prepare(`
    SELECT u.discord_id FROM transactions t
    JOIN users u ON u.id = t.user_id
    WHERE t.type = 'chat_reward' AND t.created_at >= ?
    GROUP BY u.discord_id
    HAVING COUNT(*) >= ?
  `).all(since, minChats);
  return new Set(rows.map(r => r.discord_id));
}

// ─── 수집 시작: 최근 채팅 활동자만 초기 풀에 편입 ───
function startCollect(guild, activeDays = 7, minChats = 5) {
  _stopLiveStatus(false);
  state.pool = new Set();
  state.active = true;
  state.startedAt = Date.now();

  const activeSet = getActiveChatSet(activeDays, minChats);
  let filteredCount = 0;
  if (guild) {
    for (const [, member] of guild.members.cache) {
      if (member.user.bot) continue;
      if (activeSet.has(member.user.id)) {
        state.pool.add(member.user.id);
        filteredCount++;
      }
    }
  }
  console.log(`[Airdrop] 수집 시작 — 최근 ${activeDays}일 채팅 ${minChats}회↑ 활동자 ${filteredCount}명`);
  return { active: filteredCount, total: state.pool.size };
}

// ─── 채팅 활동자 누적 (messageCreate에서 호출) ───
function addActivity(message) {
  try {
    if (!state.active) return;
    if (!message || !message.author || message.author.bot || !message.guild) return;
    state.pool.add(message.author.id);
  } catch (_) { /* noop */ }
}

function getStatus() {
  return { active: state.active, size: state.pool.size };
}

// ─── 현재 수집 풀 스냅샷 (부스트 에어드랍 등 외부 추첨용) ───
function getCandidates() {
  return [...state.pool];
}

function reset() {
  _stopLiveStatus(true);   // 마감 임베드로 최종 수정 (pool 비우기 전)
  state.active = false;
  state.pool = new Set();
}

// ─── 배열 셔플 (Fisher–Yates) ───
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ─── 총액을 n명에게 랜덤 분배 (각자 최소 1P, 합 = total) ───
function randomSplit(total, n) {
  if (n <= 0) return [];
  if (total < n) return null;        // 1P씩도 못 줌
  if (n === 1) return [total];

  // [1, total-1] 에서 서로 다른 n-1개의 컷 선택 → 구간 길이 = 각자 몫
  const cuts = new Set();
  while (cuts.size < n - 1) {
    cuts.add(1 + Math.floor(Math.random() * (total - 1)));
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const shares = [];
  let prev = 0;
  for (const c of sorted) { shares.push(c - prev); prev = c; }
  shares.push(total - prev);
  return shares;
}

// ─── 추첨 + 분배 + 지급 ───
// 반환: { ok, error?, winners: [{id, amount}], requested, actualN, total }
function draw(client, n, total) {
  if (!state.active || state.pool.size === 0) {
    return { ok: false, error: 'empty' };
  }
  const candidates = [...state.pool];
  if (candidates.length === 0) return { ok: false, error: 'empty' };

  // 인원수 초과 시 풀 크기로 자동 축소
  const actualN = Math.min(n, candidates.length);

  if (total < actualN) {
    return { ok: false, error: 'too_small', actualN };
  }

  const picked = shuffle(candidates.slice()).slice(0, actualN);
  const shares = randomSplit(total, actualN);
  if (!shares) return { ok: false, error: 'too_small', actualN };

  // 운영기금 잔액 체크
  const bankUser = queries.getUser.get(BANK_BOT_ID);
  if (!bankUser || bankUser.balance < total) {
    return { ok: false, error: 'insufficient_bank', bankBalance: bankUser ? bankUser.balance : 0 };
  }

  const winners = [];
  db.transaction(() => {
    // 운영기금에서 total 차감
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(total, BANK_BOT_ID);
    const bankUpdated = queries.getUser.get(BANK_BOT_ID);
    queries.logTransaction.run(bankUpdated.id, 'airdrop_fund', -total, bankUpdated.balance, '에어드랍 추첨 지급', null);

    for (let i = 0; i < picked.length; i++) {
      const discordId = picked[i];
      const amount = shares[i];
      let user = queries.getUser.get(discordId);
      if (!user) {
        queries.createUser.run(discordId, discordId);
        user = queries.getUser.get(discordId);
      }
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, discordId);
      const updated = queries.getUser.get(discordId);
      queries.logTransaction.run(updated.id, 'airdrop', amount, updated.balance, '에어드랍 추첨 당첨', null);
      winners.push({ id: discordId, amount });
    }
  })();

  for (const w of winners) chargeGameTax(db, queries, w.id, w.amount);

  // 셀프 대출 자동 상환 (당첨금의 설정 비율)
  const loanRepays = require('./bank-loan').autoRepayMany(winners, '에어드랍 추첨');

  reset(); // 추첨 후 수집 종료 + 풀 리셋

  return { ok: true, winners, requested: n, actualN, total, loanRepays };
}

module.exports = { startCollect, addActivity, draw, reset, getStatus, getCandidates, getStatusEmbed, attachStatusMessage };
