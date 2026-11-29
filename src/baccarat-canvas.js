'use strict';

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const OG = require('./owner-bg'); // 봇 오너 전용 banner 배경

// 한글 폰트 등록 (서버 Noto CJK / 로컬 맑은고딕)
let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const candidates = [
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
    '/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc',
    'C:\\Windows\\Fonts\\malgunbd.ttf',
    'C:\\Windows\\Fonts\\malgun.ttf',
  ];
  for (const p of candidates) {
    if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'BaccKR'); KR = 'BaccKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; }
  }
} catch (_) { /* noop */ }

// ============================================================
//  ⚡ XXXtreme Lightning Baccarat — 캔버스 렌더러 (완전 재디자인)
//  이모지 없이 전부 벡터 (라이트닝 볼트/카드/칩), 네온 카지노 룩
//  drawBaccaratCanvas(opts) — opts 계약은 panel.js와 동일
// ============================================================

const W = 940, H = 560;
const PAD = 26;
const HEADER_H = 74;
const ROAD_Y = 470, ROAD_H = 78;

const C = {
  gold:   '#D8C79B',
  goldDk: '#8A7445',
  purple: '#2FBF84',
  cyan:   '#22d3ee',
  player: '#3b82f6',
  banker: '#ef4444',
  tie:    '#22c55e',
  white:  '#f8fafc',
  dim:    'rgba(255,255,255,0.55)',
  faint:  'rgba(255,255,255,0.10)',
};
const RANK = { A:'A','2':'2','3':'3','4':'4','5':'5','6':'6','7':'7','8':'8','9':'9',T:'10',J:'J',Q:'Q',K:'K' };
const SUIT = { H:'♥', D:'♦', C:'♣', S:'♠' };
const SUIT_RED = { H:1, D:1 };

