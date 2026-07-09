'use strict';

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

// ── 한글 폰트 등록 (Noto CJK) ──
try { GlobalFonts.registerFromPath('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 'NotoKR'); } catch (_) {}
try { GlobalFonts.registerFromPath('/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 'NotoKRB'); } catch (_) {}

const C = {
  bg1:    '#0d1a0d',
  bg2:    '#0a140a',
  border: '#2d5a2d',
  gold:   '#f5c518',
  white:  '#ffffff',
  muted:  'rgba(255,255,255,0.55)',
  line:   'rgba(255,255,255,0.10)',
};

const fmt = (n) => Math.round(n).toLocaleString();

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * s: { balance, timeStr }
 */
function drawBankCanvas(s) {
  const W = 900, H = 300;
  const cv = createCanvas(W, H);
  const ctx = cv.getContext('2d');
  const PADX = 44;
  const CX = W / 2;

  // 배경
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, C.bg1);
  bg.addColorStop(1, C.bg2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 외곽 패널
  ctx.lineWidth = 2;
  ctx.strokeStyle = C.border;
  roundRect(ctx, 14, 14, W - 28, H - 28, 22);
  ctx.stroke();

  // ── 헤더 ──
  ctx.fillStyle = C.gold;
  ctx.beginPath();
  ctx.arc(PADX + 16, 54, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.bg1;
  ctx.font = '20px NotoKRB';
  ctx.textAlign = 'center';
  ctx.fillText('₩', PADX + 16, 61);

  ctx.textAlign = 'left';
  ctx.fillStyle = C.white;
  ctx.font = '28px NotoKRB';
  ctx.fillText('서버 운영기금 현황', PADX + 44, 63);

  // 구분선
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(PADX, 92); ctx.lineTo(W - PADX, 92); ctx.stroke();

  // ── 잔액 (가운데 크게) ──
  ctx.textAlign = 'center';
  ctx.fillStyle = C.muted;
  ctx.font = '22px NotoKR';
  ctx.fillText('현재 운영기금 잔액', CX, 150);

  ctx.fillStyle = C.gold;
  ctx.font = '76px NotoKRB';
  ctx.fillText(fmt(s.balance) + ' P', CX, 228);

  // ── 푸터 ──
  ctx.textAlign = 'left';
  ctx.fillStyle = C.muted;
  ctx.font = '15px NotoKR';
  ctx.fillText('게임 · 송금 수수료 5% 자동 적립', PADX, H - 26);
  ctx.textAlign = 'right';
  ctx.fillText('KST ' + s.timeStr + ' · 30초마다 자동 갱신', W - PADX, H - 26);
  ctx.textAlign = 'left';

  return cv.toBuffer('image/png');
}

module.exports = { drawBankCanvas };
