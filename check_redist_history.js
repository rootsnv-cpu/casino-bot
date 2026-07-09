'use strict';
const Database = require('better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db', { readonly: true });

console.log('=== 재분배 실행 이력 (최근 10건) ===');
const seized = db.prepare(`
  SELECT t.created_at, u.discord_id, u.username, t.amount, t.note
  FROM transactions t JOIN users u ON u.id = t.user_id
  WHERE t.type = 'redistribute_seized'
  ORDER BY t.created_at DESC LIMIT 20
`).all();

if (seized.length === 0) {
  console.log('❌ redistribute_seized 트랜잭션 없음 — 재분배 실행된 적 없음!');
} else {
  for (const r of seized) {
    const d = new Date(r.created_at * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
    console.log(`  ${d} | ${r.discord_id} (${r.username}) | ${Math.abs(r.amount).toLocaleString()}P | ${r.note}`);
  }
}

console.log('');
console.log('=== 재분배 수령 이력 (최근 10건) ===');
const recv = db.prepare(`
  SELECT t.created_at, u.discord_id, u.username, t.amount
  FROM transactions t JOIN users u ON u.id = t.user_id
  WHERE t.type IN ('redistribute_recv','redistribute_seized')
  ORDER BY t.created_at DESC LIMIT 10
`).all();
for (const r of recv) {
  const d = new Date(r.created_at * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  console.log(`  [${r.type || 'recv'}] ${d} | ${r.discord_id} (${r.username}) | ${r.amount.toLocaleString()}P`);
}

// 현재 탈퇴자 수 추정
const OWNER_ID = '1476855845454217399';
const BANK_BOT_ID = '1504131193157849118';
const BOT_IDS = new Set(['1504131193157849118', '175815515191640064', '1220722215293550644']);
const users = db.prepare(`SELECT discord_id, username, balance FROM users WHERE balance > 0 AND discord_id != ? AND discord_id != ?`).all(OWNER_ID, BANK_BOT_ID).filter(u => !BOT_IDS.has(u.discord_id));
console.log('\n현재 대상 가능 유저 수:', users.length, '명 / 잔액합:', users.reduce((a,v)=>a+v.balance,0).toLocaleString(), 'P');

db.close();
