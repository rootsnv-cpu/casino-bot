'use strict';
// 던전 시뮬 — 던전×무기레벨별 성공률 + 성공 시 보상(판매가×pct). node scripts/sim/sim-dungeon.js
const dungeon = require('../../src/economy/dungeon');
const weapon = require('../../src/economy/weapon');

for (const d of dungeon.dcfg().dungeons) {
  console.log(`\n=== ${d.emoji} ${d.name} (무기 Lv.${d.min_level}~${d.max_level}, 보상 판매가 ${(d.reward_pct * 100)}%) ===`);
  for (const lv of [d.min_level, Math.round((d.min_level + d.max_level) / 2), d.max_level]) {
    const sr = dungeon.successRate(d, lv);
    const reward = Math.floor(weapon.rowAt(lv).sell_price * d.reward_pct);
    console.log(`  Lv.${String(lv).padStart(2)} 성공률 ${(sr * 100).toFixed(0).padStart(3)}% · 성공보상 ${reward.toLocaleString()}P · 기대 ${Math.round(sr * reward).toLocaleString()}P/회`);
  }
}
