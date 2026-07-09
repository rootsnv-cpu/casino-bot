'use strict';
// 현재 탈퇴자들 즉시 0P 처리 (봇 토큰으로 Discord API 호출)
require('dotenv').config({ path: '/opt/casino-bot/.env' });
const { Client, GatewayIntentBits } = require('discord.js');
const { db, queries } = require('/opt/casino-bot/src/database');
const { fetchMemberIdSet } = require('/opt/casino-bot/src/redistribute');

const GUILD_ID    = process.env.GUILD_ID;
const OWNER_ID    = '1476855845454217399';
const BANK_BOT_ID = '1504131193157849118';
const BOT_IDS     = new Set(['1504131193157849118', '175815515191640064', '1220722215293550644']);

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

client.once('clientReady', async () => {
  try {
    console.log('봇 연결됨. 멤버 조회 중...');
    const guild = await client.guilds.fetch(GUILD_ID);
    const memberIdSet = await fetchMemberIdSet(guild);
    console.log('멤버 수:', memberIdSet.size);

    // 잔액 있는 유저 중 탈퇴자 찾기
    const users = db.prepare('SELECT id, discord_id, username, balance FROM users WHERE balance > 0').all();
    const leftUsers = users.filter(u =>
      !memberIdSet.has(u.discord_id) &&
      u.discord_id !== OWNER_ID &&
      !BOT_IDS.has(u.discord_id)
    );

    console.log('탈퇴자 (잔액 있음):', leftUsers.length, '명');

    let totalZeroed = 0;
    db.transaction(() => {
      for (const u of leftUsers) {
        db.prepare('UPDATE users SET balance = 0 WHERE discord_id = ?').run(u.discord_id);
        queries.logTransaction.run(u.id, 'admin_left_zero', -u.balance, 0, '탈퇴자 잔액 정리', null);
        totalZeroed += u.balance;
        console.log('  0P 처리:', u.discord_id, u.username, u.balance.toLocaleString() + 'P');
      }
    })();

    console.log('');
    console.log('완료! 총', leftUsers.length, '명 /', totalZeroed.toLocaleString(), 'P 정리됨');
  } catch (e) {
    console.error('오류:', e);
  } finally {
    process.exit(0);
  }
});

client.login(process.env.BOT_TOKEN);
