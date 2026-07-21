'use strict';

// ============================================================
//  카지노 홀덤 — 게임 로직 & 정산 (에볼루션 표준 룰)
//
//  흐름: Ante(+AA) → 플레이어2·딜러2(히든)·커뮤니티3(플랍) → Call/Fold
//        Call 시 턴·리버 공개 + 딜러 오픈 → 정산
//
//  딜러 퀄리파이 = 페어4 이상
//  Ante 배당표: 로열100 / 스티플20 / 포카드10 / 풀하우스3 / 플러시2 / 나머지1
//  Call 배당   : 딜러퀄 + 승 시 1:1
//  딜러 노퀄   : Ante 배당표대로 지급, Call push(반환)
//  AA 보너스(플레이어 2장+플랍3장): 로열100/스티플50/포카드40/풀하우스30/
//                                   플러시20/스트레이트10/트리플8/투페어7/AA페어7
//
//  정산은 운영기금(BANK_BOT) 완전 총량중립: BANK 잔액 -= net (net = 플레이어 순손익)
// ============================================================

const pe = require('./poker-eval');

const SUITS = ['H', 'D', 'C', 'S'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

function makeDeck(rng) {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(r + s);
  return shuffle(deck, rng);
}

function shuffle(arr, rng) {
  const r = rng || Math.random;
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 셔플된 덱에서 딜 (순서는 재현성만 유지되면 무방)
function deal(deck) {
  const d = [...deck];
  const playerHole = [d.pop(), d.pop()];
  const dealerHole = [d.pop(), d.pop()];
  const community  = [d.pop(), d.pop(), d.pop(), d.pop(), d.pop()];
  return { playerHole, dealerHole, community };
}

// 딜러 퀄리파이: 페어4 이상
function dealerQualifies(best) {
  const cat = best[0], t1 = best[1];
  if (cat >= pe.CAT.TWO_PAIR) return true;      // 투페어 이상 무조건
  if (cat === pe.CAT.ONE_PAIR && t1 >= 4) return true; // 페어4 이상
  return false;
}

// Ante 배당 배수 (플레이어 최종 핸드 기준)
function anteMultiplier(best) {
  const cat = best[0], t1 = best[1];
  if (cat === pe.CAT.STRAIGHT_FLUSH && t1 === 14) return 100; // 로열
  if (cat === pe.CAT.STRAIGHT_FLUSH) return 20;
  if (cat === pe.CAT.FOUR) return 10;
  if (cat === pe.CAT.FULL_HOUSE) return 3;
  if (cat === pe.CAT.FLUSH) return 2;
  return 1;
}

// AA 보너스 배당 배수 (플레이어 2장 + 플랍 3장 = 5장 기준)
function aaMultiplier(best) {
  const cat = best[0], t1 = best[1];
  if (cat === pe.CAT.STRAIGHT_FLUSH && t1 === 14) return 100;
  if (cat === pe.CAT.STRAIGHT_FLUSH) return 50;
  if (cat === pe.CAT.FOUR) return 40;
  if (cat === pe.CAT.FULL_HOUSE) return 30;
  if (cat === pe.CAT.FLUSH) return 20;
  if (cat === pe.CAT.STRAIGHT) return 10;
  if (cat === pe.CAT.THREE) return 8;
  if (cat === pe.CAT.TWO_PAIR) return 7;
  if (cat === pe.CAT.ONE_PAIR && t1 === 14) return 7; // AA 페어
  return 0; // 그 미만은 꽝
}

// 정산
//  opts: { ante, aa, called, playerHole, dealerHole, community }
//  반환: 결과 상세 + net(플레이어 순손익) + payout(총 반환액)
function resolve(opts) {
  const { ante, aa = 0, called, playerHole, dealerHole, community } = opts;

  const playerBest = pe.best5of7([...playerHole, ...community]);
  const dealerBest = pe.best5of7([...dealerHole, ...community]);
  const dealerQual = dealerQualifies(dealerBest);
  const cmp = pe.compare(playerBest, dealerBest);
  const anteMult = anteMultiplier(playerBest);
  // 같은 족보로 승패가 갈렸을 때 결정 카드 ("킥커 A 우세" 등)
  const tieNote = pe.tiebreakInfo(playerBest, dealerBest);

  // AA 보너스: 플랍 시점(플레이어 2장 + 커뮤니티 앞 3장). Call/Fold 무관.
  let aaBest = null, aaMult = 0, aaReturn = 0;
  if (aa > 0) {
    aaBest = pe.eval5([...playerHole, ...community.slice(0, 3)]);
    aaMult = aaMultiplier(aaBest);
    aaReturn = aaMult > 0 ? aa * (1 + aaMult) : 0;
  }

  const staked = ante + (called ? ante * 2 : 0) + aa;

  let anteReturn = 0, callReturn = 0, outcome;
  if (!called) {
    outcome = 'fold'; // Ante 몰수
  } else if (!dealerQual) {
    anteReturn = ante * (1 + anteMult); // Ante 배당표대로 승
    callReturn = ante * 2;              // Call push 반환
    outcome = 'no_qualify';
  } else if (cmp > 0) {
    anteReturn = ante * (1 + anteMult); // Ante 배당표
    callReturn = ante * 2 * 2;          // Call 1:1 (원금 2×ante + 이익 2×ante)
    outcome = 'win';
  } else if (cmp === 0) {
    anteReturn = ante;      // Ante push
    callReturn = ante * 2;  // Call push
    outcome = 'push';
  } else {
    outcome = 'lose';       // 전부 몰수
  }

  const payout = anteReturn + callReturn + aaReturn;
  const net = payout - staked; // 플레이어 순손익 (운영기금은 -net)

  return {
    outcome, cmp, dealerQual, anteMult,
    anteReturn, callReturn, aaMult, aaReturn, aaWin: aaMult > 0,
    playerBest, dealerBest, aaBest, tieNote,
    playerName: pe.describe(playerBest),
    dealerName: pe.describe(dealerBest),
    aaName: aaBest ? pe.describe(aaBest) : null,
    staked, payout, net,
  };
}

// 결과 한 줄 텍스트 (캔버스 + 트랜잭션 로그 공용)
function resultLine(r) {
  const net = (r.net >= 0 ? '+' : '') + r.net.toLocaleString() + 'P';
  let base;
  if (r.outcome === 'fold') base = '🃏 Fold · Ante 몰수';
  else if (r.outcome === 'no_qualify') base = '✅ 딜러 노퀄 · Ante ' + r.anteMult + '배';
  else if (r.outcome === 'win') base = '🏆 WIN · Ante ' + r.anteMult + '배 + Call';
  else if (r.outcome === 'push') base = '↩️ Push';
  else base = '💸 패배';
  if (r.aaWin) base += ' · AA ' + r.aaMult + '배!';
  return base + ' (' + net + ')';
}

module.exports = {
  SUITS, RANKS, makeDeck, shuffle, deal,
  dealerQualifies, anteMultiplier, aaMultiplier, resolve, resultLine,
};
