'use strict';
// 물음표박스 EV — 최적 정지(백워드 인덕션) 기준 EV/입장료 비율. node scripts/sim/sim-qbox.js
const cfg = require('../../src/economy/config/qbox.json');
const maxStage = cfg.max_stage;
const mult = {}, adv = {};
for (const s of cfg.stages) { mult[s.stage] = s.mult; adv[s.stage] = s.advance; }

// V(k) = 단계 k 에서의 최적 기대값(입장료=1 기준)
const V = {};
V[maxStage] = mult[maxStage]; // 최대단계 자동수령
for (let k = maxStage - 1; k >= 0; k--) {
  const stopVal = k === 0 ? 0 : mult[k];
  const knockVal = adv[k + 1] * V[k + 1]; // 실패=0
  V[k] = Math.max(stopVal, knockVal);
}
console.log('물음표박스 최적전략 EV (입장료=1.0 기준):', V[0].toFixed(3));
console.log('→ EV', V[0] < 1 ? 'sink(하우스 우위) ✅' : '+EV(BANK 유출 위험) ⚠️');
// 각 단계 도달 확률 + 최적 정지단계
let reach = 1; console.log('\n단계별 도달확률 / 스톱가치(배):');
for (let k = 1; k <= maxStage; k++) {
  reach *= adv[k];
  const cont = adv[k + 1] ? adv[k + 1] * V[k + 1] : 0;
  const act = (k === maxStage || mult[k] >= cont) ? 'STOP' : 'go';
  console.log(`  k=${String(k).padStart(2)} 도달 ${(reach * 100).toFixed(2)}% · ×${mult[k]} · ${act}`);
}
