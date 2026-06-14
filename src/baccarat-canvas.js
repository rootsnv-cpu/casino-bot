'use strict';

const { createCanvas } = require('@napi-rs/canvas');

const W = 900, H = 540;
const PAD = 20;

const COLORS = {
  bg:     '#0d1a0d',
  header: '#071007',
  border: '#2d5a2d',
  gold:   '#f59e0b',
  player: '#3b82f6',
  banker: '#ef4444',
  tie:    '#22c55e',
  white:  '#ffffff',
  muted:  'rgba(255,255,255,0.5)',
  dimmed: 'rgba(255,255,255,0.2)',
};

const RANK_DISPLAY = {
  A:'A','2':'2','3':'3','4':'4','5':'5',
  '6':'6','7':'7','8':'8','9':'9',T:'10',J:'J',Q:'Q',K:'K',
};
const SUIT_SYMBOL = { H:'♥', D:'♦', C:'♣', S:'♠' };
const SUIT_COLOR  = { H:'#ef4444', D:'#ef4444', C:'#1e293b', S:'#1e293b' };

const HEADER_H = 65;
const ROAD_Y   = 418;
const ROAD_H   = 107;
const FOOTER_Y = H - 4;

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

function drawRoadGrid(ctx, beadPlate, x, y, w, h) {
  const ROWS = 6;
  const entries = (beadPlate || []).map(function(e){ return typeof e==='string'?e:(e.winner||e); });
  const cellSize = Math.min(Math.floor(h / ROWS), 26);
  const maxCols  = Math.floor(w / cellSize);

  ctx.fillStyle = '#0a1500';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);

  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 0.5;
  for (var r=1; r<ROWS; r++) {
    ctx.beginPath(); ctx.moveTo(x, y+r*cellSize); ctx.lineTo(x+w, y+r*cellSize); ctx.stroke();
  }
  for (var c=1; c<maxCols; c++) {
    ctx.beginPath(); ctx.moveTo(x+c*cellSize, y); ctx.lineTo(x+c*cellSize, y+h); ctx.stroke();
  }

  for (var col=0; col<maxCols; col++) {
    for (var row=0; row<ROWS; row++) {
      var cx = x + col*cellSize + cellSize/2;
      var cy = y + row*cellSize + cellSize/2;
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize/2-3, 0, Math.PI*2);
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fill();
    }
  }

  for (var i=0; i<entries.length && i<ROWS*maxCols; i++) {
    var col2 = Math.floor(i/ROWS);
    var row2 = i%ROWS;
    var cx2 = x + col2*cellSize + cellSize/2;
    var cy2 = y + row2*cellSize + cellSize/2;
    var e = entries[i];
    var color = '#444';
    if (e==='player') color = COLORS.player;
    else if (e==='banker') color = COLORS.banker;
    else if (e==='tie')    color = COLORS.tie;
    ctx.beginPath();
    ctx.arc(cx2, cy2, cellSize/2-3, 0, Math.PI*2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }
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
    ctx.font = 'bold ' + Math.floor(h*0.38) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', x+w/2, y+h/2);
    return;
  }
  if (!cardCode || cardCode.length < 2) return;
  var rank    = cardCode.slice(0, -1);
  var suit    = cardCode.slice(-1);
  var color   = SUIT_COLOR[suit] || '#334155';
  var rankStr = RANK_DISPLAY[rank] || rank;
  var suitStr = SUIT_SYMBOL[suit] || suit;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold ' + Math.floor(h*0.36) + 'px sans-serif';
  ctx.fillText(rankStr, x+w/2, y+h*0.36);
  ctx.font = Math.floor(h*0.28) + 'px sans-serif';
  ctx.fillText(suitStr, x+w/2, y+h*0.72);
}

function drawProgressBar(ctx, x, y, w, h, remain, total) {
  var ratio = Math.max(0, Math.min(1, remain/total));
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  roundRect(ctx, x, y, w, h, h/2);
  ctx.fill();
  if (ratio > 0) {
    var fc = ratio > 0.5 ? COLORS.tie : ratio > 0.25 ? COLORS.gold : COLORS.banker;
    ctx.fillStyle = fc;
    roundRect(ctx, x, y, w*ratio, h, h/2);
    ctx.fill();
  }
  var sec = Math.max(0, Math.ceil(remain/1000));
  ctx.fillStyle = COLORS.white;
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sec + 's', x+w/2, y+h/2);
}

function drawBetBar(ctx, x, y, w, h, amount, maxAmount, color, label) {
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  roundRect(ctx, x, y, w, h, 5);
  ctx.fill();
  var ratio = maxAmount > 0 ? Math.min(1, amount/maxAmount) : 0;
  if (ratio > 0) {
    ctx.fillStyle = color + '88';
    roundRect(ctx, x, y, w*ratio, h, 5);
    ctx.fill();
  }
  ctx.fillStyle = color;
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x+10, y+h/2);
  ctx.fillStyle = COLORS.white;
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(amount.toLocaleString() + 'P', x+w-10, y+h/2);
}

