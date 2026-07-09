'use strict';
const Database = require('better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db', { readonly: true });

// 경제 초기화 이력
console.log('=== economy_resets 이력 ===');
const resets = db.prepare('SELECT * FROM economy_resets ORDER BY created_at DESC LIMIT 10').all();
if (resets.length === 0) {
  console.log('없음');
} else {
  for (const r of resets) {
    const d = new Date(r.created_at * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
    console.log(`  ${d} | id=${r.id}`, JSON.stringify(r));
  }
}

// 어제 이후 트랜잭션 유형별 합계 (KST 7/5 기준)
const yesterday = Math.floor(new Date('2026-07-05T00:00:00+09:00').getTime() / 1000);
console.log('\n=== 7/5 이후 트랜잭션 유형별 합계 ===');
const txSummary = db.prepare(`
  SELECT type, COUNT(*) as cnt, SUM(ABS(amount)) as total
  FROM transactions WHERE created_at >= ? AND amount > 0
  GROUP BY type ORDER BY total DESC LIMIT 20
`).all(yesterday);
for (const r of txSummary) {
  console.log(`  ${r.type}: ${r.cnt}건 / ${r.total.toLocaleString()}P`);
}

// 현재 balance > 0인 유저 최다 보유 top10
console.log('\n=== 현재 잔액 TOP 10 ===');
const top = db.prepare('SELECT discord_id, username, balance, created_at FROM users ORDER BY balance DESC LIMIT 10').all();
for (const u of top) {
  const joined = new Date(u.created_at * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  console.log(`  ${u.discord_id} (${u.username}) — ${u.balance.toLocaleString()}P | 가입: ${joined}`);
}

// 경제 초기화 시 실제로 balance를 0으로 만든 기록이 있나?
console.log('\n=== economy_reset 타입 트랜잭션 ===');
const resetTx = db.prepare(`
  SELECT t.created_at, u.discord_id, u.username, t.amount
  FROM transactions t JOIN users u ON u.id = t.user_id
  WHERE t.type LIKE '%reset%' OR t.type LIKE '%economy%'
  ORDER BY t.created_at DESC LIMIT 10
`).all();
if (resetTx.length === 0) console.log('없음');
else for (const r of resetTx) {
  const d = new Date(r.created_at * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  console.log(`  ${d} | ${r.discord_id} (${r.username}) | ${r.amount.toLocaleString()}P`);
}

db.close();
