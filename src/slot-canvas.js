'use strict';

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

// 한글 폰트 명시 등록 (서버: Noto Serif CJK / 로컬 테스트: 맑은고딕)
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
    if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'SlotKR'); KR = 'SlotKR, sans-serif'; break; }
  }
} catch (_) {}

// ============================================================
// 슬롯 캔버스 렌더러 — 이모지 폰트 없이 전부 벡터 드로잉
// drawSlotCanvas({ game, frame, hud, spinning, bigWin })
// ============================================================

const W = 760;
const HEADER_H = 58;
const FOOTER_H = 84;

// 당첨 배수 → 색상/배너 티어
function tierOf(mult) {
  if (mult >= 100) return { name: 'EPIC WIN', color: null };      // 무지개
  if (mult >= 50)  return { name: 'MEGA WIN', color: '#fbbf24' }; // 금
  if (mult >= 20)  return { name: 'BIG WIN',  color: '#a78bfa' }; // 보라
  if (mult >= 5)   return { name: 'NICE WIN', color: '#38bdf8' }; // 청
  return { name: null, color: '#fbbf24' };
}

function rainbowGrad(ctx, x0, x1, y) {
  const g = ctx.createLinearGradient(x0, y, x1, y);
  ['#ef4444', '#f59e0b', '#facc15', '#22c55e', '#3b82f6', '#a855f7'].forEach((c, i, a) => g.addColorStop(i / (a.length - 1), c));
  return g;
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function cellSize(game) {
  const maxW = W - 56;
  const maxH = 400;
  return Math.floor(Math.min(maxW / game.cols, maxH / game.rows));
}

// ---------- 심볼 드로잉 프리미티브 ----------
function glossyCircle(ctx, x, y, r, color, dark) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.25, color);
  g.addColorStop(1, dark || shade(color, -40));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) + amt, g = ((n >> 8) & 0xff) + amt, b = (n & 0xff) + amt;
  r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b));
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

// 다면체 보석
function gem(ctx, x, y, s, color, sides) {
  const r = s / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = (Math.PI * 2 * i) / sides - Math.PI / 2;
    const px = Math.cos(a) * r, py = Math.sin(a) * r;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, shade(color, 70)); g.addColorStop(0.5, color); g.addColorStop(1, shade(color, -60));
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = shade(color, 90); ctx.lineWidth = 2; ctx.stroke();
  // 내부 패싯
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = (Math.PI * 2 * i) / sides - Math.PI / 2;
    ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}

// 사탕 (원형 + 포장 꼬임)
function candy(ctx, x, y, s, color) {
  const r = s * 0.34;
  ctx.save();
  ctx.fillStyle = shade(color, -30);
  for (const dir of [-1, 1]) { // 포장지
    ctx.beginPath();
    ctx.moveTo(x + dir * r * 0.9, y);
    ctx.lineTo(x + dir * (r + s * 0.16), y - s * 0.14);
    ctx.lineTo(x + dir * (r + s * 0.16), y + s * 0.14);
    ctx.closePath(); ctx.fill();
  }
  glossyCircle(ctx, x, y, r, color);
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = s * 0.04;
  ctx.beginPath(); ctx.arc(x, y, r * 0.55, -0.6, 1.2); ctx.stroke();
  ctx.restore();
}

// 젤리 (라운드 사각)
function jelly(ctx, x, y, s, color) {
  const w = s * 0.62, h = s * 0.62;
  ctx.save();
  rr(ctx, x - w / 2, y - h / 2, w, h, s * 0.16);
  const g = ctx.createLinearGradient(x, y - h / 2, x, y + h / 2);
  g.addColorStop(0, shade(color, 60)); g.addColorStop(1, shade(color, -40));
  ctx.fillStyle = g; ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  rr(ctx, x - w / 2 + s * 0.07, y - h / 2 + s * 0.06, w * 0.5, h * 0.2, s * 0.06); ctx.fill();
  ctx.restore();
}

function heart(ctx, x, y, s, color) {
  const r = s * 0.36;
  ctx.save(); ctx.translate(x, y - r * 0.15);
  ctx.beginPath();
  ctx.moveTo(0, r);
  ctx.bezierCurveTo(-r * 1.5, 0, -r * 0.9, -r, 0, -r * 0.35);
  ctx.bezierCurveTo(r * 0.9, -r, r * 1.5, 0, 0, r);
  const g = ctx.createLinearGradient(0, -r, 0, r);
  g.addColorStop(0, shade(color, 60)); g.addColorStop(1, shade(color, -50));
  ctx.fillStyle = g; ctx.fill();
  ctx.restore();
}

function lollipop(ctx, x, y, s) {
  const r = s * 0.3;
  ctx.save();
  ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = s * 0.07;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + s * 0.42); ctx.stroke();
  glossyCircle(ctx, x, y - s * 0.05, r, '#f472b6');
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = s * 0.05;
  ctx.beginPath();
  for (let a = 0; a < Math.PI * 5; a += 0.25)
    ctx.lineTo(x + Math.cos(a) * (a / (Math.PI * 5)) * r * 0.85, y - s * 0.05 + Math.sin(a) * (a / (Math.PI * 5)) * r * 0.85);
  ctx.stroke();
  ctx.restore();
}

function lightning(ctx, x, y, s, color) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.42;
  ctx.beginPath();
  ctx.moveTo(-u * 0.15, -u); ctx.lineTo(u * 0.45, -u); ctx.lineTo(u * 0.05, -u * 0.15);
  ctx.lineTo(u * 0.4, -u * 0.15); ctx.lineTo(-u * 0.35, u); ctx.lineTo(-u * 0.05, u * 0.15);
  ctx.lineTo(-u * 0.45, u * 0.15);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -u, 0, u);
  g.addColorStop(0, '#fef08a'); g.addColorStop(1, color || '#f59e0b');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = '#fff7cc'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}