function calcBaccaratScore(cards) {
  var total = 0;
  for (var i = 0; i < cards.length; i++) {
    if (!cards[i]) continue;
    var rank = cards[i].slice(0, -1);
    if (rank === 'A') total += 1;
    else if (rank === 'T' || rank === 'J' || rank === 'Q' || rank === 'K') total += 0;
    else total += parseInt(rank, 10) || 0;
  }
  return total % 10;
}

function drawBaccaratCanvas(opts) {
  var phase       = opts.phase       || 'idle';
  var beadPlate   = opts.beadPlate   || [];
  var timerRemain = opts.timerRemain != null ? opts.timerRemain : 0;
  var timerTotal  = opts.timerTotal  != null ? opts.timerTotal  : 30000;
  var totals      = opts.totals      || { player:0, banker:0, tie:0, player_pair:0, banker_pair:0 };
  var grandTotal  = opts.grandTotal  || 0;
  var playerCards = opts.playerCards || [];
  var bankerCards = opts.bankerCards || [];
  var playerScore = opts.playerScore != null ? opts.playerScore : 0;
  var bankerScore = opts.bankerScore != null ? opts.bankerScore : 0;
  var winner      = opts.winner      || null;
  var playerPair  = opts.playerPair  || false;
  var bankerPair  = opts.bankerPair  || false;
  var winnerList  = opts.winnerList  || '';
  var customTitle = opts.title       || null;

  var canvas = createCanvas(W, H);
  var ctx    = canvas.getContext('2d');

  // 배경
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  // 헤더
  ctx.fillStyle = COLORS.header;
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, HEADER_H); ctx.lineTo(W, HEADER_H); ctx.stroke();

  var titleMap = {
    idle:    'NFL Exclusive BACCARAT',
    betting: 'NFL Exclusive BACCARAT — BETTING OPEN',
    closed:  'NFL Exclusive BACCARAT — BETTING CLOSED',
    reveal:  customTitle || 'NFL Exclusive BACCARAT — CARD REVEAL',
    result:  winner==='player' ? 'NFL Exclusive BACCARAT — PLAYER WIN'
           : winner==='banker' ? 'NFL Exclusive BACCARAT — BANKER WIN'
           : winner==='tie'    ? 'NFL Exclusive BACCARAT — TIE'
           : 'NFL Exclusive BACCARAT — RESULT',
  };
  ctx.fillStyle = COLORS.gold;
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('🎰 ' + (titleMap[phase]||titleMap.idle), PAD+4, HEADER_H/2);

  var badgeText  = { betting:'OPEN', closed:'CLOSED', result:'RESULT', reveal:'REVEAL', idle:'IDLE' };
  var badgeColor = { betting:COLORS.tie, closed:COLORS.banker, result:COLORS.gold, reveal:COLORS.gold, idle:'#555' };
  ctx.fillStyle = badgeColor[phase]||'#555';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(badgeText[phase]||'IDLE', W-PAD, HEADER_H/2);

  // 로드맵 레이블 + 통계
  var roadStatY = ROAD_Y - 26;
  ctx.fillStyle = COLORS.muted;
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('ROAD MAP', PAD, roadStatY + 12);

  var entries = (beadPlate||[]).map(function(e){ return typeof e==='string'?e:(e.winner||e); });
  var pC = entries.filter(function(e){ return e==='player'; }).length;
  var bC = entries.filter(function(e){ return e==='banker'; }).length;
  var tC = entries.filter(function(e){ return e==='tie';    }).length;
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.player; ctx.fillText('P: '+pC, W-PAD-140, roadStatY+12);
  ctx.fillStyle = COLORS.banker; ctx.fillText('B: '+bC, W-PAD-80,  roadStatY+12);
  ctx.fillStyle = COLORS.tie;   ctx.fillText('T: '+tC, W-PAD-20,  roadStatY+12);

  // 로드맵 구분선
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, ROAD_Y); ctx.lineTo(W, ROAD_Y); ctx.stroke();

  drawRoadGrid(ctx, beadPlate, PAD, ROAD_Y+2, W-PAD*2, ROAD_H-6);

  // 푸터
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('BACCARAT MULTI-SERVER | NFL Exclusive', W/2, FOOTER_Y);

  // 본문
  var contentY = HEADER_H + PAD;

  if (phase === 'betting' || phase === 'closed' || phase === 'idle') {
    var innerW = W - PAD*2;
    var ry = contentY;

    if (phase === 'betting') {
      ctx.fillStyle = COLORS.muted;
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('BETTING TIMER', PAD, ry);
      ry += 20;
      drawProgressBar(ctx, PAD, ry, innerW, 30, timerRemain, timerTotal);
      ry += 46;
    } else if (phase === 'closed') {
      ctx.fillStyle = COLORS.banker;
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🔴 BETTING CLOSED — Waiting for card reveal...', W/2, ry+18);
      ry += 50;
    } else {
      ry += 20;
    }

    // 총 판돈
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('TOTAL POT', PAD, ry);
    ry += 20;
    ctx.fillStyle = COLORS.gold;
    ctx.font = 'bold 36px sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(grandTotal.toLocaleString() + ' P', PAD, ry);
    ry += 48;

    // 배팅 바
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 14px sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText('BET DISTRIBUTION', PAD, ry);
    ry += 20;

    var maxBet = Math.max(totals.player||0, totals.banker||0, totals.tie||0, 1);
    var pairSum = (totals.player_pair||0) + (totals.banker_pair||0);
    var barH   = pairSum > 0 ? 28 : 42;
    var barGap = pairSum > 0 ? 6  : 10;

    drawBetBar(ctx, PAD, ry, innerW, barH, totals.player||0, maxBet, COLORS.player, 'PLAYER   1:1');
    ry += barH + barGap;
    drawBetBar(ctx, PAD, ry, innerW, barH, totals.banker||0, maxBet, COLORS.banker, 'BANKER   1:0.95');
    ry += barH + barGap;
    drawBetBar(ctx, PAD, ry, innerW, barH, totals.tie||0,    maxBet, COLORS.tie,    'TIE   1:8');
    ry += barH + barGap;

    if (pairSum > 0) {
      var pairMax = Math.max(totals.player_pair||0, totals.banker_pair||0, 1);
      drawBetBar(ctx, PAD, ry, innerW, 22, totals.player_pair||0, pairMax, '#a78bfa', 'P PAIR   11:1');
      ry += 27;
      drawBetBar(ctx, PAD, ry, innerW, 22, totals.banker_pair||0, pairMax, '#f472b6', 'B PAIR   11:1');
    }

  } else if (phase === 'reveal' || phase === 'result') {
    var cardW  = 90, cardH = 130, cardGap = 12;
    var sectionW = W/2 - PAD;
    var pSecX  = PAD;
    var bSecX  = W/2 + PAD/2;

    var cardAreaY = contentY + 8;

    var pHC = (phase==='result' && winner!=='player') ? 'rgba(59,130,246,0.4)' : COLORS.player;
    var bHC = (phase==='result' && winner!=='banker') ? 'rgba(239,68,68,0.4)'  : COLORS.banker;

    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pHC;
    ctx.fillText('PLAYER' + (playerPair ? ' [🃏 P PAIR]' : ''), pSecX+sectionW/2, cardAreaY+14);
    ctx.fillStyle = bHC;
    ctx.fillText('BANKER' + (bankerPair ? ' [🃏 B PAIR]' : ''), bSecX+sectionW/2, cardAreaY+14);
    cardAreaY += 34;

    // 현재 공개된 카드 수만 슬롯 표시 (3번째 카드 선-표시 없음)
    var pSlots = Math.max(playerCards.length, 2);
    var bSlots = Math.max(bankerCards.length, 2);

    var pStartX = pSecX + (sectionW - (pSlots*cardW + (pSlots-1)*cardGap)) / 2;
    var bStartX = bSecX + (sectionW - (bSlots*cardW + (bSlots-1)*cardGap)) / 2;

    for (var i=0; i<pSlots; i++) {
      drawCard(ctx, playerCards[i], pStartX+i*(cardW+cardGap), cardAreaY, cardW, cardH, i >= playerCards.length);
    }
    for (var j=0; j<bSlots; j++) {
      drawCard(ctx, bankerCards[j], bStartX+j*(cardW+cardGap), cardAreaY, cardW, cardH, j >= bankerCards.length);
    }
    cardAreaY += cardH + 16;

    // 점수 — reveal phase는 현재 공개된 카드만으로 계산 (최종값 선-표시 방지)
    var displayPlayerScore = phase === 'reveal' ? calcBaccaratScore(playerCards) : playerScore;
    var displayBankerScore = phase === 'reveal' ? calcBaccaratScore(bankerCards) : bankerScore;
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = COLORS.player;
    ctx.fillText(displayPlayerScore + ' pts', pSecX+sectionW/2, cardAreaY);
    ctx.fillStyle = COLORS.banker;
    ctx.fillText(displayBankerScore + ' pts', bSecX+sectionW/2, cardAreaY);
    cardAreaY += 44;

    if (phase === 'result') {
      var wColor = winner==='player'?COLORS.player : winner==='banker'?COLORS.banker : COLORS.tie;
      var wText  = winner==='player'?'PLAYER WIN' : winner==='banker'?'BANKER WIN' : 'TIE!';
      ctx.fillStyle = wColor;
      ctx.font = 'bold 32px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.shadowColor = wColor;
      ctx.shadowBlur = 24;
      ctx.fillText(wText, W/2, cardAreaY);
      ctx.shadowBlur = 0;
      cardAreaY += 44;
      if (winnerList) {
        ctx.fillStyle = COLORS.muted;
        ctx.font = '14px sans-serif';
        var trunc = winnerList.length > 80 ? winnerList.slice(0,77)+'...' : winnerList;
        ctx.fillText(trunc, W/2, cardAreaY);
      }
    }
  }

  return canvas.toBuffer('image/png');
}

module.exports = { drawBaccaratCanvas };
