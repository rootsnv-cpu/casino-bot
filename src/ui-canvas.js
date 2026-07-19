'use strict';

const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');

// 한글 폰트 등록 (서버 Noto CJK / 로컬 맑은고딕)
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
    if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'UiKR'); KR = 'UiKR, sans-serif'; break; }
  }
} catch (_) { /* noop */ }

// ============================================================
//  공용 UI 캔버스 — 잔액 / 리더보드 / 채팅 잭팟 (프리미엄 네온 룩)
//  이모지 없이 벡터. 바카라 캔버스와 톤 통일.
// ============================================================
const C = {
  gold:'#fbbf24', gold2:'#f59e0b', purple:'#a855f7', cyan:'#22d3ee',
  green:'#22c55e', red:'#ef4444', white:'#f8fafc',
  dim:'rgba(248,250,252,0.55)', faint:'rgba(255,255,255,0.08)',
  silver:'#cbd5e1', bronze:'#d8a05a',
};

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) {
  if (w <= 0 || h <= 0) return;
  r = Math.min(r, w/2, h/2);
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.arcTo(x+w, y, x+w, y+h, r);
  ctx.arcTo(x+w, y+h, x, y+h, r);
  ctx.arcTo(x, y+h, x, y, r);
  ctx.arcTo(x, y, x+w, y, r);
  ctx.closePath();
}
function gtext(ctx, t, x, y, font, color, blur, align, base) {
  t = String(t).replace(/\*\*/g, ''); // 캔버스는 마크다운 볼드 미지원 → ** 제거
  ctx.save();
  ctx.font = font; ctx.fillStyle = color;
  ctx.textAlign = align || 'left'; ctx.textBaseline = base || 'alphabetic';
  if (blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
  ctx.fillText(t, x, y);
  ctx.restore();
}
function bolt(ctx, cx, cy, h, color, glow) {
  const u = h/100;
  ctx.save(); ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(6*u,-50*u); ctx.lineTo(-14*u,8*u); ctx.lineTo(-2*u,8*u);
  ctx.lineTo(-10*u,50*u); ctx.lineTo(16*u,-10*u); ctx.lineTo(2*u,-10*u);
  ctx.lineTo(12*u,-50*u); ctx.closePath();
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color; ctx.fill(); ctx.restore();
}
// 왕관 벡터 (봇 오너 배지용, 이모지 미사용) — cx,cy=중심, w=폭
function crown(ctx, cx, cy, w, color, glow) {
  const h = w * 0.72;
  ctx.save(); ctx.translate(cx - w/2, cy - h/2);
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, h);                 // 밑변 좌
  ctx.lineTo(w, h);                 // 밑변 우
  ctx.lineTo(w, h*0.30);            // 우 기둥 위
  ctx.lineTo(w*0.72, h*0.58);       // 우 골
  ctx.lineTo(w*0.5, h*0.06);        // 중앙 봉
  ctx.lineTo(w*0.28, h*0.58);       // 좌 골
  ctx.lineTo(0, h*0.30);            // 좌 기둥 위
  ctx.closePath(); ctx.fill();
  // 밑단 보석 바
  ctx.fillStyle = color;
  ctx.fillRect(0, h*0.82, w, h*0.18);
  ctx.restore();
}
// 봇 오너 배지 (왕관 + '봇 오너' 골드 pill). 전 캔버스 공용.
//  x=기준 x, cy=세로중앙. align 'left'=x부터 오른쪽 / 'right'=x가 우측끝.
//  limitX 주면 배지 우변이 그 값 넘지 않게 왼쪽으로 당김(겹침 방지).
function ownerBadge(ctx, x, cy, align, limitX) {
  const label = '봇 오너';
  ctx.font = f(14, 'bold');
  const lw = ctx.measureText(label).width;
  const cW = 20, padL = 13, gap = 8, padR = 15;
  const pw = padL + cW + gap + lw + padR, ph = 30;
  let bx = align === 'right' ? x - pw : x;
  if (limitX != null && bx + pw > limitX) bx = limitX - pw;
  const by = cy - ph / 2;
  ctx.fillStyle = 'rgba(251,191,36,0.18)'; rr(ctx, bx, by, pw, ph, 9); ctx.fill();
  ctx.strokeStyle = C.gold; ctx.lineWidth = 1.5; rr(ctx, bx, by, pw, ph, 9); ctx.stroke();
  crown(ctx, bx + padL + cW / 2, cy, cW, C.gold, 8);
  gtext(ctx, label, bx + padL + cW + gap, cy, f(14, 'bold'), C.gold, 6, 'left', 'middle');
}
// 방패 벡터 (서버 관리자 배지용). cx,cy=중심, w=폭
function shield(ctx, cx, cy, w, color, glow) {
  const h = w * 1.08;
  ctx.save(); ctx.translate(cx, cy);
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -h/2);
  ctx.lineTo(w/2, -h/2 + h*0.24);
  ctx.lineTo(w/2, h*0.08);
  ctx.quadraticCurveTo(w/2, h*0.42, 0, h/2);
  ctx.quadraticCurveTo(-w/2, h*0.42, -w/2, h*0.08);
  ctx.lineTo(-w/2, -h/2 + h*0.24);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}
