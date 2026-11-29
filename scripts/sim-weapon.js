'use strict';
// 무기 강화 시뮬 — Lv1에서 목표레벨 도달까지 평균 비용/시도/파괴 (sink 규모 확인).
// node scripts/sim/sim-weapon.js
const weapon = require('../../src/economy/weapon');
const rows = weapon.wcfg().rows;

function trial(target) {
  let lv = 1, cost = 0, attempts = 0, destroys = 0, downs = 0;
  const CAP = 500000;
  while (lv < target && attempts < CAP) {
    cost += rows[lv - 1].enhance_cost;
    attempts++;
    const o = weapon.rollEnhance(lv);
    if (o === 'success') lv++;
    else if (o === 'down') { lv = Math.max(1, lv - 1); downs++; }
    else if (o === 'destroy') { lv = 1; destroys++; }
  }
  return { cost, attempts, destroys, downs, reached: lv >= target };
}

const T = 2000;
for (const target of [10, 20, 30, 40, 50]) {
  let cost = 0, attempts = 0, destroys = 0, downs = 0, reached = 0;
  for (let i = 0; i < T; i++) {
    const r = trial(target);
    cost += r.cost; attempts += r.attempts; destroys += r.destroys; downs += r.downs; if (r.reached) reached++;
  }
  console.log(`\n=== 목표 Lv.${target} (${T} trials) ===`);
  console.log(`  평균 총비용(sink): ${Math.round(cost / T).toLocaleString()}P`);
  console.log(`  평균 시도: ${Math.round(attempts / T).toLocaleString()}회 | 평균 하락 ${(downs / T).toFixed(1)} | 평균 파괴 ${(destroys / T).toFixed(2)}`);
  console.log(`  도달률: ${(reached / T * 100).toFixed(1)}%`);
}
