'use strict';

const { db, queries, runWithGuild, listGuildDbIds } = require('./database');
const { BANK_BOT_ID } = require('./bank');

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

const OVERDUE_DAILY_PENALTY = 10; // 연체 시 매일 차감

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
// 상환 권장기한 초과 대출: status → overdue + 신용점수 매일 차감
function checkOverdueGuild(guildId) {
  const bankLoan = require('./bank-loan'); // lazy — 순환 require 방지
  const { dueDays } = bankLoan.getConfig();
  const now = Math.floor(Date.now() / 1000);
  const loans = db.prepare(
    "SELECT * FROM loans WHERE lender_id = ? AND status IN ('active','overdue')"
  ).all(BANK_BOT_ID);

  let flipped = 0, penalized = 0;
  for (const loan of loans) {
    const overdueDays = Math.floor((now - loan.created_at) / 86400) - dueDays;
    if (overdueDays <= 0) continue;
    if (loan.status === 'active') {
      queries.updateLoanStatus.run('overdue', loan.id);
      flipped++;
    }
    addScore(loan.borrower_id, -OVERDUE_DAILY_PENALTY, `연체 ${overdueDays}일차 (대출 #${loan.id})`);
    penalized++;
  }
  if (penalized > 0) {
    console.log(`[Credit] ${guildId} 연체 처리 — 신규연체 ${flipped}건 / 감점 ${penalized}명`);
  }
}

function kstDateKey() {
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  return kst.toISOString().slice(0, 10);
}

// 매분 tick — KST 자정 넘으면 길드별 하루 1회 연체 체크 (payback 패턴)
function startScheduler(client) {
  const tickGuild = (guildId) => {
    try {
      const date = kstDateKey();
      const last = queries.getSetting.get('credit_overdue_last_batch');
      if (last && last.value === date) return;
      checkOverdueGuild(guildId);
      queries.setSetting.run('credit_overdue_last_batch', date);
    } catch (e) {
      console.error(`[Credit] ${guildId} 연체 체크 오류:`, e.message);
    }
  };
  const tickAll = () => {
    for (const gid of listGuildDbIds()) {
      runWithGuild(gid, () => tickGuild(gid));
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
