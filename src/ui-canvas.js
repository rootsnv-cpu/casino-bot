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
  return pw;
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
  return pw;
}

// 별 벡터 (칭호 배지용). cx,cy=중심, w=폭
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
// 칭호 배지 (별 + '칭호명' 등급색 pill). ownerBadge와 동형. o={title, tier:{color,glow}}
function titleBadge(ctx, x, cy, o, align, limitX) {
  if (!o || !o.title) return 0;
  const tier = o.tier || { color: '#cbd5e1', glow: 4 };
  const label = o.title;
  ctx.font = f(14, 'bold');
  const lw = ctx.measureText(label).width;
  const cW = 18, padL = 13, gap = 8, padR = 15;
  const pw = padL + cW + gap + lw + padR, ph = 30;
  let bx = align === 'right' ? x - pw : x;
  if (limitX != null && bx + pw > limitX) bx = limitX - pw;
  const by = cy - ph / 2;
  ctx.fillStyle = tier.color + '22'; rr(ctx, bx, by, pw, ph, 9); ctx.fill();
  ctx.strokeStyle = tier.color; ctx.lineWidth = 1.5; rr(ctx, bx, by, pw, ph, 9); ctx.stroke();
  star(ctx, bx + padL + cW / 2, cy, cW, tier.color, tier.glow);
  gtext(ctx, label, bx + padL + cW + gap, cy, f(14, 'bold'), tier.color, 6, 'left', 'middle');
  return pw; // 그린 배지 폭 반환 (레이아웃용)
}
// 칭호 배지 여러 개를 왼쪽부터 순차 렌더 (대표 + 커스텀). titles=[{title,tier}, ...]
function titleBadges(ctx, titles, startX, cy, limitX) {
  let nx = startX;
  const list = (titles || []).filter(t => t && t.title);
  for (let idx = 0; idx < list.length; idx++) {
    const t = list[idx];
    // titleBadge와 동일 공식으로 폭 선계산 (padL13+별18+gap8+글자+padR15)
    ctx.font = f(14, 'bold');
    const pw = 13 + 18 + 8 + ctx.measureText(t.title).width + 15;
    // 공간 부족: clamp(겹침) 대신 중단하고 남은 개수만 +N으로 표기
    if (limitX != null && nx + pw > limitX) {
      const remain = list.length - idx;
      gtext(ctx, `+${remain}`, Math.min(nx, limitX - 26), cy, f(13, 'bold'), C.dim, 0, 'left', 'middle');
      break;
    }
    titleBadge(ctx, nx, cy, t, 'left', null); // limitX=null → clamp 안 함(제 위치에 그림)
    nx += pw + 8;
  }
  return nx;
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
  { ctx.font = f(30, 'bold'); const unw = ctx.measureText(o.username).width; titleBadges(ctx, o.titles, 200 + unw + 16, 128, 700); }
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

  // ── 하단 적립 부스트 잔여 배지 (시간제 /부스트 + 상시 역할 부스트) ──
  {
    const b = o.boost;
    const bActive = !!(b && (b.remainSec > 0 || b.roleActive));
    const bcol = bActive ? C.purple : '#94a3b8';
    const py = 250, ph = 38, px = 34, pw = W - 68;
    ctx.fillStyle = bActive ? 'rgba(168,85,247,0.12)' : 'rgba(148,163,184,0.06)';
    rr(ctx, px, py, pw, ph, 12); ctx.fill();
    ctx.strokeStyle = bActive ? C.purple + '99' : 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
    rr(ctx, px, py, pw, ph, 12); ctx.stroke();
    bolt(ctx, px + 26, py + ph / 2, 26, bcol, bActive ? 12 : 4);
    let leftLabel, rightLabel;
    if (bActive) {
      leftLabel = `적립 부스트 ${b.multLabel}배 활성`;
      if (b.remainSec > 0 && b.roleActive) rightLabel = `상시 + ${fmtDurShort(b.remainSec)}`;
      else if (b.remainSec > 0)            rightLabel = `${fmtDurShort(b.remainSec)} 남음`;
      else                                 rightLabel = '상시 적용 (역할)';
    } else {
      leftLabel = '적립 부스트 없음';
      rightLabel = '/부스트로 최대 3배';
    }
    gtext(ctx, leftLabel, px + 50, py + ph / 2, f(15, 'bold'), C.white, 0, 'left', 'middle');
    gtext(ctx, rightLabel, W - 50, py + ph / 2, f(15, 'bold'), bActive ? bcol : C.dim, bActive ? 6 : 0, 'right', 'middle');
  }
  return canvas.toBuffer('image/png');
}

