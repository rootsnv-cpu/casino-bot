'use strict';

// ─────────────────────────────────────────────────────────────
//  profile-canvas — /내정보 통합 프로필 (와이드 대시보드 2026-12-01)
//  세로 A4 → 가로 1600 3열 메이슨리. 각 블록을 "가장 짧은 열"에 쌓아 높이 자동 균형.
//  데이터 없는 블록은 생략 → 빈칸 없이 압축. 긴 목록은 상위 N + "+N" 컷.
// ─────────────────────────────────────────────────────────────

const ui = require('./ui-canvas');
const { createCanvas, useTheme, background, goldLine, avatarCircle, loadAvatar, ownerBadge, adminBadge, titleBadges } = ui.primitives;
const { f, rr, gtext, bolt, sword, PALETTE } = require('./canvas-core');

const GOLD = PALETTE.champagne;
const EM = PALETTE.emerald, EMHI = PALETTE.emeraldHi, EMLO = PALETTE.emeraldLo;
const WHITE = PALETTE.text, DIM = PALETTE.textDim, WIN = PALETTE.win, LOSE = PALETTE.lose, CYAN = '#22d3ee';

const IRH = 58, IRG = 10, CT = 38;   // infoRow 높이/간격, colTitle 높이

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

// 열 섹션 헤더 (번개 + 제목 + 우측 보조 + 디바이더) — 폭 w 범위 안에서
function colTitle(ctx, x, y, w, title, sub) {
  bolt(ctx, x + 8, y + 12, 22, GOLD, 8);
  gtext(ctx, title, x + 24, y + 12, f(17, 'bold'), GOLD, 8, 'left', 'middle');
  if (sub) gtext(ctx, sub, x + w, y + 12, f(12, 'bold'), DIM, 0, 'right', 'middle');
  const lg = ctx.createLinearGradient(x, 0, x + w, 0);
  lg.addColorStop(0, 'rgba(216,199,155,0.5)'); lg.addColorStop(1, 'rgba(216,199,155,0)');
  ctx.fillStyle = lg; ctx.fillRect(x, y + 26, w, 1.5);
}

// 한 줄 정보행: 좌 이모지+제목(+보조) / 우 큰 값
function infoRow(ctx, x, y, w, emoji, title, value, sub, col, active) {
  ctx.fillStyle = active ? col + '16' : 'rgba(255,255,255,0.03)';
  rr(ctx, x, y, w, IRH, 11); ctx.fill();
  ctx.strokeStyle = active ? col + '77' : 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1.1;
  rr(ctx, x, y, w, IRH, 11); ctx.stroke();
  gtext(ctx, `${emoji} ${title}`, x + 16, sub ? y + IRH / 2 - 10 : y + IRH / 2, f(13.5, 'bold'), active ? col : DIM, active ? 4 : 0, 'left', 'middle');
  if (sub) gtext(ctx, sub, x + 16, y + IRH / 2 + 12, f(11.5, 'bold'), DIM, 0, 'left', 'middle');
  gtext(ctx, value, x + w - 16, y + IRH / 2, f(19, 'bold'), active ? WHITE : DIM, 0, 'right', 'middle');
}

function panelBox(ctx, x, y, w, h, col) {
  ctx.fillStyle = col + '12'; rr(ctx, x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = col + '55'; ctx.lineWidth = 1; rr(ctx, x, y, w, h, 12); ctx.stroke();
}

// 가로로 pill을 최대 maxRows줄까지 채우고 넘치면 +N. 반환: 실제 사용한 줄 수
function pillFlow(ctx, items, x, y, w, maxRows, fmt, bg, stroke) {
  let px = x, py = y, row = 0;
  for (let i = 0; i < items.length; i++) {
    const txt = fmt(items[i]);
    ctx.font = f(11.5, 'bold'); const pw = ctx.measureText(txt).width + 18;
    if (px + pw > x + w) { row++; if (row >= maxRows) { gtext(ctx, `+${items.length - i}`, px, py, f(12, 'bold'), DIM, 0, 'left', 'middle'); return row + 1; } px = x; py += 30; }
    ctx.fillStyle = bg; rr(ctx, px, py - 12, pw, 24, 7); ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; rr(ctx, px, py - 12, pw, 24, 7); ctx.stroke(); }
    gtext(ctx, txt, px + pw / 2, py, f(11.5, 'bold'), WHITE, 0, 'center', 'middle');
    px += pw + 8;
  }
  return row + 1;
}

