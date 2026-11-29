'use strict';
// 무기 50단계 강화 테이블 생성기 → src/economy/config/weapons.json
// 한 번 실행해서 config 를 만든다(런타임 생성 아님, 편집 가능한 테이블).
// node scripts/gen-weapons.js

const fs = require('fs');
const path = require('path');

const NAMES = [
  '샤프심', '지우개', '몽당연필', '500ml 페트병', '만년필', '가위', '커터칼', '나무몽둥이', '요리용 식칼', '녹슨 초보자의 검',
  '초보자의 검', '무딘 숙련자의 검', '숙련자의 검', '날카로운 검', '예리한 검', '냉기가 담긴 검', '화염이 담긴 검', '달빛이 담긴 검', '사자의 검', '서비스 점검',
  '균형의 검', '브로드소드', '클레이모어', '독고구검', '바스타드 소드', '투사의 검', '투신의 검', '기사의 검', '왕기사의 검', '왕기사 에드워드의 검 커타나',
  '모노호시자오', '청룡언월도', '뒤랑달', '여신의 검 바리사다', '헤르메스의 검 하르페', '베오울프의 마검 흐룬팅', '엑스칼리버', '티조나', '청운검', '명검 크로케아모르스',
  '칠지도', '듀렌달', '다인슬라이프', '칼라드볼그', '줄피가르', '사인도', '쌍룡검', '월왕구천검', '영락대제검', '???',
];

const SAFE = new Set([10, 20, 30, 40]); // 실패해도 하락/파괴 없음

// 레벨별 성공확률(강화 시도 lv→lv+1)
function successRate(lv) {
  if (lv === 1) return 1.0;
  if (lv <= 9)  return 0.92 - (lv - 2) * (0.92 - 0.60) / 7;   // 2..9: .92→.60
  if (lv <= 19) return 0.55 - (lv - 10) * (0.55 - 0.35) / 9;  // 10..19
  if (lv <= 29) return 0.40 - (lv - 20) * (0.40 - 0.25) / 9;  // 20..29
  if (lv <= 39) return 0.30 - (lv - 30) * (0.30 - 0.18) / 9;  // 30..39
  return 0.22 - (lv - 40) * (0.22 - 0.08) / 10;               // 40..50
}
// 파괴확률(안전레벨/저레벨 0)
function destroyRate(lv) {
  if (SAFE.has(lv) || lv < 15) return 0;
  return Math.min(0.12, (lv - 14) * 0.004);
}
function round2(x) { return Math.round(x * 10000) / 10000; }

const rows = [];
for (let lv = 1; lv <= 50; lv++) {
  const name = NAMES[lv - 1];
  const p_success = round2(successRate(lv));
  let p_destroy = round2(destroyRate(lv));
  let p_down, p_keep;
  const rest = 1 - p_success - p_destroy;
  if (SAFE.has(lv) || lv < 2) {
    p_down = 0; p_keep = round2(1 - p_success - p_destroy); // 안전: 남은 전부 유지
  } else {
    // 남은 확률을 하락:유지 = 2:1 로 분배
    p_down = round2(rest * (2 / 3));
    p_keep = round2(rest - p_down);
  }
  // 비용: 1.17^(lv-1) 성장 + 10/20/30/40 에서 ×1.4 점프 누적 (Lv50 ≈ 8M, 우리 스케일 sink)
  let jump = 1;
  if (lv >= 10) jump *= 1.4; if (lv >= 20) jump *= 1.4; if (lv >= 30) jump *= 1.4; if (lv >= 40) jump *= 1.4;
  const enhance_cost = Math.round(1000 * Math.pow(1.17, lv - 1) * jump / 100) * 100;
  const sell_price = Math.round(enhance_cost * 1.3 / 100) * 100;
  const destroy_shard_pct = Math.round(p_destroy * 100);
  rows.push({
    level: lv, name,
    enhance_cost, sell_price,
    p_success, p_keep: Math.max(0, p_keep), p_down: Math.max(0, p_down), p_destroy,
    destroy_shard_pct,
  });
}

const out = {
  max_level: 50,
  restore_durability_on_change: true,
  rows,
  __comment__: '강화 테이블. p_success+p_keep+p_down+p_destroy=1. 10/20/30/40 안전(하락·파괴 없음).',
};
const file = path.join(__dirname, '..', 'src', 'economy', 'config', 'weapons.json');
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log('wrote', file);
// 검증 출력
for (const r of rows) {
  const sum = r.p_success + r.p_keep + r.p_down + r.p_destroy;
  if (Math.abs(sum - 1) > 0.001) console.log('WARN sum!=1 at lv', r.level, sum);
}
console.log('sample:', JSON.stringify(rows[0]), JSON.stringify(rows[9]), JSON.stringify(rows[49]));
