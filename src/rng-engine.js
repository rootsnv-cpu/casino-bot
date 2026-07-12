'use strict';

// ─── 카드 정의 ───
// rank: A 2 3 4 5 6 7 8 9 T J Q K
// suit: H D C S
// 예) 'KH', '3D', 'AS', 'TC'
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
const SUITS = ['H', 'D', 'C', 'S'];

// 8덱 (416장) 생성 후 Fisher-Yates 셔플 (rng 주입 시 provably fair 슈)
function createShoe(rng) {
  const r = rng || Math.random;
  const cards = [];
  for (let d = 0; d < 8; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        cards.push(rank + suit);
      }
    }
  }
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return { cards, needsReshuffle: false };
}

function reshuffleShoe(rng) {
  return createShoe(rng);
}

// A=1, 2~9=face, T/J/Q/K=0
function cardValue(card) {
  const rank = card.slice(0, -1);
  if (rank === 'A') return 1;
  if (['T', 'J', 'Q', 'K'].includes(rank)) return 0;
  return parseInt(rank, 10);
}

// 합 % 10
function handTotal(cards) {
  return cards.reduce((sum, c) => sum + cardValue(c), 0) % 10;
}

// 표준 바카라(Punto Banco) 룰로 카드 배분
function dealGame(shoe) {
  const draw = () => shoe.cards.pop();

  // 초기 배분: P1, B1, P2, B2
  const playerCards = [draw(), draw()];
  const bankerCards = [draw(), draw()];

  const playerTotal2 = handTotal(playerCards);
  const bankerTotal2 = handTotal(bankerCards);

  let playerThird = null;

  // 내추럴 (8 또는 9): 추가 카드 없음
  if (playerTotal2 < 8 && bankerTotal2 < 8) {
    // 플레이어 룰: 합 0~5 → 드로우, 6~7 → 스탠드
    if (playerTotal2 <= 5) {
      playerThird = draw();
      playerCards.push(playerThird);
    }

    // 뱅커 룰
    const bankerTotal = handTotal(bankerCards);
    if (playerThird === null) {
      // 플레이어 스탠드 → 뱅커는 0~5면 드로우
      if (bankerTotal <= 5) {
        bankerCards.push(draw());
      }
    } else {
      // 플레이어가 3번째 카드를 뽑은 경우 — 표준 뱅커 룰
      const p3v = cardValue(playerThird);
      if (bankerTotal <= 2) {
        bankerCards.push(draw());
      } else if (bankerTotal === 3 && p3v !== 8) {
        bankerCards.push(draw());
      } else if (bankerTotal === 4 && p3v >= 2 && p3v <= 7) {
        bankerCards.push(draw());
      } else if (bankerTotal === 5 && p3v >= 4 && p3v <= 7) {
        bankerCards.push(draw());
      } else if (bankerTotal === 6 && p3v >= 6 && p3v <= 7) {
        bankerCards.push(draw());
      }
      // bankerTotal === 7: 스탠드
    }
  }

  const playerFinal = handTotal(playerCards);
  const bankerFinal = handTotal(bankerCards);

  let winner;
  if (playerFinal > bankerFinal)      winner = 'player';
  else if (bankerFinal > playerFinal) winner = 'banker';
  else                                winner = 'tie';

  // 페어: 첫 2장 같은 랭크
  const playerPair = playerCards[0].slice(0, -1) === playerCards[1].slice(0, -1);
  const bankerPair = bankerCards[0].slice(0, -1) === bankerCards[1].slice(0, -1);

  // 남은 카드 < 52장이면 다음 라운드 재셔플 예약
  if (shoe.cards.length < 52) {
    shoe.needsReshuffle = true;
  }

  return {
    playerCards,
    bankerCards,
    playerTotal: playerFinal,
    bankerTotal: bankerFinal,
    playerPair,
    bankerPair,
    winner,
  };
}

module.exports = { createShoe, reshuffleShoe, cardValue, handTotal, dealGame };
