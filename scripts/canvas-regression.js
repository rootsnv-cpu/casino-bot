'use strict';

// 캔버스 렌더 회귀 하네스 — 리팩토링 전/후 PNG 바이트 해시 비교.
// 네트워크/DB 비의존 샘플 opts로 렌더 → sha256 출력. 전후 해시 동일 = 투명한 변경.
//   node scripts/canvas-regression.js            # 해시만 출력
//   node scripts/canvas-regression.js /tmp/ref   # 지정 디렉토리에 PNG도 저장
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ui = require('../src/ui-canvas');

const outDir = process.argv[2] || null;
if (outDir) fs.mkdirSync(outDir, { recursive: true });

const sampleBoost = { multLabel: '4.5', remainSec: 5400, roleActive: true, timeActive: true };
const cases = {
  balance: () => ui.drawBalanceCard({
    discord_id: '111111111111111111', titles: [], username: '테스트유저', avatarUrl: null,
    balance: 1234567, rank: 3, boost: sampleBoost, isOwner: false, isAdmin: true,
  }),
  inventory: () => ui.drawInventory({
    discord_id: '111111111111111111', titles: [], customTitles: [], username: '테스트유저', avatarUrl: null,
    items: [
      { name: '1분 타임아웃권', typeLabel: '타임아웃', itemType: 'timeout', dur: 1, qty: 3 },
      { name: '방어권', typeLabel: '방어', itemType: 'defense', dur: null, qty: 2 },
    ],
    roles: [{ name: 'VIP', color: '#2FBF84', expiresSec: 9999999999, tradeCount: 0 }],
    boost: null, isOwner: false, isAdmin: false,
  }),
  leaderboard: () => ui.drawLeaderboard({
    entries: [
      { username: '일등', balance: 9000000, discord_id: '1', titles: [] },
      { username: '이등', balance: 5000000, discord_id: '2', titles: [] },
      { username: '삼등', balance: 1000000, discord_id: '3', titles: [] },
    ],
    isOwner: false, isAdmin: false,
  }),
};

(async () => {
  const names = Object.keys(cases);
  for (const name of names) {
    try {
      const buf = await cases[name]();
      const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
      if (outDir) fs.writeFileSync(path.join(outDir, name + '.png'), buf);
      console.log(`${name}\t${hash}\t${buf.length}B`);
    } catch (e) {
      console.log(`${name}\tERROR\t${e.message}`);
    }
  }
})();
