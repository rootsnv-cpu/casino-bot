'use strict';

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { drawCard } = require('./blackjack-canvas');
const OG = require('./owner-bg'); // 봇 오너 전용 banner 배경

// 한글 폰트 등록 (blackjack-canvas가 이미 등록했으면 재사용됨)
let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = [
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
    '/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc',
    'C:\\Windows\\Fonts\\malgunbd.ttf', 'C:\\Windows\\Fonts\\malgun.ttf',
  ];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'HdKR'); KR = 'HdKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

// ============================================================
//  ♠ NFL Exclusive Casino Hold'em — 캔버스
//  opts: phase('flop'|'result'), playerHole, dealerHole, community,
//        ante, call, aa, balance, outcome, resultText,
//        playerName, dealerName, dealerQual, aaName, aaWin, aaMult, net
// ============================================================
const W = 920, H = 566, PAD = 24, HEADER_H = 68;
const C = {
  gold: '#D8C79B', purple: '#2FBF84', cyan: '#22d3ee', green: '#22c55e',
  red: '#ef4444', blue: '#3b82f6', white: '#f8fafc', dim: 'rgba(248,250,252,0.5)',
};

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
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
function gtext(ctx, t, x, y, font, color, blur, align, base) {
  t = String(t).replace(/\*\*/g, '');
  ctx.save();
  ctx.font = font; ctx.fillStyle = color;
  ctx.textAlign = align || 'left'; ctx.textBaseline = base || 'alphabetic';
  if (blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
  ctx.fillText(t, x, y); ctx.restore();
}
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

// 카드 한 줄 (중앙정렬)
function cardRow(ctx, cards, hiddenMask, cx, y, cw, ch, gap) {
  const totalW = cards.length * cw + (cards.length - 1) * gap;
  const sx = cx - totalW / 2;
  for (let i = 0; i < cards.length; i++) {
    drawCard(ctx, cards[i], sx + i * (cw + gap), y, cw, ch, hiddenMask[i]);
  }
}

// 섹션 틴트 박스
function sectionBox(ctx, x, y, w, h, borderCol, glow) {
  ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, x, y, w, h, 12); ctx.fill();
  ctx.save();
  if (glow) { ctx.shadowColor = borderCol; ctx.shadowBlur = glow; }
  ctx.strokeStyle = borderCol; ctx.lineWidth = glow ? 2.2 : 1.2;
  rr(ctx, x, y, w, h, 12); ctx.stroke(); ctx.restore();
}

function outcomeColor(outcome) {
  if (outcome === 'win' || outcome === 'no_qualify') return C.green;
  if (outcome === 'push') return '#94a3b8';
  if (outcome === 'lose' || outcome === 'fold') return C.red;
  return C.gold;
}