// 서버 관리자 배지 (방패 + '서버 관리자' 시안 pill). ownerBadge와 동형.
function adminBadge(ctx, x, cy, align, limitX) {
  const label = '서버 관리자';
  ctx.font = f(14, 'bold');
  const lw = ctx.measureText(label).width;
  const cW = 18, padL = 13, gap = 8, padR = 15;
  const pw = padL + cW + gap + lw + padR, ph = 30;
  let bx = align === 'right' ? x - pw : x;
  if (limitX != null && bx + pw > limitX) bx = limitX - pw;
  const by = cy - ph / 2;
  ctx.fillStyle = 'rgba(34,211,238,0.16)'; rr(ctx, bx, by, pw, ph, 9); ctx.fill();
  ctx.strokeStyle = C.cyan; ctx.lineWidth = 1.5; rr(ctx, bx, by, pw, ph, 9); ctx.stroke();
  shield(ctx, bx + padL + cW / 2, cy, cW, C.cyan, 8);
  gtext(ctx, label, bx + padL + cW + gap, cy, f(14, 'bold'), C.cyan, 6, 'left', 'middle');
}

function background(ctx, W, H, tint) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#140b28'); g.addColorStop(0.5, '#0b1020'); g.addColorStop(1, '#06080f');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const rg = ctx.createRadialGradient(W/2, 30, 20, W/2, 30, W*0.75);
  rg.addColorStop(0, (tint || 'rgba(168,85,247,0.20)')); rg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H*0.7);
}
function goldLine(ctx, y, W) {
  const lg = ctx.createLinearGradient(0, 0, W, 0);
  lg.addColorStop(0, 'rgba(251,191,36,0)'); lg.addColorStop(0.5, C.gold); lg.addColorStop(1, 'rgba(251,191,36,0)');
  ctx.fillStyle = lg; ctx.fillRect(0, y, W, 2);
}

// 원형 아바타 (URL → 이미지, 실패 시 이니셜 원)
async function loadAvatar(url) {
  if (!url) return null;
  try {
    const res = await fetch(url);
    const buf = Buffer.from(await res.arrayBuffer());
    return await loadImage(buf);
  } catch (_) { return null; }
}
function avatarCircle(ctx, img, cx, cy, r, ringColor, name) {
  ctx.save();
  ctx.shadowColor = ringColor || C.gold; ctx.shadowBlur = 18;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2);
  ctx.fillStyle = '#1e293b'; ctx.fill();
  ctx.restore();
  if (img) {
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2); ctx.clip();
    ctx.drawImage(img, cx-r, cy-r, r*2, r*2);
    ctx.restore();
  } else {
    gtext(ctx, (name || '?').slice(0,1).toUpperCase(), cx, cy, f(Math.floor(r), 'bold'), C.white, 0, 'center', 'middle');
  }
  ctx.strokeStyle = ringColor || C.gold; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2); ctx.stroke();
}

// ── 잔액 카드 ──
async function drawBalanceCard(o) {
  const W = 720, H = 300;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, 'rgba(251,191,36,0.16)');
  gtext(ctx, '잔액', 34, 44, f(17, 'bold'), C.cyan, 6, 'left', 'middle');
  bolt(ctx, W-40, 40, 40, C.gold, 12);
  if (o.isOwner) ownerBadge(ctx, W-72, 42, 'right'); // 헤더 우측(bolt 왼쪽)
  else if (o.isAdmin) adminBadge(ctx, W-72, 42, 'right');
  goldLine(ctx, 66, W);

  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, 110, 176, 64, C.gold, o.username);

  gtext(ctx, o.username, 200, 128, f(30, 'bold'), C.white, 4, 'left', 'middle');
  gtext(ctx, '보유 포인트', 200, 168, f(15, 'bold'), C.dim, 0, 'left', 'middle');
  gtext(ctx, o.balance.toLocaleString() + ' P', 200, 208, f(46, 'bold'), C.gold, 18, 'left', 'middle');

  // 랭킹 배지
  const rankStr = o.rank > 0 ? o.rank + '위' : 'TOP10 밖';
  const rankCol = o.rank === 1 ? C.gold : o.rank === 2 ? C.silver : o.rank === 3 ? C.bronze : C.purple;
  const bw = 150, bx = W-bw-34, by = 150, bh = 66;
  ctx.save(); ctx.shadowColor = rankCol; ctx.shadowBlur = 14;
  ctx.strokeStyle = rankCol; ctx.lineWidth = 2; rr(ctx, bx, by, bw, bh, 14); ctx.stroke(); ctx.restore();
  gtext(ctx, '순위', bx+bw/2, by+20, f(13, 'bold'), C.dim, 0, 'center', 'middle');
  gtext(ctx, rankStr, bx+bw/2, by+44, f(26, 'bold'), rankCol, 8, 'center', 'middle');

  // ── 하단 적립 부스트 잔여 배지 ──
  {
    const bActive = o.boost && o.boost.remainSec > 0;
    const bcol = bActive ? C.purple : '#94a3b8';
    const py = 250, ph = 38, px = 34, pw = W - 68;
    ctx.fillStyle = bActive ? 'rgba(168,85,247,0.12)' : 'rgba(148,163,184,0.06)';
    rr(ctx, px, py, pw, ph, 12); ctx.fill();
    ctx.strokeStyle = bActive ? C.purple + '99' : 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
    rr(ctx, px, py, pw, ph, 12); ctx.stroke();
    bolt(ctx, px + 26, py + ph / 2, 26, bcol, bActive ? 12 : 4);
    gtext(ctx, bActive ? `적립 부스트 ${o.boost.multLabel}배 활성` : '적립 부스트 없음', px + 50, py + ph / 2, f(15, 'bold'), C.white, 0, 'left', 'middle');
    gtext(ctx, bActive ? `${fmtDurShort(o.boost.remainSec)} 남음` : '/부스트로 최대 3배', W - 50, py + ph / 2, f(15, 'bold'), bActive ? bcol : C.dim, bActive ? 6 : 0, 'right', 'middle');
  }
  return canvas.toBuffer('image/png');
}

