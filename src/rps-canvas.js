'use strict';

const { createCanvas } = require('@napi-rs/canvas');

const W = 860, H = 400;
const PAD = 20;
const HEADER_H = 65;

const COLORS = {
  bg:     '#0d0d1a',
  header: '#07071a',
  border: '#3b3b7a',
  gold:   '#f59e0b',
  green:  '#22c55e',
  red:    '#ef4444',
  white:  '#ffffff',
  muted:  'rgba(255,255,255,0.5)',
  dimmed: 'rgba(255,255,255,0.12)',
};

const CHOICE_COLOR = { scissors: '#f59e0b', rock: '#94a3b8', paper: '#22c55e' };
const CHOICE_EN    = { scissors: 'SCIS', rock: 'ROCK', paper: 'PAPR' };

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

function drawPlayerPanel(ctx, x, y, w, h, opts) {
  var name     = opts.name     || '?';
  var choice   = opts.choice   || null;
  var isReady  = opts.isReady  || false;
  var phase    = opts.phase    || 'invite';
  var isWinner = opts.isWinner; // true / false / null(draw) / undefined(non-result)
  var bet      = opts.bet      || 0;

  // Panel background
  var panelBg = (phase === 'result' && isWinner === true)  ? 'rgba(34,197,94,0.12)'
              : (phase === 'result' && isWinner === false) ? 'rgba(239,68,68,0.08)'
              : 'rgba(255,255,255,0.04)';
  ctx.fillStyle = panelBg;
  roundRect(ctx, x, y, w, h, 12);
  ctx.fill();

  var panelBorder = (phase === 'result' && isWinner === true)  ? COLORS.green
                  : (phase === 'result' && isWinner === false) ? 'rgba(239,68,68,0.35)'
                  : COLORS.border;
  ctx.strokeStyle = panelBorder;
  ctx.lineWidth   = (phase === 'result' && isWinner === true) ? 2 : 1;
  roundRect(ctx, x, y, w, h, 12);
  ctx.stroke();

  var cx = x + w / 2;
  var ry = y + 18;

  // Name
  var displayName = name.length > 16 ? name.slice(0, 15) + '\u2026' : name;
  ctx.fillStyle = COLORS.white;
  ctx.font = 'bold 17px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(displayName, cx, ry);
  ry += 30;

  // Choice bubble
  var bubbleR = 44;
  var bubbleCY = ry + bubbleR;

  if (phase === 'result' && choice) {
    var cc = CHOICE_COLOR[choice] || COLORS.gold;
    ctx.fillStyle = cc + '33';
    ctx.beginPath();
    ctx.arc(cx, bubbleCY, bubbleR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = cc;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = cc;
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(CHOICE_EN[choice] || choice.toUpperCase(), cx, bubbleCY);
  } else if (isReady) {
    ctx.fillStyle = 'rgba(34,197,94,0.2)';
    ctx.beginPath();
    ctx.arc(cx, bubbleCY, bubbleR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = COLORS.green;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = COLORS.green;
    ctx.font = 'bold 42px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('V', cx, bubbleCY);
  } else {
    ctx.fillStyle = COLORS.dimmed;
    ctx.beginPath();
    ctx.arc(cx, bubbleCY, bubbleR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', cx, bubbleCY);
  }
  ry = bubbleCY + bubbleR + 12;

  // Status text
  var statusText, statusColor;
  if (phase === 'result') {
    if (isWinner === true)       { statusText = '+' + bet.toLocaleString() + 'P WIN!'; statusColor = COLORS.green; }
    else if (isWinner === false) { statusText = '-' + bet.toLocaleString() + 'P LOSE'; statusColor = COLORS.red; }
    else                         { statusText = 'DRAW · REFUND';                        statusColor = '#94a3b8'; }
  } else if (isReady) {
    statusText  = 'Ready!';
    statusColor = COLORS.green;
  } else {
    statusText  = 'Waiting...';
    statusColor = COLORS.muted;
  }
  ctx.fillStyle = statusColor;
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(statusText, cx, ry);
}

function drawRpsCanvas(opts) {
  var phase            = opts.phase            || 'invite';
  var challengerName   = opts.challengerName   || 'Challenger';
  var opponentName     = opts.opponentName     || 'Opponent';
  var bet              = opts.bet              || 0;
  var challengerChoice = opts.challengerChoice || null;
  var opponentChoice   = opts.opponentChoice   || null;
  var challengerReady  = opts.challengerReady  || false;
  var opponentReady    = opts.opponentReady    || false;
  var winner           = opts.winner           || null; // 'challenger'|'opponent'|'draw'
  var countdown        = (opts.countdown != null) ? opts.countdown : null;
  var timerRemain      = (opts.timerRemain != null) ? opts.timerRemain : null;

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

  var titles = {
    invite:    'NFL Exclusive RPS \u2014 CHALLENGE',
    playing:   'NFL Exclusive RPS \u2014 CHOOSE!',
    waiting:   'NFL Exclusive RPS \u2014 SELECTING...',
    countdown: 'NFL Exclusive RPS \u2014 REVEALING RESULT',
    result:    'NFL Exclusive RPS \u2014 RESULT',
  };
  var badges  = { invite:'OPEN', playing:'OPEN', waiting:'OPEN', countdown:'SOON', result:'END' };
  var bColors = { invite:COLORS.green, playing:COLORS.green, waiting:COLORS.gold, countdown:COLORS.gold, result:COLORS.red };

  ctx.fillStyle = COLORS.gold;
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(titles[phase] || titles.invite, PAD + 4, HEADER_H / 2);
  ctx.fillStyle = bColors[phase] || COLORS.green;
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(badges[phase] || 'OPEN', W - PAD, HEADER_H / 2);

  // Content
  var contentY = HEADER_H + PAD;
  var panelH   = H - contentY - 52;
  var panelW   = Math.floor((W - PAD * 3 - 70) / 2);
  var leftX    = PAD;
  var rightX   = W - PAD - panelW;
  var centerX  = leftX + panelW + 10;
  var centerW  = 70;
  var centerMY = contentY + panelH / 2;

  var cIsWinner = phase === 'result' ? (winner === 'challenger' ? true  : winner === 'draw' ? null : false) : undefined;
  var oIsWinner = phase === 'result' ? (winner === 'opponent'   ? true  : winner === 'draw' ? null : false) : undefined;

  drawPlayerPanel(ctx, leftX, contentY, panelW, panelH, {
    name: challengerName, choice: challengerChoice,
    isReady: challengerReady, phase, isWinner: cIsWinner, bet,
  });
  drawPlayerPanel(ctx, rightX, contentY, panelW, panelH, {
    name: opponentName, choice: opponentChoice,
    isReady: opponentReady, phase, isWinner: oIsWinner, bet,
  });

  // Center VS / countdown
  if (countdown !== null) {
    ctx.fillStyle = COLORS.gold;
    ctx.font = 'bold 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = COLORS.gold;
    ctx.shadowBlur = 22;
    ctx.fillText(String(countdown), centerX + centerW / 2, centerMY);
    ctx.shadowBlur = 0;
  } else {
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VS', centerX + centerW / 2, centerMY);
  }

  // Footer
  var footerY = H - 40;
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(PAD, footerY - 6); ctx.lineTo(W - PAD, footerY - 6); ctx.stroke();

  ctx.fillStyle = COLORS.muted;
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('BET', PAD, footerY + 10);
  ctx.fillStyle = COLORS.gold;
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText(bet.toLocaleString() + 'P each', PAD + 40, footerY + 10);

  if (phase === 'invite' && timerRemain !== null) {
    var tColor = timerRemain <= 10 ? COLORS.red : timerRemain <= 30 ? COLORS.gold : COLORS.muted;
    ctx.fillStyle = tColor;
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('\u23F1 ' + timerRemain + 's', W / 2, footerY + 10);
  }

  if (phase === 'result') {
    var winnerName = winner === 'challenger' ? challengerName : winner === 'opponent' ? opponentName : null;
    var prizeStr   = winner === 'draw'
      ? '\u21A9 DRAW \u2014 BET REFUNDED'
      : (winnerName ? winnerName + ' WON \u00B7 +' : '+') + bet.toLocaleString() + 'P';
    var prizeColor = winner === 'draw' ? '#94a3b8' : COLORS.green;
    ctx.fillStyle = prizeColor;
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(prizeStr, W / 2, footerY + 10);
  }

  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('BACCARAT MULTI-SERVER | NFL Exclusive', W - PAD, footerY + 10);

  return canvas.toBuffer('image/png');
}

module.exports = { drawRpsCanvas };
