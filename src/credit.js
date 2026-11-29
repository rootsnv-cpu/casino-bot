'use strict';

const { db, queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('./database');
const { BANK_BOT_ID } = require('./bank');
const { EmbedBuilder } = require('discord.js');

// ─── 신용점수 상수 ───
const START_SCORE = 500;
const MIN_SCORE   = 0;
const MAX_SCORE   = 1000;

// 등급표: 점수 → 등급/한도배율/이자배율 (한도 0 = 대출 불가)
const TIERS = [
  { min: 750, grade: 1, emoji: '🏆', name: '1등급', limitMult: 2.0, rateMult: 0.5 },
  { min: 600, grade: 2, emoji: '💎', name: '2등급', limitMult: 1.5, rateMult: 0.8 },
  { min: 450, grade: 3, emoji: '🟢', name: '3등급', limitMult: 1.0, rateMult: 1.0 },
  { min: 300, grade: 4, emoji: '🟡', name: '4등급', limitMult: 0.5, rateMult: 1.5 },
  { min:   0, grade: 5, emoji: '🔴', name: '5등급', limitMult: 0,   rateMult: 0   },
];

const OVERDUE_DAILY_PENALTY = 250; // 연체 시 매일 차감

// ─── 신용불량(파산) 처리 상수 ───
const RESET_SCORE          = START_SCORE;              // 파산 시 신용점수 원복값
const BANKRUPT_TIMEOUT_MS  = 1 * 24 * 60 * 60 * 1000; // 1일 이용정지(타임아웃)
const BANKRUPT_ANNOUNCE_CH = '1513554970992181339';    // 파산 공개 안내 채널(메인)

function getScore(discordId) {
  const row = db.prepare('SELECT credit_score FROM users WHERE discord_id = ?').get(discordId);
  if (!row) return START_SCORE;
  return row.credit_score == null ? START_SCORE : row.credit_score;
}

function getTier(score) {
  for (const t of TIERS) if (score >= t.min) return t;
  return TIERS[TIERS.length - 1];
}

function tierLabel(score) {
  const t = getTier(score);
  return `${t.emoji} ${t.name}`;
}

// 점수 변경 + credit_log 기록. 반환: { before, after, delta } (유저 없으면 null)
function addScore(discordId, delta, reason) {
  const user = queries.getUser.get(discordId);
  if (!user) return null;
  const before  = user.credit_score == null ? START_SCORE : user.credit_score;
  const after   = Math.max(MIN_SCORE, Math.min(MAX_SCORE, before + delta));
  const applied = after - before;
  db.prepare('UPDATE users SET credit_score = ? WHERE discord_id = ?').run(after, discordId);
  db.prepare('INSERT INTO credit_log (discord_id, delta, score_after, reason) VALUES (?, ?, ?, ?)')
    .run(discordId, applied, after, reason);
  return { before, after, delta: applied };
}

// 점수 절대값 설정 (관리자 조정용)
function setScore(discordId, score, reason) {
  const user = queries.getUser.get(discordId);
  if (!user) return null;
  const before = user.credit_score == null ? START_SCORE : user.credit_score;
  const after  = Math.max(MIN_SCORE, Math.min(MAX_SCORE, score));
  db.prepare('UPDATE users SET credit_score = ? WHERE discord_id = ?').run(after, discordId);
  db.prepare('INSERT INTO credit_log (discord_id, delta, score_after, reason) VALUES (?, ?, ?, ?)')
    .run(discordId, after - before, after, reason);
  return { before, after, delta: after - before };
}

function getRecentLog(discordId, limit = 5) {
  return db.prepare('SELECT * FROM credit_log WHERE discord_id = ? ORDER BY id DESC LIMIT ?')
    .all(discordId, limit);
}

// 신용 변동 기록 전체 삭제 (관리자용) — 점수는 유지
function clearLog(discordId) {
  const info = db.prepare('DELETE FROM credit_log WHERE discord_id = ?').run(discordId);
  return info.changes;
}

// 완납 보너스: 대출 보유 일수 기준 (빨리 갚을수록 큼)
function repayCompletionBonus(daysHeld) {
  if (daysHeld <= 7)  return 50;
  if (daysHeld <= 30) return 30;
  return 10;
}

// ─── 완납 보너스 지급 게이트 (신용 파밍 방지) ───
// 1) 1일 미만 보유(즉시상환) → 보너스 없음: 대출 -10만 남아 파밍 시 손해
// 2) 최근 7일 내 완납 보너스 수령 이력 → 보너스 없음 (주 1회 한도)
const REPAY_BONUS_MIN_DAYS      = 1;
const REPAY_BONUS_COOLDOWN_DAYS = 7;

function grantRepayBonus(discordId, loanId, daysHeld) {
  if (daysHeld < REPAY_BONUS_MIN_DAYS) return { granted: false, reason: 'min_hold' };
  const since = Math.floor(Date.now() / 1000) - REPAY_BONUS_COOLDOWN_DAYS * 86400;
  const recent = db.prepare(
    "SELECT 1 FROM credit_log WHERE discord_id = ? AND delta > 0 AND reason LIKE '대출 완납%' AND created_at >= ? LIMIT 1"
  ).get(discordId, since);
  if (recent) return { granted: false, reason: 'cooldown' };
  const res = addScore(discordId, repayCompletionBonus(daysHeld), `대출 완납 (#${loanId}, ${daysHeld}일 보유)`);
  if (!res) return { granted: false, reason: 'no_user' };
  return { granted: true, ...res };
}

// 등급표 안내 텍스트 (패널/신용도 조회 공용)
function tierTableText() {
  return TIERS.map(t => {
    const range = t.grade === 1 ? `${t.min}점~` : t.grade === 5 ? `~${TIERS[3].min - 1}점` : `${t.min}~${TIERS[t.grade - 2].min - 1}점`;
    const cond  = t.limitMult === 0 ? '대출 불가' : `한도 ${Math.round(t.limitMult * 100)}% · 이자 ×${t.rateMult}`;
    return `${t.emoji} **${t.name}** (${range}) — ${cond}`;
  }).join('\n');
}

// ─── 연체 체크 (하루 1회 / 길드별) ───
// 셀프대출(운영기금) + 유저간(P2P) 대출 모두 대상.
//  · 셀프대출(lender = 운영기금): 생성일 + 권장기한(config) 초과분이 연체일수
//  · P2P 기간대출(lender = 유저, due_date 있음): 상환기한(due_date) 초과분이 연체일수
//  · P2P 무기한대출(due_date 없음): 상환기한이 없어 연체 대상 아님
// 연체 시 차용인 신용점수 매일 -OVERDUE_DAILY_PENALTY, 0 도달 시 파산 대상으로 수집.
// 반환: { flipped, penalized, bankrupted:[{borrowerId, loanId}] }
function checkOverdueGuild(guildId) {
  const bankLoan = require('./bank-loan'); // lazy — 순환 require 방지
  const { dueDays } = bankLoan.getConfig();
  const now = Math.floor(Date.now() / 1000);
  const loans = db.prepare(
    "SELECT * FROM loans WHERE status IN ('active','overdue')"
  ).all();

  let flipped = 0, penalized = 0;
  const bankrupted = [];
  for (const loan of loans) {
    let overdueDays;
    if (loan.due_date) {
      // 상환기한(due_date)이 명시된 대출은 셀프/P2P 공통으로 그 기한 기준
      overdueDays = Math.floor((now - loan.due_date) / 86400);
    } else if (loan.lender_id === BANK_BOT_ID) {
      // 셀프 대출 기한 미지정 → 생성일 + 설정 기한(dueDays)
      overdueDays = Math.floor((now - loan.created_at) / 86400) - dueDays;
    } else {
      continue; // 무기한 P2P·기한없음 → 연체 대상 아님
    }
    if (overdueDays <= 0) continue;
    if (loan.status === 'active') {
      queries.updateLoanStatus.run('overdue', loan.id);
      flipped++;
    }
    const res = addScore(loan.borrower_id, -OVERDUE_DAILY_PENALTY, `연체 ${overdueDays}일차 (대출 #${loan.id})`);
    penalized++;
    // 신용점수 0 도달 → 신용불량(파산): 즉시 원복하고 파산 대상으로 수집(디스코드 제재는 상위에서)
    if (res && res.after <= MIN_SCORE) {
      setScore(loan.borrower_id, RESET_SCORE, '신용불량 파산 — 신용점수 초기화');
      bankrupted.push({ borrowerId: loan.borrower_id, loanId: loan.id });
    }
  }
  if (penalized > 0) {
    console.log(`[Credit] ${guildId} 연체 처리 — 신규연체 ${flipped}건 / 감점 ${penalized}명 / 파산 ${bankrupted.length}명`);
  }
  return { flipped, penalized, bankrupted };
}

// ─── 파산자 디스코드 제재 (1일 이용정지 + 공개 안내) ───
// DB 컨텍스트(runWithGuild) 밖에서 실행 — await 이후 길드 DB 컨텍스트가 이탈하므로 순수 디스코드 작업만 수행.
// 파산 공지 채널 해석 (길드별 bankrupt_channel, LEGACY만 상수 폴백/그 외 시스템채널)
async function resolveBankruptChannel(client, guildId) {
  const chId = runWithGuild(guildId, () => {
    const r = queries.getSetting.get('bankrupt_channel');
    return (r && r.value) ? r.value : (guildId === LEGACY_GUILD ? BANKRUPT_ANNOUNCE_CH : '');
  });
  let ch = chId ? await client.channels.fetch(chId).catch(() => null) : null;
  if (!ch && guildId) {
    const g = await client.guilds.fetch(guildId).catch(() => null);
    if (g) {
      ch = (g.systemChannel && g.systemChannel.permissionsFor(g.members.me)?.has('SendMessages'))
        ? g.systemChannel
        : g.channels.cache.find(c => c.type === 0 && c.permissionsFor(g.members.me)?.has('SendMessages'));
    }
  }
  return ch || null;
}

async function handleBankruptcies(client, guildId, bankrupted) {
  if (!client || !bankrupted || !bankrupted.length) return;
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return;
  const seen = new Set();
  for (const b of bankrupted) {
    if (seen.has(b.borrowerId)) continue; // 유저별 1회
    seen.add(b.borrowerId);

    const member = await guild.members.fetch(b.borrowerId).catch(() => null);
    let timedOut = false;
    if (member) {
      timedOut = await member.timeout(BANKRUPT_TIMEOUT_MS, '신용점수 0 — 신용불량 1일 이용정지')
        .then(() => true).catch(() => false);
    }

    const ch = await resolveBankruptChannel(client, guildId);
    if (ch) {
      const embed = new EmbedBuilder()
        .setColor(0x111827)
        .setTitle('💥 신용불량 발생')
        .setDescription(`<@${b.borrowerId}> 님의 신용점수가 **0점**에 도달했습니다.`)
        .addFields(
          { name: '⛔ 제재',     value: timedOut ? '**1일 이용정지** 적용' : '이용정지 적용 실패(봇 권한 확인 필요)', inline: false },
          { name: '🔄 신용점수', value: `**0점 → ${RESET_SCORE}점** 초기화`, inline: false },
          { name: '📌 사유',     value: '대출 연체 누적으로 신용점수 소진', inline: false },
        )
        .setFooter({ text: '대출은 기한 내 상환하세요 — 연체 시 매일 신용점수가 차감됩니다' })
        .setTimestamp();
      await ch.send({ embeds: [embed] }).catch(() => {});
    }
  }
}

function kstDateKey() {
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  return kst.toISOString().slice(0, 10);
}

// 만료된 대출 제의 → 제의자에게 DM 통지 (best-effort, DM 닫혀있으면 조용히 무시)
async function notifyExpiredOffers(client, offers) {
  if (!client) return;
  for (const o of offers) {
    if (!o.lenderId) continue;
    try {
      const user = await client.users.fetch(o.lenderId).catch(() => null);
      if (user) await user.send(`💳 대출 제의 #${o.loanId} 가 응답이 없어 자동 철회되었어요. 예치금 **${Number(o.principal).toLocaleString()}P** 이 반환되었습니다.`).catch(() => {});
    } catch (_) {}
  }
}

// 매분 tick — KST 자정 넘으면 길드별 하루 1회 연체 체크 (payback 패턴)
function startScheduler(client) {
  const tickGuild = (guildId) => {
    try {
      const date = kstDateKey();
      const last = queries.getSetting.get('credit_overdue_last_batch');
      if (last && last.value === date) return null;
      const result = checkOverdueGuild(guildId);
      queries.setSetting.run('credit_overdue_last_batch', date);
      return result;
    } catch (e) {
      console.error(`[Credit] ${guildId} 연체 체크 오류:`, e.message);
      return null;
    }
  };
  const tickAll = () => {
    for (const gid of listGuildDbIds()) {
      const result = runWithGuild(gid, () => tickGuild(gid));
      // 디스코드 제재(async)는 DB 컨텍스트 밖에서 처리
      if (result && result.bankrupted && result.bankrupted.length) {
        handleBankruptcies(client, gid, result.bankrupted)
          .catch(e => console.error(`[Credit] ${gid} 파산 처리 오류:`, e.message));
      }
      // 대출 제의 만료 자동철회 (매 틱, 길드별 — 무응답 예치금 묶임 방지)
      let expiredOffers = [];
      try { expiredOffers = runWithGuild(gid, () => require('./loans').expireOffers()) || []; } catch (e) { console.error(`[Loan] ${gid} 제의 만료 오류:`, e.message); }
      if (expiredOffers.length) notifyExpiredOffers(client, expiredOffers).catch(() => {});
    }
  };
  setInterval(tickAll, 60000);
  tickAll(); // 시작 직후 1회 (재시작으로 놓친 날 보정, last_batch로 중복 방지)
  console.log('[Credit] 신용도 연체 스케줄러 시작 (길드별 순회)');
}

module.exports = {
  START_SCORE, MIN_SCORE, MAX_SCORE, TIERS, OVERDUE_DAILY_PENALTY,
  REPAY_BONUS_MIN_DAYS, REPAY_BONUS_COOLDOWN_DAYS,
  getScore, getTier, tierLabel, addScore, setScore, getRecentLog, clearLog,
  repayCompletionBonus, grantRepayBonus, tierTableText, startScheduler,
};
