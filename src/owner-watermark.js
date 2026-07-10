// src/owner-watermark.js — 오너가 친 게임 캔버스(블랙잭/가위바위보)에 프사 배경 워터마크 + OWNER 스탬프.
// 화이트리스트(WATERMARK_FILES)에 든 파일명만 처리. 바카라/경마/뱅크패널 등 공용은 제외.
// 완성 PNG Buffer를 받아 워터마크 얹은 새 Buffer 반환. 실패해도 호출측에서 원본 유지하게 throw는 최소화.

const { createCanvas, loadImage } = require('@napi-rs/canvas');
const fetch = require('node-fetch');

const WATERMARK_FILES = new Set(['blackjack.png', 'rps.png']);

// 오너 아바타 이미지 1시간 캐시 (매 게임마다 네트워크 fetch 방지)
let _cache = { url: null, img: null, ts: 0 };
async function getAvatar(url) {
  const now = Date.now();
  if (_cache.img && _cache.url === url && now - _cache.ts < 3600e3) return _cache.img;
  const r = await fetch(url);
  const b = await r.buffer();
  const img = await loadImage(b);
  _cache = { url, img, ts: now };
  return img;
}

async function stampOwnerWatermark(pngBuffer, avatarURL) {
  const base = await loadImage(pngBuffer);
  const W = base.width, H = base.height;
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.drawImage(base, 0, 0, W, H); // 원본 게임 이미지

  // 프사 타일 배경 워터마크 (C안, 아주 은은 .08) — 아바타 로드 실패해도 OWNER 텍스트는 표시
  try {
    const av = await getAvatar(avatarURL);
    ctx.save();
    ctx.globalAlpha = 0.08;
    const s = Math.max(60, Math.round(Math.min(W, H) * 0.36));
    for (let y = -10; y < H; y += s) {
      for (let x = -10; x < W; x += s) ctx.drawImage(av, x, y, s - 8, s - 8);
    }
    ctx.restore();
  } catch (e) { /* 아바타 실패 무시 */ }

  // 우하단 OWNER (골드 + 그림자)
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.font = 'bold ' + Math.max(14, Math.round(H * 0.06)) + 'px sans-serif';
  ctx.textAlign = 'right';
  ctx.shadowColor = 'rgba(0,0,0,0.85)';
  ctx.shadowBlur = 4; ctx.shadowOffsetX = 1; ctx.shadowOffsetY = 1;
  ctx.fillStyle = '#FFD700';
  ctx.fillText('OWNER', W - 14, H - 14);
  ctx.restore();

  return c.toBuffer('image/png');
}

module.exports = { stampOwnerWatermark, WATERMARK_FILES };
