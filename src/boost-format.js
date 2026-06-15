'use strict';

// 배율 숫자 표기 (정수는 그대로, 소수는 1자리)
const fmt = (x) => (x % 1 === 0 ? `${x}` : x.toFixed(1));

// 적립 배율 내역 문자열 (잭팟/부스트 임베드 공통)
//  · 태그 보유(tagMult>1): "서버태그 1.5배 × 부스트 2배 = **3배**"
//  · 태그 없음          : "부스트 **3배**"
function boostBreakdown(tagMult, boostMult) {
  const total = tagMult * boostMult;
  if (tagMult > 1) {
    return `서버태그 ${fmt(tagMult)}배 × 부스트 ${fmt(boostMult)}배 = **${fmt(total)}배**`;
  }
  return `부스트 **${fmt(boostMult)}배**`;
}

module.exports = { fmt, boostBreakdown };
