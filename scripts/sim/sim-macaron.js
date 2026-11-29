'use strict';
// 마카롱 굽기 시뮬 — 레벨별 10만회 + 20회/일 기대 등급·경험·시세환산 수익.
// node scripts/sim/sim-macaron.js
const macaron = require('../../src/economy/macaron');
const config = require('../../src/economy/config');
const N = 100000;
const base = config.load('macaron').market.base_price;
for (const lv of [1, 5, 10]) {
  let exp = 0, succ = 0;
  const grades = {}; let value = 0;
  for (let i = 0; i < N; i++) {
    const r = macaron.roll(lv);
    exp += r.exp;
    if (r.success) { succ++; grades[r.grade] = (grades[r.grade] || 0) + r.qty; value += (base[r.grade] || 0) * r.qty; }
  }
  console.log(`\n=== 마카롱 Lv.${lv} (${N.toLocaleString()}회) ===`);
  console.log(`  성공률 ${(succ / N * 100).toFixed(2)}%`);
  console.log(`  등급획득(개):`, Object.entries(grades).map(([g, c]) => `${g}:${(c / N).toFixed(3)}/회`).join(' '));
  console.log(`  1회 기대경험 ${(exp / N).toFixed(2)} | 20회/일 ${Math.round(exp / N * 20)}`);
  console.log(`  1회 기대 시세가치(기준가) ${Math.round(value / N).toLocaleString()}P | 20회/일 ${Math.round(value / N * 20).toLocaleString()}P`);
}