function crownShape(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const w = s * 0.62, h = s * 0.44;
  ctx.beginPath();
  ctx.moveTo(-w / 2, h / 2); ctx.lineTo(-w / 2, -h * 0.1);
  ctx.lineTo(-w * 0.25, h * 0.05); ctx.lineTo(0, -h / 2);
  ctx.lineTo(w * 0.25, h * 0.05); ctx.lineTo(w / 2, -h * 0.1);
  ctx.lineTo(w / 2, h / 2);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  g.addColorStop(0, '#fde68a'); g.addColorStop(1, '#d97706');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#ef4444';
  ctx.beginPath(); ctx.arc(0, h * 0.12, s * 0.05, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function bell(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const r = s * 0.3;
  ctx.beginPath();
  ctx.moveTo(-r, r * 0.75);
  ctx.quadraticCurveTo(-r * 1.05, r * 0.2, -r * 0.62, -r * 0.15);
  ctx.quadraticCurveTo(-r * 0.5, -r * 0.95, 0, -r * 0.95);
  ctx.quadraticCurveTo(r * 0.5, -r * 0.95, r * 0.62, -r * 0.15);
  ctx.quadraticCurveTo(r * 1.05, r * 0.2, r, r * 0.75);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -r, 0, r);
  g.addColorStop(0, '#fde68a'); g.addColorStop(1, '#b45309');
  ctx.fillStyle = g; ctx.fill();
  ctx.fillStyle = '#78350f';
  ctx.beginPath(); ctx.arc(0, r * 0.85, s * 0.07, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function fruit(ctx, x, y, s, color, opts = {}) {
  const r = s * 0.3;
  if (opts.pair) { // 체리
    ctx.strokeStyle = '#65a30d'; ctx.lineWidth = s * 0.045;
    ctx.beginPath(); ctx.moveTo(x - r * 0.55, y + r * 0.3); ctx.quadraticCurveTo(x, y - r * 1.6, x + r * 0.2, y - r * 1.7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + r * 0.65, y + r * 0.1); ctx.quadraticCurveTo(x + r * 0.4, y - r * 1.4, x + r * 0.2, y - r * 1.7); ctx.stroke();
    glossyCircle(ctx, x - r * 0.55, y + r * 0.4, r * 0.62, color);
    glossyCircle(ctx, x + r * 0.65, y + r * 0.25, r * 0.62, color);
    return;
  }
  glossyCircle(ctx, x, y + s * 0.03, r, color);
  if (opts.stripes) {
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y + s * 0.03, r, 0, Math.PI * 2); ctx.clip();
    ctx.strokeStyle = shade(color, -60); ctx.lineWidth = s * 0.035;
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(x + i * r * 0.4, y - r); ctx.lineTo(x + i * r * 0.4, y + r * 1.2); ctx.stroke(); }
    ctx.restore();
  }
  if (opts.leaf !== false) {
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.ellipse(x + r * 0.4, y - r * 0.85, r * 0.32, r * 0.14, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function letterBadge(ctx, x, y, s, ch, color) {
  ctx.save();
  ctx.font = `bold ${Math.floor(s * 0.52)}px ${KR}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = shade(color, -70);
  ctx.fillText(ch, x + s * 0.02, y + s * 0.04 + s * 0.02);
  ctx.fillStyle = color;
  ctx.fillText(ch, x, y + s * 0.04);
  ctx.restore();
}

function wildBadge(ctx, x, y, s) {
  const w = s * 0.78, h = s * 0.46;
  ctx.save();
  rr(ctx, x - w / 2, y - h / 2, w, h, s * 0.1);
  const g = ctx.createLinearGradient(x - w / 2, y, x + w / 2, y);
  g.addColorStop(0, '#7c3aed'); g.addColorStop(0.5, '#db2777'); g.addColorStop(1, '#f59e0b');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2; ctx.stroke();
  ctx.font = `bold ${Math.floor(s * 0.26)}px ${KR}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff'; ctx.fillText('WILD', x, y + 1);
  ctx.restore();
}

function moonSymbol(ctx, x, y, s, value, bet) {
  ctx.save();
  glossyCircle(ctx, x, y - s * 0.06, s * 0.3, '#fbbf24', '#b45309');
  ctx.fillStyle = '#78350f';
  ctx.font = `bold ${Math.floor(s * 0.17)}px ${KR}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const amount = bet ? fmtNum(Math.floor(value * bet)) : 'x' + value;
  ctx.fillText(amount, x, y - s * 0.06);
  ctx.restore();
}

function starShape(ctx, x, y, s, color) {
  const spikes = 5, outer = s * 0.34, inner = s * 0.15;
  ctx.save(); ctx.translate(x, y); ctx.rotate(-Math.PI / 2);
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI * i) / spikes;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient(-outer, 0, outer, 0);
  g.addColorStop(0, shade(color, 60)); g.addColorStop(1, shade(color, -30));
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = shade(color, 80); ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}

function chalice(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.32;
  const g = ctx.createLinearGradient(-u, 0, u, 0);
  g.addColorStop(0, '#fde68a'); g.addColorStop(0.5, '#f59e0b'); g.addColorStop(1, '#b45309');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-u, -u * 0.9); ctx.lineTo(u, -u * 0.9);
  ctx.quadraticCurveTo(u * 0.9, u * 0.1, 0, u * 0.25);
  ctx.quadraticCurveTo(-u * 0.9, u * 0.1, -u, -u * 0.9);
  ctx.fill();
  ctx.fillRect(-u * 0.1, u * 0.2, u * 0.2, u * 0.55);
  ctx.beginPath(); ctx.ellipse(0, u * 0.85, u * 0.5, u * 0.14, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function hourglass(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.3;
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(-u, -u * 1.1, u * 2, u * 0.18);
  ctx.fillRect(-u, u * 0.92, u * 2, u * 0.18);
  ctx.beginPath();
  ctx.moveTo(-u * 0.8, -u * 0.9); ctx.lineTo(u * 0.8, -u * 0.9); ctx.lineTo(0, 0);
  ctx.lineTo(u * 0.8, u * 0.9); ctx.lineTo(-u * 0.8, u * 0.9); ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.fillStyle = 'rgba(147,197,253,0.5)'; ctx.fill();
  ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath(); ctx.moveTo(-u * 0.4, -u * 0.85); ctx.lineTo(u * 0.4, -u * 0.85); ctx.lineTo(0, -u * 0.15); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-u * 0.35, u * 0.85); ctx.lineTo(u * 0.35, u * 0.85); ctx.lineTo(0, u * 0.3); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function ringSymbol(ctx, x, y, s) {
  ctx.save();
  ctx.lineWidth = s * 0.1;
  const g = ctx.createLinearGradient(x - s * 0.3, y, x + s * 0.3, y);
  g.addColorStop(0, '#fde68a'); g.addColorStop(1, '#b45309');
  ctx.strokeStyle = g;
  ctx.beginPath(); ctx.arc(x, y + s * 0.05, s * 0.24, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#60a5fa';
  gem(ctx, x, y - s * 0.24, s * 0.2, '#3b82f6', 4);
  ctx.restore();
}

function helmet(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.32;
  const g = ctx.createLinearGradient(-u, -u, u, u);
  g.addColorStop(0, '#fcd34d'); g.addColorStop(1, '#92400e');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, -u * 0.1, u, Math.PI, 0);
  ctx.lineTo(u, u * 0.75); ctx.lineTo(u * 0.45, u * 0.75); ctx.lineTo(u * 0.45, u * 0.1);
  ctx.lineTo(-u * 0.45, u * 0.1); ctx.lineTo(-u * 0.45, u * 0.75); ctx.lineTo(-u, u * 0.75);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.moveTo(-u * 0.12, -u * 1.05); ctx.quadraticCurveTo(0, -u * 1.5, u * 0.12, -u * 1.05);
  ctx.lineTo(u * 0.1, -u * 0.5); ctx.lineTo(-u * 0.1, -u * 0.5);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function pawPrint(ctx, x, y, s, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(x, y + s * 0.12, s * 0.2, s * 0.16, 0, 0, Math.PI * 2); ctx.fill();
  for (const [dx, dy] of [[-0.22, -0.1], [-0.08, -0.2], [0.08, -0.2], [0.22, -0.1]]) {
    ctx.beginPath(); ctx.arc(x + dx * s, y + dy * s, s * 0.07, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function wolfHead(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.34;
  ctx.fillStyle = '#6b7280';
  ctx.beginPath(); // 귀
  ctx.moveTo(-u * 0.75, -u * 0.9); ctx.lineTo(-u * 0.35, -u * 0.2); ctx.lineTo(-u * 0.95, -u * 0.15); ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(u * 0.75, -u * 0.9); ctx.lineTo(u * 0.35, -u * 0.2); ctx.lineTo(u * 0.95, -u * 0.15); ctx.closePath(); ctx.fill();
  const g = ctx.createLinearGradient(0, -u, 0, u);
  g.addColorStop(0, '#9ca3af'); g.addColorStop(1, '#4b5563');
  ctx.fillStyle = g;
  ctx.beginPath(); // 얼굴
  ctx.moveTo(-u * 0.8, -u * 0.45);
  ctx.quadraticCurveTo(-u * 0.9, u * 0.3, 0, u);
  ctx.quadraticCurveTo(u * 0.9, u * 0.3, u * 0.8, -u * 0.45);
  ctx.quadraticCurveTo(0, -u * 0.75, -u * 0.8, -u * 0.45);
  ctx.fill();
  ctx.fillStyle = '#fbbf24'; // 눈
  ctx.beginPath(); ctx.arc(-u * 0.32, -u * 0.05, u * 0.1, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(u * 0.32, -u * 0.05, u * 0.1, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#111827'; // 코
  ctx.beginPath(); ctx.arc(0, u * 0.55, u * 0.13, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function cactus(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.3;
  ctx.fillStyle = '#16a34a';
  rr(ctx, -u * 0.28, -u, u * 0.56, u * 2, u * 0.28); ctx.fill();
  rr(ctx, -u * 1.05, -u * 0.55, u * 0.42, u * 0.9, u * 0.21); ctx.fill();
  ctx.fillRect(-u * 1.05, -u * 0.05, u * 0.8, u * 0.4);
  rr(ctx, u * 0.62, -u * 0.75, u * 0.42, u * 0.8, u * 0.21); ctx.fill();
  ctx.fillRect(u * 0.28, -u * 0.35, u * 0.7, u * 0.4);
  ctx.restore();
}

function tepee(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.36;
  ctx.strokeStyle = '#a16207'; ctx.lineWidth = s * 0.045;
  ctx.beginPath(); ctx.moveTo(-u * 0.35, -u * 1.05); ctx.lineTo(u * 0.5, u); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(u * 0.35, -u * 1.05); ctx.lineTo(-u * 0.5, u); ctx.stroke();
  const g = ctx.createLinearGradient(-u, 0, u, 0);
  g.addColorStop(0, '#fbbf24'); g.addColorStop(1, '#b45309');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(0, -u * 0.8); ctx.lineTo(u * 0.85, u); ctx.lineTo(-u * 0.85, u); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#7c2d12';
  ctx.beginPath(); ctx.moveTo(0, u * 0.05); ctx.lineTo(u * 0.28, u); ctx.lineTo(-u * 0.28, u); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function eagle(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.36;
  const g = ctx.createLinearGradient(0, -u, 0, u);
  g.addColorStop(0, '#92400e'); g.addColorStop(1, '#451a03');
  ctx.fillStyle = g;
  ctx.beginPath(); // 펼친 날개
  ctx.moveTo(0, u * 0.1);
  ctx.quadraticCurveTo(-u * 0.5, -u * 0.6, -u, -u * 0.75);
  ctx.quadraticCurveTo(-u * 0.6, -u * 0.1, -u * 0.15, u * 0.45);
  ctx.quadraticCurveTo(0, u * 0.6, u * 0.15, u * 0.45);
  ctx.quadraticCurveTo(u * 0.6, -u * 0.1, u, -u * 0.75);
  ctx.quadraticCurveTo(u * 0.5, -u * 0.6, 0, u * 0.1);
  ctx.fill();
  ctx.fillStyle = '#f8fafc'; // 머리
  ctx.beginPath(); ctx.arc(0, -u * 0.15, u * 0.22, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f59e0b'; // 부리
  ctx.beginPath(); ctx.moveTo(u * 0.12, -u * 0.18); ctx.lineTo(u * 0.34, -u * 0.08); ctx.lineTo(u * 0.12, -u * 0.02); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function horseshoe(ctx, x, y, s, color) {
  ctx.save();
  ctx.lineWidth = s * 0.11; ctx.lineCap = 'round';
  const g = ctx.createLinearGradient(x - s * 0.3, y, x + s * 0.3, y);
  g.addColorStop(0, shade(color, 50)); g.addColorStop(1, shade(color, -30));
  ctx.strokeStyle = g;
  ctx.beginPath(); ctx.arc(x, y - s * 0.03, s * 0.26, Math.PI * 0.85, Math.PI * 0.15, false); ctx.stroke();
  ctx.restore();
}

function sevenGlyph(ctx, x, y, s) {
  ctx.save();
  ctx.font = `bold ${Math.floor(s * 0.62)}px ${KR}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#7f1d1d'; ctx.fillText('7', x + s * 0.03, y + s * 0.07);
  const g = ctx.createLinearGradient(x, y - s * 0.3, x, y + s * 0.3);
  g.addColorStop(0, '#fca5a5'); g.addColorStop(0.5, '#ef4444'); g.addColorStop(1, '#991b1b');
  ctx.fillStyle = g; ctx.fillText('7', x, y + s * 0.04);
  ctx.restore();
}

function barSymbol(ctx, x, y, s) {
  ctx.save();
  const w = s * 0.7, h = s * 0.24;
  for (let i = -1; i <= 1; i++) {
    const yy = y + i * h * 0.95;
    rr(ctx, x - w / 2, yy - h / 2, w, h, h * 0.3);
    const g = ctx.createLinearGradient(x, yy - h / 2, x, yy + h / 2);
    g.addColorStop(0, '#fde68a'); g.addColorStop(1, '#b45309');
    ctx.fillStyle = g; ctx.fill();
    ctx.fillStyle = '#451a03';
    ctx.font = `bold ${Math.floor(h * 0.72)}px ${KR}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('BAR', x, yy + 1);
  }
  ctx.restore();
}

function prism(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  const u = s * 0.34;
  ctx.beginPath(); ctx.moveTo(0, -u); ctx.lineTo(u, u * 0.75); ctx.lineTo(-u, u * 0.75); ctx.closePath();
  const g = ctx.createLinearGradient(-u, 0, u, 0);
  g.addColorStop(0, 'rgba(196,181,253,0.9)'); g.addColorStop(1, 'rgba(103,232,249,0.9)');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = '#e0e7ff'; ctx.lineWidth = 1.5; ctx.stroke();
  const colors = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6'];
  colors.forEach((c, i) => {
    ctx.strokeStyle = c; ctx.lineWidth = s * 0.03;
    ctx.beginPath(); ctx.moveTo(u * 0.25, u * 0.1 + i * s * 0.045); ctx.lineTo(u * 1.15, u * 0.4 + i * s * 0.07); ctx.stroke();
  });
  ctx.restore();
}

function orb(ctx, x, y, s, value) {
  const r = s * 0.32;
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
  g.addColorStop(0, '#fef3c7'); g.addColorStop(0.4, '#f59e0b'); g.addColorStop(1, '#78350f');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.floor(s * 0.24)}px ${KR}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('x' + value, x, y + 1);
}

function bomb(ctx, x, y, s, value) {
  glossyCircle(ctx, x, y + s * 0.03, s * 0.28, '#ec4899', '#831843');
  ctx.strokeStyle = '#f9a8d4'; ctx.lineWidth = s * 0.04;
  ctx.beginPath(); ctx.moveTo(x + s * 0.12, y - s * 0.2); ctx.quadraticCurveTo(x + s * 0.28, y - s * 0.42, x + s * 0.14, y - s * 0.5); ctx.stroke();
  starShape(ctx, x + s * 0.14, y - s * 0.52, s * 0.16, '#fbbf24');
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.floor(s * 0.2)}px ${KR}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('x' + value, x, y + s * 0.04);
}

// 4방향 십자 스파클
function sparkle(ctx, x, y, r, color) {
  ctx.save();
  ctx.strokeStyle = color || '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.2, r * 0.26);
  ctx.beginPath();
  ctx.moveTo(x - r, y); ctx.lineTo(x + r, y);
  ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.8, r * 0.13);
  const d = r * 0.5;
  ctx.beginPath();
  ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d);
  ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d);
  ctx.stroke();
  ctx.restore();
}

// 스캐터 전용 셀 배경: 골드 스타버스트 + 글로우 테두리 + SCATTER 라벨
function scatterCellBg(ctx, x, y, cs) {
  const cx = x + cs / 2, cy = y + cs / 2;
  ctx.save();
  rr(ctx, x + 3, y + 3, cs - 6, cs - 6, 9); ctx.clip();
  const g = ctx.createRadialGradient(cx, cy, cs * 0.05, cx, cy, cs * 0.72);
  g.addColorStop(0, 'rgba(253,224,71,0.48)');
  g.addColorStop(0.55, 'rgba(217,119,6,0.22)');
  g.addColorStop(1, 'rgba(120,53,15,0.08)');
  ctx.fillStyle = g; ctx.fillRect(x, y, cs, cs);
  ctx.strokeStyle = 'rgba(253,230,138,0.38)'; ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * i) / 4 + 0.39;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * cs * 0.78, cy + Math.sin(a) * cs * 0.78);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save();
  ctx.shadowColor = '#fbbf24'; ctx.shadowBlur = 15;
  rr(ctx, x + 4, y + 4, cs - 8, cs - 8, 8);
  ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#fef3c7';
  ctx.font = `bold ${Math.max(9, Math.floor(cs * 0.12))}px ${KR}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('SCATTER', cx, y + cs - cs * 0.11);
  sparkle(ctx, x + cs * 0.19, y + cs * 0.2, cs * 0.07, '#fff7cc');
  sparkle(ctx, x + cs * 0.83, y + cs * 0.28, cs * 0.05, '#fff7cc');
}

// ---------- 젬 러시 v2: 실루엣이 전부 다른 보석 컷 ----------
// 카보숑 (돔형 원석) — 저배당
function cabochon(ctx, x, y, s, color) {
  glossyCircle(ctx, x, y, s * 0.3, color);
  ctx.strokeStyle = shade(color, -50); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, s * 0.3, 0, Math.PI * 2); ctx.stroke();
}
// 쿠션컷 (모서리 둥근 사각 + X 패싯)
function cushionCut(ctx, x, y, s, color) {
  const w = s * 0.56;
  ctx.save();
  rr(ctx, x - w / 2, y - w / 2, w, w, w * 0.22);
  const g = ctx.createLinearGradient(x - w / 2, y - w / 2, x + w / 2, y + w / 2);
  g.addColorStop(0, shade(color, 70)); g.addColorStop(0.5, color); g.addColorStop(1, shade(color, -55));
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = shade(color, 85); ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - w * 0.32, y - w * 0.32); ctx.lineTo(x + w * 0.32, y + w * 0.32);
  ctx.moveTo(x + w * 0.32, y - w * 0.32); ctx.lineTo(x - w * 0.32, y + w * 0.32);
  ctx.stroke();
  ctx.restore();
}
// 에메랄드컷 (계단식 팔각 직사각)
function emeraldCut(ctx, x, y, s, color) {
  const w = s * 0.62, h = s * 0.5, c = w * 0.18;
  ctx.save(); ctx.translate(x, y);
  const oct = (sx, sy) => {
    ctx.beginPath();
    ctx.moveTo(-w / 2 * sx + c * sx, -h / 2 * sy);
    ctx.lineTo(w / 2 * sx - c * sx, -h / 2 * sy);
    ctx.lineTo(w / 2 * sx, -h / 2 * sy + c * sy);
    ctx.lineTo(w / 2 * sx, h / 2 * sy - c * sy);
    ctx.lineTo(w / 2 * sx - c * sx, h / 2 * sy);
    ctx.lineTo(-w / 2 * sx + c * sx, h / 2 * sy);
    ctx.lineTo(-w / 2 * sx, h / 2 * sy - c * sy);
    ctx.lineTo(-w / 2 * sx, -h / 2 * sy + c * sy);
    ctx.closePath();
  };
  oct(1, 1);
  const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  g.addColorStop(0, shade(color, 70)); g.addColorStop(0.5, color); g.addColorStop(1, shade(color, -55));
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = shade(color, 85); ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1;
  oct(0.68, 0.6); ctx.stroke();
  oct(0.38, 0.28); ctx.stroke();
  ctx.restore();
}
// 페어컷 (물방울)
function pearCut(ctx, x, y, s, color) {
  const r = s * 0.24;
  ctx.save(); ctx.translate(x, y + s * 0.06);
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.38);
  ctx.quadraticCurveTo(r * 1.35, -r * 0.55, r, r * 0.45);
  ctx.arc(0, r * 0.45, r, 0, Math.PI, false);
  ctx.quadraticCurveTo(-r * 1.35, -r * 0.55, 0, -s * 0.38);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -s * 0.38, 0, r * 1.4);
  g.addColorStop(0, shade(color, 80)); g.addColorStop(0.55, color); g.addColorStop(1, shade(color, -55));
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = shade(color, 90); ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, -s * 0.3); ctx.lineTo(-r * 0.5, r * 0.5); ctx.moveTo(0, -s * 0.3); ctx.lineTo(r * 0.5, r * 0.5); ctx.stroke();
  ctx.restore();
}
// 트릴리언컷 (둥근 삼각)
function trillionCut(ctx, x, y, s, color) {
  const r = s * 0.34;
  ctx.save(); ctx.translate(x, y + s * 0.02);
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a1 = -Math.PI / 2 + (Math.PI * 2 * i) / 3;
    const a2 = -Math.PI / 2 + (Math.PI * 2 * (i + 1)) / 3;
    const x1 = Math.cos(a1) * r, y1 = Math.sin(a1) * r;
    const x2 = Math.cos(a2) * r, y2 = Math.sin(a2) * r;
    const mx = Math.cos((a1 + a2) / 2) * r * 0.72, my = Math.sin((a1 + a2) / 2) * r * 0.72;
    if (i === 0) ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(mx, my, x2, y2);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -r, 0, r);
  g.addColorStop(0, shade(color, 75)); g.addColorStop(0.5, color); g.addColorStop(1, shade(color, -55));
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = shade(color, 90); ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, -r); ctx.lineTo(0, 0);
  ctx.moveTo(Math.cos(Math.PI / 6) * r, Math.sin(Math.PI / 6) * r); ctx.lineTo(0, 0);
  ctx.moveTo(-Math.cos(Math.PI / 6) * r, Math.sin(Math.PI / 6) * r); ctx.lineTo(0, 0);
  ctx.stroke();
  ctx.restore();
}
// 라운드 브릴리언트 (테이블+퍼빌리언 패싯 + 스파클) — 최고배당
function brilliantCut(ctx, x, y, s, color) {
  const r = s * 0.3;
  ctx.save(); ctx.translate(x, y);
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
  const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.05, 0, 0, r);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.4, color); g.addColorStop(1, shade(color, -40));
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.8; ctx.stroke();
  // 8각 테이블 + 방사 패싯
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * i) / 4;
    const tx = Math.cos(a) * r * 0.45, ty = Math.sin(a) * r * 0.45;
    i === 0 ? ctx.moveTo(tx, ty) : ctx.lineTo(tx, ty);
  }
  ctx.closePath(); ctx.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * i) / 4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45);
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    ctx.stroke();
  }
  ctx.restore();
  sparkle(ctx, x - r * 0.85, y - r * 0.95, s * 0.09, '#ffffff');
  sparkle(ctx, x + r * 1.0, y - r * 0.35, s * 0.06, '#cffafe');
}

