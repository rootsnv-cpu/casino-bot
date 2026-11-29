'use strict';

// 마카롱 시세 그래프 — 5등급 24h 라인차트(각 등급 자기 밴드 내 정규화) + 현재가 범례.
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const config = require('./config');
const market = require('./market');

let KR = 'sans-serif';
try {
  const fs = require('fs');
  for (const p of ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 'C:\\Windows\\Fonts\\malgunbd.ttf', 'C:\\Windows\\Fonts\\malgun.ttf']) {
    if (fs.existsSync(p)) { GlobalFonts.registerFromPath(p, 'EcoKR'); KR = 'EcoKR, sans-serif'; break; }
  }
} catch (_) {}

const COLORS = { common: '#22c55e', super: '#3b82f6', legend: '#a855f7', heaven: '#fbbf24', dia: '#22d3ee' };

function renderMarket() {
  const grades = config.load('macaron').grades;
  const mcfg = config.load('macaron').market;
  const W = 820, H = 420, padL = 60, padR = 220, padT = 56, padB = 40;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');

  // 배경
  ctx.fillStyle = '#0c0e0d'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f8fafc'; ctx.font = `bold 26px ${KR}`;
  ctx.fillText('🧁 마카롱 시세 — 최근 24시간', padL, 36);

  const plotW = W - padL - padR, plotH = H - padT - padB;
  // 격자
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { const y = padT + plotH * i / 4; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke(); }

  for (const g of grades) {
    const hist = market.getHistory(g.grade, 24);
    const col = COLORS[g.grade] || '#fff';
    const lo = mcfg.min_price[g.grade], hi = mcfg.max_price[g.grade];
    const norm = (p) => 1 - (p - lo) / (hi - lo || 1); // 0=top
    ctx.strokeStyle = col; ctx.lineWidth = 2.4; ctx.beginPath();
    if (hist.length >= 2) {
      hist.forEach((pt, i) => {
        const x = padL + plotW * i / (hist.length - 1);
        const y = padT + plotH * Math.max(0, Math.min(1, norm(pt.price)));
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
    } else {
      const cur = market.getPrice(g.grade); const y = padT + plotH * Math.max(0, Math.min(1, norm(cur)));
      ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y);
    }
    ctx.stroke();
  }

  // 범례 (현재가)
  const prices = market.getPrices();
  let ly = padT + 4;
  ctx.font = `bold 18px ${KR}`;
  for (const g of grades) {
    const col = COLORS[g.grade] || '#fff';
    ctx.fillStyle = col; ctx.fillRect(W - padR + 10, ly, 16, 16);
    ctx.fillStyle = '#f8fafc'; ctx.textAlign = 'left';
    ctx.fillText(`${g.emoji} ${g.label}`, W - padR + 34, ly + 14);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`${prices[g.grade].toLocaleString()}P`, W - padR + 34, ly + 36);
    ly += 58;
  }
  return canvas.toBuffer('image/png');
}

module.exports = { renderMarket };
