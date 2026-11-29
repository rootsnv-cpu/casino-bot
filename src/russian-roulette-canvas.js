'use strict';

// ============================================================
//  🔫 러시안룰렛 — 캔버스 (NFL Exclusive 프리미엄 다크)
//  opts: phase('lobby'|'playing'|'ended'), players[names], turnIdx,
//        chambers, pullIndex, bulletIndex(-1=숨김), loserName, outcome,
//        seedHash, serverSeed, lastAuto
// ============================================================
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc','/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc','C:\\Windows\\Fonts\\malgunbd.ttf','C:\\Windows\\Fonts\\malgun.ttf'];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'RRKR'); KR = 'RRKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

const W = 860, H = 470, PAD = 22, HEADER_H = 66;
const C = { gold:'#D8C79B', cyan:'#22d3ee', green:'#22c55e', red:'#ef4444', purple:'#2FBF84', white:'#f8fafc', dim:'rgba(248,250,252,0.5)', brass:'#C2A868', steel:'#9aa3b2' };

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) { if (w<=0||h<=0) return; r=Math.min(r,w/2,h/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
function gtext(ctx,t,x,y,font,color,blur,align,base){t=String(t).replace(/\*\*/g,'');ctx.save();ctx.font=font;ctx.fillStyle=color;ctx.textAlign=align||'left';ctx.textBaseline=base||'alphabetic';if(blur){ctx.shadowColor=color;ctx.shadowBlur=blur;}ctx.fillText(t,x,y);ctx.restore();}
function clip(s, n) { s = String(s || '?'); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// 탄피(bullet) 아이콘 — 헤더용
function bullet(ctx, cx, cy, h, color, glow) {
  const u = h / 100; ctx.save(); ctx.translate(cx, cy); ctx.rotate(-Math.PI / 4);
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  // 탄피 몸통
  ctx.fillStyle = color; rr(ctx, -10*u, -28*u, 20*u, 40*u, 4*u); ctx.fill();
  // 탄두(탄환)
  ctx.beginPath(); ctx.moveTo(-10*u, -28*u); ctx.quadraticCurveTo(0, -52*u, 10*u, -28*u); ctx.closePath();
  ctx.fillStyle = '#e8c76a'; ctx.fill();
  // 림
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(-10*u, 8*u, 20*u, 4*u);
  ctx.restore();
}

// 리볼버 실린더
function drawCylinder(ctx, cx, cy, R, o) {
  const chambers = o.chambers || 6;
  const pullIndex = o.pullIndex || 0;
  const bulletIndex = (o.bulletIndex != null) ? o.bulletIndex : -1;

  // 외곽 디스크
  ctx.save();
  const mg = ctx.createRadialGradient(cx - R*0.3, cy - R*0.3, R*0.1, cx, cy, R);
  mg.addColorStop(0, '#3a414e'); mg.addColorStop(0.6, '#262b34'); mg.addColorStop(1, '#141820');
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI*2); ctx.fillStyle = mg; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(194,168,104,0.35)'; ctx.stroke();
  ctx.restore();

  // 약실
  const cr = R * 0.19;          // 약실 반지름
  const d  = R * 0.62;          // 중심에서 거리
  for (let i = 0; i < chambers; i++) {
    // pullIndex 약실이 12시 방향(다음 발사)에 오도록 회전
    const ang = -Math.PI/2 + (i - pullIndex) * (Math.PI*2 / chambers);
    const x = cx + d * Math.cos(ang);
    const y = cy + d * Math.sin(ang);

    const fired   = i < pullIndex;
    const isNext  = (bulletIndex < 0) && (i === pullIndex);           // 진행중: 다음 발사 약실
    const isBullet = (bulletIndex >= 0) && (i === bulletIndex);       // 결과: 실탄 약실 공개
    const wasBullet = isBullet && (i < pullIndex || i === pullIndex); // 결과에서 실탄은 발사됨

    // 구멍 바탕
    ctx.beginPath(); ctx.arc(x, y, cr, 0, Math.PI*2);
    ctx.fillStyle = fired && !isBullet ? 'rgba(5,7,12,0.92)' : 'rgba(10,13,20,0.8)';
    ctx.fill();

    if (isBullet) {
      // 실탄 공개 — 빨강 글로우 + 탄환
      ctx.save(); ctx.shadowColor = C.red; ctx.shadowBlur = 18; ctx.strokeStyle = C.red; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.arc(x, y, cr, 0, Math.PI*2); ctx.stroke(); ctx.restore();
      bullet(ctx, x, y, cr*2.1, '#f1b24a', 10);
    } else if (fired) {
      // 발사됨(빈 약실)
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, cr, 0, Math.PI*2); ctx.stroke();
    } else if (isNext) {
      // 다음 발사 — 금색 하이라이트
      ctx.save(); ctx.shadowColor = C.gold; ctx.shadowBlur = 16; ctx.strokeStyle = C.gold; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.arc(x, y, cr, 0, Math.PI*2); ctx.stroke(); ctx.restore();
      gtext(ctx, '?', x, y, f(Math.round(cr*1.2), 'bold'), C.gold, 8, 'center', 'middle');
    } else {
      // 장전됨(미발사)
      ctx.strokeStyle = 'rgba(194,168,104,0.5)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y, cr, 0, Math.PI*2); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, cr*0.42, 0, Math.PI*2); ctx.fillStyle = 'rgba(194,168,104,0.45)'; ctx.fill();
    }
  }

  // 중심 허브
  ctx.beginPath(); ctx.arc(cx, cy, R*0.2, 0, Math.PI*2);
  const hg = ctx.createRadialGradient(cx, cy, 2, cx, cy, R*0.2);
  hg.addColorStop(0, '#4a525e'); hg.addColorStop(1, '#1a1e26');
  ctx.fillStyle = hg; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.stroke();
  // 12시 방향 공이(hammer) 마커
  if (bulletIndex < 0) { gtext(ctx, '▼', cx, cy - R - 2, f(20, 'bold'), C.gold, 10, 'center', 'bottom'); }
}

function drawRussianRoulette(opts) {
  const phase = opts.phase || 'lobby';
  const players = Array.isArray(opts.players) ? opts.players : [];
  const chambers = opts.chambers || 6;
  const pullIndex = opts.pullIndex || 0;
  const remain = Math.max(1, chambers - pullIndex);

  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');

  // 배경
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#1a0f18'); bg.addColorStop(0.5, '#0c0a12'); bg.addColorStop(1, '#050607');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const rg = ctx.createRadialGradient(W/2, 40, 20, W/2, 40, W*0.7);
  const glowCol = phase === 'ended' ? 'rgba(239,68,68,0.20)' : phase === 'playing' ? 'rgba(239,68,68,0.14)' : 'rgba(47,191,132,0.16)';
  rg.addColorStop(0, glowCol); rg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W, 260);

  // 헤더
  const hg = ctx.createLinearGradient(0, 0, W, 0);
  hg.addColorStop(0, '#2a0f1a'); hg.addColorStop(0.5, '#361222'); hg.addColorStop(1, '#2a0f1a');
  ctx.fillStyle = hg; ctx.fillRect(0, 0, W, HEADER_H);
  const lg = ctx.createLinearGradient(0, 0, W, 0);
  lg.addColorStop(0, 'rgba(216,199,155,0)'); lg.addColorStop(0.5, C.gold); lg.addColorStop(1, 'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(0, HEADER_H-3, W, 3);
  bullet(ctx, PAD+16, HEADER_H/2+2, 44, C.gold, 12);
  gtext(ctx, 'N F L   E X C L U S I V E', PAD+40, HEADER_H/2-14, f(10, 'bold'), C.cyan, 6, 'left', 'middle');
  gtext(ctx, '러시안룰렛', PAD+40, HEADER_H/2+9, f(21, 'bold'), C.gold, 12, 'left', 'middle');
  const sub = { lobby:'LOBBY', playing:'LIVE', ended:'RESULT' }[phase] || 'RR';
  const scol = phase === 'playing' ? C.red : phase === 'ended' ? C.gold : C.green;
  ctx.font = f(14, 'bold'); const bw = ctx.measureText(sub).width + 26;
  ctx.save(); ctx.shadowColor = scol; ctx.shadowBlur = 12; ctx.strokeStyle = scol; ctx.lineWidth = 1.5; rr(ctx, W-PAD-bw, HEADER_H/2-15, bw, 30, 15); ctx.stroke(); ctx.restore();
  gtext(ctx, sub, W-PAD-bw/2, HEADER_H/2, f(14, 'bold'), scol, 0, 'center', 'middle');

  // 실린더 (왼쪽)
  const cylCX = 232, cylCY = HEADER_H + 190, cylR = 128;
  drawCylinder(ctx, cylCX, cylCY, cylR, { chambers, pullIndex, bulletIndex: phase === 'ended' ? opts.bulletIndex : -1 });

  // 실린더 아래 상태
  if (phase === 'playing') {
    gtext(ctx, '명중 확률', cylCX, cylCY + cylR + 24, f(13, 'bold'), C.dim, 0, 'center', 'middle');
    gtext(ctx, '1 / ' + remain, cylCX, cylCY + cylR + 48, f(26, 'bold'), remain <= 2 ? C.red : C.gold, remain <= 2 ? 10 : 6, 'center', 'middle');
  } else if (phase === 'lobby') {
    gtext(ctx, '실탄 ' + 1 + ' / 약실 ' + chambers, cylCX, cylCY + cylR + 34, f(16, 'bold'), C.brass, 0, 'center', 'middle');
  }

  // 오른쪽 패널
  const rx = 400, rw = W - rx - PAD, ry = HEADER_H + PAD, rh = H - ry - 52;
  ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, rx, ry, rw, rh, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(216,199,155,0.14)'; ctx.lineWidth = 1; rr(ctx, rx, ry, rw, rh, 14); ctx.stroke();
  const ix = rx + 20; let iy = ry + 30;

  if (phase === 'lobby') {
    gtext(ctx, '참가자  ' + players.length + ' / 6', ix, iy, f(18, 'bold'), C.white, 0, 'left', 'middle'); iy += 34;
    for (let i = 0; i < 6; i++) {
      const slotY = iy + i * 30;
      const has = i < players.length;
      ctx.fillStyle = has ? 'rgba(34,197,94,0.10)' : 'rgba(255,255,255,0.03)';
      rr(ctx, ix, slotY - 12, rw - 40, 26, 7); ctx.fill();
      gtext(ctx, String(i+1), ix + 12, slotY, f(13, 'bold'), has ? C.green : C.dim, 0, 'left', 'middle');
      if (has) {
        gtext(ctx, clip(players[i], 18), ix + 34, slotY, f(15, 'bold'), C.white, 0, 'left', 'middle');
        if (i === 0) gtext(ctx, '방장', ix + rw - 54, slotY, f(12, 'bold'), C.gold, 0, 'left', 'middle');
      } else {
        gtext(ctx, '비어 있음', ix + 34, slotY, f(14, ''), C.dim, 0, 'left', 'middle');
      }
    }
    iy += 6 * 30 + 6;
    gtext(ctx, '6명이 모이거나 방장이 ▶️시작', ix, ry + rh - 14, f(12, 'bold'), C.dim, 0, 'left', 'middle');
  }

  else if (phase === 'playing') {
    const turnIdx = opts.turnIdx || 0;
    const cur = players[turnIdx] || '?';
    gtext(ctx, '현재 차례', ix, iy, f(13, 'bold'), C.dim, 0, 'left', 'middle'); iy += 28;
    gtext(ctx, clip(cur, 16), ix, iy, f(24, 'bold'), C.red, 10, 'left', 'middle'); iy += 34;
    if (opts.lastAuto) { gtext(ctx, '⏰ 이전 차례 자동 발사', ix, iy, f(12, 'bold'), C.gold, 0, 'left', 'middle'); iy += 22; }
    iy += 4;
    gtext(ctx, '턴 순서', ix, iy, f(12, 'bold'), C.dim, 0, 'left', 'middle'); iy += 22;
    for (let i = 0; i < players.length; i++) {
      const y = iy + i * 26;
      const isCur = i === turnIdx;
      if (isCur) { ctx.fillStyle = 'rgba(239,68,68,0.14)'; rr(ctx, ix - 6, y - 12, rw - 30, 24, 6); ctx.fill(); }
      gtext(ctx, (isCur ? '▶ ' : '   ') + clip(players[i], 16), ix, y, f(isCur ? 15 : 14, isCur ? 'bold' : ''), isCur ? C.red : C.white, isCur ? 6 : 0, 'left', 'middle');
    }
  }

  else { // ended
    gtext(ctx, '💥 결과', ix, iy, f(18, 'bold'), C.red, 8, 'left', 'middle'); iy += 36;
    const loser = opts.loserName || '?';
    gtext(ctx, clip(loser, 16), ix, iy, f(24, 'bold'), C.red, 12, 'left', 'middle'); iy += 34;
    let msg, mc;
    if (opts.outcome === 'timeout') { msg = '⏱️ 1분 타임아웃!'; mc = C.red; }
    else if (opts.outcome === 'newbie') { msg = '🐣 뉴비 보호 — 면제'; mc = C.green; }
    else { msg = '🍀 신의 가호 — 적용 불가'; mc = C.gold; }
    gtext(ctx, msg, ix, iy, f(18, 'bold'), mc, 6, 'left', 'middle'); iy += 34;
    gtext(ctx, '실탄 위치: ' + ((opts.bulletIndex ?? 0) + 1) + '번 약실', ix, iy, f(13, 'bold'), C.dim, 0, 'left', 'middle'); iy += 24;
    const survivors = players.filter(n => n !== loser);
    gtext(ctx, '생존자 ' + survivors.length + '명', ix, iy, f(13, 'bold'), C.green, 0, 'left', 'middle'); iy += 22;
    gtext(ctx, clip(survivors.join(', ') || '-', 34), ix, iy, f(13, ''), 'rgba(248,250,252,0.7)', 0, 'left', 'middle');
  }

  // 푸터 — 공정성
  const fy = H - 38;
  ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, PAD, fy, W - PAD*2, 30, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(216,199,155,0.14)'; ctx.lineWidth = 1; rr(ctx, PAD, fy, W - PAD*2, 30, 9); ctx.stroke();
  const fcy = fy + 15;
  if (phase === 'ended' && opts.serverSeed) {
    gtext(ctx, '🔓 seed', PAD + 14, fcy, f(11, 'bold'), C.dim, 0, 'left', 'middle');
    gtext(ctx, clip(opts.serverSeed, 40), PAD + 62, fcy, f(12, 'bold'), C.green, 0, 'left', 'middle');
  } else {
    gtext(ctx, '🔒 hash', PAD + 14, fcy, f(11, 'bold'), C.dim, 0, 'left', 'middle');
    gtext(ctx, clip(opts.seedHash || '-', 48), PAD + 66, fcy, f(12, 'bold'), C.cyan, 0, 'left', 'middle');
  }
  gtext(ctx, 'Provably Fair', W - PAD - 14, fcy, f(11, 'bold'), C.dim, 0, 'right', 'middle');

  return canvas.toBuffer('image/png');
}

module.exports = { drawRussianRoulette };