// ── 리더보드 TOP 10 ──
async function drawLeaderboard(o) {
  const entries = o.entries || [];
  const W = 760, rowH = 46, top = 96, H = top + rowH*Math.max(entries.length,1) + 24;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, 'rgba(251,191,36,0.16)');
  bolt(ctx, 40, 46, 44, C.gold, 12);
  gtext(ctx, '포인트 리더보드', 66, 38, f(26, 'bold'), C.gold, 12, 'left', 'middle');
  gtext(ctx, '상위 10명', 66, 64, f(15, 'bold'), C.cyan, 4, 'left', 'middle');
  if (o.isOwner) ownerBadge(ctx, W-24, 44, 'right');
  else if (o.isAdmin) adminBadge(ctx, W-24, 44, 'right');
  goldLine(ctx, 84, W);

  const max = entries.length ? entries[0].balance : 1;
  const medalCol = [C.gold, C.silver, C.bronze];
  for (let i=0; i<entries.length; i++) {
    const e = entries[i], y = top + i*rowH;
    const isTop = i < 3;
    const col = medalCol[i] || C.purple;
    // 행 배경
    ctx.fillStyle = isTop ? 'rgba(251,191,36,0.06)' : 'rgba(255,255,255,0.03)';
    rr(ctx, 24, y, W-48, rowH-8, 10); ctx.fill();
    if (isTop) { ctx.strokeStyle = col+'66'; ctx.lineWidth = 1; rr(ctx, 24, y, W-48, rowH-8, 10); ctx.stroke(); }
    // 순위
    const rankTxt = i<3 ? ['1','2','3'][i] : String(i+1);
    ctx.save(); if (isTop) { ctx.shadowColor = col; ctx.shadowBlur = 10; }
    ctx.beginPath(); ctx.arc(52, y+(rowH-8)/2, 15, 0, Math.PI*2);
    ctx.fillStyle = isTop ? col : 'rgba(255,255,255,0.1)'; ctx.fill(); ctx.restore();
    gtext(ctx, rankTxt, 52, y+(rowH-8)/2, f(16,'bold'), isTop ? '#1a1000' : C.white, 0, 'center', 'middle');
    // 이름 (서버 닉네임)
    gtext(ctx, e.username || '???', 82, y+(rowH-8)/2, f(18, isTop?'bold':''), C.white, 0, 'left', 'middle');
    // 잔액 바
    const barX = 300, barW = W-300-190, barY = y+(rowH-8)/2-4;
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; rr(ctx, barX, barY, barW, 8, 4); ctx.fill();
    const ratio = max>0 ? Math.max(0.02, e.balance/max) : 0;
    ctx.fillStyle = col; rr(ctx, barX, barY, barW*ratio, 8, 4); ctx.fill();
    // 잔액 텍스트
    gtext(ctx, e.balance.toLocaleString()+' P', W-40, y+(rowH-8)/2, f(16,'bold'), isTop?col:C.white, 0, 'right', 'middle');
  }
  if (!entries.length) gtext(ctx, '등록된 유저가 없습니다', W/2, top+40, f(18), C.dim, 0, 'center', 'middle');
  return canvas.toBuffer('image/png');
}

