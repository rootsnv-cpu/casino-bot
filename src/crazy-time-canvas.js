'use strict';

// 🎡 Crazy Time 캔버스 — 메인 머니휠 + 보너스 4종.
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', '/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc', 'C:\\Windows\\Fonts\\malgunbd.ttf'];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'CtKR'); KR = 'CtKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

const SEG_COLOR = { '1':'#3b82f6', '2':'#CDB884', '5':'#ec4899', '10':'#2FBF84', 'coinflip':'#C2A878', 'pachinko':'#14b8a6', 'cashhunt':'#22c55e', 'crazytime':'#ef4444' };
const SEG_LABEL = { '1':'1', '2':'2', '5':'5', '10':'10', 'coinflip':'COIN', 'pachinko':'PACHI', 'cashhunt':'HUNT', 'crazytime':'CRAZY' };
const IS_NUM = (s) => ['1','2','5','10'].includes(s);

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) { r = Math.min(r, w/2, h/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
function gtext(ctx, t, x, y, font, color, align) { ctx.save(); ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle'; ctx.fillText(String(t), x, y); ctx.restore(); }
function bgFill(ctx, W, H) { const bg = ctx.createLinearGradient(0,0,0,H); bg.addColorStop(0,'#0C0E12'); bg.addColorStop(1,'#1e1b4b'); ctx.fillStyle = bg; ctx.fillRect(0,0,W,H); }

function buildVisual() {
  const items = [['1',21],['2',13],['5',7],['10',4],['coinflip',4],['pachinko',2],['cashhunt',2],['crazytime',1]];
  const total = 54; const out = new Array(total).fill(null);
  for (const [seg, cnt] of items) { const gap = total / cnt; for (let k = 0; k < cnt; k++) { let pos = Math.round(k*gap)%total, g=0; while (out[pos]!==null && g++<total) pos=(pos+1)%total; out[pos]=seg; } }
  for (let i = 0; i < total; i++) if (!out[i]) out[i] = '1';
  return out;
}
const VISUAL = buildVisual();

function drawWheelDisc(ctx, cx, cy, r, rot) {
  const n = VISUAL.length, step = (Math.PI*2)/n;
  for (let i = 0; i < n; i++) {
    const a0 = rot+i*step-Math.PI/2, a1 = a0+step, s = VISUAL[i];
    ctx.beginPath(); ctx.moveTo(cx,cy); ctx.arc(cx,cy,r,a0,a1); ctx.closePath(); ctx.fillStyle = SEG_COLOR[s]; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1; ctx.stroke();
    const am = (a0+a1)/2;
    ctx.save(); ctx.translate(cx+Math.cos(am)*r*0.74, cy+Math.sin(am)*r*0.74); ctx.rotate(am+Math.PI/2);
    ctx.fillStyle='#fff'; ctx.font=f(IS_NUM(s)?15:8,'bold'); ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText(SEG_LABEL[s],0,0); ctx.restore();
  }
  ctx.beginPath(); ctx.arc(cx,cy,r*0.16,0,Math.PI*2); ctx.fillStyle='#1A1D20'; ctx.fill(); ctx.strokeStyle='#D8C79B'; ctx.lineWidth=3; ctx.stroke();
  gtext(ctx,'🎡',cx,cy,f(22),'#D8C79B','center');
}

function drawCrazyWheel(opts = {}) {
  const { phase='betting', timeMs=30000, history=[], seg=null, tsSpot=null, tsMult=null } = opts;
  const W=900, H=560, cv=createCanvas(W,H), ctx=cv.getContext('2d'); bgFill(ctx,W,H);
  gtext(ctx,'🎡 CRAZY TIME',W/2,40,f(30,'bold'),'#D8C79B','center');
  gtext(ctx, phase==='betting'?`베팅 오픈 · ${Math.round(timeMs/1000)}초`:'🎯 결과 발표', W/2,72,f(16),'#f8fafc','center');
  const cx=270,cy=320,r=200; let rot=0;
  if (phase==='result' && seg) { const idx=VISUAL.indexOf(seg), step=(Math.PI*2)/VISUAL.length; rot=-idx*step-step/2; }
  drawWheelDisc(ctx,cx,cy,r,rot);
  ctx.beginPath(); ctx.moveTo(cx,cy-r-2); ctx.lineTo(cx-15,cy-r-32); ctx.lineTo(cx+15,cy-r-32); ctx.closePath(); ctx.fillStyle='#D8C79B'; ctx.fill();
  const px=520,pw=360;
  gtext(ctx,'🎰 TOP SLOT',px+pw/2,118,f(16,'bold'),'#22d3ee','center');
  rr(ctx,px,132,pw,44,10); ctx.fillStyle='rgba(255,255,255,0.08)'; ctx.fill();
  gtext(ctx, tsSpot?`${SEG_LABEL[tsSpot]||tsSpot}  ×${tsMult}`:'- 대기중 -', px+pw/2,154,f(18,'bold'),'#D8C79B','center');
  const spots=[['1','1x'],['2','2x'],['5','5x'],['10','10x'],['coinflip','🪙 코인'],['pachinko','🔵 파친코'],['cashhunt','📦 헌트'],['crazytime','🎡 크레이지']];
  const sy=198;
  for (let i=0;i<spots.length;i++){ const col=i%2,row=Math.floor(i/2),bx=px+col*(pw/2),by=sy+row*50; rr(ctx,bx+4,by,pw/2-8,42,8); ctx.fillStyle=SEG_COLOR[spots[i][0]]+'cc'; ctx.fill(); if(phase==='result'&&spots[i][0]===seg){ctx.strokeStyle='#fff';ctx.lineWidth=3;ctx.stroke();} gtext(ctx,spots[i][1],bx+pw/4,by+21,f(15,'bold'),'#fff','center'); }
  if (phase==='result' && seg) gtext(ctx,`${SEG_LABEL[seg]||seg} 당첨!`,cx,cy+r+44,f(22,'bold'),'#22c55e','center');
  gtext(ctx,'최근  '+history.slice(-14).map(h=>SEG_LABEL[h]||h).join(' · '),W/2,H-16,f(12),'rgba(248,250,252,0.6)','center');
  return cv.toBuffer('image/png');
}

// ── 보너스 헬퍼 ──
function drawCoin(ctx, x, y, r, color, mult, win) {
  ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fillStyle=color; ctx.fill();
  ctx.strokeStyle = win?'#D8C79B':'rgba(0,0,0,0.3)'; ctx.lineWidth = win?7:3; ctx.stroke();
  gtext(ctx,`×${mult ?? '?'}`,x,y,f(30,'bold'),'#fff','center');
}
function drawFlapper(ctx, x, y, color, name, mult) {
  rr(ctx,x-75,y-65,150,130,14); ctx.fillStyle=color+'dd'; ctx.fill();
  gtext(ctx,name,x,y-22,f(20,'bold'),'#fff','center');
  gtext(ctx,`×${mult ?? '?'}`,x,y+22,f(30,'bold'),'#fff','center');
}
function drawPachinkoBoard(ctx, cx, cy) {
  for (let row=0;row<6;row++) for (let col=0;col<=row+4;col++){ const px=cx-(row+4)*17+col*34, py=cy-95+row*30; ctx.beginPath(); ctx.arc(px,py,4,0,Math.PI*2); ctx.fillStyle='#64748b'; ctx.fill(); }
  ctx.beginPath(); ctx.arc(cx,cy+85,11,0,Math.PI*2); ctx.fillStyle='#D8C79B'; ctx.fill();
}

function drawCrazyBonus(opts = {}) {
  const { seg, result = {}, winnerChoice = null } = opts;
  const W=900, H=500, cv=createCanvas(W,H), ctx=cv.getContext('2d'); bgFill(ctx,W,H);
  if (seg === 'coinflip') {
    gtext(ctx,'🪙 COIN FLIP',W/2,54,f(34,'bold'),'#C2A878','center');
    const rc = result.resultColor;
    drawCoin(ctx,300,240,95,'#ef4444',result.red,rc==='red');
    drawCoin(ctx,600,240,95,'#3b82f6',result.blue,rc==='blue');
    gtext(ctx, rc ? `${rc==='red'?'🔴 빨강':'🔵 파랑'} 당첨! ×${(rc==='red'?result.red:result.blue) ?? '?'}` : '🪙 빨강/파랑 중 선택하세요! (미선택 시 자동)', W/2,420,f(24,'bold'), rc?'#22c55e':'#D8C79B','center');
  } else if (seg === 'pachinko') {
    gtext(ctx,'🔵 PACHINKO',W/2,54,f(34,'bold'),'#14b8a6','center');
    drawPachinkoBoard(ctx,W/2,230);
    gtext(ctx,`×${result.mult ?? '?'}`,W/2,410,f(46,'bold'),'#D8C79B','center');
  } else if (seg === 'cashhunt') {
    gtext(ctx,'📦 CASH HUNT · 보물상자',W/2,50,f(30,'bold'),'#22c55e','center');
    const boxes = result.boxes||[];
    const cols=4,bw=180,bh=88,gap=22,startX=(W-(cols*bw+(cols-1)*gap))/2,startY=95;
    for (let i=0;i<12;i++){ const col=i%cols,row=Math.floor(i/cols),x=startX+col*(bw+gap),y=startY+row*(bh+gap); rr(ctx,x,y,bw,bh,10); const winbox=(i===Number(winnerChoice)); ctx.fillStyle=winbox?'#22c55e':'rgba(255,255,255,0.1)'; ctx.fill(); if(winbox){ctx.strokeStyle='#D8C79B';ctx.lineWidth=4;ctx.stroke();} gtext(ctx,`×${boxes[i]!=null?boxes[i]:'?'}`,x+bw/2,y+bh/2,f(26,'bold'),'#fff','center'); }
  } else if (seg === 'crazytime') {
    gtext(ctx,'🎡 CRAZY TIME BONUS',W/2,50,f(30,'bold'),'#ef4444','center');
    const m = result.mults||{};
    drawFlapper(ctx,230,240,'#3b82f6','파랑',m.blue);
    drawFlapper(ctx,450,240,'#22c55e','초록',m.green);
    drawFlapper(ctx,670,240,'#CDB884','노랑',m.yellow);
    if (result.flag) gtext(ctx,`⚡ ${result.flag}! 배수 증폭!`,W/2,420,f(28,'bold'),'#D8C79B','center');
  }
  return cv.toBuffer('image/png');
}

module.exports = { drawCrazyWheel, drawCrazyBonus, SEG_COLOR, SEG_LABEL };