'use strict';

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const OG = require('./owner-bg'); // 봇 오너 전용 banner 배경

// 한글 폰트 등록
let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = [
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
    '/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc',
    'C:\\Windows\\Fonts\\malgunbd.ttf', 'C:\\Windows\\Fonts\\malgun.ttf',
  ];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'BjKR'); KR = 'BjKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

// ============================================================
//  ♠ NFL Exclusive Blackjack — 캔버스 (프리미엄 네온 재디자인)
//  opts: phase, playerHand, dealerHand, playerScore, dealerScore, bet, balance,
//        result, resultText, splitHand, splitScore, splitResult, splitResultText, activeHand
// ============================================================
const W = 900, H = 500, PAD = 24, HEADER_H = 68;
const C = {
  gold:'#D8C79B', purple:'#2FBF84', cyan:'#22d3ee', green:'#22c55e',
  red:'#ef4444', blue:'#3b82f6', white:'#f8fafc', dim:'rgba(248,250,252,0.5)',
};
const SUIT = { H:'♥', D:'♦', C:'♣', S:'♠' };
const SUIT_RED = { H:1, D:1 };

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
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
function gtext(ctx, t, x, y, font, color, blur, align, base) {
  t = String(t).replace(/\*\*/g, ''); // 캔버스 마크다운 미지원 → ** 제거
  ctx.save();
  ctx.font = font; ctx.fillStyle = color;
  ctx.textAlign = align || 'left'; ctx.textBaseline = base || 'alphabetic';
  if (blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
  ctx.fillText(t, x, y); ctx.restore();
}
function bolt(ctx, cx, cy, h, color, glow) {
  const u = h/100;
  ctx.save(); ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(6*u,-50*u); ctx.lineTo(-14*u,8*u); ctx.lineTo(-2*u,8*u);
  ctx.lineTo(-10*u,50*u); ctx.lineTo(16*u,-10*u); ctx.lineTo(2*u,-10*u);
  ctx.lineTo(12*u,-50*u); ctx.closePath();
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color; ctx.fill(); ctx.restore();
}

function drawCard(ctx, code, x, y, w, h, hidden) {
  const g = ctx.createLinearGradient(x, y, x, y+h);
  if (hidden) { g.addColorStop(0, '#24365f'); g.addColorStop(1, '#152036'); }
  else { g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#dde4ee'); }
  ctx.fillStyle = g; rr(ctx, x, y, w, h, 8); ctx.fill();
  ctx.strokeStyle = hidden ? '#3a5a8f' : 'rgba(0,0,0,0.14)'; ctx.lineWidth = 1.5;
  rr(ctx, x, y, w, h, 8); ctx.stroke();
  if (hidden) { bolt(ctx, x+w/2, y+h/2, h*0.5, 'rgba(120,160,220,0.55)', 0); return; }
  if (!code || code.length < 2) return;
  const suit = code.slice(-1);
  const rank = code.slice(0, -1) === 'T' ? '10' : code.slice(0, -1);
  const col = SUIT_RED[suit] ? '#dc2626' : '#0C0E12';
  const suitStr = SUIT[suit] || suit;
  ctx.fillStyle = col;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.font = f(Math.floor(h*(rank.length>1?0.2:0.24)), 'bold');
  ctx.fillText(rank, x+6, y+5);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = f(Math.floor(h*0.4));
  ctx.fillText(suitStr, x+w/2, y+h*0.56);
}

function scoreBadge(ctx, cx, cy, txt, color, big) {
  const r = big ? 24 : 21;
  ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = 12;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2);
  ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill(); ctx.restore();
  ctx.strokeStyle = color; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2); ctx.stroke();
  gtext(ctx, String(txt), cx, cy, f(big?22:18, 'bold'), color, 0, 'center', 'middle');
}

