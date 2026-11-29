'use strict';

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const OG = require('./owner-bg'); // 봇 오너 전용 banner 배경

let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc','/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc','C:\\Windows\\Fonts\\malgunbd.ttf','C:\\Windows\\Fonts\\malgun.ttf'];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'RpsKR'); KR = 'RpsKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

// ============================================================
//  ✊✌✋ NFL Exclusive 가위바위보 — 캔버스 (프리미엄 재디자인)
//  opts: phase(invite|playing|waiting|countdown|result), challengerName, opponentName,
//        bet, challengerChoice, opponentChoice, challengerReady, opponentReady,
//        winner(challenger|opponent|draw), countdown, timerRemain
// ============================================================
const W = 860, H = 400, PAD = 22, HEADER_H = 66;
const C = { gold:'#D8C79B', cyan:'#22d3ee', green:'#22c55e', red:'#ef4444', purple:'#2FBF84', white:'#f8fafc', dim:'rgba(248,250,252,0.5)' };
const CH_COL = { scissors:'#D8C79B', rock:'#94a3b8', paper:'#22c55e' };
const CH_KO  = { scissors:'가위', rock:'바위', paper:'보' };

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) { if (w<=0||h<=0) return; r=Math.min(r,w/2,h/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
function gtext(ctx,t,x,y,font,color,blur,align,base){t=String(t).replace(/\*\*/g,'');ctx.save();ctx.font=font;ctx.fillStyle=color;ctx.textAlign=align||'left';ctx.textBaseline=base||'alphabetic';if(blur){ctx.shadowColor=color;ctx.shadowBlur=blur;}ctx.fillText(t,x,y);ctx.restore();}
function bolt(ctx,cx,cy,h,color,glow){const u=h/100;ctx.save();ctx.translate(cx,cy);ctx.beginPath();ctx.moveTo(6*u,-50*u);ctx.lineTo(-14*u,8*u);ctx.lineTo(-2*u,8*u);ctx.lineTo(-10*u,50*u);ctx.lineTo(16*u,-10*u);ctx.lineTo(2*u,-10*u);ctx.lineTo(12*u,-50*u);ctx.closePath();if(glow){ctx.shadowColor=color;ctx.shadowBlur=glow;}ctx.fillStyle=color;ctx.fill();ctx.restore();}
function check(ctx, cx, cy, s, color) {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = s*0.22; ctx.lineCap='round'; ctx.shadowColor=color; ctx.shadowBlur=8;
  ctx.beginPath(); ctx.moveTo(cx-s*0.5, cy); ctx.lineTo(cx-s*0.1, cy+s*0.42); ctx.lineTo(cx+s*0.55, cy-s*0.45); ctx.stroke(); ctx.restore();
}

function playerPanel(ctx, x, y, w, h, o) {
  const win = o.phase==='result' && o.isWinner===true;
  const lose = o.phase==='result' && o.isWinner===false;
  const bg = win ? 'rgba(34,197,94,0.12)' : lose ? 'rgba(239,68,68,0.08)' : 'rgba(255,255,255,0.03)';
  ctx.fillStyle = bg; rr(ctx,x,y,w,h,14); ctx.fill();
  ctx.save();
  const bcol = win ? C.green : lose ? 'rgba(239,68,68,0.4)' : 'rgba(255,255,255,0.12)';
  if (win) { ctx.shadowColor = C.green; ctx.shadowBlur = 16; }
  ctx.strokeStyle = bcol; ctx.lineWidth = win?2.5:1.2; rr(ctx,x,y,w,h,14); ctx.stroke(); ctx.restore();

  const cx = x+w/2;
  const nm = (o.name||'?').length>16 ? o.name.slice(0,15)+'…' : (o.name||'?');
  gtext(ctx, nm, cx, y+24, f(17,'bold'), win?C.green:C.white, win?6:0, 'center','middle');

  const bR = 46, bCY = y+24+22+bR;
  const showChoice = (o.phase==='result') && o.choice;
  if (showChoice) {
    const cc = CH_COL[o.choice] || C.gold;
    ctx.beginPath(); ctx.arc(cx,bCY,bR,0,Math.PI*2); ctx.fillStyle='rgba(10,12,20,0.85)'; ctx.fill();
    ctx.save(); ctx.shadowColor=cc; ctx.shadowBlur=16; ctx.strokeStyle=cc; ctx.lineWidth=3;
    ctx.beginPath(); ctx.arc(cx,bCY,bR,0,Math.PI*2); ctx.stroke(); ctx.restore();
    gtext(ctx, CH_KO[o.choice]||o.choice, cx, bCY, f(28,'bold'), cc, 8, 'center','middle');
  } else if (o.isReady) {
    ctx.beginPath(); ctx.arc(cx,bCY,bR,0,Math.PI*2); ctx.fillStyle='rgba(34,197,94,0.16)'; ctx.fill();
    ctx.strokeStyle=C.green; ctx.lineWidth=2.5; ctx.beginPath(); ctx.arc(cx,bCY,bR,0,Math.PI*2); ctx.stroke();
    check(ctx, cx, bCY, 40, C.green);
  } else {
    ctx.beginPath(); ctx.arc(cx,bCY,bR,0,Math.PI*2); ctx.fillStyle='rgba(255,255,255,0.05)'; ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,0.15)'; ctx.lineWidth=1.5; ctx.beginPath(); ctx.arc(cx,bCY,bR,0,Math.PI*2); ctx.stroke();
    gtext(ctx, '?', cx, bCY, f(44,'bold'), C.dim, 0, 'center','middle');
  }

  const sy = bCY+bR+18;
  let st, sc;
  if (o.phase==='result') {
    if (o.isWinner===true) { st = '+'+(o.bet||0).toLocaleString()+'P 승리!'; sc = C.green; }
    else if (o.isWinner===false) { st = '-'+(o.bet||0).toLocaleString()+'P 패배'; sc = C.red; }
    else { st = '무승부 · 환불'; sc = '#94a3b8'; }
  } else if (o.isReady) { st = '준비 완료!'; sc = C.green; }
  else { st = '선택 대기중...'; sc = C.dim; }
  gtext(ctx, st, cx, sy, f(15,'bold'), sc, 0, 'center','middle');
}

function drawRpsCanvas(opts) {
  const phase = opts.phase || 'invite';
  const bet = opts.bet || 0;
  const winner = opts.winner || null;
  const countdown = (opts.countdown != null) ? opts.countdown : null;
  const timerRemain = (opts.timerRemain != null) ? opts.timerRemain : null;

  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  // 배경
  const bg = ctx.createLinearGradient(0,0,0,H);
  bg.addColorStop(0,'#0F0E12'); bg.addColorStop(0.5,'#0a1020'); bg.addColorStop(1,'#050607');
  ctx.fillStyle = bg; ctx.fillRect(0,0,W,H);
  if (opts.bgId) OG.drawUserBg(ctx, W, H, opts.bgId); // 커스텀 배경 유저
  const rg = ctx.createRadialGradient(W/2,30,20,W/2,30,W*0.7);
  rg.addColorStop(0,'rgba(47,191,132,0.18)'); rg.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle = rg; ctx.fillRect(0,0,W,240);

  // 헤더
  const hg = ctx.createLinearGradient(0,0,W,0);
  hg.addColorStop(0,'#121114'); hg.addColorStop(0.5,'#17151A'); hg.addColorStop(1,'#121114');
  ctx.fillStyle = hg; ctx.fillRect(0,0,W,HEADER_H);
  const lg = ctx.createLinearGradient(0,0,W,0);
  lg.addColorStop(0,'rgba(216,199,155,0)'); lg.addColorStop(0.5,C.gold); lg.addColorStop(1,'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(0,HEADER_H-3,W,3);
  bolt(ctx, PAD+14, HEADER_H/2+2, 42, C.gold, 12);
  gtext(ctx,'N F L   E X C L U S I V E', PAD+34, HEADER_H/2-14, f(10,'bold'), C.cyan, 6, 'left','middle');
  gtext(ctx,'가위바위보', PAD+34, HEADER_H/2+9, f(21,'bold'), C.gold, 12, 'left','middle');
  const sub = { invite:'CHALLENGE', playing:'CHOOSE', waiting:'SELECTING', countdown:'REVEAL', result:'RESULT' }[phase] || 'RPS';
  const scol = phase==='result'?C.gold:phase==='countdown'||phase==='waiting'?C.gold:C.green;
  ctx.font = f(14,'bold'); const bw = ctx.measureText(sub).width+26;
  ctx.save(); ctx.shadowColor=scol; ctx.shadowBlur=12; ctx.strokeStyle=scol; ctx.lineWidth=1.5; rr(ctx,W-PAD-bw,HEADER_H/2-15,bw,30,15); ctx.stroke(); ctx.restore();
  gtext(ctx, sub, W-PAD-bw/2, HEADER_H/2, f(14,'bold'), scol, 0, 'center','middle');

  // 패널
  const contentY = HEADER_H + PAD;
  const panelH = H - contentY - 56;
  const panelW = Math.floor((W - PAD*3 - 76)/2);
  const leftX = PAD, rightX = W - PAD - panelW;
  const centerX = leftX + panelW, centerW = W - panelW*2 - PAD*2;
  const centerMY = contentY + panelH/2;

  const cWin = phase==='result' ? (winner==='challenger'?true:winner==='draw'?null:false) : undefined;
  const oWin = phase==='result' ? (winner==='opponent'?true:winner==='draw'?null:false) : undefined;
  playerPanel(ctx, leftX, contentY, panelW, panelH, { name:opts.challengerName||'Challenger', choice:opts.challengerChoice, isReady:opts.challengerReady, phase, isWinner:cWin, bet });
  playerPanel(ctx, rightX, contentY, panelW, panelH, { name:opts.opponentName||'Opponent', choice:opts.opponentChoice, isReady:opts.opponentReady, phase, isWinner:oWin, bet });

  // 중앙 VS / 카운트다운
  if (countdown !== null) {
    gtext(ctx, String(countdown), centerX+centerW/2, centerMY, f(56,'bold'), C.gold, 24, 'center','middle');
  } else {
    ctx.save(); ctx.globalAlpha=0.9;
    gtext(ctx, 'VS', centerX+centerW/2, centerMY, f(30,'bold'), C.dim, 0, 'center','middle');
    ctx.restore();
  }

  // 푸터
  const footerY = H - 42;
  ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, PAD, footerY, W-PAD*2, 34, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(216,199,155,0.18)'; ctx.lineWidth=1; rr(ctx, PAD, footerY, W-PAD*2, 34, 10); ctx.stroke();
  const fcy = footerY+17;
  gtext(ctx,'베팅', PAD+16, fcy, f(12,'bold'), C.dim, 0, 'left','middle');
  gtext(ctx, bet.toLocaleString()+'P', PAD+50, fcy, f(17,'bold'), C.gold, 6, 'left','middle');

  if (phase==='invite' && timerRemain !== null) {
    const tc = timerRemain<=10?C.red:timerRemain<=30?C.gold:C.dim;
    gtext(ctx, timerRemain+'s', W/2, fcy, f(15,'bold'), tc, 0, 'center','middle');
  } else if (phase==='result') {
    const wn = winner==='challenger'?(opts.challengerName||'Challenger'):winner==='opponent'?(opts.opponentName||'Opponent'):null;
    const txt = winner==='draw' ? '무승부 — 베팅 환불' : `${wn} 승리 · +${bet.toLocaleString()}P`;
    gtext(ctx, txt, W/2, fcy, f(16,'bold'), winner==='draw'?'#94a3b8':C.green, winner==='draw'?0:8, 'center','middle');
  }
  gtext(ctx, '가위 > 보 > 바위 > 가위', W-PAD-16, fcy, f(12,'bold'), C.dim, 0, 'right','middle');

  return canvas.toBuffer('image/png');
}

module.exports = { drawRpsCanvas };
