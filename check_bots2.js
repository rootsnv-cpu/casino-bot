'use strict';
const Database = require('better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db', { readonly: true });

const BANK_BOT_ID = '1504131193157849118';
const OWNER_ID    = '1476855845454217399';

// pm2에 있는 selfbot ID들
const knownBots = [
  { id: '1504131193157849118', name: '카지노봇/운영기금' },
  { id: '1220722215293550644', name: 'selfbot-1220' },
  { id: '175815515191640064',  name: 'selfbot-175' },
];

console.log('=== 봇 계정 DB 현황 ===');
for (const bot of knownBots) {
  const u = db.prepare('SELECT * FROM users WHERE discord_id = ?').get(bot.id);
  const excluded = (bot.id === BANK_BOT_ID || bot.id === OWNER_ID) ? '✅ 제외됨' : '❌ 제외 안 됨!';
  if (u) {
    console.log(`${bot.name} (${bot.id}): ${u.balance.toLocaleString()}P — ${excluded}`);
  } else {
    console.log(`${bot.name} (${bot.id}): DB 없음`);
  }
}

console.log('');
console.log('=== 재분배 현재 제외 대상 ===');
console.log('OWNER_ID:', OWNER_ID);
console.log('BANK_BOT_ID:', BANK_BOT_ID);

// 현재 무활동 대상 중 위 봇들이 포함되어 있나?
const seizeDaysRow = db.prepare("SELECT value FROM bot_settings WHERE key = 'redist_seize_days'").get();
const seizeDays = seizeDaysRow ? (parseInt(seizeDaysRow.value) || 7) : 7;
const since = Math.floor(Date.now() / 1000) - seizeDays * 86400;
const activeRows = db.prepare(`SELECT DISTINCT user_id FROM transactions WHERE type IN ('chat_reward','voice_reward') AND created_at >= ?`).all(since);
const activeSet = new Set(activeRows.map(r => r.user_id));

const victims = db.prepare(`SELECT id, discord_id, username, balance FROM users WHERE balance > 0 AND discord_id != ? AND discord_id != ?`).all(OWNER_ID, BANK_BOT_ID);
const victimBots = victims.filter(v => knownBots.some(b => b.id === v.discord_id));
if (victimBots.length > 0) {
  console.log('\n⚠️ 몰수 대상에 봇 계정 포함됨:');
  for (const v of victimBots) {
    const isActive = activeSet.has(v.id);
    console.log(`  ${v.discord_id} (${v.username}) — ${v.balance.toLocaleString()}P / 활동:${isActive ? 'O' : 'X'}`);
  }
} else {
  console.log('\n✅ 무활동 대상에 알려진 봇 계정 없음');
}

db.close();
