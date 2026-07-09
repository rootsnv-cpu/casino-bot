'use strict';
const Database = require('better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db', { readonly: true });

const OWNER_ID    = '1476855845454217399';
const CLIENT_ID   = '1504131193157849118'; // 카지노봇 자신
const GUILD_ID    = '1513554970304319528';
const USER_GUILD  = '1513554970992181339'; // 이든이 말한 서버 ID

console.log('=== 봇 계정 DB 조회 ===');
// CLIENT_ID(카지노봇) DB에 있나?
const botUser = db.prepare('SELECT * FROM users WHERE discord_id = ?').get(CLIENT_ID);
console.log('카지노봇 자신 (CLIENT_ID):', botUser ? `있음 — ${botUser.balance.toLocaleString()}P` : '없음');

// BANK_BOT_ID
const bankRow = db.prepare("SELECT value FROM bot_settings WHERE key = 'bank_bot_id'").get();
const BANK_BOT_ID = bankRow?.value || '';
console.log('BANK_BOT_ID:', BANK_BOT_ID || '설정 없음');
const bankUser = BANK_BOT_ID ? db.prepare('SELECT * FROM users WHERE discord_id = ?').get(BANK_BOT_ID) : null;
console.log('운영기금봇:', bankUser ? `있음 — ${bankUser.balance.toLocaleString()}P` : '없음');

console.log('');
console.log('=== 고잔액 유저 상위 10명 ===');
const top10 = db.prepare('SELECT discord_id, username, balance FROM users ORDER BY balance DESC LIMIT 10').all();
for (const u of top10) {
  console.log(`  ${u.discord_id} (${u.username}) — ${u.balance.toLocaleString()}P`);
}

console.log('');
console.log('=== 서버 ID 비교 ===');
console.log('.env GUILD_ID:', GUILD_ID);
console.log('이든 서버 ID:', USER_GUILD);
console.log('일치?', GUILD_ID === USER_GUILD ? '✅ 같음' : '❌ 다름!');

db.close();
