'use strict';

// ──────────────────────────────────────────────────────────────────────────────
// 경마 캔버스 렌더러 (@napi-rs/canvas)
//   phase: 'betting' | 'racing' | 'result'
//   drawHorseCanvas({ phase, raceNo, horses, positions, timerRemain, pot, winnerNum })
//     horses    : [{ num, name, odds, color }]
//     positions : [0..1] 말별 진행도 (racing/result)
// ──────────────────────────────────────────────────────────────────────────────

const { createCanvas } = require('@napi-rs/canvas');

const W = 900;
const PAD = 22;
const HEADER_H = 80;
const LANE_H = 64;
const FOOT_H = 46;

const COLORS = {
  bg:     '#0d0d1a',
  header: '#07071a',
  border: '#3b3b7a',
  track:  '#10101f',
  trackB: '#161628',
  gold:   '#f59e0b',
  green:  '#22c55e',
  red:    '#ef4444',
  white:  '#ffffff',
  muted:  'rgba(255,255,255,0.55)',
  dimmed: 'rgba(255,255,255,0.10)',
};

// 레인(기수 저지) 색 팔레트
const LANE_COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#eab308'];

function laneColor(i) { return LANE_COLORS[i % LANE_COLORS.length]; }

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

// 단순화한 말 실루엣 (기하 도형). x,y = 코끝(앞쪽) 기준, color = 저지/말 색
function drawHorse(ctx, x, y, s, color, running, frame) {
  ctx.save();
  ctx.translate(x, y);
  // 몸통
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(-18 * s, 0, 20 * s, 11 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  // 엉덩이
  ctx.beginPath();
  ctx.ellipse(-34 * s, -1 * s, 11 * s, 12 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  // 목
  ctx.beginPath();
  ctx.moveTo(-4 * s, -3 * s);
  ctx.lineTo(8 * s, -20 * s);
  ctx.lineTo(14 * s, -18 * s);
  ctx.lineTo(2 * s, 2 * s);
  ctx.closePath();
  ctx.fill();
  // 머리
  ctx.beginPath();
  ctx.ellipse(13 * s, -20 * s, 7 * s, 4.5 * s, -0.5, 0, Math.PI * 2);
  ctx.fill();
  // 갈기
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.moveTo(6 * s, -19 * s);
  ctx.lineTo(-6 * s, -6 * s);
  ctx.lineTo(-2 * s, -4 * s);
  ctx.lineTo(10 * s, -16 * s);
  ctx.closePath();
  ctx.fill();
  // 꼬리
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 3 * s;
  ctx.beginPath();
  ctx.moveTo(-44 * s, -2 * s);
  ctx.quadraticCurveTo(-54 * s, 2 * s, -50 * s, 14 * s);
  ctx.stroke();
  // 다리 (달릴 때 frame에 따라 위상)
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.2 * s;
  const ph = running ? Math.sin((frame || 0) * 1.6) * 6 * s : 0;
  const legs = [[-8, ph], [-16, -ph], [-30, -ph], [-38, ph]];
  for (const [lx, sw] of legs) {
    ctx.beginPath();
    ctx.moveTo(lx * s, 8 * s);
    ctx.lineTo(lx * s + sw, 20 * s);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHorseCanvas(opts) {
  const phase   = opts.phase || 'betting';
  const horses  = opts.horses || [];
  const n       = horses.length || 1;
  const positions = opts.positions || horses.map(() => 0);
  const winnerNum = opts.winnerNum;
  const H = HEADER_H + n * LANE_H + FOOT_H + PAD;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // 배경
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  // ── 헤더 ──
  ctx.fillStyle = COLORS.header;
  ctx.fillRect(0, 0, W, HEADER_H);
  // 브랜딩
  const brand = (opts.brand || 'NFL EXCLUSIVE').toString().toUpperCase();
  ctx.fillStyle = COLORS.gold;
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(brand, PAD, 18);
  // 타이틀
  ctx.fillStyle = COLORS.white;
  ctx.font = 'bold 27px sans-serif';
  const title = phase === 'betting' ? `HORSE RACING #${opts.raceNo || ''} - BETTING`
              : phase === 'racing'  ? `HORSE RACING #${opts.raceNo || ''} - RACING!`
              : `HORSE RACING #${opts.raceNo || ''} - RESULT`;
  ctx.fillText(title, PAD, 52);

  // 헤더 우측: 타이머 / 베팅풀
  ctx.textAlign = 'right';
  if (phase === 'betting') {
    const t = Math.max(0, opts.timerRemain || 0);
    ctx.fillStyle = t <= 10 ? COLORS.red : COLORS.white;
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(`${t}s`, W - PAD, 40);
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`POOL ${(opts.pot || 0).toLocaleString()}P`, W - PAD, 63);
  } else {
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`POOL ${(opts.pot || 0).toLocaleString()}P`, W - PAD, 52);
  }

  // ── 트랙 영역 ──
  const trackX0 = PAD + 188;            // 좌측 정보패널 폭만큼 띄움
  const trackX1 = W - PAD - 30;         // 결승선 여백
  const startX  = trackX0 + 36;
  const finishX = trackX1 - 10;

  for (let i = 0; i < n; i++) {
    const h = horses[i];
    const top = HEADER_H + i * LANE_H;
    const midY = top + LANE_H / 2;
    const isWin = winnerNum != null && h.num === winnerNum;

    // 레인 배경 (교차 음영)
    ctx.fillStyle = i % 2 === 0 ? COLORS.track : COLORS.trackB;
    ctx.fillRect(PAD, top, W - PAD * 2, LANE_H);
    if (phase === 'result') {
      ctx.fillStyle = isWin ? 'rgba(245,158,11,0.16)' : 'rgba(0,0,0,0.28)';
      ctx.fillRect(PAD, top, W - PAD * 2, LANE_H);
    }

    // 좌측 정보패널: 번호배지 + 이름 + 배당
    const badgeX = PAD + 24, badgeY = midY;
    ctx.fillStyle = laneColor(i);
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.white;
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(h.num), badgeX, badgeY + 1);

    ctx.textAlign = 'left';
    ctx.fillStyle = isWin ? COLORS.gold : COLORS.white;
    ctx.font = 'bold 19px sans-serif';
    const nm = (h.name || '').length > 9 ? h.name.slice(0, 9) : h.name;
    ctx.fillText(nm, PAD + 48, midY - 9);
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`x${Number(h.odds).toFixed(1)}`, PAD + 48, midY + 12);

    // 트랙 점선
    ctx.strokeStyle = COLORS.dimmed;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 7]);
    ctx.beginPath();
    ctx.moveTo(startX, midY + 18);
    ctx.lineTo(finishX, midY + 18);
    ctx.stroke();
    ctx.setLineDash([]);

    // 진행도 → 위치
    const pos = Math.max(0, Math.min(1, positions[i] != null ? positions[i] : 0));
    const hx = startX + (finishX - startX) * pos;

    // 달릴 때 먼지
    if (phase === 'racing' && pos > 0.02) {
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      for (let d = 0; d < 3; d++) {
        ctx.beginPath();
        ctx.arc(hx - 44 - d * 9, midY + 8 + (d % 2) * 4, 4 - d, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawHorse(ctx, hx, midY + 2, 0.92, laneColor(i), phase === 'racing', (opts.frame || 0) + i);

    if (phase === 'result' && isWin) {
      ctx.fillStyle = COLORS.gold;
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('WIN', hx - 30, midY - 14);
      ctx.textAlign = 'left';
    }
  }

  // ── 결승선 (체커) ──
  const fy0 = HEADER_H, fy1 = HEADER_H + n * LANE_H;
  const cell = 9;
  for (let yy = fy0; yy < fy1; yy += cell) {
    for (let k = 0; k < 2; k++) {
      ctx.fillStyle = ((Math.floor((yy - fy0) / cell) + k) % 2 === 0) ? COLORS.white : '#222';
      ctx.fillRect(finishX + 6 + k * cell, yy, cell, cell);
    }
  }

  // ── 푸터 ──
  const footY = HEADER_H + n * LANE_H + 8;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (phase === 'betting') {
    ctx.fillStyle = COLORS.muted;
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('Pick a horse below and place your bet  ·  Winners are paid at the odds multiplier', W / 2, footY + 14);
  } else if (phase === 'result' && winnerNum != null) {
    const wh = horses.find(h => h.num === winnerNum);
    ctx.fillStyle = COLORS.gold;
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(`WINNER:  #${winnerNum} ${wh ? wh.name : ''}  (x${wh ? Number(wh.odds).toFixed(1) : '?'})`, W / 2, footY + 16);
  }

  // 외곽선
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 2;
  roundRect(ctx, 1, 1, W - 2, H - 2, 14);
  ctx.stroke();

  return canvas.toBuffer('image/png');
}

module.exports = { drawHorseCanvas, LANE_COLORS };