// ── 채팅 잭팟 당첨 ──
// o: { username, avatarUrl, amount, baseAmount, hasBonus, bonusText, loan }
//   loan(자동상환) = { paid, done, owedAfter, credit:{delta,after} } | null
async function drawChatWin(o) {
  const W = 720;
  const hasBonus = !!(o.hasBonus && o.bonusText);
  const loan = (o.loan && o.loan.paid > 0) ? o.loan : null;
  const blockTop = 214;
  let bh = 0;
  if (hasBonus) bh += 78 + 12;
  if (loan) bh += 48 + 12;
  const H = blockTop + bh + 26;

  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, o.hasBonus ? 'rgba(168,85,247,0.22)' : 'rgba(251,191,36,0.20)');
  const accent = o.hasBonus ? C.purple : C.gold;
  bolt(ctx, 40, 46, 46, accent, 16);
  gtext(ctx, '채팅 잭팟', 68, 36, f(26, 'bold'), accent, 16, 'left', 'middle');
  gtext(ctx, '채팅 포인트 당첨!', 68, 62, f(15, 'bold'), C.white, 4, 'left', 'middle');
  goldLine(ctx, 84, W);

  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, 96, 160, 52, accent, o.username);
  gtext(ctx, o.username, 168, 128, f(24, 'bold'), C.white, 4, 'left', 'middle');
  gtext(ctx, '+' + o.amount.toLocaleString() + ' P', 168, 178, f(48, 'bold'), accent, 20, 'left', 'middle');

  let by = blockTop;
  if (hasBonus) {
    ctx.fillStyle = 'rgba(168,85,247,0.10)'; rr(ctx, 30, by, W-60, 78, 12); ctx.fill();
    ctx.strokeStyle = C.purple+'66'; ctx.lineWidth = 1; rr(ctx, 30, by, W-60, 78, 12); ctx.stroke();
    bolt(ctx, 52, by+26, 22, C.purple, 8);
    gtext(ctx, '적립 보너스 적용!', 70, by+26, f(16,'bold'), C.purple, 6, 'left', 'middle');
    gtext(ctx, o.bonusText.replace(/\n/g, '  '), 46, by+56, f(14), C.white, 0, 'left', 'middle');
    by += 78 + 12;
  }
  if (loan) {
    ctx.fillStyle = 'rgba(239,68,68,0.10)'; rr(ctx, 30, by, W-60, 48, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(239,68,68,0.4)'; ctx.lineWidth = 1; rr(ctx, 30, by, W-60, 48, 12); ctx.stroke();
    gtext(ctx, '대출 자동상환', 48, by+24, f(15,'bold'), C.red, 4, 'left', 'middle');
    gtext(ctx, '-' + loan.paid.toLocaleString() + ' P', 190, by+24, f(17,'bold'), C.red, 4, 'left', 'middle');
    const rightTxt = loan.done
      ? ('전액 상환 완료' + (loan.credit ? `  ·  신용 +${loan.credit.delta} → ${loan.credit.after}점` : ''))
      : `잔여 상환액 ${loan.owedAfter.toLocaleString()} P`;
    gtext(ctx, rightTxt, W-48, by+24, f(14,'bold'), loan.done ? C.green : C.dim, 0, 'right', 'middle');
    by += 48 + 12;
  }
  gtext(ctx, '5% 세금 · 서버 운영기금 적립', W-34, H-16, f(12), C.dim, 0, 'right', 'middle');
  return canvas.toBuffer('image/png');
}

// ── 프로그레시브 잭팟 등수 (/등수) ──
// o: { running, pool, remainSec, me:{rank,turnover,payout,inRange,need}|null, top:[{name,turnover,payout,pos,isMe}] }
function fmtRemain(sec) {
  if (!sec || sec <= 0) return '종료 임박';
  const d = Math.floor(sec/86400), h = Math.floor((sec%86400)/3600), m = Math.floor((sec%3600)/60);
  return `${d}일 ${h}시간 ${m}분`;
}
function drawProgRank(o) {
  const W = 760;
  if (!o.running) {
    const H = 220; const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
    background(ctx, W, H, 'rgba(148,163,184,0.14)');
    bolt(ctx, 40, 46, 44, '#94a3b8', 8);
    gtext(ctx, '프로그레시브 잭팟', 66, 40, f(24,'bold'), '#cbd5e1', 6, 'left','middle');
    goldLine(ctx, 84, W);
    gtext(ctx, '지금은 진행 중인 라운드가 없어요', W/2, 130, f(20,'bold'), C.white, 0, 'center','middle');
    gtext(ctx, '다음 라운드를 기다려줘! 🙏'.replace(/[^가-힣 !]/g,''), W/2, 164, f(15), C.dim, 0, 'center','middle');
    return canvas.toBuffer('image/png');
  }
  const top = o.top || [];
  const listTop = 272, rowH = 40;
  const H = listTop + Math.max(top.length,1)*rowH + 22;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, 'rgba(251,191,36,0.18)');

  // 헤더
  bolt(ctx, 40, 46, 46, C.gold, 14);
  gtext(ctx, '프로그레시브 잭팟', 66, 36, f(24,'bold'), C.gold, 12, 'left','middle');
  gtext(ctx, '등수 · 예상 수령', 66, 62, f(14,'bold'), C.cyan, 4, 'left','middle');
  if (o.isOwner) ownerBadge(ctx, W-24, 42, 'right');
  else if (o.isAdmin) adminBadge(ctx, W-24, 42, 'right');
  goldLine(ctx, 84, W);

  // 상금 풀 + 남은 기간
  gtext(ctx, '현재 상금 풀', 34, 108, f(14,'bold'), C.dim, 0, 'left','middle');
  gtext(ctx, o.pool.toLocaleString()+' P', 34, 142, f(40,'bold'), C.gold, 18, 'left','top');
  gtext(ctx, '남은 기간', W-34, 108, f(14,'bold'), C.dim, 0, 'right','middle');
  gtext(ctx, fmtRemain(o.remainSec), W-34, 138, f(20,'bold'), C.white, 0, 'right','top');

  // 내 현황 카드
  const myY = 190, myH = 46;
  const me = o.me;
  ctx.fillStyle = 'rgba(251,191,36,0.08)'; rr(ctx, 30, myY, W-60, myH, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(251,191,36,0.35)'; ctx.lineWidth=1; rr(ctx, 30, myY, W-60, myH, 12); ctx.stroke();
  gtext(ctx, '내 현황', 46, myY+myH/2, f(15,'bold'), C.gold, 6, 'left','middle');
  if (!me) {
    gtext(ctx, '아직 순위권 밖 · 베팅하면 바로 랭킹에!', W-46, myY+myH/2, f(15,'bold'), C.dim, 0, 'right','middle');
  } else {
    const rightTxt = me.inRange
      ? `${me.rank}등 · 누적 ${me.turnover.toLocaleString()}P · 예상 +${me.payout.toLocaleString()}P`
      : `${me.rank}등 · 누적 ${me.turnover.toLocaleString()}P · 분배 구간 밖`;
    gtext(ctx, rightTxt, W-46, myY+myH/2-8, f(14,'bold'), me.inRange?C.green:C.dim, 0, 'right','middle');
    const climb = me.rank>1 ? `↑ ${me.need.toLocaleString()}P 더 베팅하면 역전!` : '현재 1등!';
    gtext(ctx, climb, W-46, myY+myH/2+12, f(12,'bold'), me.rank>1?C.cyan:C.gold, 0, 'right','middle');
  }

  // 랭킹 헤더
  gtext(ctx, `랭킹 TOP ${top.length}`, 34, listTop-14, f(14,'bold'), C.white, 0, 'left','middle');
  gtext(ctx, '예상 수령', W-34, listTop-14, f(12,'bold'), C.dim, 0, 'right','middle');

  const medalCol = [C.gold, C.silver, C.bronze];
  top.forEach((r, i) => {
    const y = listTop + i*rowH;
    const isTop = i < 3;
    const col = medalCol[i] || C.purple;
    ctx.fillStyle = r.isMe ? 'rgba(34,197,94,0.10)' : isTop ? 'rgba(251,191,36,0.05)' : 'rgba(255,255,255,0.03)';
    rr(ctx, 24, y, W-48, rowH-7, 9); ctx.fill();
    if (r.isMe) { ctx.strokeStyle = C.green+'88'; ctx.lineWidth=1.5; rr(ctx, 24, y, W-48, rowH-7, 9); ctx.stroke(); }
    else if (isTop) { ctx.strokeStyle = col+'55'; ctx.lineWidth=1; rr(ctx, 24, y, W-48, rowH-7, 9); ctx.stroke(); }
    // 순위 원
    ctx.save(); if (isTop){ctx.shadowColor=col;ctx.shadowBlur=8;}
    ctx.beginPath(); ctx.arc(50, y+(rowH-7)/2, 13, 0, Math.PI*2); ctx.fillStyle = isTop?col:'rgba(255,255,255,0.1)'; ctx.fill(); ctx.restore();
    gtext(ctx, String(r.pos), 50, y+(rowH-7)/2, f(14,'bold'), isTop?'#1a1000':C.white, 0, 'center','middle');
    // 이름 (+나 표시)
    gtext(ctx, (r.name||'???') + (r.isMe?'  (나)':''), 76, y+(rowH-7)/2, f(16, isTop||r.isMe?'bold':''), r.isMe?C.green:C.white, 0, 'left','middle');
    // 베팅
    gtext(ctx, '베팅 '+r.turnover.toLocaleString()+'P', 400, y+(rowH-7)/2, f(13,'bold'), C.dim, 0, 'left','middle');
    // 예상수령
    gtext(ctx, r.payout>0 ? '+'+r.payout.toLocaleString()+'P' : '-', W-38, y+(rowH-7)/2, f(15,'bold'), r.payout>0?C.gold:C.dim, r.payout>0?6:0, 'right','middle');
  });

  return canvas.toBuffer('image/png');
}