function f(px, weight) { return (weight ? weight + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) {
  if (w <= 0 || h <= 0) return;
  r = Math.min(r, w/2, h/2);
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.arcTo(x+w, y, x+w, y+h, r);
  ctx.arcTo(x+w, y+h, x, y+h, r);
  ctx.arcTo(x, y+h, x, y, r);
  ctx.arcTo(x, y, x+w, y, r);
  ctx.closePath();
}
function glowText(ctx, text, x, y, font, color, blur, align, baseline) {
  text = String(text).replace(/\*\*/g, ''); // 캔버스 마크다운 미지원 → ** 제거
  ctx.save();
  ctx.font = font; ctx.fillStyle = color;
  ctx.textAlign = align || 'left'; ctx.textBaseline = baseline || 'alphabetic';
  if (blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
  ctx.fillText(text, x, y);
  ctx.restore();
}

// 벡터 라이트닝 볼트 (중심 cx,cy · 높이 h · 색)
function bolt(ctx, cx, cy, h, color, glow) {
  const u = h / 100;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(6*u, -50*u);
  ctx.lineTo(-14*u, 8*u);
  ctx.lineTo(-2*u, 8*u);
  ctx.lineTo(-10*u, 50*u);
  ctx.lineTo(16*u, -10*u);
  ctx.lineTo(2*u, -10*u);
  ctx.lineTo(12*u, -50*u);
  ctx.closePath();
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function calcScore(cards) {
  let t = 0;
  for (const c of cards || []) {
    if (!c) continue;
    const r = c.slice(0, -1);
    if (r === 'A') t += 1;
    else if (r === 'T' || r === 'J' || r === 'Q' || r === 'K') t += 0;
    else t += parseInt(r, 10) || 0;
  }
  return t % 10;
}

// ── 배경 ──
function drawBackground(ctx, bgId) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#120a24');
  g.addColorStop(0.5, '#0a0f1e');
  g.addColorStop(1, '#050607');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  if (bgId) OG.drawUserBg(ctx, W, H, bgId); // 커스텀 배경 유저
  // 상단 보라 글로우
  const rg = ctx.createRadialGradient(W/2, 40, 20, W/2, 40, W*0.7);
  rg.addColorStop(0, 'rgba(47,191,132,0.22)');
  rg.addColorStop(1, 'rgba(47,191,132,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, W, 300);
  // 은은한 배경 볼트들
  ctx.globalAlpha = 0.05;
  bolt(ctx, 150, 300, 320, C.purple, 0);
  bolt(ctx, 790, 260, 300, C.cyan, 0);
  ctx.globalAlpha = 1;
}

// ── 헤더 ──
function drawHeader(ctx, phase, winner) {
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#121114');
  g.addColorStop(0.5, '#17151A');
  g.addColorStop(1, '#121114');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, HEADER_H);
  // 하단 골드 라인
  const lg = ctx.createLinearGradient(0, 0, W, 0);
  lg.addColorStop(0, 'rgba(216,199,155,0)');
  lg.addColorStop(0.5, C.gold);
  lg.addColorStop(1, 'rgba(216,199,155,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(0, HEADER_H-3, W, 3);

  bolt(ctx, PAD+18, HEADER_H/2+2, 48, C.gold, 14);
  glowText(ctx, 'N F L   E X C L U S I V E', PAD+40, HEADER_H/2-20, f(11, 'bold'), C.cyan, 6, 'left', 'middle');
  glowText(ctx, 'XXXtreme', PAD+40, HEADER_H/2-2, f(20, 'bold'), C.gold, 12, 'left', 'middle');
  glowText(ctx, 'LIGHTNING BACCARAT', PAD+40, HEADER_H/2+18, f(18, 'bold'), C.white, 6, 'left', 'middle');

  const badge = {
    betting:'BETTING OPEN', closed:'BETTING CLOSED', lightning:'LIGHTNING',
    reveal:'DEALING', idle:'READY',
    result: winner==='player'?'PLAYER WIN':winner==='banker'?'BANKER WIN':winner==='tie'?'TIE':'RESULT',
  }[phase] || 'READY';
  const bcol = {
    betting:C.tie, closed:C.banker, lightning:C.gold, reveal:C.cyan, idle:C.dim,
    result: winner==='player'?C.player:winner==='banker'?C.banker:C.tie,
  }[phase] || C.dim;
  ctx.font = f(15, 'bold');
  const bw = ctx.measureText(badge).width + 28;
  ctx.save();
  ctx.shadowColor = bcol; ctx.shadowBlur = 12;
  ctx.strokeStyle = bcol; ctx.lineWidth = 1.5;
  rr(ctx, W-PAD-bw, HEADER_H/2-16, bw, 32, 16); ctx.stroke();
  ctx.restore();
  glowText(ctx, badge, W-PAD-bw/2, HEADER_H/2, f(15, 'bold'), bcol, 0, 'center', 'middle');
}

// ── 플레잉 카드 ──
function drawCard(ctx, code, x, y, w, h, hidden, lightMult) {
  ctx.save();
  if (lightMult) { ctx.shadowColor = C.gold; ctx.shadowBlur = 22; }
  const g = ctx.createLinearGradient(x, y, x, y+h);
  if (hidden) { g.addColorStop(0, '#243b6b'); g.addColorStop(1, '#16233f'); }
  else if (lightMult) { g.addColorStop(0, '#fffdf2'); g.addColorStop(1, '#fde9b0'); }
  else { g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#dfe6ee'); }
  ctx.fillStyle = g;
  rr(ctx, x, y, w, h, 10); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = hidden ? '#3a5a8f' : (lightMult ? C.gold : 'rgba(0,0,0,0.15)');
  ctx.lineWidth = lightMult ? 3 : 1.5;
  rr(ctx, x, y, w, h, 10); ctx.stroke();

  if (hidden) {
    ctx.save(); ctx.translate(0,0);
    bolt(ctx, x+w/2, y+h/2, h*0.5, 'rgba(120,160,220,0.5)', 0);
    ctx.restore();
    return;
  }
  if (!code || code.length < 2) return;
  const suit = code.slice(-1);
  const rankStr = RANK[code.slice(0,-1)] || code.slice(0,-1);
  const suitStr = SUIT[suit] || suit;
  const col = SUIT_RED[suit] ? '#dc2626' : '#0C0E12';
  // 코너 랭크
  ctx.fillStyle = col;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.font = f(Math.floor(h*0.19), 'bold');
  ctx.fillText(rankStr, x+7, y+6);
  ctx.font = f(Math.floor(h*0.15));
  ctx.fillText(suitStr, x+8, y+6+Math.floor(h*0.2));
  // 중앙 수트
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = f(Math.floor(h*0.42));
  ctx.fillText(suitStr, x+w/2, y+h*0.55);
  // 라이트닝 배수 뱃지
  if (lightMult) {
    const bw = Math.max(34, w*0.62), bh = 22, bx = x+w/2-bw/2, by = y+h-bh+2;
    ctx.save();
    ctx.shadowColor = C.gold; ctx.shadowBlur = 10;
    ctx.fillStyle = C.gold; rr(ctx, bx, by, bw, bh, 7); ctx.fill();
    ctx.restore();
    glowText(ctx, 'x'+lightMult, x+w/2, by+bh/2, f(14, 'bold'), '#120F0A', 0, 'center', 'middle');
    bolt(ctx, bx+9, by+bh/2, 15, '#120F0A', 0);
  }
}

// ── 라이트닝 카드 (골드 테마) ──
function drawLightCard(ctx, code, mult, x, y, w, h) {
  ctx.save();
  ctx.shadowColor = C.gold; ctx.shadowBlur = 18;
  const g = ctx.createLinearGradient(x, y, x, y+h);
  g.addColorStop(0, '#3a2a08'); g.addColorStop(1, '#1c1403');
  ctx.fillStyle = g;
  rr(ctx, x, y, w, h, 10); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = C.gold; ctx.lineWidth = 2.5;
  rr(ctx, x, y, w, h, 10); ctx.stroke();
  if (code && code.length >= 2) {
    const suit = code.slice(-1);
    const rankStr = RANK[code.slice(0,-1)] || code.slice(0,-1);
    const suitStr = SUIT[suit] || suit;
    ctx.fillStyle = SUIT_RED[suit] ? '#fca5a5' : '#f1f5f9';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = f(Math.floor(h*0.3), 'bold');
    ctx.fillText(rankStr, x+w/2, y+h*0.3);
    ctx.font = f(Math.floor(h*0.26));
    ctx.fillText(suitStr, x+w/2, y+h*0.55);
  }
  // 배수 뱃지
  const by = y+h*0.83;
  glowText(ctx, 'x'+mult, x+w/2+6, by, f(Math.floor(h*0.2), 'bold'), C.gold, 8, 'center', 'middle');
  bolt(ctx, x+w/2-14, by, h*0.2, C.gold, 6);
}

function drawLightStrip(ctx, lightning, x, y, maxW, cardH) {
  const n = lightning.length; if (!n) return;
  const gap = 10;
  const cardW = Math.min(Math.floor(cardH*0.68), Math.floor((maxW - gap*(n-1)) / n));
  const totalW = n*cardW + (n-1)*gap;
  const sx = x + (maxW - totalW)/2;
  for (let i=0; i<n; i++) drawLightCard(ctx, lightning[i].card, lightning[i].mult, sx+i*(cardW+gap), y, cardW, cardH);
}

// ── 로드맵 (bead plate) ──
function drawRoad(ctx, beadPlate) {
  const entries = (beadPlate||[]).map(e => typeof e==='string'?e:(e.winner||e));
  const x = PAD, y = ROAD_Y, w = W-PAD*2, h = ROAD_H;
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  rr(ctx, x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(216,199,155,0.25)'; ctx.lineWidth = 1;
  rr(ctx, x, y, w, h, 10); ctx.stroke();

  glowText(ctx, 'ROAD MAP', x+14, y+16, f(12, 'bold'), C.dim, 0, 'left', 'middle');
  const pC = entries.filter(e=>e==='player').length;
  const bC = entries.filter(e=>e==='banker').length;
  const tC = entries.filter(e=>e==='tie').length;
  glowText(ctx, 'P '+pC, x+w-150, y+16, f(13,'bold'), C.player, 0, 'left', 'middle');
  glowText(ctx, 'B '+bC, x+w-95,  y+16, f(13,'bold'), C.banker, 0, 'left', 'middle');
  glowText(ctx, 'T '+tC, x+w-45,  y+16, f(13,'bold'), C.tie, 0, 'left', 'middle');

  const ROWS = 4, cell = Math.min(Math.floor((h-30)/ROWS), 18);
  const gx = x+14, gy = y+28;
  const cols = Math.floor((w-28)/cell);
  for (let i=0; i<entries.length && i<ROWS*cols; i++) {
    const col = Math.floor(i/ROWS), row = i%ROWS;
    const cx = gx+col*cell+cell/2, cy = gy+row*cell+cell/2;
    const e = entries[i];
    const color = e==='player'?C.player : e==='banker'?C.banker : e==='tie'?C.tie : '#444';
    ctx.beginPath(); ctx.arc(cx, cy, cell/2-2, 0, Math.PI*2);
    ctx.fillStyle = color; ctx.fill();
  }
}

// ── 베팅 존 패널 ──
function drawBetZone(ctx, x, y, w, h, label, odds, color, amount, maxAmount, highlight) {
  ctx.save();
  if (highlight) { ctx.shadowColor = color; ctx.shadowBlur = 20; }
  const g = ctx.createLinearGradient(x, y, x, y+h);
  g.addColorStop(0, 'rgba(255,255,255,0.06)');
  g.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = g;
  rr(ctx, x, y, w, h, 14); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = color; ctx.lineWidth = highlight ? 3 : 2;
  rr(ctx, x, y, w, h, 14); ctx.stroke();

  glowText(ctx, label, x+w/2, y+26, f(22, 'bold'), color, highlight?14:8, 'center', 'middle');
  glowText(ctx, odds, x+w/2, y+50, f(14, 'bold'), C.gold, 0, 'center', 'middle');
  // 금액 바
  const barY = y+h-34, barX = x+16, barW = w-32, barH = 8;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  rr(ctx, barX, barY, barW, barH, 4); ctx.fill();
  const ratio = maxAmount>0 ? Math.min(1, amount/maxAmount) : 0;
  if (ratio>0) { ctx.fillStyle = color; rr(ctx, barX, barY, barW*ratio, barH, 4); ctx.fill(); }
  glowText(ctx, amount.toLocaleString()+' P', x+w/2, y+h-14, f(15, 'bold'), C.white, 0, 'center', 'middle');
}

// ── 점수 배지 ──
function scoreBadge(ctx, cx, cy, score, color) {
  ctx.save();
  ctx.shadowColor = color; ctx.shadowBlur = 12;
  ctx.beginPath(); ctx.arc(cx, cy, 26, 0, Math.PI*2);
  ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill();
  ctx.restore();
  ctx.strokeStyle = color; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(cx, cy, 26, 0, Math.PI*2); ctx.stroke();
  glowText(ctx, String(score), cx, cy, f(28, 'bold'), color, 0, 'center', 'middle');
}

// ── 타이머 바 ──
function drawTimer(ctx, x, y, w, h, remain, total) {
  const ratio = Math.max(0, Math.min(1, remain/total));
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  rr(ctx, x, y, w, h, h/2); ctx.fill();
  const col = ratio>0.5?C.tie : ratio>0.25?C.gold : C.banker;
  if (ratio>0) {
    ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = 12;
    ctx.fillStyle = col; rr(ctx, x, y, Math.max(h, w*ratio), h, h/2); ctx.fill();
    ctx.restore();
  }
  const sec = Math.max(0, Math.ceil(remain/1000));
  glowText(ctx, sec+'s', x+w/2, y+h/2, f(16,'bold'), '#0b0b0b', 0, 'center', 'middle');
}

// ============================================================
function drawBaccaratCanvas(opts) {
  const phase = opts.phase || 'idle';
  const beadPlate = opts.beadPlate || [];
  const timerRemain = opts.timerRemain != null ? opts.timerRemain : 0;
  const timerTotal = opts.timerTotal != null ? opts.timerTotal : 30000;
  const totals = opts.totals || { player:0, banker:0, tie:0, player_pair:0, banker_pair:0 };
  const grandTotal = opts.grandTotal || 0;
  const playerCards = opts.playerCards || [];
  const bankerCards = opts.bankerCards || [];
  const playerScore = opts.playerScore != null ? opts.playerScore : 0;
  const bankerScore = opts.bankerScore != null ? opts.bankerScore : 0;
  const winner = opts.winner || null;
  const playerPair = opts.playerPair || false;
  const bankerPair = opts.bankerPair || false;
  const winnerList = opts.winnerList || '';
  const customTitle = opts.title || null;
  const lightning = opts.lightning || null;
  const lightningFee = opts.lightningFee || false;
  const mults = opts.mults || null;
  const lightMap = {};
  if (lightning) for (const l of lightning) lightMap[l.card] = l.mult;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  drawBackground(ctx, opts.bgId);
  drawHeader(ctx, phase, winner);
  drawRoad(ctx, beadPlate);

  const cy0 = HEADER_H + 16;

  if (phase === 'betting' || phase === 'closed' || phase === 'idle') {
    if (phase === 'closed') {
      bolt(ctx, W/2-130, cy0+150, 60, C.banker, 12);
      glowText(ctx, 'BETTING CLOSED', W/2, cy0+150, f(30,'bold'), C.banker, 16, 'center', 'middle');
      glowText(ctx, '카드를 딜링합니다...', W/2, cy0+192, f(16), C.dim, 0, 'center', 'middle');
    } else {
      // 타이머 + 팟
      if (phase === 'betting') {
        glowText(ctx, 'BETTING TIME', PAD, cy0+6, f(13,'bold'), C.dim, 0, 'left', 'top');
        drawTimer(ctx, PAD, cy0+26, W-PAD*2, 26, timerRemain, timerTotal);
      }
      const potY = phase==='betting' ? cy0+70 : cy0+10;
      glowText(ctx, 'TOTAL POT', PAD, potY, f(13,'bold'), C.dim, 0, 'left', 'top');
      glowText(ctx, grandTotal.toLocaleString()+' P', PAD, potY+20, f(40,'bold'), C.gold, 16, 'left', 'top');

      // 3 베팅 존
      const zy = potY+78, zh = 128, gap = 16;
      const zw = (W-PAD*2-gap*2)/3;
      const maxBet = Math.max(totals.player||0, totals.banker||0, totals.tie||0, 1);
      drawBetZone(ctx, PAD,            zy, zw, zh, 'PLAYER', 'WIN x2.00  ·  1:1',    C.player, totals.player||0, maxBet, true);
      drawBetZone(ctx, PAD+zw+gap,     zy, zw, zh, 'BANKER', 'WIN x1.97  ·  1:0.97', C.banker, totals.banker||0, maxBet, true);
      drawBetZone(ctx, PAD+(zw+gap)*2, zy, zw, zh, 'TIE',    'WIN x3.85  ·  1:2.85', C.tie,    totals.tie||0,    maxBet, true);

      // 페어 + 수수료 안내
      const py = zy+zh+14;
      const pairMax = Math.max(totals.player_pair||0, totals.banker_pair||0, 1);
      const pw = (W-PAD*2-gap)/2;
      drawBetZonePair(ctx, PAD, py, pw, 30, 'P PAIR  11:1', '#5FD3A0', totals.player_pair||0, pairMax);
      drawBetZonePair(ctx, PAD+pw+gap, py, pw, 30, 'B PAIR  11:1', '#f472b6', totals.banker_pair||0, pairMax);
      if (lightningFee && phase !== 'closed') {
        bolt(ctx, PAD+8, py+52, 20, C.gold, 6);
        glowText(ctx, '메인베팅(P/B/T) 50% 라이트닝 수수료  ·  이긴 손패가 라이트닝 카드면 배수 폭발!', PAD+22, py+52, f(13,'bold'), C.gold, 0, 'left', 'middle');
      }
    }

  } else if (phase === 'lightning') {
    bolt(ctx, W/2-160, cy0+24, 54, C.gold, 18);
    glowText(ctx, 'LIGHTNING CARDS', W/2, cy0+24, f(30,'bold'), C.gold, 20, 'center', 'middle');
    bolt(ctx, W/2+160, cy0+24, 54, C.gold, 18);
    const n = lightning ? lightning.length : 0;
    glowText(ctx, '이번 라운드 '+n+'장!  이긴 손패에 있으면 배수가 곱해집니다 (여러 장이면 배수끼리 곱!)', W/2, cy0+62, f(15), C.white, 0, 'center', 'middle');
    if (lightning && lightning.length) drawLightStrip(ctx, lightning, PAD, cy0+92, W-PAD*2, 168);

  } else if (phase === 'reveal' || phase === 'result') {
    // 상단 컴팩트 라이트닝 스트립
    let topY = cy0;
    if (lightning && lightning.length) {
      glowText(ctx, 'LIGHTNING', PAD, topY+2, f(12,'bold'), C.gold, 6, 'left', 'top');
      drawLightStripSmall(ctx, lightning, PAD+96, topY-2, W-PAD*2-96, 30);
      topY += 44;
    }

    const cardW = 82, cardH = 118, cardGap = 10;
    const half = W/2;
    const pCX = W*0.27, bCX = W*0.73;
    const pWin = phase==='result' && winner==='player';
    const bWin = phase==='result' && winner==='banker';
    const pCol = (phase==='result' && !pWin && winner!=='tie') ? 'rgba(59,130,246,0.45)' : C.player;
    const bCol = (phase==='result' && !bWin && winner!=='tie') ? 'rgba(239,68,68,0.45)' : C.banker;

    glowText(ctx, 'PLAYER'+(playerPair?'  ·  PAIR':''), pCX, topY+8, f(19,'bold'), pCol, pWin?14:6, 'center', 'middle');
    glowText(ctx, 'BANKER'+(bankerPair?'  ·  PAIR':''), bCX, topY+8, f(19,'bold'), bCol, bWin?14:6, 'center', 'middle');
    // 중앙 VS
    glowText(ctx, 'VS', half, topY+8, f(16,'bold'), C.dim, 0, 'center', 'middle');

    const cardY = topY+28;
    const pSlots = Math.max(playerCards.length, 2);
    const bSlots = Math.max(bankerCards.length, 2);
    const pStart = pCX - (pSlots*cardW + (pSlots-1)*cardGap)/2;
    const bStart = bCX - (bSlots*cardW + (bSlots-1)*cardGap)/2;
    for (let i=0;i<pSlots;i++) drawCard(ctx, playerCards[i], pStart+i*(cardW+cardGap), cardY, cardW, cardH, i>=playerCards.length, i<playerCards.length?lightMap[playerCards[i]]:0);
    for (let j=0;j<bSlots;j++) drawCard(ctx, bankerCards[j], bStart+j*(cardW+cardGap), cardY, cardW, cardH, j>=bankerCards.length, j<bankerCards.length?lightMap[bankerCards[j]]:0);

    const dPS = phase==='reveal' ? calcScore(playerCards) : playerScore;
    const dBS = phase==='reveal' ? calcScore(bankerCards) : bankerScore;
    scoreBadge(ctx, pCX, cardY+cardH+30, dPS, C.player);
    scoreBadge(ctx, bCX, cardY+cardH+30, dBS, C.banker);

    if (phase === 'result') {
      const wy = cardY+cardH+72;
      const wCol = winner==='player'?C.player : winner==='banker'?C.banker : C.tie;
      const wTxt = winner==='player'?'PLAYER WIN' : winner==='banker'?'BANKER WIN' : 'TIE';
      glowText(ctx, wTxt, W/2, wy, f(34,'bold'), wCol, 24, 'center', 'middle');
      let ny = wy+34;
      const wm = mults ? (mults[winner]||1) : 1;
      if (wm > 1) {
        bolt(ctx, W/2 - (String('LIGHTNING x'+wm.toLocaleString()).length*7) , ny+2, 30, C.gold, 10);
        glowText(ctx, 'LIGHTNING x'+wm.toLocaleString()+'!', W/2, ny+2, f(24,'bold'), C.gold, 18, 'center', 'middle');
        ny += 30;
      }
      if (winnerList && winnerList !== 'None') {
        const trunc = winnerList.length>92 ? winnerList.slice(0,89)+'…' : winnerList;
        glowText(ctx, trunc, W/2, ny+2, f(13), C.dim, 0, 'center', 'middle');
      }
    }
  }

  return canvas.toBuffer('image/png');
}

// 작은 페어 바
function drawBetZonePair(ctx, x, y, w, h, label, color, amount, maxAmount) {
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  rr(ctx, x, y, w, h, 8); ctx.fill();
  const ratio = maxAmount>0?Math.min(1, amount/maxAmount):0;
  if (ratio>0) { ctx.fillStyle = color+'55'; rr(ctx, x, y, w*ratio, h, 8); ctx.fill(); }
  ctx.strokeStyle = color+'88'; ctx.lineWidth = 1;
  rr(ctx, x, y, w, h, 8); ctx.stroke();
  glowText(ctx, label, x+12, y+h/2, f(14,'bold'), color, 0, 'left', 'middle');
  glowText(ctx, amount.toLocaleString()+' P', x+w-12, y+h/2, f(14,'bold'), C.white, 0, 'right', 'middle');
}

// 작은 라이트닝 스트립 (reveal/result 상단)
function drawLightStripSmall(ctx, lightning, x, y, maxW, h) {
  const n = lightning.length; if (!n) return;
  const gap = 6;
  const cw = Math.min(46, Math.floor((maxW - gap*(n-1))/n));
  let sx = x;
  for (let i=0;i<n;i++) {
    const l = lightning[i];
    const suit = l.card.slice(-1);
    ctx.fillStyle = 'rgba(216,199,155,0.12)';
    rr(ctx, sx, y, cw, h, 6); ctx.fill();
    ctx.strokeStyle = C.gold; ctx.lineWidth = 1;
    rr(ctx, sx, y, cw, h, 6); ctx.stroke();
    const rankStr = (RANK[l.card.slice(0,-1)]||l.card.slice(0,-1)) + (SUIT[suit]||suit);
    ctx.fillStyle = SUIT_RED[suit]?'#fca5a5':'#e2e8f0';
    ctx.font = f(12,'bold'); ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.fillText(rankStr, sx+cw/2, y+h*0.34);
    glowText(ctx, 'x'+l.mult, sx+cw/2, y+h*0.72, f(12,'bold'), C.gold, 4, 'center', 'middle');
    sx += cw+gap;
  }
}

module.exports = { drawBaccaratCanvas };
