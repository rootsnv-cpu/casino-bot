'use strict';

const { db, queries } = require('./database');
const { BANK_BOT_ID, ensureBankAccount } = require('./bank');
const { calcInterest } = require('./loans');
const credit = require('./credit');

// ─── 설정 (bot_settings, 관리자패널 🏦 셀프대출 설정) ───
function getConfig() {
  const gv = (k, d) => {
    const r = queries.getSetting.get(k);
    return r && r.value != null && r.value !== '' ? r.value : d;
  };
  return {
    enabled:        gv('bank_loan_enabled', '1') !== '0',
    baseAmount:     parseInt(gv('bank_loan_amount', '1000')) || 1000,
    baseRate:       (parseFloat(gv('bank_loan_rate', '1')) || 1) / 100,       // %/일 → 소수
    autoRepayRatio: Math.min(100, Math.max(0, parseFloat(gv('bank_loan_autorepay', '50')) || 50)) / 100,
    dueDays:        parseInt(gv('bank_loan_due_days', '14')) || 14,
  };
}

// 유저 신용등급 기준 대출 조건
function getTerms(discordId) {
  const cfg   = getConfig();
  const score = credit.getScore(discordId);
  const tier  = credit.getTier(score);
  // 커스텀 칭호 효과: 대출한도 배율↑(loan_limit_mult), 이자 감면(loan_rate_cut)
  let tLimit = 1, tRateCut = 0;
  try { const TB = require('./title-badge'); tLimit = TB.effval(db, discordId, 'loan_limit_mult') || 1; tRateCut = TB.effval(db, discordId, 'loan_rate_cut') || 0; } catch (_) {}
  return {
    cfg, score, tier,
    amount:     Math.floor(cfg.baseAmount * tier.limitMult * tLimit),
    ratePerDay: cfg.baseRate * tier.rateMult * (1 - Math.min(1, tRateCut)),
  };
}

function getActiveBankLoan(discordId) {
  return db.prepare(
    "SELECT * FROM loans WHERE borrower_id = ? AND lender_id = ? AND status IN ('active','overdue') ORDER BY id DESC LIMIT 1"
  ).get(discordId, BANK_BOT_ID);
}

// 유저간 활성 대출 (오래된 순) — 셀프대출(운영기금)·대출자 미지정 건 제외
function getActiveUserLoans(discordId) {
  return db.prepare(
    "SELECT * FROM loans WHERE borrower_id = ? AND lender_id IS NOT NULL AND lender_id != ? AND status IN ('active','overdue') ORDER BY created_at ASC, id ASC"
  ).all(discordId, BANK_BOT_ID);
}

// 총 상환액 = 잔여 원금 + 누적 이자 (무기한 일단리)
function owedOf(loan) {
  return loan.remaining + calcInterest(loan.principal, loan.interest_rate, loan.created_at, loan.due_date, loan.lender_id === BANK_BOT_ID);
}

// 연체 여부 (뽀찌 제한 등에 사용) — status 플립 전이라도 기한 초과면 연체 취급
function isOverdue(discordId) {
  const loan = getActiveBankLoan(discordId);
  if (!loan) return false;
  if (loan.status === 'overdue') return true;
  if (loan.due_date) return Date.now() / 1000 > loan.due_date; // 상환기한 명시 시 우선
  const { dueDays } = getConfig();
  return (Date.now() / 1000 - loan.created_at) > dueDays * 86400;
}

// ─── 대출 사전 검증 (실행 없음 — 확인 화면/실행 공용) ───
function precheckLoan(discordId) {
  const terms = getTerms(discordId);
  const { cfg, score, tier, amount } = terms;

  if (!cfg.enabled) return { ok: false, msg: '❌ 셀프 대출이 현재 비활성화되어 있습니다.' };
  if (tier.limitMult === 0 || amount <= 0) {
    return {
      ok: false,
      msg: `❌ 신용등급 **${tier.emoji} ${tier.name}** (${score}점)은 대출이 불가합니다.\n` +
           `📅 출석체크(+2/일)와 성실 상환으로 신용점수를 올려보세요!`,
    };
  }

  const existing = getActiveBankLoan(discordId);
  if (existing) {
    const owed = owedOf(existing);
    return {
      ok: false,
      msg: `❌ 이미 진행 중인 셀프 대출이 있습니다. (1인 1대출)\n` +
           `💳 현재 총 상환액: **${owed.toLocaleString()}P** — **상환하기** 버튼으로 갚은 뒤 다시 이용하세요.`,
    };
  }

  ensureBankAccount(db, queries);
  const bank = queries.getUser.get(BANK_BOT_ID);
  if (!bank || bank.balance < amount) {
    return { ok: false, msg: '😱 운영기금이 부족해서 대출을 내드릴 수 없어요! 기금이 채워지면 다시 시도해주세요 🙏' };
  }

  return { ok: true, terms };
}

