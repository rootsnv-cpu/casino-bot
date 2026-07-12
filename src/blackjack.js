'use strict';

const SUITS  = ['H', 'D', 'C', 'S']; // 하트 다이아 클로버 스페이드
const RANKS  = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_EMOJI = { H: '♥️', D: '♦️', C: '♣️', S: '♠️' };

function makeDeck(rng) {
  const deck = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push(rank + suit);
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

function cardValue(card) {
  const rank = card.slice(0, -1);
  if (rank === 'A') return 11;
  if (['J', 'Q', 'K'].includes(rank)) return 10;
  return parseInt(rank);
}

function handValue(hand) {
  let total = 0;
  let aces  = 0;
  for (const card of hand) {
    total += cardValue(card);
    if (card.slice(0, -1) === 'A') aces++;
  }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return total;
}

function formatCard(card) {
  const rank = card.slice(0, -1);
  const suit = SUIT_EMOJI[card.slice(-1)] || card.slice(-1);
  return `**${rank}${suit}**`;
}

function formatHand(hand, hideSecond = false) {
  if (!hand.length) return '—';
  if (hideSecond && hand.length >= 2) {
    return formatCard(hand[0]) + ' 🎴';
  }
  return hand.map(formatCard).join(' ') + ` (${handValue(hand)})`;
}

function isBlackjack(hand) { return hand.length === 2 && handValue(hand) === 21; }
function isBust(hand)      { return handValue(hand) > 21; }

function dealerPlay(hand, deck) {
  while (handValue(hand) < 17) {
    if (deck.length === 0) break;
    hand.push(deck.pop());
  }
  return { hand, deck };
}

function resolveGame(playerHand, dealerHand, bet) {
  const pv = handValue(playerHand);
  const dv = handValue(dealerHand);
  const pBJ = isBlackjack(playerHand);
  const dBJ = isBlackjack(dealerHand);

  if (pBJ && dBJ) return { result: 'push',      payout: bet,                text: '↩️ Both BJ — Push' };
  if (pBJ)        return { result: 'blackjack',  payout: Math.floor(bet * 2.5), text: '🃏 Blackjack! x1.5 Payout!' };
  if (isBust(playerHand)) return { result: 'bust', payout: 0, text: '💥 Bust! You Lose' };
  if (isBust(dealerHand)) return { result: 'win',  payout: bet * 2, text: '🎉 Dealer Bust! You Win!' };
  if (pv > dv)    return { result: 'win',  payout: bet * 2, text: '🏆 You Win!' };
  if (pv < dv)    return { result: 'lose', payout: 0,       text: '💸 You Lose' };
  return           { result: 'push', payout: bet,    text: '↩️ Push — Refund' };
}

module.exports = {
  makeDeck, shuffle, cardValue, handValue,
  formatCard, formatHand, isBlackjack, isBust,
  dealerPlay, resolveGame,
};
