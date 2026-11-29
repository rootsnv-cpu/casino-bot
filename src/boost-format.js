'use strict';

// 배율 숫자 표기 (정수는 그대로, 소수는 1자리)
const fmt = (x) => (x % 1 === 0 ? `${x}` : x.toFixed(1));

// 적립 배율 내역 문자열 (잭팟/부스트 임베드 공통)
//   서버태그 / /부스트(시간제 24h) / 역할부스트(NFL Booster) 를 각각 구분해서 표시
//    · 셋 다: "서버태그 1.5배 × /부스트 3배 × 역할부스트 3배 = **13.5배**"
//    · 하나만: "역할부스트 **3배**" 또는 "/부스트 **3배**"
//    · 없음:   ""
function boostBreakdown(tagMult, timeMult = 1, roleMult = 1, titleMult = 1) {
  const parts = [];
  if (tagMult   > 1) parts.push(`서버태그 ${fmt(tagMult)}배`);
  if (timeMult  > 1) parts.push(`/부스트 ${fmt(timeMult)}배`);
  if (roleMult  > 1) parts.push(`역할부스트 ${fmt(roleMult)}배`);
  if (titleMult > 1) parts.push(`🎖️칭호 ${fmt(titleMult)}배`);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0].replace(/([\d.]+)배/, '**$1배**');
  const total = tagMult * timeMult * roleMult * titleMult;
  return `${parts.join(' × ')} = **${fmt(total)}배**`;
}

// 서버태그(길드 아이덴티티) 보유 판정 — 공용.
// 게이트웨이가 태그 유저인데도 identityEnabled를 null로 주는 부분 payload가 존재하므로 === true 는 틀림.
// 사용자가 명시적으로 끈(false) 게 아니고 identityGuildId가 해당 길드와 일치하면 태그 보유로 인정.
function hasGuildTag(primaryGuild, guildId) {
  return !!(primaryGuild && guildId &&
    primaryGuild.identityGuildId === guildId &&
    primaryGuild.identityEnabled !== false);
}

module.exports = { fmt, boostBreakdown, hasGuildTag };
