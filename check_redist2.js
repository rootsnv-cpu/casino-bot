'use strict';
const Database = require('better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db', { readonly: true });

const OWNER_ID   = '1476855845454217399';
const BANK_BOT_ID_ROW = db.prepare("SELECT value FROM bot_settings WHERE key = 'bank_bot_id'").get();
const BANK_BOT_ID = BANK_BOT_ID_ROW?.value || '';

// redist_seize_days 설정
const seizeDaysRow = db.prepare("SELECT value FROM bot_settings WHERE key = 'redist_seize_days'").get();
const seizeDays = seizeDaysRow ? (parseInt(seizeDaysRow.value) || 7) : 7;
console.log('몰수 기준일:', seizeDays, '일');

// 최근 N일 활동 user.id 집합
const since = Math.floor(Date.now() / 1000) - seizeDays * 86400;
const activeRows = db.prepare(`
  SELECT DISTINCT user_id FROM transactions
  WHERE type IN ('chat_reward','voice_reward') AND created_at >= ?
`).all(since);
const activeSet = new Set(activeRows.map(r => r.user_id));
console.log('최근', seizeDays, '일 활동 user.id 수:', activeSet.size, '명');

// 잔액 있는 유저 (소유자/운영기금 제외)
const users = db.prepare(`
  SELECT id, discord_id, username, balance FROM users
  WHERE balance > 0 AND discord_id != ? AND discord_id != ?
`).all(OWNER_ID, BANK_BOT_ID);
console.log('잔액있는 일반유저 수:', users.length, '명');

// 무활동자 (서버탈퇴 여부 모르는 상태 = memberIdSet null → left=false)
const inactive = users.filter(u => !activeSet.has(u.id));
const active   = users.filter(u => activeSet.has(u.id));
const inactiveBalance = inactive.reduce((a, v) => a + v.balance, 0);
console.log('무활동자 (DB 기준):', inactive.length, '명 /', inactiveBalance.toLocaleString(), 'P');
console.log('활동자:', active.length, '명');
console.log('');
console.log('※ 서버탈퇴 270명은 Discord API 실시간 멤버 조회 결과 — DB로는 검증 불가');
console.log('  (탈퇴자는 활동자 중에서도 걸러짐 → 실제 몰수대상 = 무활동 + 탈퇴)');
console.log('');
// 잔액 분포
const over1k = users.filter(u => u.balance >= 1000);
const over10k = users.filter(u => u.balance >= 10000);
const over100k = users.filter(u => u.balance >= 100000);
console.log('잔액 1,000P 이상:', over1k.length, '명');
console.log('잔액 10,000P 이상:', over10k.length, '명');
console.log('잔액 100,000P 이상:', over100k.length, '명');

db.close();