// 손패 섹션
function handSection(ctx, o) {
  const { label, hand, score, x, y, w, h, hideSecond, isDealer, phase, result, isActive, isWaiting } = o;
  // 배경 틴트
  let bg = 'rgba(255,255,255,0.03)';
  const ended = phase === 'result' || phase === 'bust';
  if (isWaiting) bg = 'rgba(255,255,255,0.015)';
  else if (ended) {
    const good = result === 'win' || result === 'blackjack';
    if (isDealer) bg = result === 'bust' ? 'rgba(34,197,94,0.08)' : 'rgba(239,68,68,0.07)';
    else bg = good ? 'rgba(34,197,94,0.10)' : result === 'push' ? 'rgba(148,163,184,0.10)' : 'rgba(239,68,68,0.10)';
  }
  ctx.fillStyle = bg; rr(ctx, x, y, w, h, 12); ctx.fill();
  // 테두리
  ctx.save();
  const bcol = isActive ? C.gold : isWaiting ? 'rgba(255,255,255,0.07)' : isDealer ? 'rgba(239,68,68,0.3)' : 'rgba(59,130,246,0.3)';
  if (isActive) { ctx.shadowColor = C.gold; ctx.shadowBlur = 14; }
  ctx.strokeStyle = bcol; ctx.lineWidth = isActive ? 2.5 : 1.2;
  rr(ctx, x, y, w, h, 12); ctx.stroke(); ctx.restore();
  // 라벨
  const lcol = isWaiting ? C.dim : isDealer ? C.red : isActive ? C.gold : C.blue;
  gtext(ctx, label, x+14, y+18, f(15, 'bold'), lcol, isActive?6:0, 'left', 'middle');
  if (isActive) gtext(ctx, 'ACTIVE', x+w-14, y+18, f(12, 'bold'), C.gold, 6, 'right', 'middle');
  // 카드
  let cardW = 62, cardH = 88, gap = 7;
  const maxFit = Math.max(1, Math.floor((w-24)/(cardW+gap)));
  if (hand.length > maxFit) { cardW = Math.max(38, Math.floor((w-24-gap)/hand.length)-gap); cardH = Math.floor(cardW*1.42); }
  const totalW = hand.length*cardW + (hand.length-1)*gap;
  const sx = x + (w-totalW)/2, cy = y+34;
  for (let i=0;i<hand.length;i++) {
    const hid = hideSecond && i===1;
    drawCard(ctx, hand[i], sx+i*(cardW+gap), cy, cardW, cardH, hid);
    if (isWaiting) { ctx.fillStyle = 'rgba(0,0,0,0.42)'; rr(ctx, sx+i*(cardW+gap), cy, cardW, cardH, 8); ctx.fill(); }
  }
  // 점수 배지 (우하단)
  const badgeCx = x+w-30, badgeCy = y+h-28;
  if (hideSecond) scoreBadge(ctx, badgeCx, badgeCy, '?', C.dim, false);
  else {
    const bust = (phase === 'bust' || score > 21);
    const scol = isWaiting ? C.dim : bust ? C.red : isDealer ? C.red : C.blue;
    scoreBadge(ctx, badgeCx, badgeCy, score, scol, false);
    if (bust && !isDealer) gtext(ctx, 'BUST', badgeCx-52, badgeCy, f(15,'bold'), C.red, 8, 'center', 'middle');
  }
}