// ── 리더보드 TOP 10 ──
// 닉네임 4자 초과 시 …컷 (긴 닉이 그래프/레이아웃 침범 방지) — 이모지·한글 안전
function clipName(s, n = 4) { const a = [...String(s == null ? '' : s)]; return a.length > n ? a.slice(0, n).join('') + '…' : a.join(''); }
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
    // 이름 (서버 닉네임) + 대표 칭호 배지
    const lbName = clipName(e.username || '???');
    gtext(ctx, lbName, 82, y+(rowH-8)/2, f(18, isTop?'bold':''), C.white, 0, 'left', 'middle');
    if (e.titles && e.titles.length) {
      ctx.font = f(18, isTop ? 'bold' : '');
      const unw = ctx.measureText(lbName).width;
      titleBadges(ctx, e.titles, 82 + unw + 12, y+(rowH-8)/2, 424);
    }
    // 잔액 바
    const barX = 440, barW = W-440-190, barY = y+(rowH-8)/2-4;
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
  { ctx.font = f(24, 'bold'); const unw = ctx.measureText(o.username).width; titleBadges(ctx, o.titles, 168 + unw + 14, 128, W - 30); }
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
    const prName = clipName(r.name||'???') + (r.isMe?'  (나)':'');
    gtext(ctx, prName, 76, y+(rowH-7)/2, f(16, isTop||r.isMe?'bold':''), r.isMe?C.green:C.white, 0, 'left','middle');
    if (r.titles && r.titles.length) {
      ctx.font = f(16, isTop||r.isMe?'bold':'');
      const unw = ctx.measureText(prName).width;
      titleBadges(ctx, r.titles, 76 + unw + 10, y+(rowH-7)/2, 398);
    }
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
  const items = o.items || [], roles = o.roles || [], cTitles = o.customTitles || [];
  const listTop = 150, rowH = 44;
  const H = listTop + Math.max(items.length+roles.length+cTitles.length,1)*rowH + 16;
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, o.isOwner ? 'rgba(251,191,36,0.34)' : 'rgba(251,191,36,0.16)');
  bolt(ctx, 40, 46, 44, C.gold, 12);
  gtext(ctx, '인벤토리', 66, 40, f(24,'bold'), C.gold, 12, 'left','middle');
  // 헤더 우측 적립 부스트 잔여 배지 (시간제 /부스트 + 상시 역할 부스트)
  {
    const b = o.boost;
    const bActive = !!(b && (b.remainSec > 0 || b.roleActive));
    const bcol = bActive ? C.purple : '#94a3b8';
    let label;
    if (!bActive)                              label = '부스트 없음';
    else if (b.remainSec > 0 && b.roleActive)  label = `부스트 ${b.multLabel}배 상시+${fmtDurShort(b.remainSec)}`;
    else if (b.remainSec > 0)                  label = `부스트 ${b.multLabel}배 ${fmtDurShort(b.remainSec)}`;
    else                                       label = `부스트 ${b.multLabel}배 상시`;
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
  {
    ctx.font = f(20,'bold');
    const unw = ctx.measureText(o.username).width;
    let nx = 100 + unw + 14;
    if (o.isOwner) nx += ownerBadge(ctx, nx, 104, 'left', W - 24) + 8;
    else if (o.isAdmin) nx += adminBadge(ctx, nx, 104, 'left', W - 24) + 8;
    titleBadges(ctx, o.titles, nx, 104, W - 24);
  }
  gtext(ctx, `아이템 ${items.length}종 · 역할 ${roles.length}개${cTitles.length ? ` · 칭호 ${cTitles.length}개` : ''}`, 100, 130, f(13,'bold'), C.dim, 0, 'left','middle');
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
    gtext(ctx, '만료 '+fmtRemain(r.expiresSec-nowS)+' 후 · 교환 '+(r.tradeCount||0)+'/3', W-38, y+18, f(13,'bold'), C.dim, 0, 'right','middle');
    y += rowH;
  }
  for (const t of cTitles) {
    const col = t.color || '#f472b6';
    ctx.fillStyle='rgba(244,114,182,0.06)'; rr(ctx,24,y,W-48,rowH-8,9); ctx.fill();
    ctx.strokeStyle='rgba(244,114,182,0.3)'; ctx.lineWidth=1; rr(ctx,24,y,W-48,rowH-8,9); ctx.stroke();
    const cw = chip('칭호', col);
    gtext(ctx, '🏷️ '+(t.title||'칭호'), 44+cw, y+18, f(16,'bold'), col, 4, 'left','middle');
    gtext(ctx, `교환 ${t.trade_count||0}/5`, W-38, y+18, f(12,'bold'), (t.trade_count||0)>=5?C.red:C.dim, 0, 'right','middle');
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
  {
    ctx.font = f(22,'bold');
    const unw = ctx.measureText(o.username).width;
    let nx = 164 + unw + 14;
    if (o.isOwner) nx += ownerBadge(ctx, nx, 126, 'left', W - 24) + 8;
    else if (o.isAdmin) nx += adminBadge(ctx, nx, 126, 'left', W - 24) + 8;
    titleBadges(ctx, o.titles, nx, 126, W - 24);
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
  { ctx.font = f(14,'bold'); const unw = ctx.measureText((o.username||'')+' 님').width; titleBadges(ctx, o.titles, 66 + unw + 12, 62, W - 40); }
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
  {
    ctx.font = f(22,'bold');
    const unw = ctx.measureText(o.username).width;
    let nx = 168 + unw + 14;
    if (o.isOwner) nx += ownerBadge(ctx, nx, 124, 'left', W - 260) + 8; // 우측 정보 rows 침범 방지
    else if (o.isAdmin) nx += adminBadge(ctx, nx, 124, 'left', W - 260) + 8;
    titleBadges(ctx, o.titles, nx, 124, W - 260);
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
  {
    ctx.font = f(21,'bold');
    const unw = ctx.measureText(o.username).width;
    let nx = 156 + unw + 14;
    if (o.isOwner) nx += ownerBadge(ctx, nx, 122, 'left', W - 24) + 8;
    else if (o.isAdmin) nx += adminBadge(ctx, nx, 122, 'left', W - 24) + 8;
    titleBadges(ctx, o.titles, nx, 122, W - 24);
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

// 도전과제 metric별 아이콘
const METRIC_ICON = {
  bet_total: '💰', game_play: '🎮', jackpot: '🎰', chat: '💬',
  attend: '📅', slot: '🍒', highlow: '🪜', oddeven: '🎲', blackjack: '🃏',
};

// ── 도전과제 (/도전과제) ──
async function drawChallenges(o) {
  const W = 760;
  const daily = o.daily || [], weekly = o.weekly || [], achieve = o.achieve || [];
  const achMore = o.achieveMore || 0, achGot = o.achieveGot || 0;
  const headH = 132, secH = 40, rowH = 46;
  const medalCols = 2, medalGap = 12, medalW = (W - 56 - 16) / 2, medalH = 66;
  const medalRows = Math.ceil(achieve.length / medalCols) || 0;

  let H = headH;
  H += secH + daily.length * rowH + 6;
  H += secH + weekly.length * rowH + 6;
  H += secH + medalRows * (medalH + medalGap) + (achMore > 0 ? 28 : 0);
  H += 22;

  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, 'rgba(168,85,247,0.18)');

  // ── 헤더밴드 ──
  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, 62, 62, 38, C.gold, o.username);
  gtext(ctx, o.username, 118, 46, f(26, 'bold'), C.white, 6, 'left', 'middle');
  if (o.dailyTheme) {
    const tt = '오늘 · ' + o.dailyTheme;
    ctx.font = f(14, 'bold'); const tw = ctx.measureText(tt).width;
    const px = 118, py = 70, pw = tw + 28, ph = 30;
    ctx.fillStyle = 'rgba(34,211,238,0.15)'; rr(ctx, px, py, pw, ph, 15); ctx.fill();
    ctx.strokeStyle = C.cyan + '88'; ctx.lineWidth = 1; rr(ctx, px, py, pw, ph, 15); ctx.stroke();
    gtext(ctx, tt, px + pw / 2, py + ph / 2, f(14, 'bold'), C.cyan, 4, 'center', 'middle');
  }
  // 우측 요약 pill 2개
  const pill = (t, rightX, cy, col, bg, strong) => {
    ctx.font = f(14, 'bold'); const tw = ctx.measureText(t).width;
    const pw = tw + 28, px = rightX - pw, ph = 30;
    ctx.fillStyle = bg; rr(ctx, px, cy, pw, ph, 15); ctx.fill();
    ctx.strokeStyle = col + '99'; ctx.lineWidth = 1; rr(ctx, px, cy, pw, ph, 15); ctx.stroke();
    gtext(ctx, t, px + pw / 2, cy + ph / 2, f(14, 'bold'), col, strong ? 6 : 0, 'center', 'middle');
  };
  pill(`🏆 칭호 ${achGot}개 보유`, W - 28, 38, C.gold, 'rgba(251,191,36,0.14)', true);
  const has = (o.claimable || 0) > 0;
  pill(has ? `🎁 +${(o.totalClaimable || 0).toLocaleString()}P 수령가능` : '수령 대기 없음',
    W - 28, 74, has ? C.green : '#94a3b8', has ? 'rgba(34,197,94,0.16)' : 'rgba(148,163,184,0.06)', has);
  goldLine(ctx, headH - 8, W);

  let y = headH;
  const secHead = (label, col) => { gtext(ctx, label, 30, y + secH / 2 - 2, f(17, 'bold'), col, 8, 'left', 'middle'); y += secH; };
  const missionRow = (m, col) => {
    const x = 28, w = W - 56, ch = rowH - 8, cy = y + ch / 2;
    const sc = m.claimed ? C.dim : m.done ? C.green : col;
    ctx.fillStyle = m.claimed ? 'rgba(148,163,184,0.05)' : 'rgba(255,255,255,0.045)';
    rr(ctx, x, y, w, ch, 12); ctx.fill();
    ctx.fillStyle = sc + '22'; ctx.beginPath(); ctx.arc(x + 24, cy, 15, 0, Math.PI * 2); ctx.fill();
    gtext(ctx, METRIC_ICON[m.metric] || '•', x + 24, cy, f(15, 'bold'), sc, 0, 'center', 'middle');
    gtext(ctx, m.title, x + 50, y + 12, f(15, 'bold'), m.claimed ? C.dim : C.white, 0, 'left', 'middle');
    const stat = m.claimed ? '수령완료 ✓' : m.done ? `+${m.reward.toLocaleString()}P 수령가능` : `${m.current.toLocaleString()} / ${m.target.toLocaleString()}`;
    gtext(ctx, stat, x + w - 16, y + 12, f(12.5, 'bold'), sc, (m.done && !m.claimed) ? 6 : 0, 'right', 'middle');
    const bx = x + 50, bw = w - 66, by = y + 26, bh = 6, ratio = Math.max(0, Math.min(1, m.target ? m.current / m.target : 0));
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; rr(ctx, bx, by, bw, bh, 3); ctx.fill();
    if (ratio > 0) { ctx.fillStyle = sc; rr(ctx, bx, by, Math.max(bw * ratio, 5), bh, 3); ctx.fill(); }
    y += rowH;
  };

  secHead('📅 일일 미션' + (o.dailyTheme ? ' · ' + o.dailyTheme : ''), C.cyan);
  for (const m of daily) missionRow(m, C.cyan);
  y += 6;
  secHead('🗓️ 주간 챌린지', C.purple);
  for (const m of weekly) missionRow(m, C.purple);
  y += 6;

  // ── 칭호 컬렉션 (메달 그리드 2열) ──
  secHead('🏆 칭호 컬렉션', C.gold);
  achieve.forEach((m, i) => {
    const col = i % medalCols, ri = Math.floor(i / medalCols);
    const mx = 28 + col * (medalW + 16), my = y + ri * (medalH + medalGap);
    const state = m.claimed ? 'got' : m.done ? 'ready' : 'lock';
    const mc = state === 'got' ? C.gold : state === 'ready' ? C.green : (m.current > 0 ? C.purple : '#64748b');
    ctx.save();
    if (state === 'lock') ctx.globalAlpha = 0.55;
    ctx.fillStyle = state === 'got' ? 'rgba(251,191,36,0.12)' : state === 'ready' ? 'rgba(34,197,94,0.10)' : 'rgba(255,255,255,0.03)';
    rr(ctx, mx, my, medalW, medalH, 14); ctx.fill();
    ctx.strokeStyle = state === 'lock' ? 'rgba(255,255,255,0.09)' : mc + '99'; ctx.lineWidth = state === 'got' ? 2 : 1;
    rr(ctx, mx, my, medalW, medalH, 14); ctx.stroke();
    const cx = mx + 36, cy = my + medalH / 2;
    if (state !== 'lock') { ctx.save(); ctx.shadowColor = mc; ctx.shadowBlur = 12; }
    ctx.fillStyle = mc + '2a'; ctx.beginPath(); ctx.arc(cx, cy, 23, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = mc; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(cx, cy, 23, 0, Math.PI * 2); ctx.stroke();
    if (state !== 'lock') ctx.restore();
    if (state === 'lock' && m.current > 0) {
      ctx.strokeStyle = C.purple; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.arc(cx, cy, 23, -Math.PI / 2, -Math.PI / 2 + Math.min(1, m.current / m.target) * Math.PI * 2); ctx.stroke();
    }
    gtext(ctx, METRIC_ICON[m.metric] || '🏅', cx, cy, f(19, 'bold'), mc, 0, 'center', 'middle');
    gtext(ctx, m.title, mx + 68, my + 23, f(15, 'bold'), state === 'lock' ? C.dim : C.white, 0, 'left', 'middle');
    const sub = state === 'got' ? '✓ 보유 중' : state === 'ready' ? `수령가능 +${m.reward.toLocaleString()}P` : `${m.current.toLocaleString()} / ${m.target.toLocaleString()}`;
    gtext(ctx, sub, mx + 68, my + 45, f(12, 'bold'), mc, 0, 'left', 'middle');
    ctx.restore();
  });
  y += medalRows * (medalH + medalGap);
  if (achMore > 0) gtext(ctx, `…외 ${achMore}개 칭호 더 도전 가능!`, W / 2, y + 8, f(13, 'bold'), C.dim, 0, 'center', 'middle');

  return canvas.toBuffer('image/png');
}

// ── 김히히 스탯카드 (!히히, 재미용 네온 RPG 카드) ──
async function drawHihi() {
  const W = 640;
  const stats = [
    ['근 력', '측정 불가', C.red],
    ['민 첩', '왔다리갔다리 분당 3회', C.cyan],
    ['체 력', '25  ( 꼴초라 낮을듯 )', C.gold],
    ['지 능', '0', '#64748b'],
  ];
  // D-day 계산 (KST 자정 기준)
  const now = Date.now();
  const dday = (iso) => Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 86400000));
  const dEnlist = dday('2026-08-10T00:00:00+09:00');
  const dDischarge = dday('2028-02-09T00:00:00+09:00');
  const statEndY = 296 + stats.length * 40; // 456
  const showEnlist = dEnlist > 0; // 입대일 지나면 입대 라인 자동 숨김
  const H = statEndY + (showEnlist ? 540 : 404); // 입대 섹션(라벨64+숫자72=136) 없으면 축소

  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  background(ctx, W, H, 'rgba(168,85,247,0.16)');
  // 외곽 네온 프레임
  ctx.save(); ctx.shadowColor = C.purple; ctx.shadowBlur = 24;
  ctx.strokeStyle = C.purple; ctx.lineWidth = 2.5; rr(ctx, 14, 14, W - 28, H - 28, 20); ctx.stroke(); ctx.restore();

  // 이름 헤더
  gtext(ctx, '김 히 히', W / 2, 62, f(46, 'bold'), C.red, 28, 'center', 'middle');
  gtext(ctx, '대학생  ( 힘을 숨김 )', W / 2, 108, f(17, 'bold'), C.dim, 4, 'center', 'middle');
  goldLine(ctx, 138, W);

  // 레벨 + 칭호
  gtext(ctx, 'LV. 21', 44, 180, f(32, 'bold'), C.gold, 16, 'left', 'middle');
  gtext(ctx, '도섭의 숫캐구리', W - 44, 168, f(20, 'bold'), C.purple, 12, 'right', 'middle');
  gtext(ctx, '공격력 +15%', W - 44, 198, f(14, 'bold'), C.cyan, 4, 'right', 'middle');
  goldLine(ctx, 224, W);

  // 스탯
  gtext(ctx, '[ 스 탯 ]', 44, 258, f(17, 'bold'), C.cyan, 6, 'left', 'middle');
  let y = 296;
  for (const [k, v, col] of stats) {
    ctx.fillStyle = 'rgba(255,255,255,0.035)'; rr(ctx, 40, y - 18, W - 80, 34, 9); ctx.fill();
    gtext(ctx, k, 62, y, f(18, 'bold'), C.white, 0, 'left', 'middle');
    gtext(ctx, v, W - 62, y, f(16, 'bold'), col, col === C.red ? 10 : 4, 'right', 'middle');
    y += 40;
  }
  y += 8; goldLine(ctx, y, W); y += 48;

  // ── D-DAY (존나 크게) — 입대일 지나면 입대 라인 자동 숨김 ──
  if (showEnlist) {
    gtext(ctx, '입대까지 남은 날짜', W / 2, y, f(18, 'bold'), C.dim, 4, 'center', 'middle'); y += 64;
    gtext(ctx, 'D - ' + dEnlist, W / 2, y, f(74, 'bold'), C.red, 28, 'center', 'middle'); y += 72;
  }
  gtext(ctx, '전역까지 남은 날짜', W / 2, y, f(18, 'bold'), C.dim, 4, 'center', 'middle'); y += 64;
  gtext(ctx, 'D - ' + dDischarge, W / 2, y, f(74, 'bold'), C.cyan, 28, 'center', 'middle'); y += 86;
  goldLine(ctx, y, W); y += 66;

  // ── 대문짝 문구 (존나 크게 두 줄) ──
  gtext(ctx, '28년은!!!', W / 2, y, f(58, 'bold'), C.gold, 22, 'center', 'middle'); y += 66;
  gtext(ctx, '안온다!! 게이야!!', W / 2, y, f(46, 'bold'), C.red, 20, 'center', 'middle');

  return canvas.toBuffer('image/png');
}

module.exports = { drawBalanceCard, drawLeaderboard, drawChatWin, drawProgRank, drawInventory, drawAttendance, drawLoanStatus, drawBoost, drawBoostStatus, drawChallenges, drawHihi };