// 2열 정보 그리드
function infoGrid(ctx, rows, x, y, w, cellH) {
  const colW = w / 2;
  rows.forEach((r, i) => {
    const cx = x + (i % 2) * colW, cy = y + Math.floor(i/2) * cellH;
    ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, cx, cy, colW-12, cellH-8, 9); ctx.fill();
    gtext(ctx, r[0], cx+14, cy+(cellH-8)/2-9, f(12,'bold'), C.dim, 0, 'left','middle');
    gtext(ctx, r[1], cx+14, cy+(cellH-8)/2+11, f(16,'bold'), r[2]||C.white, r[2]?6:0, 'left','middle');
  });
}

// ── 인벤토리 ──
async function drawInventory(o) {
  const W = 720;
  const items = o.items || [], roles = o.roles || [];
  const listTop = 150, rowH = 44;
  const H = listTop + Math.max(items.length+roles.length,1)*rowH + 16;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, o.isOwner ? 'rgba(251,191,36,0.34)' : 'rgba(251,191,36,0.16)');
  bolt(ctx, 40, 46, 44, C.gold, 12);
  gtext(ctx, '인벤토리', 66, 40, f(24,'bold'), C.gold, 12, 'left','middle');
  // 헤더 우측 적립 부스트 잔여 배지
  {
    const bActive = o.boost && o.boost.remainSec > 0;
    const bcol = bActive ? C.purple : '#94a3b8';
    const label = bActive ? `부스트 ${fmtDurShort(o.boost.remainSec)}` : '부스트 없음';
    ctx.font = f(14, 'bold');
    const tw = ctx.measureText(label).width;
    const pw = tw + 52, ph = 34, px = W - pw - 28, py = 22;
    ctx.fillStyle = bActive ? 'rgba(168,85,247,0.14)' : 'rgba(148,163,184,0.06)';
    rr(ctx, px, py, pw, ph, 10); ctx.fill();
    ctx.strokeStyle = bActive ? C.purple + '99' : 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
    rr(ctx, px, py, pw, ph, 10); ctx.stroke();
    bolt(ctx, px + 22, py + ph / 2, 22, bcol, bActive ? 10 : 3);
    gtext(ctx, label, px + 40, py + ph / 2, f(14, 'bold'), bActive ? C.white : C.dim, 0, 'left', 'middle');
  }
  goldLine(ctx, 84, W);
  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, 56, 118, 30, C.gold, o.username);
  gtext(ctx, o.username, 100, 104, f(20,'bold'), C.white, 4, 'left','middle');
  if (o.isOwner) {
    ctx.font = f(20,'bold');
    const unw = ctx.measureText(o.username).width;
    ownerBadge(ctx, 100 + unw + 14, 104, 'left', W - 24);
  } else if (o.isAdmin) {
    ctx.font = f(20,'bold');
    const unw = ctx.measureText(o.username).width;
    adminBadge(ctx, 100 + unw + 14, 104, 'left', W - 24);
  }
  gtext(ctx, `아이템 ${items.length}종 · 역할 ${roles.length}개`, 100, 130, f(13,'bold'), C.dim, 0, 'left','middle');
  const nowS = Math.floor(Date.now()/1000);
  const TCOL = { '일반':'#94a3b8', '타임아웃':C.gold, '방어':C.cyan };
  let y = listTop;
  const chip = (label, tc) => { ctx.font=f(12,'bold'); const cw=ctx.measureText(label).width+18; ctx.fillStyle=tc+'22'; rr(ctx,36,y+18-11,cw,22,7); ctx.fill(); ctx.strokeStyle=tc+'88'; ctx.lineWidth=1; rr(ctx,36,y+18-11,cw,22,7); ctx.stroke(); gtext(ctx,label,36+cw/2,y+18,f(12,'bold'),tc,0,'center','middle'); return cw; };
  for (const it of items) {
    ctx.fillStyle='rgba(255,255,255,0.03)'; rr(ctx,24,y,W-48,rowH-8,9); ctx.fill();
    const tc = TCOL[it.typeLabel]||'#94a3b8';
    const cw = chip(it.typeLabel, tc);
    gtext(ctx, it.name + (it.dur?` (${it.dur}분)`:''), 44+cw, y+18, f(16,'bold'), C.white, 0, 'left','middle');
    // 봇 오너는 타임아웃권(타임아웃/admin) 무제한 → ∞ 표시
    const isTO = it.itemType === 'timeout' || it.itemType === 'admin';
    if (o.isOwner && isTO) gtext(ctx, '∞', W-36, y+18, f(28,'bold'), C.gold, 16, 'right','middle');
    else gtext(ctx, '×'+it.qty, W-38, y+18, f(16,'bold'), C.gold, 4, 'right','middle');
    y += rowH;
  }
  for (const r of roles) {
    ctx.fillStyle='rgba(168,85,247,0.06)'; rr(ctx,24,y,W-48,rowH-8,9); ctx.fill();
    ctx.strokeStyle='rgba(168,85,247,0.3)'; ctx.lineWidth=1; rr(ctx,24,y,W-48,rowH-8,9); ctx.stroke();
    const cw = chip('역할', C.purple);
    gtext(ctx, r.name||'역할', 44+cw, y+18, f(16,'bold'), r.color||C.purple, 4, 'left','middle');
    gtext(ctx, '만료 '+fmtRemain(r.expiresSec-nowS)+' 후', W-38, y+18, f(13,'bold'), C.dim, 0, 'right','middle');
    y += rowH;
  }
  return canvas.toBuffer('image/png');
}

