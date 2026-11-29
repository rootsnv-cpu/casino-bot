'use strict';

// ─────────────────────────────────────────────────────────────
//  PREMIUM DARK — 전 캔버스 공용 팔레트 (2026-11-29)
//  근흑(#0C0E0D) + 에메랄드(#2FBF84) + 샴페인(#D8C79B).
//  TG 미니앱/게임봇과 동일 언어 → 생태계 브랜드 일관성.
//  · 기존 14개 캔버스는 테마 hex를 이 값들로 일괄 remap했다(배경/골드/퍼플).
//    의미색(win=초록 #22c55e / lose=빨강 #ef4444 / 플레이어=blue)은 보존.
//  · 신규 캔버스·향후 수정은 이 파일을 단일 소스로 참조.
// ─────────────────────────────────────────────────────────────

const PALETTE = {
  // 배경 (근흑, 살짝 웜)
  bg0:    '#0C0E0D',   // 메인 배경 상단
  bg1:    '#0A0B0C',   // 중단
  bg2:    '#050607',   // 하단/비네트
  panel:  '#16191A',   // 카드/패널 면
  panel2: '#1A1D20',   // 패널 보더/하이라이트
  felt:   '#0D1A14',   // 카드테이블 펠트(딥 에메랄드-블랙)

  // 브랜드 액센트
  emerald:   '#2FBF84',   // 주 액센트(구 퍼플 대체)
  emeraldHi: '#5FD3A0',   // 밝은 에메랄드
  emeraldLo: '#1E8A5E',   // 어두운 에메랄드(그림자/보더)

  champagne:   '#D8C79B',   // 보조 액센트/골드 대체(강조 텍스트·테두리)
  champagneHi: '#EDE0BC',   // 밝은 샴페인(하이라이트)
  champagneLo: '#A98D52',   // 어두운 샴페인(그림자)

  // 의미색 (보존 — 상태 전달용)
  win:   '#22c55e',
  lose:  '#ef4444',
  info:  '#3b82f6',
  push:  '#94a3b8',

  // 텍스트
  text:    '#F3F1EA',   // 기본 밝은 텍스트(살짝 웜 화이트)
  textDim: '#9AA0A0',   // 보조 텍스트
  white:   '#FFFFFF',
};

// 공용 배경: 근흑 세로 그라데이션 + 중앙 상단 에메랄드 글로우 + 하단 비네트
function background(ctx, W, H) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, PALETTE.bg0);
  g.addColorStop(0.55, PALETTE.bg1);
  g.addColorStop(1, PALETTE.bg2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 상단 중앙 은은한 에메랄드 글로우
  const rg = ctx.createRadialGradient(W / 2, H * 0.12, 0, W / 2, H * 0.12, W * 0.7);
  rg.addColorStop(0, 'rgba(47,191,132,0.10)');
  rg.addColorStop(1, 'rgba(47,191,132,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, W, H * 0.7);

  // 하단 비네트
  const vg = ctx.createLinearGradient(0, H * 0.6, 0, H);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
}

// 얇은 샴페인 디바이더 라인
function divider(ctx, x, y, w) {
  const lg = ctx.createLinearGradient(x, y, x + w, y);
  lg.addColorStop(0, 'rgba(216,199,155,0)');
  lg.addColorStop(0.5, 'rgba(216,199,155,0.55)');
  lg.addColorStop(1, 'rgba(216,199,155,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(x, y, w, 1.5);
}

module.exports = { PALETTE, background, divider };
