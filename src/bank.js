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
  const tax = Math.floor(netWin * TAX_RATE);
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

module.exports = { BANK_BOT_ID, TAX_RATE, chargeGameTax, ensureBankAccount, bankDeposit };
