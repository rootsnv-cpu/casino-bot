'use strict';

const BANK_BOT_ID = '1504131193157849118';
const TAX_RATE    = 0.05;

function ensureBankAccount(db, queries) {
  if (!queries.getUser.get(BANK_BOT_ID)) {
    queries.createUser.run(BANK_BOT_ID, '은행');
  }
}

// 순이익(netWin)의 5%를 유저에게서 차감하고 은행봇에 적립.
// netWin <= 0이면 아무것도 안 함. 실제 차감 세액 반환.
function chargeGameTax(db, queries, discordId, netWin) {
  if (!netWin || netWin <= 0) return 0;
  // 커스텀 칭호 세금감면 효과 (tax_cut 0~1) 반영 — 전액면제 시 세금 0
  let rate = TAX_RATE;
  try {
    const cut = require('./title-badge').taxCutFor(db, discordId);
    if (cut > 0) rate = TAX_RATE * (1 - Math.min(1, cut));
  } catch (_) { /* 모듈/테이블 없으면 기본 세율 */ }
  const tax = Math.floor(netWin * rate);
  if (tax <= 0) return 0;

  db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(tax, discordId);
  const user = queries.getUser.get(discordId);
  if (user) queries.logTransaction.run(user.id, 'game_tax', -tax, user.balance, '게임 세금 5%', null);

  ensureBankAccount(db, queries);
  db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(tax, BANK_BOT_ID);
  const bank = queries.getUser.get(BANK_BOT_ID);
  if (bank) queries.logTransaction.run(bank.id, 'bank_income', tax, bank.balance, `게임세 수취 (${discordId})`, null);

  try { require('./bank-panel').refresh(); } catch (_) {}

  return tax;
}

// 운영기금에 직접 적립 (패배 분배, 이벤트 등)
// type 기본값 'bank_income', 블랙잭 패배는 'bank_bj_loss'로 구분
function bankDeposit(db, queries, amount, reason, type = 'bank_income') {
  if (!amount || amount <= 0) return;
  ensureBankAccount(db, queries);
  db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, BANK_BOT_ID);
  const bank = queries.getUser.get(BANK_BOT_ID);
  if (bank) queries.logTransaction.run(bank.id, type, amount, bank.balance, reason, null);
  try { require('./bank-panel').refresh(); } catch (_) {}
}

// 게임 순손익을 운영기금(BANK_BOT)에 반영 → 완전 총량중립(제로섬).
//  net = 유저 순손익 (payout - staked).
//    net > 0 (유저 이득)  → BANK 잔액 감소 (운영기금이 상금 부담)
//    net < 0 (유저 손실)  → BANK 잔액 증가 (베팅 전액 운영기금 회수)
//    net = 0 (푸시/무승부) → no-op
//  카지노홀덤(BANK -= net)과 동일한 정산 방식. 세금(chargeGameTax)과 병행 가능.
function bankSettle(db, queries, net, reason, type = 'game_settle') {
  net = Math.trunc(net || 0);
  if (net === 0) return;
  ensureBankAccount(db, queries);
  db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(net, BANK_BOT_ID);
  const bank = queries.getUser.get(BANK_BOT_ID);
  if (bank) queries.logTransaction.run(bank.id, type, -net, bank.balance, reason, null);
  try { require('./bank-panel').refresh(); } catch (_) {}
}

// 운영기금에서 amount 지급(차감). 잔액 부족(< amount)이면 차감 안 하고 false 반환.
// 채팅/음성 적립 외 보상을 제로섬화 — BANK 하한 0 보장. (nara=부족시 미지급 정책)
function spendBankFund(db, queries, amount, reason, type = 'bank_reward_out') {
  amount = Math.trunc(amount || 0);
  if (amount <= 0) return true;
  ensureBankAccount(db, queries);
  const bank = queries.getUser.get(BANK_BOT_ID);
  if (!bank || bank.balance < amount) return false;
  db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(amount, BANK_BOT_ID);
  const b2 = queries.getUser.get(BANK_BOT_ID);
  if (b2) queries.logTransaction.run(b2.id, type, -amount, b2.balance, reason, null);
  try { require('./bank-panel').refresh(); } catch (_) {}
  return true;
}

// 게임 승리 순익에 칭호 game_payout_bonus(%) 추가 → 증액된 payout 반환 (승리 시만)
//  payout=총 반환액, staked=베팅액. 순익(payout-staked)에만 보너스 적용 → bankSettle/세금 자동 전파.
function applyPayoutBonus(db, discordId, payout, staked) {
  if (!payout || payout <= staked) return payout;
  try {
    const b = require('./title-badge').effval(db, discordId, 'game_payout_bonus') || 0;
    if (b > 0) return staked + Math.floor((payout - staked) * (1 + Math.min(0.5, b)));
  } catch (_) { /* 효과 없으면 원본 */ }
  return payout;
}

// 게임 승리 결과 표시용 칭호 효과 라벨 (배당보너스/세금감면, 없으면 '')
function titleGameLabel(db, discordId) {
  const parts = [];
  try {
    const TB = require('./title-badge');
    const _pf = (x) => (Math.round(x * 100) / 100).toString();
    const gpb = TB.effval(db, discordId, 'game_payout_bonus') || 0;
    if (gpb > 0) parts.push(`🎖️배당 +${_pf(Math.min(0.5, gpb) * 100)}%`);
    const tc = TB.effval(db, discordId, 'game_tax_cut') || 0;
    if (tc > 0) parts.push(tc >= 1 ? '🎖️세금면제' : `🎖️세금 ${_pf(tc * 100)}%↓`);
  } catch (_) {}
  return parts.join(' · ');
}

module.exports = { BANK_BOT_ID, TAX_RATE, chargeGameTax, ensureBankAccount, bankDeposit, bankSettle, spendBankFund, applyPayoutBonus, titleGameLabel };
