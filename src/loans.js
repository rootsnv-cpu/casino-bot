'use strict';

const { db, queries } = require('./database');
const { BANK_BOT_ID, ensureBankAccount } = require('./bank');

/**
 * 대출 이자 계산
 * - 기간대출 (dueDate 있음, daily=false): 기간 총 이자율 고정 — principal * rate (일수 무관)
 * - 셀프대출 (dueDate 있음, daily=true): 매일 단리 누적, 단 기한까지만 상한 — principal * rate * min(경과일, 기한일)
 * - 무기한 대출 (dueDate 없음): 매일 단리 누적 — principal * rate * daysPassed
 */
function calcInterest(principal, rate, createdAt, dueDate = null, daily = false) {
  if (dueDate && !daily) {
    return Math.floor(principal * rate);
  }
  let daysPassed = Math.floor((Date.now() / 1000 - createdAt) / 86400);
  if (dueDate) { const cap = Math.max(0, Math.floor((dueDate - createdAt) / 86400)); daysPassed = Math.min(daysPassed, cap); }
  return Math.floor(principal * rate * daysPassed);
}

function totalOwed(loan) {
  const interest = calcInterest(loan.principal, loan.interest_rate, loan.created_at, loan.due_date, loan.lender_id === BANK_BOT_ID);
  return loan.remaining + interest;
}

function loanStatusText(loan) {
  if (loan.status === 'pending')  return '⏳ 승인 대기';
  if (loan.status === 'active')   return '🟢 진행 중';
  if (loan.status === 'overdue')  return '🔴 연체';
  if (loan.status === 'repaid')   return '✅ 상환 완료';
  if (loan.status === 'cancelled')return '⛔ 취소됨';
  return loan.status;
}

/**
 * 대출 승인 처리 (status pending → active, 차용인에게 포인트 지급)
 * front_fee > 0이면 선이자: 운영기금에서 (principal - front_fee)만 차감하고, front_fee는 운영기금에 잔류
 */
function approveLoan(loanId) {
  const loan = queries.getLoan.get(loanId);
  if (!loan || loan.status !== 'pending') return { ok: false, msg: '승인할 수 없는 대출입니다.' };

  const frontFee = loan.front_fee || 0;
  const payout   = loan.principal - frontFee;

  // 은행봇 대출이면 잔액 확인 (payout만큼 빠짐)
  if (loan.lender_id === BANK_BOT_ID) {
    ensureBankAccount(db, queries);
    const bank = queries.getUser.get(BANK_BOT_ID);
    if (!bank || bank.balance < payout) {
      return { ok: false, msg: `운영기금 잔액 부족. 현재: ${bank ? bank.balance.toLocaleString() : 0}P` };
    }
  }

  db.transaction(() => {
    queries.updateLoanStatus.run('active', loanId);
    if (loan.lender_id === BANK_BOT_ID) {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(payout, BANK_BOT_ID);
      const bank = queries.getUser.get(BANK_BOT_ID);
      if (bank) queries.logTransaction.run(bank.id, 'bank_loan_out', -payout, bank.balance, `대출 지급 (ID:${loanId} → ${loan.borrower_id})` + (frontFee > 0 ? ` 선이자 ${frontFee.toLocaleString()}P 선적립` : ''), `loan_${loanId}`);
    }
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payout, loan.borrower_id);
    const u = queries.getUser.get(loan.borrower_id);
    if (u) queries.logTransaction.run(u.id, 'loan_receive', payout, u.balance, `대출 지급 (ID:${loanId})` + (frontFee > 0 ? ` (선이자 ${frontFee.toLocaleString()}P 차감)` : ''), `loan_${loanId}`);
  })();

  return { ok: true, payout, frontFee };
}

/**
 * 상환 처리
 */
function repayLoan(loanId, payerId, amount) {
  const loan = queries.getLoan.get(loanId);
  if (!loan) return { ok: false, msg: '대출을 찾을 수 없습니다.' };
  if (!['active', 'overdue'].includes(loan.status)) return { ok: false, msg: '상환할 수 없는 상태입니다.' };

  const payer = queries.getUser.get(payerId);
  if (!payer) return { ok: false, msg: '계정이 없습니다.' };
  if (payer.balance < amount) return { ok: false, msg: `잔액 부족. 현재: ${payer.balance.toLocaleString()}P` };

  const interest    = calcInterest(loan.principal, loan.interest_rate, loan.created_at, loan.due_date, loan.lender_id === BANK_BOT_ID);
  const owed        = loan.remaining + interest;
  const actualPay   = Math.min(amount, owed);

  db.transaction(() => {
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(actualPay, payerId);
    // 원금에서 차감 (이자 먼저 소진)
    let principalPay = Math.max(0, actualPay - interest);
    const newPrin    = Math.max(0, loan.remaining - principalPay);
    const newStatus  = newPrin === 0 ? 'repaid' : loan.status;
    queries.updateLoan.run(newPrin, newStatus, loanId);
    queries.logLoanPayment.run(loanId, payerId, actualPay);

    const u = queries.getUser.get(payerId);
    if (u) queries.logTransaction.run(u.id, 'loan_repay', -actualPay, u.balance, `대출 상환 (ID:${loanId})`, `loan_${loanId}`);

    // 대출자에게 반환
    if (loan.lender_id) {
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(actualPay, loan.lender_id);
      const lender = queries.getUser.get(loan.lender_id);
      if (lender) queries.logTransaction.run(lender.id, 'loan_repaid', actualPay, lender.balance, `대출 회수 (ID:${loanId})`, `loan_${loanId}`);
    }
  })();

  return { ok: true, paid: actualPay, repaid: loan.remaining - Math.max(0, loan.remaining - Math.max(0, actualPay - interest)) <= 0 };
}