// ─── 대출 실행 (확인 화면에서 동의 후 호출) ───
function takeLoan(discordId, username) {
  const pre = precheckLoan(discordId);
  if (!pre.ok) return pre;
  const { cfg, score, tier, amount, ratePerDay } = pre.terms;

  let user = queries.getUser.get(discordId);
  if (!user) {
    queries.createUser.run(discordId, username);
    user = queries.getUser.get(discordId);
  }

  let loanId;
  db.transaction(() => {
    const dueDate = Math.floor(Date.now() / 1000) + cfg.dueDays * 86400; // 셀프대출 상환기한 = 설정일수(기본 14일)
    const info = queries.createLoan.run(
      discordId, BANK_BOT_ID, amount, amount, ratePerDay, 1, dueDate, 'active', `셀프대출 (${tier.name})`, 0
    );
    loanId = info.lastInsertRowid;

    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(amount, BANK_BOT_ID);
    const b2 = queries.getUser.get(BANK_BOT_ID);
    queries.logTransaction.run(b2.id, 'bank_loan_out', -amount, b2.balance, `셀프대출 지급 (ID:${loanId} → ${discordId})`, `loan_${loanId}`);

    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, discordId);
    const u2 = queries.getUser.get(discordId);
    queries.logTransaction.run(u2.id, 'loan_receive', amount, u2.balance, `셀프대출 지급 (ID:${loanId})`, `loan_${loanId}`);
  })();

  const creditRes = credit.addScore(discordId, -10, `대출 실행 (#${loanId})`);
  try { require('./bank-panel').refresh(); } catch (_) {}

  return {
    ok: true, loanId, amount, ratePerDay,
    dueDays: cfg.dueDays,
    autoRepayRatio: cfg.autoRepayRatio,
    tier,
    score: creditRes ? creditRes.after : score,
  };
}

// ─── 상환 (수동/자동 공용) — loans.repayLoan 재사용, 완납 시 신용 보너스 ───
function repay(discordId, amount, sourceLabel) {
  const loan = getActiveBankLoan(discordId);
  if (!loan) return { ok: false, msg: '진행 중인 셀프 대출이 없습니다.' };

  const owedBefore = owedOf(loan);
  const pay = Math.min(amount, owedBefore);
  if (pay <= 0) return { ok: false, msg: '상환할 금액이 없습니다.' };

  const res = require('./loans').repayLoan(loan.id, discordId, pay);
  if (!res.ok) return res;

  const after = queries.getLoan.get(loan.id);
  const done  = after.status === 'repaid';
  let creditRes = null;
  let noBonusReason = null;
  if (done) {
    const daysHeld = Math.floor((Date.now() / 1000 - loan.created_at) / 86400);
    const bonus = credit.grantRepayBonus(discordId, loan.id, daysHeld);
    if (bonus.granted) creditRes = bonus;
    else noBonusReason = bonus.reason;
  }

  try { require('./bank-panel').refresh(); } catch (_) {}
  return { ok: true, loanId: loan.id, paid: res.paid, done, owedAfter: done ? 0 : owedOf(after), credit: creditRes, noBonusReason };
}

