'use strict';

const { createCanvas } = require('@napi-rs/canvas');
const { drawCard } = require('./blackjack-canvas');

// 하이로우 게임 보드 렌더
// opts: { history: [{c,p,m,r}], current, mult, bet, payout, steps, maxSteps, bust }
function drawHighlowCanvas(opts) {
  const W = 720, H = 300;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // 배경
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#0f2740');
  grad.addColorStop(1, '#0a1a2c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = opts.bust ? '#ef4444' : '#1e4066';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, W - 3, H - 3);

  // 좌측 정보
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#93c5fd';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('HIGH-LOW', 28, 44);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '16px sans-serif';
  ctx.fillText(`스텝  ${opts.steps}${opts.maxSteps ? ' / ' + opts.maxSteps : ''}`, 28, 82);
  ctx.fillText(`베팅  ${opts.bet.toLocaleString()}P`, 28, 108);
  ctx.fillStyle = '#fbbf24';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(`x${opts.mult.toFixed(2)}`, 28, 148);
  ctx.fillStyle = '#86efac';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText(`${opts.payout.toLocaleString()}P`, 28, 176);

  if (opts.bust) {
    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('BUST!', 28, 226);
  }

  // 현재 카드 (우측 크게)
  const CW = 118, CH = 168;
  const curX = W - CW - 36, curY = (H - CH) / 2;
  ctx.save();
  if (opts.bust) {
    ctx.shadowColor = '#ef4444';
    ctx.shadowBlur = 18;
  } else {
    ctx.shadowColor = '#fbbf24';
    ctx.shadowBlur = 12;
  }
  drawCard(ctx, opts.current, curX, curY, CW, CH, false);
  ctx.restore();

  // 히스토리 스트립 (중앙, 최근 8장)
  const hist = (opts.history || []).slice(-8);
  const SW = 46, SH = 66, GAP = 10;
  const stripX = 210;
  const stripY = H - SH - 26;
  ctx.textAlign = 'center';
  hist.forEach((h, i) => {
    const x = stripX + i * (SW + GAP);
    drawCard(ctx, h.c, x, stripY, SW, SH, false);
    ctx.fillStyle = h.p === 'H' ? '#4ade80' : h.p === 'T' ? '#fbbf24' : '#f87171';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(h.p === 'H' ? '▲' : h.p === 'T' ? '◆' : '▼', x + SW / 2, stripY - 8);
  });

  // 히스토리 → 현재 카드 화살표
  if (hist.length) {
    const lastX = stripX + hist.length * (SW + GAP);
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 22px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('➜', lastX + 12, stripY + SH / 2);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#475569';
  ctx.font = '12px sans-serif';
  ctx.fillText('타이 = 하우스 승 · 스텝당 배당 0.96÷확률', 210, 32);

  return canvas.toBuffer('image/png');
}

module.exports = { drawHighlowCanvas };
