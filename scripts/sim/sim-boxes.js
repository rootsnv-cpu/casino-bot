'use strict';
// 박스 기대값/분포 — config 직접 계산(순수). node scripts/sim/sim-boxes.js
const boxes = require('../../src/economy/config/boxes.json').boxes;
const mid = (a) => (a[0] + a[1]) / 2;

for (const [name, table] of Object.entries(boxes)) {
  let evMoney = 0;
  const dist = {};
  for (const e of table) {
    dist[e.type] = (dist[e.type] || 0) + e.chance;
    if (e.type === 'money') evMoney += e.chance / 100 * mid(e.amount);
    if (e.type === 'bill')  evMoney -= e.chance / 100 * mid(e.amount);
  }
  console.log(`\n=== ${name} ===`);
  console.log('  타입분포:', Object.entries(dist).map(([k, v]) => `${k}:${v}%`).join(' '));
  console.log('  기대 순현금: ' + Math.round(evMoney).toLocaleString() + 'P');
}
