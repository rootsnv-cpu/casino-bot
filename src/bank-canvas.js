'use strict';

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc','/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc','C:\\Windows\\Fonts\\malgunbd.ttf','C:\\Windows\\Fonts\\malgun.ttf'];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'BkKR'); KR = 'BkKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

// ============================================================
//  ₩ 서버 운영기금 현황 — 캔버스 (프리미엄 재디자인)
//  s: { balance, timeStr }
// ============================================================
const W = 900, H = 300, PAD = 30, HEADER_H = 68;
const C = { gold:'#D8C79B', cyan:'#22d3ee', green:'#22c55e', purple:'#2FBF84', white:'#f8fafc', dim:'rgba(248,250,252,0.5)' };
const fmt = (n) => Math.round(n || 0).toLocaleString();

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) { if (w<=0||h<=0) return; r=Math.min(r,w/2,h/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
function gtext(ctx,t,x,y,font,color,blur,align,base){t=String(t).replace(/\*\*/g,'');ctx.save();ctx.font=font;ctx.fillStyle=color;ctx.textAlign=align||'left';ctx.textBaseline=base||'alphabetic';if(blur){ctx.shadowColor=color;ctx.shadowBlur=blur;}ctx.fillText(t,x,y);ctx.restore();}
function bolt(ctx,cx,cy,h,color,glow){const u=h/100;ctx.save();ctx.translate(cx,cy);ctx.beginPath();ctx.moveTo(6*u,-50*u);ctx.lineTo(-14*u,8*u);ctx.lineTo(-2*u,8*u);ctx.lineTo(-10*u,50*u);ctx.lineTo(16*u,-10*u);ctx.lineTo(2*u,-10*u);ctx.lineTo(12*u,-50*u);ctx.closePath();if(glow){ctx.shadowColor=color;ctx.shadowBlur=glow;}ctx.fillStyle=color;ctx.fill();ctx.restore();}

function drawBankCanvas(s) {
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  const CX = W/2;

  // 배경
  const bg = ctx.createLinearGradient(0,0,0,H);
  bg.addColorStop(0,'#0F0E12'); bg.addColorStop(0.5,'#0A0B0D'); bg.addColorStop(1,'#050607');
  ctx.fillStyle = bg; ctx.fillRect(0,0,W,H);
  const rg = ctx.createRadialGradient(CX,H/2+20,30,CX,H/2+20,W*0.6);
  rg.addColorStop(0,'rgba(216,199,155,0.12)'); rg.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle = rg; ctx.fillRect(0,0,W,H);

  // 헤더
  const hg = ctx.createLinearGradient(0,0,W,0);
  hg.addColorStop(0,'#121114'); hg.addColorStop(0.5,'#17151A'); hg.addColorStop(1,'#121114');
  ctx.fillStyle = hg; ctx.fillRect(0,0,W,HEADER_H);
  const lg = ctx.createLinearGradient(0,0,W,0);
  lg.addColorStop(0,'rgba(216,199,155,0)'); lg.addColorStop(0.5,C.gold); lg.addColorStop(1,'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(0,HEADER_H-3,W,3);

  // ₩ 골드 코인 배지
  ctx.save(); ctx.shadowColor=C.gold; ctx.shadowBlur=14;
  ctx.beginPath(); ctx.arc(PAD+18, HEADER_H/2, 17, 0, Math.PI*2); ctx.fillStyle=C.gold; ctx.fill(); ctx.restore();
  gtext(ctx,'₩', PAD+18, HEADER_H/2+1, f(20,'bold'), '#120F0A', 0, 'center','middle');
  gtext(ctx,'O P E R A T I N G   F U N D', PAD+46, HEADER_H/2-14, f(11,'bold'), C.cyan, 6, 'left','middle');
  gtext(ctx,'서버 운영기금', PAD+46, HEADER_H/2+10, f(22,'bold'), C.gold, 12, 'left','middle');
  gtext(ctx,'LIVE', W-PAD, HEADER_H/2, f(14,'bold'), C.green, 8, 'right','middle');

  // 장식 볼트
  ctx.globalAlpha = 0.06; bolt(ctx, W-120, H-40, 220, C.purple, 0); ctx.globalAlpha = 1;

  // 중앙 잔액
  gtext(ctx,'현재 운영기금 잔액', CX, HEADER_H+52, f(18,'bold'), C.dim, 0, 'center','middle');
  gtext(ctx, fmt(s.balance) + ' P', CX, HEADER_H+120, f(70,'bold'), C.gold, 22, 'center','middle');

  // 푸터
  gtext(ctx,'게임 · 송금 수수료 5% 자동 적립  ·  매일 자정 소각', PAD, H-22, f(13,'bold'), C.dim, 0, 'left','middle');
  gtext(ctx,'KST ' + (s.timeStr || '') + '  ·  30초마다 자동 갱신', W-PAD, H-22, f(13), 'rgba(248,250,252,0.35)', 0, 'right','middle');

  return canvas.toBuffer('image/png');
}

module.exports = { drawBankCanvas };