async function drawProfile(o) {
  useTheme(o);
  const W = 1600, PAD = 40, colGap = 28;
  const colW = (W - 2 * PAD - 2 * colGap) / 3;
  const HEADER_H = 200;

  const eco = o.eco;
  const items = o.items || [], roles = o.roles || [], stats = (o.stats || []).slice(0, 9);
  const hasMac = !!(eco && eco.macarons && eco.macarons.length);
  const hasBag = !!(eco && eco.bag && eco.bag.length);

  let ctx; // 블록 draw 클로저가 캡처(캔버스 생성 후 할당)

  // ── 블록 목록 (h: 높이, draw: (x,y) 렌더) ──
  const blocks = [];
  const push = (h, draw) => blocks.push({ h, draw });

  // 현황 (부스트/대출/출석)
  push(CT + 3 * IRH + 2 * IRG, (x, y) => {
    colTitle(ctx, x, y, colW, '현황');
    let yy = y + CT;
    const b = o.boost;
    if (b) infoRow(ctx, x, yy, colW, '⚡', '적립 부스트', `${b.multLabel}배`, b.timeActive && b.roleActive ? `상시 + ${fmtDurShort(b.remainSec)}` : b.timeActive ? `잔여 ${fmtDurShort(b.remainSec)}` : '상시 적용', EM, true);
    else infoRow(ctx, x, yy, colW, '⚡', '적립 부스트', '없음', '/부스트로 최대 3배', EM, false);
    yy += IRH + IRG;
    const l = o.loan;
    if (l) { const overdue = /연체/.test(l.statusText); infoRow(ctx, x, yy, colW, '💳', '대출', `-${l.owed.toLocaleString()}P`, `${l.statusText} · ${l.count}건${l.nearestDue ? ' · ' + fmtRemainDays(l.nearestDue) : ''}`, overdue ? LOSE : GOLD, true); }
    else infoRow(ctx, x, yy, colW, '💳', '대출', '없음', '대출 없음', GOLD, false);
    yy += IRH + IRG;
    const sActive = o.streak > 0;
    infoRow(ctx, x, yy, colW, '🔥', '출석', sActive ? `${o.streak}일` : '0일', sActive ? '연속 출석 중' : '오늘 출석 전', GOLD, sActive);
  });

  // 육성 레벨 (마카롱/알바/땅파기)
  if (eco) {
    push(CT + 3 * IRH + 2 * IRG, (x, y) => {
      colTitle(ctx, x, y, colW, '육성 레벨');
      const L = eco.levels; let yy = y + CT;
      infoRow(ctx, x, yy, colW, '🧁', '마카롱', `Lv.${L.macaron.lv}`, `오늘 ${L.macaron.used}/${L.macaron.limit}`, GOLD, true); yy += IRH + IRG;
      infoRow(ctx, x, yy, colW, '🧰', '알바', `Lv.${L.alba.lv}`, `오늘 ${L.alba.used}/${L.alba.limit}`, CYAN, true); yy += IRH + IRG;
      infoRow(ctx, x, yy, colW, '⛏️', '땅파기', `Lv.${L.dig.lv}`, `오늘 ${L.dig.used}/${L.dig.limit}`, EM, true);
    });
  }

  // 장비(무기)
  if (eco && eco.weapon) {
    const wp = eco.weapon;
    push(CT + 96, (x, y) => {
      colTitle(ctx, x, y, colW, '장비');
      const cy = y + CT, h = 92;
      panelBox(ctx, x, cy, colW, h, GOLD);
      sword(ctx, x + 24, cy + 28, 22, GOLD, 6);
      gtext(ctx, wp.name, x + 46, cy + 24, f(15, 'bold'), WHITE, 0, 'left', 'middle');
      gtext(ctx, `+${wp.level}${wp.max ? ` / ${wp.max}` : ''}`, x + colW - 16, cy + 24, f(14, 'bold'), GOLD, 4, 'right', 'middle');
      const bx = x + 16, bw = colW - 32, by = cy + 46, bh = 12;
      const ratio = wp.maxdur > 0 ? Math.max(0, Math.min(1, wp.dur / wp.maxdur)) : 0;
      ctx.fillStyle = 'rgba(255,255,255,0.06)'; rr(ctx, bx, by, bw, bh, 6); ctx.fill();
      const dcol = ratio > 0.5 ? EM : ratio > 0.2 ? GOLD : LOSE;
      ctx.save(); ctx.shadowColor = dcol; ctx.shadowBlur = 8; ctx.fillStyle = dcol; rr(ctx, bx, by, Math.max(4, bw * ratio), bh, 6); ctx.fill(); ctx.restore();
      gtext(ctx, `내구 ${wp.dur}/${wp.maxdur}`, bx, by + bh + 15, f(11, 'bold'), DIM, 0, 'left', 'middle');
      gtext(ctx, `판매 ${wp.sellPrice.toLocaleString()}P · 🔧${wp.shards}`, x + colW - 16, by + bh + 15, f(11.5, 'bold'), GOLD, 0, 'right', 'middle');
    });
  }

  // 보유 마카롱
  if (hasMac) {
    push(CT + 70, (x, y) => {
      colTitle(ctx, x, y, colW, '보유 마카롱', `시가 ${eco.macaronValue.toLocaleString()} P`);
      pillFlow(ctx, eco.macarons, x + 2, y + CT + 10, colW - 4, 2, (m) => `${m.label} ×${m.qty}`, 'rgba(47,191,132,0.10)', 'rgba(47,191,132,0.4)');
    });
  }

  // 육성 가방
  if (hasBag) {
    push(CT + 70, (x, y) => {
      colTitle(ctx, x, y, colW, '육성 가방');
      pillFlow(ctx, eco.bag, x + 2, y + CT + 10, colW - 4, 2, (it) => `${it.label} ×${it.qty}`, 'rgba(216,199,155,0.10)', 'rgba(216,199,155,0.3)');
    });
  }

  // 인벤토리 (아이템/역할)
  {
    const invList = [...items.map(it => ({ kind: 'item', v: it })), ...roles.map(r => ({ kind: 'role', v: r }))].slice(0, 9);
    const bodyH = invList.length ? invList.length * 42 : 34;
    push(CT + bodyH, (x, y) => {
      colTitle(ctx, x, y, colW, '인벤토리', `아이템 ${items.length} · 역할 ${roles.length}`);
      let yy = y + CT;
      const TCOL = { '일반': '#94a3b8', '타임아웃': GOLD, '방어': CYAN };
      if (!invList.length) { gtext(ctx, '보유한 아이템/역할 없음', x + colW / 2, yy + 14, f(13, 'bold'), DIM, 0, 'center', 'middle'); return; }
      const chip = (label, tc, cyC) => {
        ctx.font = f(11.5, 'bold'); const w2 = ctx.measureText(label).width + 16;
        ctx.fillStyle = tc + '22'; rr(ctx, x + 10, cyC - 10, w2, 20, 6); ctx.fill();
        ctx.strokeStyle = tc + '88'; ctx.lineWidth = 1; rr(ctx, x + 10, cyC - 10, w2, 20, 6); ctx.stroke();
        gtext(ctx, label, x + 10 + w2 / 2, cyC, f(11.5, 'bold'), tc, 0, 'center', 'middle');
        return w2;
      };
      for (const e of invList) {
        const cyC = yy + 17;
        if (e.kind === 'item') {
          const it = e.v;
          ctx.fillStyle = 'rgba(255,255,255,0.03)'; rr(ctx, x, yy, colW, 34, 8); ctx.fill();
          const tc = TCOL[it.typeLabel] || '#94a3b8';
          const w2 = chip(it.typeLabel, tc, cyC);
          gtext(ctx, it.name + (it.dur ? ` (${it.dur}분)` : ''), x + 16 + w2, cyC, f(13.5, 'bold'), WHITE, 0, 'left', 'middle');
          const isTO = it.itemType === 'timeout' || it.itemType === 'admin';
          if (o.isOwner && isTO) gtext(ctx, '∞', x + colW - 12, cyC, f(22, 'bold'), GOLD, 12, 'right', 'middle');
          else gtext(ctx, '×' + it.qty, x + colW - 12, cyC, f(14, 'bold'), GOLD, 4, 'right', 'middle');
        } else {
          const r = e.v;
          ctx.fillStyle = 'rgba(47,191,132,0.06)'; rr(ctx, x, yy, colW, 34, 8); ctx.fill();
          ctx.strokeStyle = 'rgba(47,191,132,0.3)'; ctx.lineWidth = 1; rr(ctx, x, yy, colW, 34, 8); ctx.stroke();
          const w2 = chip('역할', EM, cyC);
          gtext(ctx, r.name || '역할', x + 16 + w2, cyC, f(13.5, 'bold'), r.color || EM, 4, 'left', 'middle');
          gtext(ctx, fmtRemainDays(r.expiresSec), x + colW - 12, cyC, f(12, 'bold'), DIM, 0, 'right', 'middle');
        }
        yy += 42;
      }
    });
  }

  // 게임 전적
  {
    const bodyH = stats.length ? stats.length * 34 : 34;
    push(CT + bodyH, (x, y) => {
      colTitle(ctx, x, y, colW, '게임 전적', stats.length ? `${stats.length}종` : '');
      let yy = y + CT;
      if (!stats.length) { gtext(ctx, '게임 전적 없음', x + colW / 2, yy + 14, f(13, 'bold'), DIM, 0, 'center', 'middle'); return; }
      for (const s of stats) {
        ctx.fillStyle = 'rgba(255,255,255,0.025)'; rr(ctx, x, yy, colW, 28, 7); ctx.fill();
        const cyC = yy + 14;
        gtext(ctx, s.label, x + 14, cyC, f(13.5, 'bold'), WHITE, 0, 'left', 'middle');
        gtext(ctx, `${s.plays.toLocaleString()}판`, x + colW - 180, cyC, f(12.5, 'bold'), DIM, 0, 'left', 'middle');
        const wc = s.winPct >= 50 ? WIN : (s.winPct >= 30 ? GOLD : DIM);
        gtext(ctx, `${s.winPct}%`, x + colW - 108, cyC, f(12.5, 'bold'), wc, 0, 'left', 'middle');
        gtext(ctx, signed(s.net), x + colW - 12, cyC, f(13, 'bold'), s.net >= 0 ? WIN : LOSE, 4, 'right', 'middle');
        yy += 34;
      }
    });
  }

  // 활동 (신용도 / 초대 / 범프 / 던전)
  if (o.extra) {
    const ex = o.extra, rows = [];
    if (ex.credit) rows.push(['🏦', '신용도', `${ex.credit.tier.emoji} ${ex.credit.tier.name}`, `${ex.credit.score}점`, GOLD, true]);
    if (ex.invites) rows.push(['📨', '초대', `${ex.invites.qualified}명`, `총 ${ex.invites.total}명 초대`, CYAN, ex.invites.total > 0]);
    if (typeof ex.bumps === 'number') rows.push(['🚀', '범프', `${ex.bumps}회`, '서버 범프 누적', EM, ex.bumps > 0]);
    if (typeof ex.dungeonUsed === 'boolean') rows.push(['🗡️', '던전 공격', ex.dungeonUsed ? '오늘 완료' : '오늘 가능', '1일 1회', GOLD, !ex.dungeonUsed]);
    if (rows.length) push(CT + rows.length * IRH + (rows.length - 1) * IRG, (x, y) => {
      colTitle(ctx, x, y, colW, '활동');
      let yy = y + CT;
      for (const r of rows) { infoRow(ctx, x, yy, colW, r[0], r[1], r[2], r[3], r[4], r[5]); yy += IRH + IRG; }
    });
  }

  // 도전과제 진행
  if (o.extra && o.extra.challenge) {
    const c = o.extra.challenge;
    push(CT + 3 * IRH + 2 * IRG, (x, y) => {
      colTitle(ctx, x, y, colW, '도전과제', c.theme || '');
      let yy = y + CT;
      infoRow(ctx, x, yy, colW, '📅', '일일', `${c.dailyDone}/${c.dailyTotal}`, c.theme || '오늘의 미션', GOLD, c.dailyDone > 0); yy += IRH + IRG;
      infoRow(ctx, x, yy, colW, '🗓️', '주간', `${c.weeklyDone}/${c.weeklyTotal}`, '이번 주 챌린지', CYAN, c.weeklyDone > 0); yy += IRH + IRG;
      infoRow(ctx, x, yy, colW, '🎁', '수령 가능', `${c.claimable}개`, c.claimable > 0 ? '받을 보상 있음' : '없음', EM, c.claimable > 0);
    });
  }

  // 누적 통계 (전 게임 합산)
  {
    const all = o.stats || [];
    if (all.length) {
      const totPlays = all.reduce((s, x) => s + (x.plays || 0), 0);
      const totNet = all.reduce((s, x) => s + (x.net || 0), 0);
      const wr = totPlays > 0 ? Math.round(all.reduce((s, x) => s + (x.winPct || 0) * (x.plays || 0), 0) / totPlays) : 0;
      push(CT + 3 * IRH + 2 * IRG, (x, y) => {
        colTitle(ctx, x, y, colW, '누적 통계');
        let yy = y + CT;
        infoRow(ctx, x, yy, colW, '🎮', '총 플레이', `${totPlays.toLocaleString()}판`, `${all.length}종 게임`, CYAN, true); yy += IRH + IRG;
        infoRow(ctx, x, yy, colW, '💰', '총 순익', signed(totNet), '전 게임 합산', totNet >= 0 ? EM : LOSE, true); yy += IRH + IRG;
        infoRow(ctx, x, yy, colW, '📈', '평균 승률', `${wr}%`, '판수 가중 평균', GOLD, true);
      });
    }
  }

  // 커스텀 칭호
  {
    const ct = (o.customTitles || []).filter(t => t && t.title);
    if (ct.length) push(CT + 44, (x, y) => {
      colTitle(ctx, x, y, colW, '칭호', `${ct.length}개`);
      pillFlow(ctx, ct, x + 2, y + CT + 10, colW - 4, 2, (t) => t.title, 'rgba(216,199,155,0.10)', 'rgba(216,199,155,0.3)');
    });
  }

  // ── 메이슨리 배치: 각 블록을 가장 짧은 열에 ──
  const top = HEADER_H + 14;
  const cur = [top, top, top];
  const placed = [];
  for (const blk of blocks) {
    let ci = 0; for (let k = 1; k < 3; k++) if (cur[k] < cur[ci]) ci = k;
    placed.push({ x: PAD + ci * (colW + colGap), y: cur[ci], draw: blk.draw });
    cur[ci] += blk.h + colGap;
  }
  const H = Math.max(...cur) + 24;

  // ── 캔버스 생성 + 렌더 ──
  const canvas = createCanvas(W, H);
  ctx = canvas.getContext('2d');
  background(ctx, W, H, o.isOwner ? 'rgba(216,199,155,0.26)' : 'rgba(47,191,132,0.16)');

  // 헤더 (전폭)
  const img = await loadAvatar(o.avatarUrl);
  avatarCircle(ctx, img, PAD + 66, 92, 56, GOLD, o.username);
  gtext(ctx, o.username, PAD + 150, 62, f(34, 'bold'), WHITE, 6, 'left', 'middle');
  if (o.level) {
    ctx.font = f(34, 'bold');
    const unw = ctx.measureText(String(o.username).replace(/\*\*/g, '')).width;
    const lp = `Lv.${o.level.level}`;
    ctx.font = f(16, 'bold'); const lw = ctx.measureText(lp).width;
    const px = PAD + 150 + unw + 18, pw = lw + 24, ph = 30, py = 62 - ph / 2;
    ctx.fillStyle = 'rgba(47,191,132,0.16)'; rr(ctx, px, py, pw, ph, 9); ctx.fill();
    ctx.strokeStyle = EM; ctx.lineWidth = 1.5; rr(ctx, px, py, pw, ph, 9); ctx.stroke();
    gtext(ctx, lp, px + pw / 2, 62, f(16, 'bold'), EM, 6, 'center', 'middle');
  }
  // 오너/관리자 배지를 칭호 앞(왼쪽 인라인)에 — 우측 잔액 텍스트와 겹침 방지
  let trx = PAD + 150;
  if (o.isOwner) trx += ownerBadge(ctx, trx, 108, 'left') + 10;
  else if (o.isAdmin) trx += adminBadge(ctx, trx, 108, 'left') + 10;
  titleBadges(ctx, o.titles, trx, 108, W - PAD - 420);

  // 헤더 우측: 잔액 + 랭킹
  gtext(ctx, '보유 포인트', W - PAD, 48, f(14, 'bold'), DIM, 0, 'right', 'middle');
  gtext(ctx, o.balance.toLocaleString() + ' P', W - PAD, 84, f(42, 'bold'), GOLD, 14, 'right', 'middle');
  const rankTxt = o.rank > 0 ? `랭킹 #${o.rank}` : '랭킹 권외';
  gtext(ctx, rankTxt, W - PAD, 116, f(17, 'bold'), o.rank > 0 ? CYAN : DIM, o.rank > 0 ? 4 : 0, 'right', 'middle');

  // XP 바 (전폭)
  const barY = 150, barX = PAD, barW = W - 2 * PAD, barH = 16;
  if (o.level) {
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; rr(ctx, barX, barY, barW, barH, 8); ctx.fill();
    const fillW = Math.max(6, barW * o.level.pct);
    const g = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    g.addColorStop(0, EMLO); g.addColorStop(1, EMHI);
    ctx.save(); ctx.shadowColor = EM; ctx.shadowBlur = 10;
    ctx.fillStyle = g; rr(ctx, barX, barY, fillW, barH, 8); ctx.fill(); ctx.restore();
    gtext(ctx, `Lv.${o.level.level} → ${o.level.level + 1}  (${Math.round(o.level.pct * 100)}%)`, PAD, barY + barH + 16, f(13, 'bold'), DIM, 0, 'left', 'middle');
    gtext(ctx, `${o.level.into.toLocaleString()} / ${o.level.need.toLocaleString()} P`, W - PAD, barY + barH + 16, f(13, 'bold'), DIM, 0, 'right', 'middle');
  }
  goldLine(ctx, HEADER_H - 8, W);

  // 블록 렌더
  for (const p of placed) p.draw(p.x, p.y);

  gtext(ctx, '/내정보', W - PAD, H - 14, f(12, 'bold'), DIM, 0, 'right', 'middle');
  return canvas.toBuffer('image/png');
}

module.exports = { drawProfile };
