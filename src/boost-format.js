'use strict';

// 배율 숫자 표기 (정수는 그대로, 소수는 1자리)
const fmt = (x) => (x % 1 === 0 ? `${x}` : x.toFixed(1));

// 적립 배율 내역 문자열 (잭팟/부스트 임베드 공통)
//  · 태그O 부스트O: "서버태그 1.5배 × 부스트 2배 = **3배**"
//  · 태그O 부스트X: "서버태그 **1.5배**"
//  · 태그X 부스트O: "부스트 **3배**"
//  · 둘 다 없음    : "" (보너스 없음)
function boostBreakdown(tagMult, boostMult) {
  const total    = tagMult * boostMult;
  const hasTag   = tagMult   > 1;
  const hasBoost = boostMult > 1;
  if (hasTag && hasBoost) return `서버태그 ${fmt(tagMult)}배 × 부스트 ${fmt(boostMult)}배 = **${fmt(total)}배**`;
  if (hasTag)   return `서버태그 **${fmt(tagMult)}배**`;
  if (hasBoost) return `부스트 **${fmt(boostMult)}배**`;
  return '';
}

module.exports = { fmt, boostBreakdown };