// ── 출석체크 ──
async function drawAttendance(o) {
  const W = 720;
  const accent = o.already ? '#94a3b8' : C.green;
  const loan = (o.loan && o.loan.paid>0) ? o.loan : null;
  let rows = [];
  if (!o.already) {
    rows.push(['오늘 출석 순번', `${o.rank}번째`, C.white]);
    rows.push(['현재 잔액', `${(o.balance||0).toLocaleString()} P`, C.white]);
    if (o.streak>0) rows.push(['연속 출석', `${o.streak}일째`, C.gold]);
    if (o.streakBonus>0) rows.push(['연속 보너스', `+${o.streakBonus.toLocaleString()} P`, C.green]);
    if (o.credit) rows.push(['신용점수', `+2 → ${o.credit.after}점`, C.cyan]);
  }
  const gridH = o.already ? 0 : Math.ceil(rows.length/2)*46;
  const blockTop = 200;
  let H = o.already ? 250 : blockTop + gridH + (loan?60:0) + 20;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, o.already ? 'rgba(148,163,184,0.14)' : 'rgba(34,197,94,0.18)');
  bolt(ctx, 40, 46, 44, accent, 12);
  gtext(ctx, '출석체크', 66, 36, f(24,'bold'), accent, 12, 'left','middle');
  gtext(ctx, o.already ? '이미 출석 완료' : '출석 보상 지급!', 66, 62, f(14,'bold'), C.white, 4, 'left','middle');
  goldLine(ctx, 84, W);
  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, 96, 158, 48, accent, o.username);
  gtext(ctx, o.username, 164, 126, f(22,'bold'), C.white, 4, 'left','middle');
  if (o.isOwner) {
    ctx.font = f(22,'bold');
    const unw = ctx.measureText(o.username).width;
    ownerBadge(ctx, 164 + unw + 14, 126, 'left', W - 24);
  } else if (o.isAdmin) {
    ctx.font = f(22,'bold');
    const unw = ctx.measureText(o.username).width;
    adminBadge(ctx, 164 + unw + 14, 126, 'left', W - 24);
  }
  if (o.already) {
    gtext(ctx, o.streak>1 ? `연속 출석 ${o.streak}일째 유지 중!` : '오늘은 이미 출석했어요', 164, 162, f(16,'bold'), accent, 4, 'left','middle');
    gtext(ctx, `현재 잔액 ${(o.balance||0).toLocaleString()} P`, 164, 192, f(15,'bold'), C.dim, 0, 'left','middle');
    gtext(ctx, '내일 다시 만나요!', W-34, H-18, f(12), C.dim, 0, 'right','middle');
    return canvas.toBuffer('image/png');
  }
  gtext(ctx, '+' + (o.reward||0).toLocaleString() + ' P', 164, 176, f(44,'bold'), C.green, 20, 'left','middle');
  infoGrid(ctx, rows, 30, blockTop, W-60, 46);
  let by = blockTop + gridH + 8;
  if (loan) {
    ctx.fillStyle='rgba(239,68,68,0.10)'; rr(ctx,30,by,W-60,48,12); ctx.fill();
    ctx.strokeStyle='rgba(239,68,68,0.4)'; ctx.lineWidth=1; rr(ctx,30,by,W-60,48,12); ctx.stroke();
    gtext(ctx,'대출 자동상환',48,by+24,f(15,'bold'),C.red,4,'left','middle');
    gtext(ctx,'-'+loan.paid.toLocaleString()+' P',200,by+24,f(17,'bold'),C.red,4,'left','middle');
    const rt = loan.done ? ('전액 상환 완료'+(loan.credit?`  ·  신용 +${loan.credit.delta} → ${loan.credit.after}점`:'')) : `잔여 상환액 ${loan.owedAfter.toLocaleString()} P`;
    gtext(ctx, rt, W-48, by+24, f(14,'bold'), loan.done?C.green:C.dim, 0, 'right','middle');
  }
  return canvas.toBuffer('image/png');
}

