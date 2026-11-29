'use strict';
// 알바 시뮬 — 레벨별 10만회. node scripts/sim/sim-alba.js
const alba = require('../../src/economy/alba');
const N = 100000;
for (const lv of [1, 5, 10]) {
  let money = 0, exp = 0, succ = 0;
  const ev = {};
  for (let i = 0; i < N; i++) {
    const r = alba.roll(lv);
    money += r.money; exp += r.exp; if (r.success) succ++;
    ev[r.label] = (ev[r.label] || 0) + 1;
  }
  console.log(`\n=== 알바 Lv.${lv} (${N.toLocaleString()}회) ===`);
  console.log(`  성공률 ${(succ / N * 100).toFixed(2)}%`);
  console.log(`  이벤트:`, Object.entries(ev).map(([k, c]) => `${k}:${(c / N * 100).toFixed(1)}%`).join(' '));
  console.log(`  1회 기대수익 ${(money / N).toFixed(2)}P | 50회/일 기대 ${Math.round(money / N * 50).toLocaleString()}P`);
  console.log(`  1회 기대경험 ${(exp / N).toFixed(2)} | 50회/일 기대 ${Math.round(exp / N * 50)}`);
}