// ─── 자동 상환 (잭팟/범프/출석 적립 훅) ───
// reward: 방금 지급된 적립액의 일정 비율(기본 50%)을 컷.
// 운영기금 대출(셀프/관리자, lender=은행봇) 우선 순차 상환,
// 남은 컷은 유저간 대출(오래된 순)로 이어짐. 상환된 게 없으면 null 반환.
function autoRepay(discordId, reward, sourceLabel) {
  try {
    if (!reward || reward <= 0) return null;

    const cfg = getConfig();
    let _arRatio = cfg.autoRepayRatio;
    try { _arRatio *= (1 - Math.min(1, require('./title-badge').effval(db, discordId, 'autorepay_cut') || 0)); } catch (_) {} // 칭호 자동상환율 인하
    const cut = Math.floor(reward * _arRatio);
    if (cut <= 0) return null;

    const user = queries.getUser.get(discordId);
    let avail = Math.min(cut, user ? user.balance : 0);
    if (avail <= 0) return null;

    let totalPaid = 0;
    let creditRes = null;

    // 1) 운영기금 대출(셀프/관리자) 우선 — 여러 건이면 컷 소진까지 순차
    while (avail > 0 && getActiveBankLoan(discordId)) {
      const r = repay(discordId, avail, sourceLabel);
      if (!r.ok || !r.paid) break;
      totalPaid += r.paid;
      avail -= r.paid;
      if (!creditRes) {
        if (!r.done) creditRes = credit.addScore(discordId, 2, `자동상환 성실 (${sourceLabel})`);
        else if (r.credit) creditRes = r.credit; // 완납 보너스 표시
      }
    }

    // 2) 남은 컷 → 유저간 대출 (오래된 순, 상환금은 빌려준 유저에게 자동 입금)
    if (avail > 0) {
      const loansMod = require('./loans');
      let userPaid = 0;
      for (const ln of getActiveUserLoans(discordId)) {
        if (avail <= 0) break;
        const res = loansMod.repayLoan(ln.id, discordId, avail);
        if (!res.ok) break;
        userPaid += res.paid;
        avail -= res.paid;
      }
      totalPaid += userPaid;
      if (userPaid > 0 && !creditRes) {
        creditRes = credit.addScore(discordId, 2, `자동상환 성실 (${sourceLabel})`);
      }
    }

    if (totalPaid <= 0) return null;

    // 잔여 상환액 합산 (셀프대출 + 유저간 대출 전체)
    const loansMod2 = require('./loans');
    let owedAfter = 0;
    const bankAfter = getActiveBankLoan(discordId);
    if (bankAfter) owedAfter += owedOf(bankAfter);
    for (const ln of getActiveUserLoans(discordId)) owedAfter += loansMod2.totalOwed(ln);

    return { ok: true, paid: totalPaid, done: owedAfter <= 0, owedAfter: Math.max(0, owedAfter), credit: creditRes };
  } catch (e) {
    console.error('[BankLoan] autoRepay 실패:', e.message);
    return null;
  }
}

// ─── 다건 지급 이벤트용 (재분배/에어드랍/프로그레시브/경품/페이백/콤프) ───
// list: [{ id, amount }] — 대출자만 결과에 포함됨
function autoRepayMany(list, sourceLabel) {
  const results = [];
  for (const item of list) {
    if (!item || !item.id || !item.amount || item.amount <= 0) continue;
    const r = autoRepay(item.id, item.amount, sourceLabel);
    if (r) results.push({ id: item.id, ...r });
  }
  return results;
}

// 공지 임베드용 자동상환 요약 필드 (대출자 없으면 null)
function autoRepaySummaryField(results) {
  if (!results || results.length === 0) return null;
  const ratio = Math.round(getConfig().autoRepayRatio * 100);
  const lines = results.map(r =>
    `<@${r.id}> **-${r.paid.toLocaleString()}P**` + (r.done ? ' → 🎉 완납!' : ` (잔여 ${r.owedAfter.toLocaleString()}P)`));
  const out = [];
  let len = 0;
  for (const l of lines) {
    if (len + l.length + 1 > 950) { out.push(`…외 ${lines.length - out.length}명`); break; }
    out.push(l); len += l.length + 1;
  }
  return { name: `💳 대출 자동상환 (적립의 ${ratio}%)`, value: out.join('\n'), inline: false };
}

// 적립 임베드에 붙이는 자동상환 안내 라인
function autoRepayLine(r) {
  if (!r) return '';
  if (r.done) {
    const creditPart = r.credit ? ` (📊 신용 +${r.credit.delta} → **${r.credit.after}점**)` : '';
    return `\n💳 대출 자동상환 **-${r.paid.toLocaleString()}P** → 🎉 **전액 상환 완료!**${creditPart}`;
  }
  return `\n💳 대출 자동상환 **-${r.paid.toLocaleString()}P** (잔여 상환액 **${r.owedAfter.toLocaleString()}P**)`;
}

module.exports = {
  getConfig, getTerms, getActiveBankLoan, getActiveUserLoans, owedOf, isOverdue,
  precheckLoan, takeLoan, repay, autoRepay, autoRepayLine, autoRepayMany, autoRepaySummaryField,
};