// ---------- 심볼 디스패치 ----------
const SYM_DRAW = {
  // 슈가팝
  banana:  (c, x, y, s) => candy(c, x, y, s, '#facc15'),
  grape:   (c, x, y, s) => candy(c, x, y, s, '#a855f7'),
  melon:   (c, x, y, s) => candy(c, x, y, s, '#22c55e'),
  plum:    (c, x, y, s) => candy(c, x, y, s, '#ec4899'),
  apple:   (c, x, y, s) => candy(c, x, y, s, '#ef4444'),
  bluejel: (c, x, y, s) => jelly(c, x, y, s, '#3b82f6'),
  greenjel:(c, x, y, s) => jelly(c, x, y, s, '#10b981'),
  purpjel: (c, x, y, s) => jelly(c, x, y, s, '#8b5cf6'),
  heart:   (c, x, y, s) => heart(c, x, y, s, '#ef4444'),
  lolly:   (c, x, y, s) => lollipop(c, x, y, s),
  // 썬더
  ring:    (c, x, y, s) => ringSymbol(c, x, y, s),
  chalice: (c, x, y, s) => chalice(c, x, y, s),
  hglass:  (c, x, y, s) => hourglass(c, x, y, s),
  bluegem: (c, x, y, s) => gem(c, x, y, s * 0.66, '#3b82f6', 6),
  greengem:(c, x, y, s) => gem(c, x, y, s * 0.66, '#10b981', 5),
  redgem:  (c, x, y, s) => gem(c, x, y, s * 0.66, '#ef4444', 4),
  helmet:  (c, x, y, s) => helmet(c, x, y, s),
  crown:   (c, x, y, s) => crownShape(c, x, y, s),
  zeus:    (c, x, y, s) => lightning(c, x, y, s, '#f59e0b'),
  // 와일드 문
  j:       (c, x, y, s) => letterBadge(c, x, y, s, 'J', '#60a5fa'),
  q:       (c, x, y, s) => letterBadge(c, x, y, s, 'Q', '#4ade80'),
  k:       (c, x, y, s) => letterBadge(c, x, y, s, 'K', '#f472b6'),
  a:       (c, x, y, s) => letterBadge(c, x, y, s, 'A', '#fbbf24'),
  cactus:  (c, x, y, s) => cactus(c, x, y, s),
  eagle:   (c, x, y, s) => eagle(c, x, y, s),
  horse:   (c, x, y, s) => horseshoe(c, x, y, s, '#94a3b8'),
  puma:    (c, x, y, s) => pawPrint(c, x, y, s, '#f59e0b'),
  wolf:    (c, x, y, s) => wolfHead(c, x, y, s),
  tepee:   (c, x, y, s) => tepee(c, x, y, s),
  // 슈퍼 세븐
  cherry:  (c, x, y, s) => fruit(c, x, y, s, '#dc2626', { pair: true }),
  lemon:   (c, x, y, s) => fruit(c, x, y, s, '#facc15'),
  orange:  (c, x, y, s) => fruit(c, x, y, s, '#fb923c'),
  plum2:   (c, x, y, s) => fruit(c, x, y, s, '#9333ea'),
  melon2:  (c, x, y, s) => fruit(c, x, y, s, '#16a34a', { stripes: true }),
  bell:    (c, x, y, s) => bell(c, x, y, s),
  bar:     (c, x, y, s) => barSymbol(c, x, y, s),
  seven:   (c, x, y, s) => sevenGlyph(c, x, y, s),
  star:    (c, x, y, s) => starShape(c, x, y, s, '#fbbf24'),
  // 젬 러시 v2: 컷 모양으로 등급 구분 (카보숑<쿠션<에메랄드<페어<트릴리언<브릴리언트<크라운)
  amber:    (c, x, y, s) => cabochon(c, x, y, s, '#d97706'),
  topaz:    (c, x, y, s) => cushionCut(c, x, y, s, '#eab308'),
  emerald:  (c, x, y, s) => emeraldCut(c, x, y, s, '#10b981'),
  sapphire: (c, x, y, s) => pearCut(c, x, y, s, '#2563eb'),
  ruby:     (c, x, y, s) => trillionCut(c, x, y, s, '#dc2626'),
  diamond:  (c, x, y, s) => brilliantCut(c, x, y, s, '#67e8f9'),
  crown2:   (c, x, y, s) => { crownShape(c, x, y, s); sparkle(c, x + s * 0.28, y - s * 0.26, s * 0.07, '#fff7cc'); },
  prism:    (c, x, y, s) => prism(c, x, y, s),
};