// ── 대출 현황 (/대출 목록) ──
function drawLoanStatus(o) {
  const W = 760;
  const borrowed = o.borrowed || [], lent = o.lent || [];
  const rowH = 42, secGap = 34;
  const H = 110 + (borrowed.length?secGap+borrowed.length*rowH:0) + (lent.length?secGap+lent.length*rowH:0) + 20;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, 'rgba(99,102,241,0.16)');
  bolt(ctx, 40, 46, 44, '#818cf8', 10);
  gtext(ctx, '대출 현황', 66, 36, f(24,'bold'), '#a5b4fc', 10, 'left','middle');
  gtext(ctx, (o.username||'')+' 님', 66, 62, f(14,'bold'), C.dim, 0, 'left','middle');
  if (o.isOwner) ownerBadge(ctx, W-24, 42, 'right');
  else if (o.isAdmin) adminBadge(ctx, W-24, 42, 'right');
  goldLine(ctx, 84, W);
  let y = 104;
  const drawRows = (title, list, render) => {
    gtext(ctx, title, 34, y, f(15,'bold'), C.cyan, 4, 'left','middle'); y += 26;
    for (const l of list) {
      ctx.fillStyle='rgba(255,255,255,0.03)'; rr(ctx,24,y,W-48,rowH-7,9); ctx.fill();
      render(l, y); y += rowH;
    }
    y += 8;
  };
  if (borrowed.length) drawRows('내가 빌린 대출', borrowed, (l,yy)=>{
    gtext(ctx, `#${l.id}`, 40, yy+(rowH-7)/2, f(15,'bold'), '#a5b4fc', 0, 'left','middle');
    gtext(ctx, l.statusText, 92, yy+(rowH-7)/2, f(13,'bold'), C.dim, 0, 'left','middle');
    gtext(ctx, `원금 ${l.principal.toLocaleString()} · 이자 ${l.interest.toLocaleString()}`, 300, yy+(rowH-7)/2, f(13), C.dim, 0, 'left','middle');
    gtext(ctx, `총 ${l.owed.toLocaleString()}P`, W-38, yy+(rowH-7)/2, f(16,'bold'), C.red, 4, 'right','middle');
  });
  if (lent.length) drawRows('내가 빌려준 대출', lent, (l,yy)=>{
    gtext(ctx, `#${l.id}`, 40, yy+(rowH-7)/2, f(15,'bold'), '#a5b4fc', 0, 'left','middle');
    gtext(ctx, l.borrowerName||'?', 92, yy+(rowH-7)/2, f(15,'bold'), C.white, 0, 'left','middle');
    gtext(ctx, l.statusText, 300, yy+(rowH-7)/2, f(13,'bold'), C.dim, 0, 'left','middle');
    gtext(ctx, `회수 ${l.owed.toLocaleString()}P`, W-38, yy+(rowH-7)/2, f(16,'bold'), C.green, 4, 'right','middle');
  });
  return canvas.toBuffer('image/png');
}

