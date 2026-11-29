'use strict';

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { drawCard } = require('./blackjack-canvas');
const OG = require('./owner-bg'); // 봇 오너 전용 banner 배경

let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc','/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc','C:\\Windows\\Fonts\\malgunbd.ttf','C:\\Windows\\Fonts\\malgun.ttf'];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'HlKR'); KR = 'HlKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

// ============================================================
//  ▲▼ NFL Exclusive High-Low — 캔버스 (프리미엄 재디자인)
//  opts: { history:[{c,p,m,r}], current, mult, bet, payout, steps, maxSteps, bust }
//  p: 'H'(하이)/'T'(타이)/'L'(로우)
// ============================================================
const W = 760, H = 348, PAD = 24, HEADER_H = 64;
const C = { gold:'#D8C79B', cyan:'#22d3ee', green:'#22c55e', red:'#ef4444', purple:'#2FBF84', white:'#f8fafc', dim:'rgba(248,250,252,0.5)' };

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) { if (w<=0||h<=0) return; r=Math.min(r,w/2,h/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
function gtext(ctx,t,x,y,font,color,blur,align,base){t=String(t).replace(/\*\*/g,'');ctx.save();ctx.font=font;ctx.fillStyle=color;ctx.textAlign=align||'left';ctx.textBaseline=base||'alphabetic';if(blur){ctx.shadowColor=color;ctx.shadowBlur=blur;}ctx.fillText(t,x,y);ctx.restore();}
function bolt(ctx,cx,cy,h,color,glow){const u=h/100;ctx.save();ctx.translate(cx,cy);ctx.beginPath();ctx.moveTo(6*u,-50*u);ctx.lineTo(-14*u,8*u);ctx.lineTo(-2*u,8*u);ctx.lineTo(-10*u,50*u);ctx.lineTo(16*u,-10*u);ctx.lineTo(2*u,-10*u);ctx.lineTo(12*u,-50*u);ctx.closePath();if(glow){ctx.shadowColor=color;ctx.shadowBlur=glow;}ctx.fillStyle=color;ctx.fill();ctx.restore();}
function predMark(ctx, p, cx, cy, s) {
  const col = p==='H'?C.green : p==='T'?C.gold : C.red;
  ctx.save(); ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 6;
  ctx.beginPath();
  if (p==='H') { ctx.moveTo(cx, cy-s); ctx.lineTo(cx-s, cy+s); ctx.lineTo(cx+s, cy+s); }
  else if (p==='L') { ctx.moveTo(cx, cy+s); ctx.lineTo(cx-s, cy-s); ctx.lineTo(cx+s, cy-s); }
  else { ctx.moveTo(cx, cy-s); ctx.lineTo(cx-s, cy); ctx.lineTo(cx, cy+s); ctx.lineTo(cx+s, cy); }
  ctx.closePath(); ctx.fill(); ctx.restore();
}

function drawHighlowCanvas(opts) {
  const bust = !!opts.bust;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');

  // 배경
  const bg = ctx.createLinearGradient(0,0,0,H);
  bg.addColorStop(0,'#0F0E12'); bg.addColorStop(0.5,'#0a1120'); bg.addColorStop(1,'#050607');
  ctx.fillStyle = bg; ctx.fillRect(0,0,W,H);
  if (opts.bgId) OG.drawUserBg(ctx, W, H, opts.bgId); // 커스텀 배경 유저
  const rg = ctx.createRadialGradient(W/2,26,20,W/2,26,W*0.7);
  rg.addColorStop(0, bust?'rgba(239,68,68,0.18)':'rgba(34,211,238,0.16)'); rg.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle = rg; ctx.fillRect(0,0,W,220);

  // 헤더
  const hg = ctx.createLinearGradient(0,0,W,0);
  hg.addColorStop(0,'#161033'); hg.addColorStop(0.5,'#1d1440'); hg.addColorStop(1,'#161033');
  ctx.fillStyle = hg; ctx.fillRect(0,0,W,HEADER_H);
  const lg = ctx.createLinearGradient(0,0,W,0);
  lg.addColorStop(0,'rgba(216,199,155,0)'); lg.addColorStop(0.5,C.gold); lg.addColorStop(1,'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(0,HEADER_H-3,W,3);
  bolt(ctx, PAD+14, HEADER_H/2+2, 42, C.gold, 12);
  gtext(ctx,'N F L   E X C L U S I V E', PAD+34, HEADER_H/2-14, f(10,'bold'), C.cyan, 6, 'left','middle');
  gtext(ctx,'HIGH · LOW', PAD+34, HEADER_H/2+9, f(21,'bold'), C.gold, 12, 'left','middle');
  const badge = bust ? 'BUST' : 'PLAYING';
  const bcol = bust ? C.red : C.green;
  ctx.font = f(14,'bold'); const bw = ctx.measureText(badge).width+26;
  ctx.save(); ctx.shadowColor=bcol; ctx.shadowBlur=12; ctx.strokeStyle=bcol; ctx.lineWidth=1.5; rr(ctx,W-PAD-bw,HEADER_H/2-15,bw,30,15); ctx.stroke(); ctx.restore();
  gtext(ctx,badge,W-PAD-bw/2,HEADER_H/2,f(14,'bold'),bcol,0,'center','middle');

  // 좌측 정보 패널
  const px = PAD, py = HEADER_H+16, pw = 300, ph = 150;
  ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx,px,py,pw,ph,14); ctx.fill();
  ctx.strokeStyle = 'rgba(216,199,155,0.2)'; ctx.lineWidth=1; rr(ctx,px,py,pw,ph,14); ctx.stroke();
  gtext(ctx,'스텝', px+20, py+26, f(14,'bold'), C.dim, 0, 'left','middle');
  gtext(ctx,`${opts.steps}${opts.maxSteps?' / '+opts.maxSteps:''}`, px+pw-20, py+26, f(18,'bold'), C.white, 0, 'right','middle');
  gtext(ctx,'베팅', px+20, py+52, f(14,'bold'), C.dim, 0, 'left','middle');
  gtext(ctx,`${(opts.bet||0).toLocaleString()} P`, px+pw-20, py+52, f(18,'bold'), C.white, 0, 'right','middle');
  gtext(ctx,'현재 배당', px+20, py+80, f(13,'bold'), C.dim, 0, 'left','top');
  gtext(ctx,`x${(opts.mult||0).toFixed(2)}`, px+20, py+100, f(34,'bold'), C.gold, 16, 'left','top');
  gtext(ctx,'예상 수령', px+pw-20, py+84, f(13,'bold'), C.dim, 0, 'right','top');
  gtext(ctx,`${(opts.payout||0).toLocaleString()} P`, px+pw-20, py+104, f(22,'bold'), C.green, 8, 'right','top');

  // 현재 카드 (우측 크게)
  const CW=124, CH=176, curX=W-CW-42, curY=HEADER_H+30;
  ctx.save(); ctx.shadowColor = bust?C.red:C.gold; ctx.shadowBlur=20;
  drawCard(ctx, opts.current, curX, curY, CW, CH, false); ctx.restore();
  gtext(ctx,'현재 카드', curX+CW/2, curY-14, f(13,'bold'), bust?C.red:C.gold, 6, 'center','middle');
  if (bust) gtext(ctx,'BUST!', curX+CW/2, curY+CH+22, f(26,'bold'), C.red, 16, 'center','middle');

  // 히스토리 스트립 (패널 아래, 최근 6장)
  const hist = (opts.history||[]).slice(-6);
  const SW=44, SH=62, GAP=10;
  const stripY = py + ph + 30;
  const stripX = px + 4;
  hist.forEach((h,i)=>{
    const x = stripX + i*(SW+GAP);
    drawCard(ctx, h.c, x, stripY, SW, SH, false);
    predMark(ctx, h.p, x+SW/2, stripY-12, 7);
  });

  gtext(ctx,'타이 = 하우스 승 · 캐시아웃으로 배당 확정', W-PAD, H-12, f(11), 'rgba(248,250,252,0.35)', 0, 'right','bottom');
  if (opts && opts.pink) { const _pg = canvas.getContext('2d'); _pg.fillStyle = 'rgba(244,114,182,0.13)'; _pg.fillRect(0, 0, canvas.width, canvas.height); }
  return canvas.toBuffer('image/png');
}

module.exports = { drawHighlowCanvas };