function fmtNum(n) {
  return n.toLocaleString('ko-KR');
}

// ---------- 메인 렌더 ----------
// opts: { game, frame, hud:{bet,balance,win,totalWin,fsLeft,fsTotal,accum,autoLeft,mode}, spinning, bigWin }
function drawSlotCanvas(opts) {
  const { game, frame, hud = {}, spinning, bigWin } = opts;
  const cs = cellSize(game);
  const gridW = cs * game.cols, gridH = cs * game.rows;
  const H = HEADER_H + gridH + FOOTER_H + 20;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // 배경 (게임 테마 색)
  const themeHex = '#' + game.color.toString(16).padStart(6, '0');
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, shade('#101828', 6));
  bg.addColorStop(0.5, '#0b1220');
  bg.addColorStop(1, shade('#0b1220', -4));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // 테마 상단 빛
  const glow = ctx.createRadialGradient(W / 2, 0, 10, W / 2, 0, W * 0.8);
  glow.addColorStop(0, themeHex + '33'); glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = themeHex; ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, W - 3, H - 3);

  // ---------- 헤더 ----------
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = 'bold 26px ' + KR;
  ctx.fillStyle = themeHex;
  ctx.fillText(game.name.toUpperCase(), 26, HEADER_H / 2 + 4);
  // 모드 배지
  let badge = null;
  if (hud.mode === 'fs') badge = ['FREE SPINS ' + (hud.fsTotal - hud.fsLeft) + ' / ' + hud.fsTotal, '#f59e0b'];
  else if (hud.mode === 'auto') badge = ['AUTO ' + hud.autoLeft + '회 남음', '#38bdf8'];
  else if (spinning) badge = ['SPINNING...', '#94a3b8'];
  if (badge) {
    ctx.font = 'bold 17px ' + KR;
    const bw = ctx.measureText(badge[0]).width + 28;
    rr(ctx, W - 26 - bw, HEADER_H / 2 - 15, bw, 30, 15);
    ctx.fillStyle = badge[1] + '2b'; ctx.fill();
    ctx.strokeStyle = badge[1]; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = badge[1];
    ctx.textAlign = 'center';
    ctx.fillText(badge[0], W - 26 - bw / 2, HEADER_H / 2 + 1);
    ctx.textAlign = 'left';
  }
  // 썬더 누적 멀티 (FS)
  if (hud.mode === 'fs' && game.orbs && hud.accum > 0) {
    ctx.font = 'bold 18px ' + KR;
    ctx.fillStyle = '#fbbf24';
    ctx.fillText('누적 x' + hud.accum, 26, HEADER_H + 2);
  }

  // ---------- 그리드 ----------
  const gx = Math.floor((W - gridW) / 2);
  const gy = HEADER_H + 8;
  // 그리드 프레임
  rr(ctx, gx - 8, gy - 8, gridW + 16, gridH + 16, 14);
  ctx.fillStyle = 'rgba(2,6,23,0.75)'; ctx.fill();
  ctx.strokeStyle = shade(themeHex, -40); ctx.lineWidth = 2; ctx.stroke();

  const winSet = new Set();
  if (frame && frame.wins) for (const w of frame.wins) for (const [c, r] of w.cells) winSet.add(c + ':' + r);

  for (let c = 0; c < game.cols; c++) {
    for (let r = 0; r < game.rows; r++) {
      const x = gx + c * cs, y = gy + r * cs;
      // 셀 배경
      rr(ctx, x + 3, y + 3, cs - 6, cs - 6, 9);
      ctx.fillStyle = (c + r) % 2 === 0 ? 'rgba(30,41,59,0.85)' : 'rgba(15,23,42,0.85)';
      ctx.fill();

      if (spinning) continue; // 스핀 중엔 심볼 없이 블러 처리 아래에서

      const cell = frame && frame.grid ? frame.grid[c][r] : null;
      if (!cell) continue;
      const cx = x + cs / 2, cy = y + cs / 2;
      const isWin = winSet.has(c + ':' + r);
      if (isWin) {
        rr(ctx, x + 3, y + 3, cs - 6, cs - 6, 9);
        ctx.fillStyle = 'rgba(251,191,36,0.14)'; ctx.fill();
        ctx.save(); ctx.shadowColor = '#fbbf24'; ctx.shadowBlur = 12;
        rr(ctx, x + 4, y + 4, cs - 8, cs - 8, 8);
        ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.restore();
      }
      if (cell.t === 'scatter') scatterCellBg(ctx, x, y, cs); // 스캐터 = 골드 스타버스트 셀
      if (cell.t === 'moon') moonSymbol(ctx, cx, cy, cs, cell.v, hud.bet);
      else if (cell.t === 'wild') wildBadge(ctx, cx, cy, cs);
      else {
        const fn = SYM_DRAW[cell.id];
        if (fn) fn(ctx, cx, cy, cs);
        else letterBadge(ctx, cx, cy, cs, '?', '#94a3b8');
      }
    }
  }

  // 스핀 중 블러 스트라이프
  if (spinning) {
    for (let c = 0; c < game.cols; c++) {
      const x = gx + c * cs;
      ctx.save();
      rr(ctx, x + 3, gy + 3, cs - 6, gridH - 6, 9); ctx.clip();
      const g = ctx.createLinearGradient(0, gy, 0, gy + gridH);
      g.addColorStop(0, 'rgba(148,163,184,0)');
      g.addColorStop(0.5, 'rgba(148,163,184,0.28)');
      g.addColorStop(1, 'rgba(148,163,184,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + cs * 0.28, gy, cs * 0.16, gridH);
      ctx.fillRect(x + cs * 0.56, gy, cs * 0.1, gridH);
      // 잔상 라인
      ctx.strokeStyle = 'rgba(203,213,225,0.18)'; ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const yy = gy + ((c * 37 + i * 97) % gridH);
        ctx.beginPath(); ctx.moveTo(x + 8, yy); ctx.lineTo(x + cs - 8, yy); ctx.stroke();
      }
      ctx.restore();
    }
    ctx.font = 'bold 34px ' + KR;
    ctx.textAlign = 'center';
    ctx.save();
    ctx.shadowColor = themeHex; ctx.shadowBlur = 18;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText('S P I N N I N G . . .', W / 2, gy + gridH / 2 + 2);
    ctx.restore();
    ctx.textAlign = 'left';
  }

  // 오브/폭탄 오버레이
  if (!spinning && frame && frame.overlays) {
    for (const o of frame.overlays) {
      const cx = gx + o.c * cs + cs / 2, cy = gy + o.r * cs + cs / 2;
      if (game.orbs) orb(ctx, cx, cy, cs, o.v);
      else bomb(ctx, cx, cy, cs, o.v);
    }
  }

  // 문 리스핀 결과 오버레이 (전체 문 배치 표시)
  if (!spinning && frame && frame.moonFeature) {
    ctx.fillStyle = 'rgba(2,6,23,0.72)';
    rr(ctx, gx - 8, gy - 8, gridW + 16, gridH + 16, 14); ctx.fill();
    for (const m of frame.moonFeature.moons) {
      const cx = gx + m.c * cs + cs / 2, cy = gy + m.r * cs + cs / 2;
      moonSymbol(ctx, cx, cy, cs, m.v, hud.bet);
    }
    ctx.font = 'bold 24px ' + KR;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fbbf24';
    const label = frame.moonFeature.full ? 'MOON FEATURE — FULL GRID!' : 'MOON FEATURE!';
    ctx.save(); ctx.shadowColor = '#f59e0b'; ctx.shadowBlur = 14;
    ctx.fillText(label, W / 2, gy - 22 + 14);
    ctx.restore();
    ctx.textAlign = 'left';
  }

  // 리트리거 배너: "+N FREE SPINS!"
  if (!spinning && opts.retrigger) {
    const txt = `+${opts.retrigger} FREE SPINS!`;
    ctx.save();
    ctx.translate(W / 2, gy + gridH * 0.3);
    ctx.rotate(-0.04);
    ctx.font = 'bold 54px ' + KR;
    ctx.textAlign = 'center';
    ctx.shadowColor = '#4ade80'; ctx.shadowBlur = 28;
    ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(2,6,23,0.88)';
    ctx.strokeText(txt, 0, 0);
    ctx.fillStyle = '#4ade80';
    ctx.fillText(txt, 0, 0);
    ctx.restore();
    sparkle(ctx, W / 2 - 200, gy + gridH * 0.18, 14, '#bbf7d0');
    sparkle(ctx, W / 2 + 195, gy + gridH * 0.36, 10, '#bbf7d0');
    ctx.textAlign = 'left';
  }

  // 빅윈 배너 (배수 병기, 티어별 색 · EPIC은 무지개)
  if (!spinning && bigWin) {
    const bw = typeof bigWin === 'string' ? { tier: bigWin } : bigWin; // 구버전 문자열 호환
    const spec = {
      NICE: ['NICE WIN!', '#38bdf8'], BIG: ['BIG WIN!', '#a78bfa'],
      MEGA: ['MEGA WIN!', '#fbbf24'], EPIC: ['EPIC WIN!', null],
    }[bw.tier];
    if (spec) {
      const label = bw.mult ? `x${bw.mult >= 10 ? Math.round(bw.mult) : bw.mult.toFixed(1)} ${spec[0]}` : spec[0];
      ctx.save();
      ctx.translate(W / 2, gy + gridH / 2);
      ctx.rotate(-0.06);
      ctx.font = 'bold 58px ' + KR;
      ctx.textAlign = 'center';
      const tw = ctx.measureText(label).width;
      ctx.shadowColor = spec[1] || '#f472b6'; ctx.shadowBlur = 30;
      ctx.lineWidth = 10; ctx.strokeStyle = 'rgba(2,6,23,0.85)';
      ctx.strokeText(label, 0, 0);
      ctx.fillStyle = spec[1] || rainbowGrad(ctx, -tw / 2, tw / 2, 0);
      ctx.fillText(label, 0, 0);
      ctx.restore();
      if (bw.tier === 'EPIC' || bw.tier === 'MEGA') {
        sparkle(ctx, W / 2 - tw / 2 - 10, gy + gridH / 2 - 34, 16, '#fff7cc');
        sparkle(ctx, W / 2 + tw / 2 + 6, gy + gridH / 2 + 10, 12, '#fff7cc');
        sparkle(ctx, W / 2 - tw / 4, gy + gridH / 2 + 38, 9, '#fff7cc');
      }
      ctx.textAlign = 'left';
    }
  }

  // ---------- 푸터 ----------
  const fy = gy + gridH + 14;
  ctx.font = '15px ' + KR;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('베팅', 26, fy + 12);
  ctx.fillText('잔액', 26, fy + 36);
  ctx.font = 'bold 16px ' + KR;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(fmtNum(hud.bet || 0) + 'P', 70, fy + 12);
  ctx.fillText(fmtNum(hud.balance || 0) + 'P', 70, fy + 36);

  // 스캐터 카운터 (좌측 3행): 이번 스핀에 뜬 무료스핀 코인 개수
  if (!spinning && hud.scatterNeed && hud.scatters != null) {
    const hit = hud.scatters >= hud.scatterNeed;
    const near = !hit && hud.scatters === hud.scatterNeed - 1;
    const col = hit ? '#4ade80' : near ? '#fbbf24' : '#94a3b8';
    starShape(ctx, 34, fy + 60, 24, hit ? '#4ade80' : near ? '#fbbf24' : '#64748b');
    ctx.font = 'bold 15px ' + KR;
    ctx.fillStyle = col;
    ctx.fillText(
      `스캐터 ${hud.scatters}/${hud.scatterNeed}` + (hit ? ' — 프리스핀!' : near ? ' — 1개만 더!' : ''),
      50, fy + 60,
    );
  }

  // WIN 중앙 (배수 병기 + 티어 색상)
  ctx.textAlign = 'center';
  if (!spinning && hud.win > 0) {
    const mult = hud.winMult || (hud.bet ? hud.win / hud.bet : 0);
    const tier = tierOf(mult);
    ctx.font = 'bold 30px ' + KR;
    const winTxt = 'WIN  +' + fmtNum(hud.win) + 'P' + (mult >= 2 ? `  (x${mult >= 10 ? Math.round(mult) : mult.toFixed(1)})` : '');
    ctx.save();
    ctx.shadowColor = tier.color || '#f472b6'; ctx.shadowBlur = 14;
    const tw2 = ctx.measureText(winTxt).width;
    ctx.fillStyle = tier.color || rainbowGrad(ctx, W / 2 - tw2 / 2, W / 2 + tw2 / 2, fy + 24);
    ctx.fillText(winTxt, W / 2, fy + 24);
    ctx.restore();
  } else if (!spinning) {
    ctx.font = 'bold 20px ' + KR;
    ctx.fillStyle = '#475569';
    ctx.fillText(hud.mode === 'lobby' ? 'PRESS SPIN TO PLAY' : 'NO WIN', W / 2, fy + 24);
  }

  // 우측: 세션 누적 (오토/FS)
  ctx.textAlign = 'right';
  if (hud.totalWin != null && (hud.mode === 'auto' || hud.mode === 'fs')) {
    ctx.font = '15px ' + KR; ctx.fillStyle = '#94a3b8';
    ctx.fillText(hud.mode === 'fs' ? '프리스핀 누적' : '오토 누적', W - 26, fy + 12);
    ctx.font = 'bold 18px ' + KR;
    ctx.fillStyle = hud.totalWin >= 0 ? '#4ade80' : '#f87171';
    ctx.fillText((hud.totalWin >= 0 ? '+' : '') + fmtNum(hud.totalWin) + 'P', W - 26, fy + 36);
  }
  ctx.textAlign = 'left';

  return canvas.toBuffer('image/png');
}

module.exports = { drawSlotCanvas };
