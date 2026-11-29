'use strict';

// ──────────────────────────────────────────────────────────────
// NFL Exclusive 경마 캔버스 (프리미엄 재디자인)
//   opts: { phase:'betting'|'racing'|'result', raceNo, horses:[{num,name,odds}],
//           positions:[0..1], timerRemain, pot, winnerNum, frame }
// ──────────────────────────────────────────────────────────────
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const OG = require('./owner-bg'); // 봇 오너 전용 banner 배경

let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc','/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc','C:\\Windows\\Fonts\\malgunbd.ttf','C:\\Windows\\Fonts\\malgun.ttf'];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'HrKR'); KR = 'HrKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

const W = 900, PAD = 22, HEADER_H = 78, LANE_H = 64, FOOT_H = 46;
const C = { gold:'#D8C79B', cyan:'#22d3ee', green:'#22c55e', red:'#ef4444', purple:'#2FBF84', white:'#f8fafc', dim:'rgba(248,250,252,0.55)' };
const LANE_COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#C2A878', '#2FBF84', '#ec4899', '#14b8a6', '#CDB884'];
function laneColor(i) { return LANE_COLORS[i % LANE_COLORS.length]; }

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) { if (w<=0||h<=0) return; r=Math.min(r,w/2,h/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
function gtext(ctx,t,x,y,font,color,blur,align,base){t=String(t).replace(/\*\*/g,'');ctx.save();ctx.font=font;ctx.fillStyle=color;ctx.textAlign=align||'left';ctx.textBaseline=base||'alphabetic';if(blur){ctx.shadowColor=color;ctx.shadowBlur=blur;}ctx.fillText(t,x,y);ctx.restore();}
function bolt(ctx,cx,cy,h,color,glow){const u=h/100;ctx.save();ctx.translate(cx,cy);ctx.beginPath();ctx.moveTo(6*u,-50*u);ctx.lineTo(-14*u,8*u);ctx.lineTo(-2*u,8*u);ctx.lineTo(-10*u,50*u);ctx.lineTo(16*u,-10*u);ctx.lineTo(2*u,-10*u);ctx.lineTo(12*u,-50*u);ctx.closePath();if(glow){ctx.shadowColor=color;ctx.shadowBlur=glow;}ctx.fillStyle=color;ctx.fill();ctx.restore();}

// 말 실루엣 (기하)
function drawHorse(ctx, x, y, s, color, running, frame) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(-18*s, 0, 20*s, 11*s, 0, 0, Math.PI*2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(-34*s, -1*s, 11*s, 12*s, 0, 0, Math.PI*2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-4*s,-3*s); ctx.lineTo(8*s,-20*s); ctx.lineTo(14*s,-18*s); ctx.lineTo(2*s,2*s); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.ellipse(13*s,-20*s, 7*s, 4.5*s, -0.5, 0, Math.PI*2); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.moveTo(6*s,-19*s); ctx.lineTo(-6*s,-6*s); ctx.lineTo(-2*s,-4*s); ctx.lineTo(10*s,-16*s); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 3*s;
  ctx.beginPath(); ctx.moveTo(-44*s,-2*s); ctx.quadraticCurveTo(-54*s,2*s,-50*s,14*s); ctx.stroke();
  ctx.strokeStyle = color; ctx.lineWidth = 3.2*s;
  const ph = running ? Math.sin((frame||0)*1.6)*6*s : 0;
  const legs = [[-8, ph],[-16,-ph],[-30,-ph],[-38, ph]];
  for (const [lx, sw] of legs) { ctx.beginPath(); ctx.moveTo(lx*s, 8*s); ctx.lineTo(lx*s+sw, 20*s); ctx.stroke(); }
  ctx.restore();
}

function drawHorseCanvas(opts) {
  const phase = opts.phase || 'betting';
  const horses = opts.horses || [];
  const n = horses.length || 1;
  const positions = opts.positions || horses.map(() => 0);
  const winnerNum = opts.winnerNum;
  const H = HEADER_H + n * LANE_H + FOOT_H + PAD;

  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');

  // 배경
  const bg = ctx.createLinearGradient(0,0,0,H);
  bg.addColorStop(0,'#12112a'); bg.addColorStop(0.5,'#0a1020'); bg.addColorStop(1,'#06060f');
  ctx.fillStyle = bg; ctx.fillRect(0,0,W,H);
  if (opts.bgId) OG.drawUserBg(ctx, W, H, opts.bgId); // 커스텀 배경 유저

  // 헤더
  const hg = ctx.createLinearGradient(0,0,W,0);
  hg.addColorStop(0,'#1a1030'); hg.addColorStop(0.5,'#231442'); hg.addColorStop(1,'#1a1030');
  ctx.fillStyle = hg; ctx.fillRect(0,0,W,HEADER_H);
  const lg = ctx.createLinearGradient(0,0,W,0);
  lg.addColorStop(0,'rgba(216,199,155,0)'); lg.addColorStop(0.5,C.gold); lg.addColorStop(1,'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(0,HEADER_H-3,W,3);
  bolt(ctx, PAD+14, HEADER_H/2, 46, C.gold, 12);
  gtext(ctx,'N F L   E X C L U S I V E', PAD+34, 24, f(11,'bold'), C.cyan, 6, 'left','middle');
  const sub = phase==='betting'?'BETTING':phase==='racing'?'RACING!':'RESULT';
  gtext(ctx,`HORSE RACING #${opts.raceNo||''}`, PAD+34, 50, f(24,'bold'), C.gold, 12, 'left','middle');
  gtext(ctx, sub, PAD+34, 68, f(13,'bold'), phase==='racing'?C.green:phase==='result'?C.gold:C.white, 4, 'left','middle');

  if (phase === 'betting') {
    const t = Math.max(0, opts.timerRemain || 0);
    gtext(ctx, `${t}s`, W-PAD, 38, f(26,'bold'), t<=10?C.red:C.white, t<=10?10:0, 'right','middle');
    gtext(ctx, `POOL ${(opts.pot||0).toLocaleString()}P`, W-PAD, 62, f(15,'bold'), C.dim, 0, 'right','middle');
  } else {
    gtext(ctx, `POOL ${(opts.pot||0).toLocaleString()}P`, W-PAD, HEADER_H/2, f(16,'bold'), C.dim, 0, 'right','middle');
  }

  // 트랙 영역
  const trackX0 = PAD + 188, trackX1 = W - PAD - 30;
  const startX = trackX0 + 36, finishX = trackX1 - 10;

  for (let i = 0; i < n; i++) {
    const h = horses[i];
    const top = HEADER_H + i * LANE_H, midY = top + LANE_H/2;
    const isWin = winnerNum != null && h.num === winnerNum;

    // 레인 배경
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect(PAD, top, W - PAD*2, LANE_H);
    if (phase === 'result') {
      ctx.fillStyle = isWin ? 'rgba(216,199,155,0.14)' : 'rgba(0,0,0,0.3)';
      ctx.fillRect(PAD, top, W - PAD*2, LANE_H);
      if (isWin) { ctx.strokeStyle = C.gold; ctx.lineWidth=2; ctx.strokeRect(PAD+1, top+1, W-PAD*2-2, LANE_H-2); }
    }

    // 번호 배지
    const badgeX = PAD+26, badgeY = midY;
    ctx.save(); ctx.shadowColor = laneColor(i); ctx.shadowBlur = 8;
    ctx.beginPath(); ctx.arc(badgeX, badgeY, 16, 0, Math.PI*2); ctx.fillStyle = laneColor(i); ctx.fill(); ctx.restore();
    gtext(ctx, String(h.num), badgeX, badgeY+1, f(18,'bold'), C.white, 0, 'center','middle');

    const nm = (h.name || '').length > 9 ? h.name.slice(0, 9) : (h.name || '');
    gtext(ctx, nm, PAD+50, midY-9, f(18,'bold'), isWin?C.gold:C.white, isWin?6:0, 'left','middle');
    gtext(ctx, `x${Number(h.odds).toFixed(1)}`, PAD+50, midY+13, f(15,'bold'), C.dim, 0, 'left','middle');

    // 트랙 점선
    ctx.strokeStyle = 'rgba(255,255,255,0.1)'; ctx.lineWidth = 2; ctx.setLineDash([6,7]);
    ctx.beginPath(); ctx.moveTo(startX, midY+18); ctx.lineTo(finishX, midY+18); ctx.stroke(); ctx.setLineDash([]);

    const pos = Math.max(0, Math.min(1, positions[i] != null ? positions[i] : 0));
    const hx = startX + (finishX - startX) * pos;
    if (phase === 'racing' && pos > 0.02) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      for (let d = 0; d < 3; d++) { ctx.beginPath(); ctx.arc(hx-44-d*9, midY+8+(d%2)*4, 4-d, 0, Math.PI*2); ctx.fill(); }
    }
    drawHorse(ctx, hx, midY+2, 0.92, laneColor(i), phase === 'racing', (opts.frame||0)+i);
    if (phase === 'result' && isWin) gtext(ctx, 'WIN', hx-30, midY-14, f(18,'bold'), C.gold, 8, 'right','middle');
  }

  // 결승선 체커
  const fy0 = HEADER_H, fy1 = HEADER_H + n*LANE_H, cell = 9;
  for (let yy = fy0; yy < fy1; yy += cell) {
    for (let k = 0; k < 2; k++) {
      ctx.fillStyle = ((Math.floor((yy-fy0)/cell)+k) % 2 === 0) ? C.white : '#222';
      ctx.fillRect(finishX+6+k*cell, yy, cell, cell);
    }
  }

  // 푸터
  const footY = HEADER_H + n*LANE_H + 8;
  if (phase === 'betting') {
    gtext(ctx, '아래에서 말을 골라 베팅하세요  ·  승리 시 배당 배수로 지급', W/2, footY+16, f(15,'bold'), C.dim, 0, 'center','middle');
  } else if (phase === 'result' && winnerNum != null) {
    const wh = horses.find(h => h.num === winnerNum);
    gtext(ctx, `WINNER  #${winnerNum} ${wh?wh.name:''}  (x${wh?Number(wh.odds).toFixed(1):'?'})`, W/2, footY+16, f(22,'bold'), C.gold, 16, 'center','middle');
  }

  return canvas.toBuffer('image/png');
}

module.exports = { drawHorseCanvas, LANE_COLORS };
