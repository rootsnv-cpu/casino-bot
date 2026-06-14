'use strict';

const { createCanvas } = require('@napi-rs/canvas');

const W = 900, H = 480;
const PAD = 20;
const HEADER_H = 65;

const COLORS = {
  bg:     '#0d1a0d',
  header: '#071007',
  border: '#2d5a2d',
  gold:   '#f59e0b',
  green:  '#22c55e',
  red:    '#ef4444',
  blue:   '#3b82f6',
  purple: '#a78bfa',
  white:  '#ffffff',
  muted:  'rgba(255,255,255,0.5)',
  dimmed: 'rgba(255,255,255,0.12)',
};

const SUIT_SYMBOL = { H:'\u2665', D:'\u2666', C:'\u2663', S:'\u2660' };
const SUIT_COLOR  = { H:'#ef4444', D:'#ef4444', C:'#1e293b', S:'#1e293b' };

function roundRect(ctx, x, y, w, h, r) {
  if (w <= 0 || h <= 0) return;
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCard(ctx, cardCode, x, y, w, h, hidden) {
  ctx.fillStyle = hidden ? '#1e3a5f' : '#f8fafc';
  roundRect(ctx, x, y, w, h, 7);
  ctx.fill();
  ctx.strokeStyle = hidden ? '#2a5a8f' : '#b0bec5';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  if (hidden) {
    ctx.fillStyle = '#4a7fc1';
    ctx.font = 'bold ' + Math.floor(h * 0.36) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', x + w / 2, y + h / 2);
    return;
  }
  if (!cardCode || cardCode.length < 2) return;
  var suit    = cardCode.slice(-1);
  var rank    = cardCode.slice(0, -1);
  var suitStr = SUIT_SYMBOL[suit] || suit;
  var color   = SUIT_COLOR[suit]  || '#334155';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  var rankFs = rank.length > 1 ? Math.floor(h * 0.27) : Math.floor(h * 0.30);
  ctx.font = 'bold ' + rankFs + 'px sans-serif';
  ctx.fillText(rank, x + w / 2, y + h * 0.34);
  ctx.font = Math.floor(h * 0.24) + 'px sans-serif';
  ctx.fillText(suitStr, x + w / 2, y + h * 0.68);
}

// isActive: 현재 활성 패 (금색 테두리)
// isWaiting: 아직 플레이 안 된 패 (흐리게)
function drawHandSection(ctx, label, hand, score, x, y, w, h, hideSecond, isDealer, phase, result, isActive, isWaiting) {
  isActive  = isActive  || false;
  isWaiting = isWaiting || false;

  // Background
  var bgColor;
  if (isWaiting) {
    bgColor = 'rgba(255,255,255,0.02)';
  } else if (phase === 'result' || phase === 'bust') {
    if (isDealer) {
      bgColor = (result === 'win' || result === 'blackjack') ? 'rgba(239,68,68,0.08)'
              :  result === 'bust'                           ? 'rgba(34,197,94,0.08)'
              : 'rgba(239,68,68,0.08)';
    } else {
      bgColor = (result === 'win' || result === 'blackjack') ? 'rgba(34,197,94,0.10)'
              :  result === 'push'                           ? 'rgba(148,163,184,0.10)'
              : 'rgba(239,68,68,0.10)';
    }
  } else {
    bgColor = 'rgba(255,255,255,0.03)';
  }
  ctx.fillStyle = bgColor;
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();

  // Border (active: gold glow)
  if (isActive) {
    ctx.shadowColor = COLORS.gold;
    ctx.shadowBlur  = 10;
  }
  ctx.strokeStyle = isActive  ? COLORS.gold
                  : isWaiting ? 'rgba(255,255,255,0.08)'
                  : COLORS.border;
  ctx.lineWidth = isActive ? 2 : 1;
  roundRect(ctx, x, y, w, h, 10);
  ctx.stroke();
  if (isActive) ctx.shadowBlur = 0;

  // Label
  ctx.fillStyle = isWaiting ? COLORS.muted
                : isDealer  ? COLORS.red
                : isActive  ? COLORS.gold
                : COLORS.blue;
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(label, x + 10, y + 9);

  // Active badge
  if (isActive) {
    ctx.fillStyle = COLORS.gold;
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('▶ ACTIVE', x + w - 10, y + 9);
  }

  // Cards
  var cardW = 62, cardH = 87;
  var gap   = 6;
  var maxFit = Math.max(1, Math.floor((w - 22) / (cardW + gap)));
  if (hand.length > maxFit) {
    cardW = Math.max(38, Math.floor((w - 22 - gap) / hand.length) - gap);
    cardH = Math.floor(cardW * 1.4);
  }
  var totalW     = hand.length * cardW + (hand.length - 1) * gap;
  var cardStartX = x + (w - totalW) / 2;
  var cardY      = y + 28;

  for (var i = 0; i < hand.length; i++) {
    var hidden = hideSecond && i === 1;
    drawCard(ctx, hand[i], cardStartX + i * (cardW + gap), cardY, cardW, cardH, hidden);
    if (isWaiting) {
      // 흐린 오버레이
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      roundRect(ctx, cardStartX + i * (cardW + gap), cardY, cardW, cardH, 7);
      ctx.fill();
    }
  }

  // Score
  var scoreY = y + 28 + cardH + 7;
  if (!hideSecond) {
    var scoreStr = String(score) + ' pts';
    if ((phase === 'bust' || score > 21) && !isDealer) scoreStr = score + ' BUST!';
    ctx.fillStyle = isWaiting ? COLORS.muted
                  : isDealer  ? COLORS.red
                  : COLORS.blue;
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(scoreStr, x + w - 10, scoreY);
  } else {
    ctx.fillStyle = COLORS.muted;
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('? pts', x + w - 10, scoreY);
  }
}

function drawBlackjackCanvas(opts) {
  var phase          = opts.phase          || 'playing';
  var playerHand     = opts.playerHand     || [];
  var dealerHand     = opts.dealerHand     || [];
  var playerScore    = opts.playerScore    != null ? opts.playerScore : 0;
  var dealerScore    = opts.dealerScore    != null ? opts.dealerScore : 0;
  var bet            = opts.bet            || 0;
  var balance        = opts.balance        != null ? opts.balance : 0;
  var result         = opts.result         || null;
  var resultText     = opts.resultText     || '';
  // Split support
  var splitHand      = opts.splitHand      || null;
  var splitScore     = opts.splitScore     != null ? opts.splitScore : 0;
  var splitResult    = opts.splitResult    || null;
  var splitResultText= opts.splitResultText|| '';
  var activeHand     = opts.activeHand     != null ? opts.activeHand : -1;

  var canvas = createCanvas(W, H);
  var ctx    = canvas.getContext('2d');

  // Background
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = COLORS.header;
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, HEADER_H); ctx.lineTo(W, HEADER_H); ctx.stroke();

  var isWin = result === 'win' || result === 'blackjack';
  var titleStr;
  if (splitHand) {
    titleStr = phase === 'playing' ? 'NFL Exclusive BLACKJACK \u2014 SPLIT GAME'
             : 'NFL Exclusive BLACKJACK \u2014 SPLIT RESULT';
  } else {
    titleStr = phase === 'playing'  ? 'NFL Exclusive BLACKJACK \u2014 PLAYING'
             : phase === 'bust'     ? 'NFL Exclusive BLACKJACK \u2014 BUST!'
             : isWin                ? 'NFL Exclusive BLACKJACK \u2014 WIN!'
             : result === 'push'    ? 'NFL Exclusive BLACKJACK \u2014 PUSH'
             : 'NFL Exclusive BLACKJACK \u2014 RESULT';
  }
  var badgeText  = phase === 'playing' ? (splitHand ? 'SPLIT' : 'PLAYING') : 'END';
  var badgeColor = phase === 'playing' ? (splitHand ? COLORS.purple : COLORS.green)
                 : isWin               ? COLORS.green
                 : result === 'push'   ? '#94a3b8'
                 : COLORS.red;

  ctx.fillStyle = COLORS.gold;
  ctx.font = 'bold 21px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(titleStr, PAD + 4, HEADER_H / 2);
  ctx.fillStyle = badgeColor;
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(badgeText, W - PAD, HEADER_H / 2);

  // Layout
  var contentY   = HEADER_H + PAD;
  var sectionH   = 148;
  var sectionW   = W - PAD * 2;
  var dividerY   = contentY + sectionH + 10;
  var playerY    = dividerY + 14;
  var footerDivY = playerY + sectionH + 10;
  var footerY    = footerDivY + 14;

  // Dealer section
  var hideDealer = (phase === 'playing');
  drawHandSection(ctx, 'DEALER', dealerHand, dealerScore,
    PAD, contentY, sectionW, sectionH,
    hideDealer, true, phase, result, false, false);

  // Divider
  ctx.strokeStyle = COLORS.border; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(PAD, dividerY); ctx.lineTo(W - PAD, dividerY); ctx.stroke();

  if (splitHand) {
    // ── 스플릿 모드: 두 패 나란히 ──
    var panelGap = 10;
    var panelW   = Math.floor((sectionW - panelGap) / 2);
    var hand1X   = PAD;
    var hand2X   = PAD + panelW + panelGap;

    var hand1Active  = (activeHand === 0);
    var hand2Active  = (activeHand === 1);
    var hand1Waiting = false;
    var hand2Waiting = (activeHand === 0); // 아직 핸드2 차례 아님

    var hand1Phase, hand2Phase, hand1Res, hand2Res;
    if (phase === 'result' || phase === 'bust') {
      hand1Phase  = playerScore > 21 ? 'bust' : 'result';
      hand2Phase  = splitScore  > 21 ? 'bust' : 'result';
      hand1Res    = result;
      hand2Res    = splitResult;
      hand2Waiting = false;
    } else {
      hand1Phase  = 'playing';
      hand2Phase  = 'playing';
      hand1Res    = null;
      hand2Res    = null;
    }

    drawHandSection(ctx, 'HAND 1', playerHand, playerScore,
      hand1X, playerY, panelW, sectionH,
      false, false, hand1Phase, hand1Res, hand1Active, hand1Waiting);
    drawHandSection(ctx, 'HAND 2', splitHand, splitScore,
      hand2X, playerY, panelW, sectionH,
      false, false, hand2Phase, hand2Res, hand2Active, hand2Waiting);
  } else {
    // ── 일반 모드 ──
    drawHandSection(ctx, 'PLAYER', playerHand, playerScore,
      PAD, playerY, sectionW, sectionH,
      false, false, phase, result, false, false);
  }

  // Footer divider
  ctx.strokeStyle = COLORS.border; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(PAD, footerDivY); ctx.lineTo(W - PAD, footerDivY); ctx.stroke();

  // Footer — bet
  ctx.fillStyle = COLORS.muted;
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('BET', PAD, footerY + 12);
  ctx.fillStyle = COLORS.gold;
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(bet.toLocaleString() + 'P', PAD + 42, footerY + 12);
  if (splitHand) {
    ctx.fillStyle = COLORS.purple;
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('\u00D72 SPLIT', PAD + 42 + ctx.measureText(bet.toLocaleString() + 'P').width + 8, footerY + 12);
  }

  // Footer — balance
  ctx.fillStyle = COLORS.muted;
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('BAL', W / 2 - 28, footerY + 12);
  ctx.fillStyle = COLORS.white;
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(balance.toLocaleString() + 'P', W / 2 + 22, footerY + 12);

  // Footer — result
  if (splitHand && (phase === 'result' || phase === 'bust')) {
    var r1Color = (result      === 'win' || result      === 'blackjack') ? COLORS.green : result      === 'push' ? '#94a3b8' : COLORS.red;
    var r2Color = (splitResult === 'win' || splitResult === 'blackjack') ? COLORS.green : splitResult === 'push' ? '#94a3b8' : COLORS.red;
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = r1Color;
    ctx.fillText('H1: ' + resultText, W - PAD, footerY + 7);
    ctx.fillStyle = r2Color;
    ctx.fillText('H2: ' + splitResultText, W - PAD, footerY + 21);
  } else if (resultText) {
    var rColor = isWin ? COLORS.green : result === 'push' ? '#94a3b8' : COLORS.red;
    ctx.fillStyle = rColor;
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = rColor;
    ctx.shadowBlur = 14;
    ctx.fillText(resultText, W - PAD, footerY + 12);
    ctx.shadowBlur = 0;
  }

  // Footer note
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('BACCARAT MULTI-SERVER | NFL Exclusive', W / 2, H - 4);

  return canvas.toBuffer('image/png');
}

module.exports = { drawBlackjackCanvas };
