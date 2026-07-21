'use strict';

// ============================================================
//  포커 핸드 평가기 — 카지노 홀덤 (7장 중 best 5)
//
//  카드 형식: 랭크+수트 문자열 (블랙잭 덱과 동일)
//    예) 'AH'(A하트) '10S'(10스페이드) 'KD' 'QC' '2H'
//    rank = card.slice(0,-1)  ('10'은 두 글자)
//    suit = card.slice(-1)    (H/D/C/S)
//
//  eval5(5장)  → [category, ...tiebreakers]  (사전식 비교로 강함 판정)
//  best5of7(7장) → 21개 조합 중 최고 eval5 결과
//  compare(a,b) → 1(a승) / 0(무) / -1(b승)
//
//  category: 8 스트레이트플러시(로열 포함) / 7 포카드 / 6 풀하우스
//            5 플러시 / 4 스트레이트 / 3 트리플 / 2 투페어 / 1 원페어 / 0 하이카드
// ============================================================

const RANK_VALUE = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14,
};

const CAT = {
  STRAIGHT_FLUSH: 8, FOUR: 7, FULL_HOUSE: 6, FLUSH: 5,
  STRAIGHT: 4, THREE: 3, TWO_PAIR: 2, ONE_PAIR: 1, HIGH: 0,
};

function rankOf(card) { return RANK_VALUE[card.slice(0, -1)]; }
function suitOf(card) { return card.slice(-1); }

// 정렬된(내림차순) 유니크 rank 배열에서 연속 5 최고값 반환, 없으면 0
// A-low(휠) 처리: A,5,4,3,2 → high=5
function straightHigh(uniqDescRanks) {
  const rs = uniqDescRanks.slice();
  // A를 1로도 취급 (휠 스트레이트)
  if (rs.includes(14)) rs.push(1);
  let run = 1;
  for (let i = 1; i < rs.length; i++) {
    if (rs[i] === rs[i - 1] - 1) {
      run++;
      if (run >= 5) return rs[i - 4]; // 연속 시작(가장 높은) 값
    } else if (rs[i] !== rs[i - 1]) {
      run = 1;
    }
  }
  return 0;
}

// 정확히 5장 평가 → [category, ...tiebreakers]
function eval5(cards) {
  if (cards.length !== 5) throw new Error('eval5 requires exactly 5 cards');
  const ranks = cards.map(rankOf).sort((a, b) => b - a); // desc
  const suits = cards.map(suitOf);
  const isFlush = suits.every((s) => s === suits[0]);

  // rank별 카운트
  const cnt = {};
  for (const r of ranks) cnt[r] = (cnt[r] || 0) + 1;
  // [rank, count] → count desc, 동수면 rank desc
  const groups = Object.keys(cnt).map((r) => [Number(r), cnt[r]])
    .sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));

  const uniqDesc = groups.map((g) => g[0]).sort((a, b) => b - a);
  const sHigh = uniqDesc.length >= 5 ? straightHigh(uniqDesc) : 0;

  if (isFlush && sHigh) return [CAT.STRAIGHT_FLUSH, sHigh];

  const counts = groups.map((g) => g[1]);
  if (counts[0] === 4) {
    return [CAT.FOUR, groups[0][0], groups[1][0]];
  }
  if (counts[0] === 3 && counts[1] === 2) {
    return [CAT.FULL_HOUSE, groups[0][0], groups[1][0]];
  }
  if (isFlush) {
    return [CAT.FLUSH, ...ranks]; // ranks already desc, 5개
  }
  if (sHigh) {
    return [CAT.STRAIGHT, sHigh];
  }
  if (counts[0] === 3) {
    const kick = groups.slice(1).map((g) => g[0]).sort((a, b) => b - a);
    return [CAT.THREE, groups[0][0], ...kick];
  }
  if (counts[0] === 2 && counts[1] === 2) {
    const pairs = [groups[0][0], groups[1][0]].sort((a, b) => b - a);
    return [CAT.TWO_PAIR, pairs[0], pairs[1], groups[2][0]];
  }
  if (counts[0] === 2) {
    const kick = groups.slice(1).map((g) => g[0]).sort((a, b) => b - a);
    return [CAT.ONE_PAIR, groups[0][0], ...kick];
  }
  return [CAT.HIGH, ...ranks];
}

