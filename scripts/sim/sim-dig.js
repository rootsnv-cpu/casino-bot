'use strict';

// 땅파기 시뮬 — 레벨별 10만회, 분포/기대값 출력. 순수(DB 불필요).
// 실행: node scripts/sim/sim-dig.js   (cwd=/opt/casino-bot)

const dig = require('../../src/economy/dig');

const N = 100000;
const LEVELS = [1, 5, 10];

for (const lv of LEVELS) {
  const tally = { success: 0, fail: 0, relic: 0, stick: 0 };
  const relicByGrade = {};
  let money = 0, exp = 0;
  for (let i = 0; i < N; i++) {
    const r = dig.roll(lv);
    tally[r.kind]++;
    money += r.money;
    exp += r.exp;
    if (r.kind === 'relic') relicByGrade[r.relic.grade] = (relicByGrade[r.relic.grade] || 0) + 1;
  }
  console.log(`\n=== 땅파기 Lv.${lv} (${N.toLocaleString()}회) ===`);
  for (const k of ['success', 'fail', 'relic', 'stick']) {
    console.log(`  ${k.padEnd(8)} ${(tally[k] / N * 100).toFixed(2)}%`);
  }
  console.log(`  유물 등급분포:`, Object.entries(relicByGrade).map(([g, c]) => `${g}:${(c / N * 100).toFixed(3)}%`).join(' '));
  console.log(`  1회 기대 수익: ${(money / N).toFixed(2)}P  |  200회 기대: ${Math.round(money / N * 200).toLocaleString()}P`);
  console.log(`  1회 기대 경험: ${(exp / N).toFixed(2)}  |  200회 기대: ${Math.round(exp / N * 200).toLocaleString()}`);
}