/**
 * 강제 징수 (관리자)
 */
function forceCollect(borrowerId, adminId) {
  const loans = queries.getLoansBy.all(borrowerId);
  const active = loans.filter(l => ['active', 'overdue'].includes(l.status));
  if (active.length === 0) return { ok: false, msg: '활성 대출이 없습니다.' };

  const user = queries.getUser.get(borrowerId);
  if (!user) return { ok: false, msg: '유저를 찾을 수 없습니다.' };

  let totalCollected = 0;

  db.transaction(() => {
    for (const loan of active) {
      const interest = calcInterest(loan.principal, loan.interest_rate, loan.created_at, loan.due_date, loan.lender_id === BANK_BOT_ID);
      const owed     = loan.remaining + interest;
      const collected = Math.min(user.balance - totalCollected, owed);
      if (collected <= 0) continue;

      totalCollected += collected;
      queries.updateLoan.run(Math.max(0, loan.remaining - Math.max(0, collected - interest)), collected >= owed ? 'repaid' : 'overdue', loan.id);
      queries.logLoanPayment.run(loan.id, borrowerId, collected);
      // 강제 징수분을 대출자(lender)에게 입금 — P2P=빌려준 유저, 셀프대출=운영기금(BANK_BOT_ID)
      if (loan.lender_id) {
        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(collected, loan.lender_id);
        const lender = queries.getUser.get(loan.lender_id);
        if (lender) queries.logTransaction.run(lender.id, 'loan_repaid', collected, lender.balance, `강제 징수 회수 (ID:${loan.id})`, `loan_${loan.id}`);
      }
    }

    if (totalCollected > 0) {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(totalCollected, borrowerId, totalCollected);
      queries.logTransaction.run(user.id, 'loan_force_collect', -totalCollected, Math.max(0, user.balance - totalCollected), '관리자 강제 징수', null);
    }
  })();

  return { ok: true, collected: totalCollected };
}

// ─── 대출 제의 자동 만료 (무응답 N시간 → 취소 + 제의자 예치금 반환) ───
//   대상: status='pending' AND is_offer=1 (제의만 — 신청은 예치금 없어 환불 대상 아님).
//   설정: bot_settings.loan_offer_expiry_hours (기본 24, 0 이하면 비활성).
//   현재 길드 컨텍스트(runWithGuild)에서 호출. 반환: 만료 처리된 제의 목록(알림용).
function expireOffers() {
  let hrs = 24;
  try { const r = queries.getSetting.get('loan_offer_expiry_hours'); if (r && r.value !== '' && r.value != null) hrs = parseFloat(r.value); } catch (_) {}
  if (!(hrs > 0)) return [];
  const now    = Math.floor(Date.now() / 1000);
  const cutoff = now - Math.floor(hrs * 3600);
  let stale = [];
  try { stale = db.prepare("SELECT * FROM loans WHERE status='pending' AND is_offer=1 AND created_at < ?").all(cutoff); } catch (_) { return []; }
  const expired = [];
  for (const l of stale) {
    try {
      db.transaction(() => {
        queries.updateLoanStatus.run('cancelled', l.id);
        if (l.lender_id) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(l.principal, l.lender_id);
          const lender = queries.getUser.get(l.lender_id);
          if (lender) queries.logTransaction.run(lender.id, 'loan_offer_refund', l.principal, lender.balance, `대출 제의 만료 자동철회 (ID:${l.id})`, `loan_${l.id}`);
        }
      })();
      expired.push({ loanId: l.id, lenderId: l.lender_id, borrowerId: l.borrower_id, principal: l.principal });
    } catch (e) { console.error('[Loan] 제의 만료 처리 오류:', e.message); }
  }
  return expired;
}

module.exports = { calcInterest, totalOwed, loanStatusText, approveLoan, repayLoan, forceCollect, expireOffers };