function drawHoldemCanvas(opts) {
  const phase = opts.phase || 'flop';
  const playerHole = opts.playerHole || [];
  const dealerHole = opts.dealerHole || [];
  const community = opts.community || [];
  const ante = opts.ante || 0;
  const call = opts.call || 0;
  const aa = opts.aa || 0;
  const balance = opts.balance != null ? opts.balance : 0;
  const outcome = opts.outcome || null;
  const resultText = opts.resultText || '';
  const isResult = phase === 'result';
  const oc = outcomeColor(outcome);

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // 배경
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0f1f14'); bg.addColorStop(0.5, '#0A0B0D'); bg.addColorStop(1, '#050607');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  if (opts.bgId) OG.drawUserBg(ctx, W, H, opts.bgId); // 커스텀 배경 유저
  const rg = ctx.createRadialGradient(W / 2, 30, 20, W / 2, 30, W * 0.7);
  rg.addColorStop(0, 'rgba(34,197,94,0.14)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W, 280);

  // 헤더
  const hg = ctx.createLinearGradient(0, 0, W, 0);
  hg.addColorStop(0, '#0D1A14'); hg.addColorStop(0.5, '#14301f'); hg.addColorStop(1, '#0D1A14');
  ctx.fillStyle = hg; ctx.fillRect(0, 0, W, HEADER_H);
  const lg = ctx.createLinearGradient(0, 0, W, 0);
  lg.addColorStop(0, 'rgba(216,199,155,0)'); lg.addColorStop(0.5, C.gold); lg.addColorStop(1, 'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(0, HEADER_H - 3, W, 3);
  bolt(ctx, PAD + 16, HEADER_H / 2 + 2, 44, C.gold, 12);
  gtext(ctx, 'N F L   E X C L U S I V E', PAD + 38, HEADER_H / 2 - 16, f(11, 'bold'), C.cyan, 6, 'left', 'middle');
  gtext(ctx, "CASINO HOLD'EM", PAD + 38, HEADER_H / 2 + 8, f(22, 'bold'), C.gold, 12, 'left', 'middle');

  // 상태 배지
  const badge = phase === 'flop' ? 'FLOP · 콜/폴드'
    : outcome === 'win' ? 'WIN' : outcome === 'no_qualify' ? '딜러 노퀄 · WIN'
    : outcome === 'push' ? 'PUSH' : outcome === 'fold' ? 'FOLD' : 'LOSE';
  const bcol = phase === 'flop' ? C.cyan : oc;
  ctx.font = f(14, 'bold');
  const bw = ctx.measureText(badge).width + 26;
  ctx.save(); ctx.shadowColor = bcol; ctx.shadowBlur = 12;
  ctx.strokeStyle = bcol; ctx.lineWidth = 1.5; rr(ctx, W - PAD - bw, HEADER_H / 2 - 16, bw, 32, 16); ctx.stroke(); ctx.restore();
  gtext(ctx, badge, W - PAD - bw / 2, HEADER_H / 2, f(14, 'bold'), bcol, 0, 'center', 'middle');

  const cw = 66, ch = 92, gap = 10;
  const midX = W / 2;

  // ── 딜러 ──
  const dealerY = HEADER_H + 14;
  const secW = W - PAD * 2, dsecH = 128;
  const dBorder = isResult ? (outcome === 'lose' || outcome === 'fold' ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.35)') : 'rgba(239,68,68,0.28)';
  sectionBox(ctx, PAD, dealerY, secW, dsecH, dBorder, 0);
  gtext(ctx, 'DEALER', PAD + 16, dealerY + 20, f(14, 'bold'), C.red, 0, 'left', 'middle');
  if (isResult) {
    const qtxt = opts.dealerQual ? opts.dealerName : '노퀄리파이 (페어4 미만)';
    gtext(ctx, qtxt, W - PAD - 16, dealerY + 20, f(18, 'bold'), opts.dealerQual ? C.white : C.dim, 4, 'right', 'middle');
    // 같은 족보에서 딜러가 킥커/페어 등으로 이긴 경우
    if (opts.outcome === 'lose' && opts.tieNote && opts.tieNote.winner === 'dealer') {
      gtext(ctx, '(' + opts.tieNote.text + ')', W - PAD - 16, dealerY + 44, f(14, 'bold'), C.gold, 4, 'right', 'middle');
    }
  }
  const dealerHidden = dealerHole.map(() => !isResult);
  cardRow(ctx, dealerHole.length ? dealerHole : ['??', '??'], dealerHidden, midX, dealerY + 30, cw, ch, gap);

  // ── 커뮤니티 ──
  const commY = dealerY + dsecH + 12;
  const csecH = 128;
  sectionBox(ctx, PAD, commY, secW, csecH, 'rgba(216,199,155,0.28)', isResult ? 0 : 0);
  gtext(ctx, 'COMMUNITY', PAD + 16, commY + 20, f(14, 'bold'), C.gold, 6, 'left', 'middle');
  const commHidden = community.map((_, i) => (phase === 'flop' ? i >= 3 : false));
  cardRow(ctx, community, commHidden, midX, commY + 30, cw, ch, gap);

  // ── 플레이어 ──
  const playerY = commY + csecH + 12;
  const psecH = 128;
  const pBorder = isResult ? (outcome === 'win' || outcome === 'no_qualify' ? 'rgba(34,197,94,0.5)' : outcome === 'push' ? 'rgba(148,163,184,0.4)' : 'rgba(239,68,68,0.4)') : 'rgba(59,130,246,0.32)';
  sectionBox(ctx, PAD, playerY, secW, psecH, pBorder, isResult && (outcome === 'win' || outcome === 'no_qualify') ? 14 : 0);
  gtext(ctx, 'PLAYER', PAD + 16, playerY + 20, f(14, 'bold'), C.blue, 0, 'left', 'middle');
  if (isResult && opts.playerName) {
    gtext(ctx, opts.playerName, W - PAD - 16, playerY + 20, f(19, 'bold'), oc, 6, 'right', 'middle');
    // 같은 족보에서 플레이어가 킥커/페어 등으로 이긴 경우
    if (opts.outcome === 'win' && opts.tieNote && opts.tieNote.winner === 'player') {
      gtext(ctx, '(' + opts.tieNote.text + ')', W - PAD - 16, playerY + 44, f(14, 'bold'), C.gold, 4, 'right', 'middle');
    }
  }
  cardRow(ctx, playerHole, playerHole.map(() => false), midX, playerY + 30, cw, ch, gap);

  // ── 푸터 ──
  const footerY = playerY + psecH + 12;
  const fsecH = H - footerY - 14;
  ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, PAD, footerY, secW, fsecH, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(216,199,155,0.2)'; ctx.lineWidth = 1; rr(ctx, PAD, footerY, secW, fsecH, 12); ctx.stroke();
  const fcy = footerY + fsecH / 2;
  let cx = PAD + 18;
  const stat = (label, val, col) => {
    gtext(ctx, label, cx, fcy - 9, f(11, 'bold'), C.dim, 0, 'left', 'middle');
    const vs = val.toLocaleString() + 'P';
    gtext(ctx, vs, cx, fcy + 11, f(17, 'bold'), col, 0, 'left', 'middle');
    ctx.font = f(17, 'bold');
    cx += Math.max(ctx.measureText(vs).width, ctx.measureText(label).width) + 30;
  };
  stat('ANTE', ante, C.gold);
  if (call > 0) stat('CALL', call, C.purple);
  if (aa > 0) stat('AA', aa, C.cyan);
  stat('잔액', balance, C.white);

  // 결과 텍스트 (우측)
  if (isResult && resultText) {
    gtext(ctx, resultText, W - PAD - 16, fcy, f(20, 'bold'), oc, 14, 'right', 'middle');
  } else if (phase === 'flop') {
    gtext(ctx, 'Call = Ante ×2 추가', W - PAD - 16, fcy, f(14, 'bold'), C.dim, 0, 'right', 'middle');
  }

  if (opts && opts.pink) { const _pg = canvas.getContext('2d'); _pg.fillStyle = 'rgba(244,114,182,0.13)'; _pg.fillRect(0, 0, canvas.width, canvas.height); }
  return canvas.toBuffer('image/png');
}

module.exports = { drawHoldemCanvas };