function drawBlackjackCanvas(opts) {
  const phase = opts.phase || 'playing';
  const playerHand = opts.playerHand || [];
  const dealerHand = opts.dealerHand || [];
  const playerScore = opts.playerScore != null ? opts.playerScore : 0;
  const dealerScore = opts.dealerScore != null ? opts.dealerScore : 0;
  const bet = opts.bet || 0;
  const balance = opts.balance != null ? opts.balance : 0;
  const result = opts.result || null;
  const resultText = opts.resultText || '';
  const splitHand = opts.splitHand || null;
  const splitScore = opts.splitScore != null ? opts.splitScore : 0;
  const splitResult = opts.splitResult || null;
  const splitResultText = opts.splitResultText || '';
  const activeHand = opts.activeHand != null ? opts.activeHand : -1;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // 배경
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0f1f14'); bg.addColorStop(0.5, '#0A0B0D'); bg.addColorStop(1, '#050607');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  if (opts.bgId) OG.drawUserBg(ctx, W, H, opts.bgId); // 커스텀 배경 유저
  const rg = ctx.createRadialGradient(W/2, 30, 20, W/2, 30, W*0.7);
  rg.addColorStop(0, 'rgba(34,197,94,0.14)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W, 260);

  // 헤더
  const hg = ctx.createLinearGradient(0, 0, W, 0);
  hg.addColorStop(0, '#0D1A14'); hg.addColorStop(0.5, '#14301f'); hg.addColorStop(1, '#0D1A14');
  ctx.fillStyle = hg; ctx.fillRect(0, 0, W, HEADER_H);
  const lg = ctx.createLinearGradient(0, 0, W, 0);
  lg.addColorStop(0, 'rgba(216,199,155,0)'); lg.addColorStop(0.5, C.gold); lg.addColorStop(1, 'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(0, HEADER_H-3, W, 3);
  bolt(ctx, PAD+16, HEADER_H/2+2, 44, C.gold, 12);
  gtext(ctx, 'N F L   E X C L U S I V E', PAD+38, HEADER_H/2-16, f(11, 'bold'), C.cyan, 6, 'left', 'middle');
  gtext(ctx, 'BLACKJACK' + (splitHand ? '  ·  SPLIT' : ''), PAD+38, HEADER_H/2+8, f(22, 'bold'), C.gold, 12, 'left', 'middle');

  const isWin = result === 'win' || result === 'blackjack';
  const badge = phase === 'playing' ? (splitHand ? 'SPLIT' : 'PLAYING')
              : phase === 'bust' ? 'BUST' : isWin ? 'WIN' : result === 'push' ? 'PUSH' : 'RESULT';
  const bcol = phase === 'playing' ? (splitHand ? C.purple : C.green)
             : isWin ? C.green : result === 'push' ? '#94a3b8' : C.red;
  ctx.font = f(15, 'bold');
  const bw = ctx.measureText(badge).width + 28;
  ctx.save(); ctx.shadowColor = bcol; ctx.shadowBlur = 12;
  ctx.strokeStyle = bcol; ctx.lineWidth = 1.5; rr(ctx, W-PAD-bw, HEADER_H/2-16, bw, 32, 16); ctx.stroke(); ctx.restore();
  gtext(ctx, badge, W-PAD-bw/2, HEADER_H/2, f(15, 'bold'), bcol, 0, 'center', 'middle');

  // 레이아웃
  const secW = W-PAD*2, secH = 150;
  const dealerY = HEADER_H+16;
  const playerY = dealerY+secH+14;
  const footerY = playerY+secH+18;

  // 딜러
  handSection(ctx, { label:'DEALER', hand:dealerHand, score:dealerScore, x:PAD, y:dealerY, w:secW, h:secH,
    hideSecond: phase==='playing', isDealer:true, phase, result, isActive:false, isWaiting:false });

  if (splitHand) {
    const gap = 12, pw = Math.floor((secW-gap)/2);
    const ended = phase==='result' || phase==='bust';
    handSection(ctx, { label:'HAND 1', hand:playerHand, score:playerScore, x:PAD, y:playerY, w:pw, h:secH,
      hideSecond:false, isDealer:false, phase: ended ? (playerScore>21?'bust':'result') : 'playing',
      result: ended ? result : null, isActive: activeHand===0, isWaiting:false });
    handSection(ctx, { label:'HAND 2', hand:splitHand, score:splitScore, x:PAD+pw+gap, y:playerY, w:pw, h:secH,
      hideSecond:false, isDealer:false, phase: ended ? (splitScore>21?'bust':'result') : 'playing',
      result: ended ? splitResult : null, isActive: activeHand===1, isWaiting: !ended && activeHand===0 });
  } else {
    handSection(ctx, { label:'PLAYER', hand:playerHand, score:playerScore, x:PAD, y:playerY, w:secW, h:secH,
      hideSecond:false, isDealer:false, phase, result, isActive:false, isWaiting:false });
  }

  // 푸터 패널
  ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, PAD, footerY, secW, 52, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(216,199,155,0.2)'; ctx.lineWidth = 1; rr(ctx, PAD, footerY, secW, 52, 12); ctx.stroke();
  const fcy = footerY+26;
  gtext(ctx, 'BET', PAD+18, fcy, f(12, 'bold'), C.dim, 0, 'left', 'middle');
  gtext(ctx, bet.toLocaleString()+' P', PAD+52, fcy, f(20, 'bold'), C.gold, 8, 'left', 'middle');
  if (splitHand) gtext(ctx, '×2 SPLIT', PAD+52+ctx.measureText(bet.toLocaleString()+' P').width+16, fcy, f(13,'bold'), C.purple, 4, 'left', 'middle');
  gtext(ctx, 'BAL', W/2-6, fcy, f(12, 'bold'), C.dim, 0, 'left', 'middle');
  gtext(ctx, balance.toLocaleString()+' P', W/2+30, fcy, f(20, 'bold'), C.white, 0, 'left', 'middle');

  // 결과 텍스트
  if (splitHand && (phase==='result' || phase==='bust')) {
    const r1 = (result==='win'||result==='blackjack')?C.green:result==='push'?'#94a3b8':C.red;
    const r2 = (splitResult==='win'||splitResult==='blackjack')?C.green:splitResult==='push'?'#94a3b8':C.red;
    gtext(ctx, 'H1 '+resultText, W-PAD-14, footerY+16, f(12,'bold'), r1, 0, 'right', 'middle');
    gtext(ctx, 'H2 '+splitResultText, W-PAD-14, footerY+36, f(12,'bold'), r2, 0, 'right', 'middle');
  } else if (resultText) {
    const rc = isWin ? C.green : result==='push' ? '#94a3b8' : C.red;
    gtext(ctx, resultText, W-PAD-14, fcy, f(20,'bold'), rc, 16, 'right', 'middle');
  }

  if (opts && opts.pink) { const _pg = canvas.getContext('2d'); _pg.fillStyle = 'rgba(244,114,182,0.13)'; _pg.fillRect(0, 0, canvas.width, canvas.height); }
  return canvas.toBuffer('image/png');
}

module.exports = { drawBlackjackCanvas, drawCard };
