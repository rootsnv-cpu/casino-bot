'use strict';

// ─────────────────────────────────────────────────────────────
//  profile-canvas — /내정보 통합 프로필 카드 (2026-11-30)
//  잔액 + 랭킹 + 레벨/XP + 칭호 + 적립부스트/대출/출석 + 인벤토리(아이템·역할) + 게임전적을
//  하나의 크고 상세한 세로 카드로. canvas-core 프리미티브 + ui-canvas 테마 위젯 재사용.
// ─────────────────────────────────────────────────────────────

const ui = require('./ui-canvas');
const { createCanvas, useTheme, background, goldLine, avatarCircle, loadAvatar, ownerBadge, adminBadge, titleBadges } = ui.primitives;
const { f, rr, gtext, bolt, PALETTE } = require('./canvas-core');

const GOLD = PALETTE.champagne, GOLDLO = PALETTE.champagneLo;
const EM = PALETTE.emerald, EMHI = PALETTE.emeraldHi, EMLO = PALETTE.emeraldLo;
const WHITE = PALETTE.text, DIM = PALETTE.textDim, WIN = PALETTE.win, LOSE = PALETTE.lose, CYAN = '#22d3ee';

function fmtDurShort(sec) {
  sec = Math.max(0, sec | 0);
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d}일 ${h}시간`;
  if (h) return `${h}시간 ${m}분`;
  return `${m}분`;
}
function fmtRemainDays(sec) {
  if (sec == null) return '';
  const d = Math.ceil((sec - Math.floor(Date.now() / 1000)) / 86400);
  return d <= 0 ? 'D-day' : `D-${d}`;
}
const signed = (n) => (n >= 0 ? '+' : '') + n.toLocaleString() + ' P';

// 섹션 헤더 (번개 아이콘 + 제목 + 우측 보조문구 + 디바이더)
function sectionTitle(ctx, W, PAD, y, title, sub) {
  bolt(ctx, PAD + 10, y + 14, 26, GOLD, 8);
  gtext(ctx, title, PAD + 28, y + 14, f(19, 'bold'), GOLD, 8, 'left', 'middle');
  if (sub) gtext(ctx, sub, W - PAD, y + 14, f(13, 'bold'), DIM, 0, 'right', 'middle');
  const lg = ctx.createLinearGradient(PAD, 0, W - PAD, 0);
  lg.addColorStop(0, 'rgba(216,199,155,0.5)'); lg.addColorStop(1, 'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(PAD, y + 30, W - 2 * PAD, 1.5);
}

// 스탯 칩 (상단 라벨 + 큰 값 + 보조)
function statChip(ctx, x, y, w, h, topLabel, value, sub, col, active) {
  ctx.fillStyle = active ? col + '1A' : 'rgba(255,255,255,0.03)';
  rr(ctx, x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = active ? col + '88' : 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1.2;
  rr(ctx, x, y, w, h, 12); ctx.stroke();
  gtext(ctx, topLabel, x + 16, y + 20, f(12.5, 'bold'), active ? col : DIM, active ? 5 : 0, 'left', 'middle');
  gtext(ctx, value, x + 16, y + h / 2 + 8, f(21, 'bold'), active ? WHITE : DIM, 0, 'left', 'middle');
  if (sub) gtext(ctx, sub, x + 16, y + h - 15, f(11.5, 'bold'), DIM, 0, 'left', 'middle');
}

async function drawProfile(o) {
  useTheme(o);
  const W = 820, PAD = 28;
  const items = o.items || [], roles = o.roles || [], stats = (o.stats || []).slice(0, 8);
  const invRows = items.length + roles.length;
  const rowH = 42, statH = 34;
  const invBodyH = invRows > 0 ? invRows * rowH : 34;
  const statBodyH = stats.length > 0 ? stats.length * statH : 34;

  const headerH = 150, balH = 138, chipsH = 100, secTitleH = 44;
  const H = headerH + balH + chipsH
    + secTitleH + invBodyH + 16
    + secTitleH + statBodyH + 26;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  background(ctx, W, H, o.isOwner ? 'rgba(216,199,155,0.30)' : 'rgba(47,191,132,0.18)');

  // ── 헤더 ──
  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, PAD + 54, 80, 52, GOLD, o.username);
  gtext(ctx, o.username, PAD + 122, 58, f(30, 'bold'), WHITE, 6, 'left', 'middle');
  // 레벨 pill (닉 옆)
  if (o.level) {
    ctx.font = f(30, 'bold');
    const unw = ctx.measureText(String(o.username).replace(/\*\*/g, '')).width;
    const lp = `Lv.${o.level.level}`;
    ctx.font = f(15, 'bold'); const lw = ctx.measureText(lp).width;
    const px = PAD + 122 + unw + 16, pw = lw + 22, ph = 28, py = 58 - ph / 2;
    ctx.fillStyle = 'rgba(47,191,132,0.16)'; rr(ctx, px, py, pw, ph, 8); ctx.fill();
    ctx.strokeStyle = EM; ctx.lineWidth = 1.4; rr(ctx, px, py, pw, ph, 8); ctx.stroke();
    gtext(ctx, lp, px + pw / 2, 58, f(15, 'bold'), EM, 6, 'center', 'middle');
  }
  // 오너/관리자 배지 우상단
  if (o.isOwner) ownerBadge(ctx, W - PAD, 44, 'right');
  else if (o.isAdmin) adminBadge(ctx, W - PAD, 44, 'right');
  // 칭호 배지 행
  titleBadges(ctx, o.titles, PAD + 122, 98, W - PAD);
  goldLine(ctx, headerH - 14, W);

  // ── 잔액 + 랭킹 + XP ──
  let y = headerH + 4;
  gtext(ctx, o.balance.toLocaleString() + ' P', PAD, y + 26, f(44, 'bold'), GOLD, 14, 'left', 'middle');
  const rankTxt = o.rank > 0 ? `랭킹 #${o.rank}` : '랭킹 권외';
  gtext(ctx, rankTxt, W - PAD, y + 18, f(19, 'bold'), o.rank > 0 ? CYAN : DIM, o.rank > 0 ? 4 : 0, 'right', 'middle');
  // XP 바
  const barY = y + 62, barX = PAD, barW = W - 2 * PAD, barH = 16;
  if (o.level) {
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; rr(ctx, barX, barY, barW, barH, 8); ctx.fill();
    const fillW = Math.max(6, barW * o.level.pct);
    const g = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    g.addColorStop(0, EMLO); g.addColorStop(1, EMHI);
    ctx.save(); ctx.shadowColor = EM; ctx.shadowBlur = 10;
    ctx.fillStyle = g; rr(ctx, barX, barY, fillW, barH, 8); ctx.fill(); ctx.restore();
    gtext(ctx, `다음 레벨까지 ${(o.level.need - o.level.into).toLocaleString()} XP`, PAD, barY + barH + 17, f(13, 'bold'), DIM, 0, 'left', 'middle');
    gtext(ctx, `XP ${o.level.into.toLocaleString()} / ${o.level.need.toLocaleString()}  (${Math.round(o.level.pct * 100)}%)`, W - PAD, barY + barH + 17, f(13, 'bold'), DIM, 0, 'right', 'middle');
  } else {
    gtext(ctx, '레벨 데이터 없음', PAD, barY + 10, f(14, 'bold'), DIM, 0, 'left', 'middle');
  }

  // ── 스탯 칩 3종 (부스트 / 대출 / 출석) ──
  y = headerH + balH;
  const gap = 14, cw = (W - 2 * PAD - 2 * gap) / 3, ch = 78, cy0 = y;
  // 부스트
  {
    const b = o.boost, active = !!b;
    let value = '없음', sub = '적립 배율 없음';
    if (active) {
      value = `${b.multLabel}배`;
      if (b.timeActive && b.roleActive) sub = `상시 + ${fmtDurShort(b.remainSec)}`;
      else if (b.timeActive) sub = `잔여 ${fmtDurShort(b.remainSec)}`;
      else sub = '상시 적용';
    }
    statChip(ctx, PAD, cy0, cw, ch, '⚡ 적립 부스트', value, sub, EM, active);
  }
  // 대출
  {
    const l = o.loan, active = !!l;
    const overdue = !!(l && /연체/.test(l.statusText));
    let value = '없음', sub = '대출 없음', col = overdue ? LOSE : GOLD;
    if (active) {
      value = `-${l.owed.toLocaleString()}P`;
      const due = l.nearestDue ? ` · ${fmtRemainDays(l.nearestDue)}` : '';
      sub = `${l.statusText} · ${l.count}건${due}`;
    } else col = GOLD;
    statChip(ctx, PAD + cw + gap, cy0, cw, ch, '💳 대출', value, sub, col, active);
  }
  // 출석
  {
    const active = o.streak > 0;
    statChip(ctx, PAD + 2 * (cw + gap), cy0, cw, ch, '🔥 출석', active ? `${o.streak}일` : '0일', active ? '연속 출석 중' : '오늘 출석 전', GOLD, active);
  }

  // ── 인벤토리 섹션 ──
  y = headerH + balH + chipsH;
  sectionTitle(ctx, W, PAD, y, '인벤토리', `아이템 ${items.length}종 · 역할 ${roles.length}개`);
  y += secTitleH;
  const nowS = Math.floor(Date.now() / 1000);
  const TCOL = { '일반': '#94a3b8', '타임아웃': GOLD, '방어': CYAN };
  const chip = (label, tc, cyC) => {
    ctx.font = f(12, 'bold'); const w2 = ctx.measureText(label).width + 18;
    ctx.fillStyle = tc + '22'; rr(ctx, PAD + 12, cyC - 11, w2, 22, 7); ctx.fill();
    ctx.strokeStyle = tc + '88'; ctx.lineWidth = 1; rr(ctx, PAD + 12, cyC - 11, w2, 22, 7); ctx.stroke();
    gtext(ctx, label, PAD + 12 + w2 / 2, cyC, f(12, 'bold'), tc, 0, 'center', 'middle');
    return w2;
  };
  if (invRows === 0) {
    gtext(ctx, '보유한 아이템/역할이 없습니다', W / 2, y + 17, f(14, 'bold'), DIM, 0, 'center', 'middle');
    y += 34;
  } else {
    for (const it of items) {
      ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, PAD, y, W - 2 * PAD, rowH - 8, 9); ctx.fill();
      const tc = TCOL[it.typeLabel] || '#94a3b8';
      const w2 = chip(it.typeLabel, tc, y + 17);
      gtext(ctx, it.name + (it.dur ? ` (${it.dur}분)` : ''), PAD + 20 + w2, y + 17, f(16, 'bold'), WHITE, 0, 'left', 'middle');
      const isTO = it.itemType === 'timeout' || it.itemType === 'admin';
      if (o.isOwner && isTO) gtext(ctx, '∞', W - PAD - 12, y + 17, f(26, 'bold'), GOLD, 14, 'right', 'middle');
      else gtext(ctx, '×' + it.qty, W - PAD - 14, y + 17, f(16, 'bold'), GOLD, 4, 'right', 'middle');
      y += rowH;
    }
    for (const r of roles) {
      ctx.fillStyle = 'rgba(47,191,132,0.06)'; rr(ctx, PAD, y, W - 2 * PAD, rowH - 8, 9); ctx.fill();
      ctx.strokeStyle = 'rgba(47,191,132,0.3)'; ctx.lineWidth = 1; rr(ctx, PAD, y, W - 2 * PAD, rowH - 8, 9); ctx.stroke();
      const w2 = chip('역할', EM, y + 17);
      gtext(ctx, r.name || '역할', PAD + 20 + w2, y + 17, f(16, 'bold'), r.color || EM, 4, 'left', 'middle');
      gtext(ctx, '만료 ' + fmtRemainDays(r.expiresSec), W - PAD - 14, y + 17, f(13, 'bold'), DIM, 0, 'right', 'middle');
      y += rowH;
    }
  }

  // ── 게임 전적 섹션 ──
  y += 2;
  sectionTitle(ctx, W, PAD, y, '게임 전적', stats.length ? `${stats.length}종 플레이` : '');
  y += secTitleH;
  if (!stats.length) {
    gtext(ctx, '게임 전적이 없습니다', W / 2, y + 17, f(14, 'bold'), DIM, 0, 'center', 'middle');
    y += 34;
  } else {
    // 컬럼: 게임명(좌) | 판수 | 승률 | 순수익(우)
    const cPlays = PAD + 360, cWin = PAD + 470;
    for (const s of stats) {
      ctx.fillStyle = 'rgba(255,255,255,0.025)'; rr(ctx, PAD, y, W - 2 * PAD, statH - 7, 8); ctx.fill();
      const cyC = y + (statH - 7) / 2;
      gtext(ctx, s.label, PAD + 16, cyC, f(15, 'bold'), WHITE, 0, 'left', 'middle');
      gtext(ctx, `${s.plays.toLocaleString()}판`, cPlays, cyC, f(14, 'bold'), DIM, 0, 'left', 'middle');
      const wc = s.winPct >= 50 ? WIN : (s.winPct >= 30 ? GOLD : DIM);
      gtext(ctx, `승률 ${s.winPct}%`, cWin, cyC, f(14, 'bold'), wc, 0, 'left', 'middle');
      gtext(ctx, signed(s.net), W - PAD - 14, cyC, f(15, 'bold'), s.net >= 0 ? WIN : LOSE, 4, 'right', 'middle');
      y += statH;
    }
  }

  gtext(ctx, '/내정보', W - PAD, H - 14, f(12, 'bold'), DIM, 0, 'right', 'middle');
  return canvas.toBuffer('image/png');
}

module.exports = { drawProfile };
