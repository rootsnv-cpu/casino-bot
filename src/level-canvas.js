'use strict';

// 레벨 랭크카드 + XP 랭킹 보드 — ui-canvas 프리미티브 재활용(팔레트/배경/아바타/폰트 상속).
const P = require('./ui-canvas').primitives;

// ── 랭크카드 (/레벨) ──
//  o: { discord_id, username, avatarUrl, level, into, need, lifetimeXp, rank, isOwner, isAdmin, titles }
async function drawRankCard(o) {
  P.useTheme(o);
  const C = P.palette();
  const W = 720, H = 300;
  const canvas = P.createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  P.background(ctx, W, H, 'rgba(34,211,238,0.16)');

  P.gtext(ctx, '레벨', 34, 44, P.f(17, 'bold'), C.cyan, 6, 'left', 'middle');
  if (o.isOwner) P.crown(ctx, W - 40, 40, 34, C.gold, 12);
  P.goldLine(ctx, 66, W);

  const img = await P.loadAvatar(o.avatarUrl);
  P.avatarCircle(ctx, img, 110, 176, 64, C.cyan, o.username);

  // 이름 + 칭호 — 우측 순위 배지(rbx=536)와 겹치지 않게 이름 길이 클램프 + 칭호 한계선을 배지 앞(524)으로
  const nm = P.clipName ? P.clipName(o.username, 12) : o.username;
  P.gtext(ctx, nm, 200, 120, P.f(30, 'bold'), C.white, 4, 'left', 'middle');
  try { ctx.font = P.f(30, 'bold'); const unw = ctx.measureText(nm).width; P.titleBadges(ctx, o.titles, 200 + unw + 16, 120, 524); } catch (_) {}

  // 레벨 대형 표기
  P.gtext(ctx, '레벨', 200, 162, P.f(15, 'bold'), C.dim, 0, 'left', 'middle');
  P.gtext(ctx, 'Lv.' + o.level, 250, 166, P.f(40, 'bold'), C.gold, 16, 'left', 'middle');

  // XP 진행바
  const bx = 200, by = 196, bw = 380, bh = 30;
  const pct = o.need > 0 ? Math.max(0, Math.min(1, o.into / o.need)) : 1;
  ctx.fillStyle = 'rgba(255,255,255,0.08)'; P.rr(ctx, bx, by, bw, bh, 15); ctx.fill();
  if (pct > 0) {
    const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    g.addColorStop(0, C.cyan); g.addColorStop(1, C.purple);
    ctx.save(); ctx.shadowColor = C.cyan; ctx.shadowBlur = 12;
    ctx.fillStyle = g; P.rr(ctx, bx, by, Math.max(bh, bw * pct), bh, 15); ctx.fill(); ctx.restore();
  }
  P.gtext(ctx, `${o.into.toLocaleString()} / ${o.need.toLocaleString()} P`, bx + bw / 2, by + bh / 2, P.f(15, 'bold'), C.white, 4, 'center', 'middle');

  // 보유 포인트 (레벨=포인트 기반)
  P.gtext(ctx, `보유 ${Number(o.balance || 0).toLocaleString()} P · ${Math.floor(pct * 100)}%`, bx, by + bh + 26, P.f(14, 'bold'), C.dim, 0, 'left', 'middle');

  // 순위 배지
  const rankStr = o.rank > 0 ? o.rank + '위' : '순위 밖';
  const rankCol = o.rank === 1 ? C.gold : o.rank === 2 ? C.silver : o.rank === 3 ? C.bronze : C.purple;
  const rbw = 150, rbx = W - rbw - 34, rby = 90, rbh = 66;
  ctx.save(); ctx.shadowColor = rankCol; ctx.shadowBlur = 14;
  ctx.strokeStyle = rankCol; ctx.lineWidth = 2; P.rr(ctx, rbx, rby, rbw, rbh, 14); ctx.stroke(); ctx.restore();
  P.gtext(ctx, '서버 순위', rbx + rbw / 2, rby + 20, P.f(13, 'bold'), C.dim, 0, 'center', 'middle');
  P.gtext(ctx, rankStr, rbx + rbw / 2, rby + 44, P.f(26, 'bold'), rankCol, 8, 'center', 'middle');

  return canvas.toBuffer('image/png');
}

// ── XP 랭킹 보드 (/랭킹) ──
//  o: { title, entries:[{name, valueLabel}], page, totalPages, bgId, isOwner, isAdmin }
async function drawXpBoard(o) {
  P.useTheme(o);
  const C = P.palette();
  const rows = o.entries || [];
  const W = 720, top = 86, rowH = 42, H = top + rows.length * rowH + 24;
  const canvas = P.createCanvas(W, Math.max(H, 160));
  const ctx = canvas.getContext('2d');
  P.background(ctx, W, canvas.height, 'rgba(47,191,132,0.16)');

  P.gtext(ctx, o.title || '랭킹', 34, 44, P.f(20, 'bold'), C.purple, 8, 'left', 'middle');
  if (o.totalPages > 1) P.gtext(ctx, `${o.page}/${o.totalPages}`, W - 34, 44, P.f(15, 'bold'), C.dim, 0, 'right', 'middle');
  P.goldLine(ctx, 66, W);

  if (!rows.length) {
    P.gtext(ctx, '아직 집계된 유저가 없어요.', W / 2, 120, P.f(16, 'bold'), C.dim, 0, 'center', 'middle');
    return canvas.toBuffer('image/png');
  }

  const medal = ['#D8C79B', '#cbd5e1', '#C2A878'];
  rows.forEach((r, i) => {
    const y = top + i * rowH;
    const rank = r.rank;
    const col = rank <= 3 ? medal[rank - 1] : C.white;
    ctx.fillStyle = (i % 2 === 0) ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.015)';
    P.rr(ctx, 24, y, W - 48, rowH - 6, 10); ctx.fill();
    P.gtext(ctx, rank + '위', 46, y + (rowH - 6) / 2, P.f(17, 'bold'), col, rank <= 3 ? 8 : 0, 'left', 'middle');
    P.gtext(ctx, P.clipName(r.name, 12), 120, y + (rowH - 6) / 2, P.f(18, 'bold'), C.white, 0, 'left', 'middle');
    P.gtext(ctx, r.valueLabel, W - 46, y + (rowH - 6) / 2, P.f(17, 'bold'), C.gold, 6, 'right', 'middle');
  });

  return canvas.toBuffer('image/png');
}

module.exports = { drawRankCard, drawXpBoard };
