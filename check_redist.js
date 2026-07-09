'use strict';
const Database = require('better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db');

// users 테이블 컬럼 확인
const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
console.log('users 컬럼:', cols.join(', '));

// 전체 잔액 있는 유저
const total = db.prepare('SELECT COUNT(*) as cnt, SUM(balance) as sum FROM users WHERE balance > 0').get();
console.log('잔액있는 유저 전체:', total.cnt, '명 /', total.sum?.toLocaleString(), 'P');

// redistribute 소스 확인 — members 테이블 있나?
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
console.log('테이블 목록:', tables.join(', '));

// guild_members 또는 members 테이블 확인
if (tables.includes('guild_members')) {
  const gm = db.prepare('SELECT COUNT(*) as cnt FROM guild_members').get();
  console.log('guild_members:', gm.cnt, '명');
}

// 무활동 기준 (last_active 기준 추정)
if (cols.includes('last_active')) {
  const inactive = db.prepare('SELECT COUNT(*) as cnt, SUM(balance) as sum FROM users WHERE balance > 0 AND (last_active IS NULL OR last_active < ?)').get(Math.floor(Date.now()/1000) - 7*86400);
  console.log('7일 무활동(last_active 기준):', inactive.cnt, '명 /', inactive.sum?.toLocaleString(), 'P');
}

db.close();
