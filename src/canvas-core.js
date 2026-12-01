'use strict';

// ─────────────────────────────────────────────────────────────
//  canvas-core — 전 캔버스 공용 드로잉 커널 (2026-11-30)
//  · 한글/이모지 폰트 등록을 여기서 1회만 수행(기존 13개 캔버스 복붙 대체).
//  · 테마 비의존 순수 프리미티브(색은 인자로 받음)를 단일 정준 구현으로 export.
//  · PALETTE(canvas-theme)를 재노출 → 고아였던 테마 모듈을 실제 단일 소스로 연결.
//  주의: 팔레트 스위칭(PINK)·배경·배지·avatarCircle 등 테마결합 위젯은 ui-canvas에 유지
//        (기존 카드 룩 무회귀). 신규 코드는 여기 프리미티브 + PALETTE를 쓴다.
// ─────────────────────────────────────────────────────────────

const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');
const { PALETTE } = require('./canvas-theme');

// ── 폰트 등록 (서버 Noto CJK / 로컬 맑은고딕) — 단일 alias 'CKR' ──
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
    if (fsMod.existsSync(p)) {
      GlobalFonts.registerFromPath(p, 'CKR');
      KR = 'CKR, NotoEmoji, sans-serif';
      try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {}
      break;
    }
  }
} catch (_) { /* noop */ }

// ── 폰트 문자열 헬퍼: f(28,'bold') → 'bold 28px CKR, ...' ──
function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }

// ── 라운드 사각형 패스 ──
function rr(ctx, x, y, w, h, r) {
  if (w <= 0 || h <= 0) return;
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ── 텍스트 (마크다운 볼드 ** 제거, 선택 글로우) ──
function gtext(ctx, t, x, y, font, color, blur, align, base, ls) {
  t = String(t).replace(/\*\*/g, '');
  ctx.save();
  ctx.font = font; ctx.fillStyle = color;
  ctx.textAlign = align || 'left'; ctx.textBaseline = base || 'alphabetic';
  if (ls != null) { try { ctx.letterSpacing = ls + 'px'; } catch (_) {} }
  if (blur) {
    ctx.shadowColor = color; ctx.shadowBlur = blur;            // 호출부 지정 컬러 글로우(네온 등) 유지
  } else {
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1; // 기본 대비 그림자(가독성, 레이아웃 영향 0)
  }
  ctx.fillText(t, x, y);
  ctx.restore();
}
// 일부 게임 캔버스가 쓰던 이름 — 동일 시그니처 별칭
const glowText = gtext;

// ── 번개 벡터 ── cx,cy=중심, h=높이
function bolt(ctx, cx, cy, h, color, glow) {
  const u = h / 100;
  ctx.save(); ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(6 * u, -50 * u); ctx.lineTo(-14 * u, 8 * u); ctx.lineTo(-2 * u, 8 * u);
  ctx.lineTo(-10 * u, 50 * u); ctx.lineTo(16 * u, -10 * u); ctx.lineTo(2 * u, -10 * u);
  ctx.lineTo(12 * u, -50 * u); ctx.closePath();
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color; ctx.fill(); ctx.restore();
}

// ── 왕관 벡터 (오너 배지용) ── cx,cy=중심, w=폭
function crown(ctx, cx, cy, w, color, glow) {
  const h = w * 0.72;
  ctx.save(); ctx.translate(cx - w / 2, cy - h / 2);
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(w, h);
  ctx.lineTo(w, h * 0.30);
  ctx.lineTo(w * 0.72, h * 0.58);
  ctx.lineTo(w * 0.5, h * 0.06);
  ctx.lineTo(w * 0.28, h * 0.58);
  ctx.lineTo(0, h * 0.30);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = color;
  ctx.fillRect(0, h * 0.82, w, h * 0.18);
  ctx.restore();
}

// ── 방패 벡터 (관리자 배지용) ── cx,cy=중심, w=폭
function shield(ctx, cx, cy, w, color, glow) {
  const h = w * 1.08;
  ctx.save(); ctx.translate(cx, cy);
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -h / 2);
  ctx.lineTo(w / 2, -h / 2 + h * 0.24);
  ctx.lineTo(w / 2, h * 0.08);
  ctx.quadraticCurveTo(w / 2, h * 0.42, 0, h / 2);
  ctx.quadraticCurveTo(-w / 2, h * 0.42, -w / 2, h * 0.08);
  ctx.lineTo(-w / 2, -h / 2 + h * 0.24);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

// ── 별 벡터 (칭호 배지용) ── cx,cy=중심, w=폭
function star(ctx, cx, cy, w, color, glow) {
  const r = w / 2, ri = r * 0.42;
  ctx.save(); ctx.translate(cx, cy);
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color; ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = (i % 2 === 0) ? r : ri;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const px = Math.cos(a) * rad, py = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath(); ctx.fill(); ctx.restore();
}

// ── 검 벡터 (무기 아이콘, ⚔️ 이모지 대체) ── cx,cy=중심, w=폭
function sword(ctx, cx, cy, w, color, glow) {
  const h = w * 1.2;
  ctx.save(); ctx.translate(cx, cy);
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color;
  const bw = w * 0.12;          // 날 반폭
  const top = -h / 2;
  const guardY = h * 0.18;      // 십자 가드 위치
  // 날 (뾰족한 끝 → 가드)
  ctx.beginPath();
  ctx.moveTo(0, top);
  ctx.lineTo(bw, top + h * 0.14);
  ctx.lineTo(bw, guardY);
  ctx.lineTo(-bw, guardY);
  ctx.lineTo(-bw, top + h * 0.14);
  ctx.closePath(); ctx.fill();
  // 가드(가로바) · 손잡이 · 폼멜
  ctx.fillRect(-w * 0.45, guardY, w * 0.9, h * 0.075);
  ctx.fillRect(-bw * 0.9, guardY + h * 0.075, bw * 1.8, h * 0.24);
  ctx.beginPath(); ctx.arc(0, guardY + h * 0.33, w * 0.1, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// ── 레인보우 그라디언트 (전설 티어) ──
function rainbowGrad(ctx, x, y, w) {
  const g = ctx.createLinearGradient(x, y, x + w, y);
  g.addColorStop(0, '#f43f5e'); g.addColorStop(0.25, '#D8B88A');
  g.addColorStop(0.5, '#E2D3A4'); g.addColorStop(0.7, '#22c55e');
  g.addColorStop(0.85, '#22d3ee'); g.addColorStop(1, '#2FBF84');
  return g;
}

// ── 아바타 URL → 이미지 (실패 시 null) ──
async function loadAvatar(url) {
  if (!url) return null;
  try {
    const res = await fetch(url);
    const buf = Buffer.from(await res.arrayBuffer());
    return await loadImage(buf);
  } catch (_) { return null; }
}

module.exports = {
  createCanvas, loadImage, GlobalFonts, PALETTE, KR,
  f, rr, gtext, glowText, bolt, crown, shield, star, sword, rainbowGrad, loadAvatar,
};