// 배열 사전식 비교
function compareArr(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

// n장 중 k장 조합 생성
function combinations(arr, k) {
  const res = [];
  const combo = (start, cur) => {
    if (cur.length === k) { res.push(cur.slice()); return; }
    for (let i = start; i < arr.length; i++) {
      cur.push(arr[i]);
      combo(i + 1, cur);
      cur.pop();
    }
  };
  combo(0, []);
  return res;
}

// 7장(또는 5~7장) 중 최고 5장 평가 결과
function best5of7(cards) {
  if (cards.length < 5) throw new Error('best5of7 requires at least 5 cards');
  let best = null;
  for (const c of combinations(cards, 5)) {
    const e = eval5(c);
    if (!best || compareArr(e, best) > 0) best = e;
  }
  return best;
}

// 두 핸드(eval 결과) 비교
function compare(a, b) { return compareArr(a, b); }

const CAT_NAME = {
  8: '스트레이트 플러시', 7: '포카드', 6: '풀하우스', 5: '플러시',
  4: '스트레이트', 3: '트리플', 2: '투페어', 1: '원페어', 0: '하이카드',
};

// 사람이 읽는 핸드 이름 (로열 플러시 구분)
function describe(ev) {
  if (ev[0] === CAT.STRAIGHT_FLUSH && ev[1] === 14) return '로열 플러시';
  return CAT_NAME[ev[0]] || '하이카드';
}

// 값 → 랭크 문자 (10은 두 글자, 1은 A-low)
const VALUE_RANK = {
  14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: '10',
  9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2', 1: 'A',
};
function rankName(v) { return VALUE_RANK[v] || String(v); }

// eval 배열의 tiebreaker index가 어떤 성분인지 (같은 족보 비교용)
function tieKind(cat, idx) {
  if (cat === CAT.ONE_PAIR)   return idx === 1 ? '페어' : '킥커';
  if (cat === CAT.TWO_PAIR)   return idx <= 2 ? '페어' : '킥커';
  if (cat === CAT.THREE)      return idx === 1 ? '트리플' : '킥커';
  if (cat === CAT.FOUR)       return idx === 1 ? '포카드' : '킥커';
  if (cat === CAT.FULL_HOUSE) return idx === 1 ? '트리플' : '페어';
  return '하이'; // 플러시 / 스트레이트 / 스티플 / 하이카드
}

// 두 핸드가 같은 족보일 때 처음 갈린 카드 분석 → { winner, card, kind, text } | null
// 족보가 다르거나 완전 동일(무승부)이면 null
function tiebreakInfo(playerEval, dealerEval) {
  if (!playerEval || !dealerEval) return null;
  if (playerEval[0] !== dealerEval[0]) return null; // 족보 자체가 다름
  const n = Math.max(playerEval.length, dealerEval.length);
  for (let i = 1; i < n; i++) {
    const p = playerEval[i] || 0, d = dealerEval[i] || 0;
    if (p !== d) {
      const winner = p > d ? 'player' : 'dealer';
      const kind = tieKind(playerEval[0], i);
      const card = rankName(Math.max(p, d));
      return { winner, card, kind, text: kind + ' ' + card + ' 우세' };
    }
  }
  return null; // 완전 동일 → 무승부
}

module.exports = {
  RANK_VALUE, CAT, rankOf, suitOf,
  eval5, best5of7, compare, compareArr, combinations, describe, CAT_NAME,
  rankName, tieKind, tiebreakInfo,
};