// ── 부스트 발동 ──
async function drawBoost(o) {
  const W = 720, H = 300;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, 'rgba(168,85,247,0.24)');
  bolt(ctx, 40, 46, 48, C.purple, 18);
  gtext(ctx, '적립률 부스트 발동!', 68, 40, f(24,'bold'), C.purple, 16, 'left','middle');
  goldLine(ctx, 84, W);
  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, 96, 160, 50, C.purple, o.username);
  gtext(ctx, o.username, 168, 124, f(22,'bold'), C.white, 4, 'left','middle');
  if (o.isOwner) {
    ctx.font = f(22,'bold');
    const unw = ctx.measureText(o.username).width;
    ownerBadge(ctx, 168 + unw + 14, 124, 'left', W - 260); // 우측 정보 rows 침범 방지
  } else if (o.isAdmin) {
    ctx.font = f(22,'bold');
    const unw = ctx.measureText(o.username).width;
    adminBadge(ctx, 168 + unw + 14, 124, 'left', W - 260);
  }
  gtext(ctx, '적립 배율', 168, 158, f(14,'bold'), C.dim, 0, 'left','top');
  gtext(ctx, o.multLabel + '배', 168, 180, f(46,'bold'), C.purple, 20, 'left','top');
  const rows = [['지속 시간', `${o.hours}시간`], ['만료', fmtRemain(o.expiresSec - Math.floor(Date.now()/1000))+' 후'], ['남은 잔액', `${(o.balance||0).toLocaleString()} P`]];
  rows.forEach((r,i)=>{ const yy=136+i*40; gtext(ctx, r[0], W-260, yy, f(13,'bold'), C.dim, 0, 'left','middle'); gtext(ctx, r[1], W-34, yy, f(16,'bold'), C.white, 0, 'right','middle'); });
  ctx.fillStyle='rgba(168,85,247,0.10)'; rr(ctx,30,H-62,W-60,44,12); ctx.fill();
  ctx.strokeStyle='rgba(168,85,247,0.35)'; ctx.lineWidth=1; rr(ctx,30,H-62,W-60,44,12); ctx.stroke();
  const hint = o.hasTag ? `${o.breakdown} 적용 중! 채팅·보이스·잭팟 빵빵하게!`
    : `${o.breakdown} · 서버태그 달면 ${o.potLabel}배로! (실시간 계산)`;
  gtext(ctx, hint, W/2, H-40, f(13,'bold'), C.white, 0, 'center','middle');
  return canvas.toBuffer('image/png');
}

function fmtDurShort(sec) {
  if (!sec || sec <= 0) return '만료';
  const d = Math.floor(sec/86400), h = Math.floor((sec%86400)/3600), m = Math.floor((sec%3600)/60);
  return d > 0 ? `${d}일 ${h}시간` : `${h}시간 ${m}분`;
}

// ── 적립 배율 현황 (/부스트조회) ──
async function drawBoostStatus(o) {
  const W = 720, H = 320;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  const active = o.totalMult > 1;
  const accent = active ? C.purple : '#94a3b8';
  background(ctx, W, H, active ? 'rgba(168,85,247,0.20)' : 'rgba(148,163,184,0.12)');
  bolt(ctx, 40, 46, 46, accent, active ? 16 : 8);
  gtext(ctx, '내 적립 배율 현황', 68, 40, f(24,'bold'), accent, active ? 14 : 6, 'left','middle');
  goldLine(ctx, 84, W);
  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, 86, 156, 46, accent, o.username);
  gtext(ctx, o.username, 156, 122, f(21,'bold'), C.white, 4, 'left','middle');
  if (o.isOwner) {
    ctx.font = f(21,'bold');
    const unw = ctx.measureText(o.username).width;
    ownerBadge(ctx, 156 + unw + 14, 122, 'left', W - 24);
  } else if (o.isAdmin) {
    ctx.font = f(21,'bold');
    const unw = ctx.measureText(o.username).width;
    adminBadge(ctx, 156 + unw + 14, 122, 'left', W - 24);
  }
  gtext(ctx, '현재 적립 배율', 156, 152, f(13,'bold'), C.dim, 0, 'left','top');
  gtext(ctx, o.totalMultLabel + '배', 156, 172, f(44,'bold'), accent, active ? 20 : 0, 'left','top');

  const rowW = W - 60;
  const statusRow = (y, label, ok, text, col) => {
    ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, 30, y, rowW, 42, 10); ctx.fill();
    ctx.strokeStyle = ok ? col+'88' : 'rgba(255,255,255,0.1)'; ctx.lineWidth = 1; rr(ctx, 30, y, rowW, 42, 10); ctx.stroke();
    gtext(ctx, label, 46, y+21, f(15,'bold'), C.white, 0, 'left','middle');
    gtext(ctx, text, W-46, y+21, f(15,'bold'), ok ? col : C.dim, ok ? 4 : 0, 'right','middle');
  };
  statusRow(214, '서버 태그', o.tagActive, o.tagActive ? `${o.tagMultLabel}배 적용 중` : '없음 · 태그 달면 1.5배!', C.gold);
  statusRow(262, '부스트',    o.boostActive, o.boostActive ? `${o.boostMultLabel}배 · ${o.boostRemainSec > 0 ? fmtDurShort(o.boostRemainSec) + ' 남음' : '상시(역할)'}` : '없음 · /부스트로 활성화', C.purple);
  return canvas.toBuffer('image/png');
}

module.exports = { drawBalanceCard, drawLeaderboard, drawChatWin, drawProgRank, drawInventory, drawAttendance, drawLoanStatus, drawBoost, drawBoostStatus };
