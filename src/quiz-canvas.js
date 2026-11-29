'use strict';

// ============================================================
//  🧠 퀴즈 — 캔버스 (NFL Exclusive 프리미엄 다크)
//  drawQuiz(opts) → Promise<Buffer(png)>
//  opts: phase('countdown'|'asking'|'reveal'|'ended'),
//        count, qNum, category, question, answer, winnerName, solved,
//        leaders:[{name,score,avatarUrl}], podium:[{name,avatarUrl,score,prize}]
// ============================================================
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');

let KR = 'sans-serif';
try {
  const fsMod = require('fs');
  const cands = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', '/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc', 'C:\\Windows\\Fonts\\malgunbd.ttf', 'C:\\Windows\\Fonts\\malgun.ttf'];
  for (const p of cands) { if (fsMod.existsSync(p)) { GlobalFonts.registerFromPath(p, 'QZKR'); KR = 'QZKR, NotoEmoji, sans-serif'; try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {} break; } }
} catch (_) {}

const W = 860, H = 470, PAD = 24;
const C = {
  gold: '#D8C79B', cyan: '#22d3ee', green: '#22c55e', red: '#ef4444',
  purple: '#2FBF84', blue: '#3b82f6', white: '#f8fafc',
  dim: 'rgba(248,250,252,0.5)', card: 'rgba(255,255,255,0.05)', brass: '#C2A868',
};

function f(px, w) { return (w ? w + ' ' : '') + px + 'px ' + KR; }
function rr(ctx, x, y, w, h, r) { if (w <= 0 || h <= 0) return; r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function gtext(ctx, t, x, y, font, color, blur, align, base) { t = String(t == null ? '' : t).replace(/\*\*/g, ''); ctx.save(); ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = base || 'alphabetic'; if (blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; } ctx.fillText(t, x, y); ctx.restore(); }
function clip(s, n) { const a = [...String(s == null ? '' : s)]; return a.length > n ? a.slice(0, n).join('') + '…' : a.join(''); }

async function loadAvatar(url) {
  if (!url) return null;
  try { const res = await fetch(url); return await loadImage(Buffer.from(await res.arrayBuffer())); } catch (_) { return null; }
}
function avatarCircle(ctx, img, cx, cy, r, ring, name) {
  ctx.save(); ctx.shadowColor = ring || C.gold; ctx.shadowBlur = 16; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = '#1A1D20'; ctx.fill(); ctx.restore();
  if (img) { ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2); ctx.restore(); }
  else { gtext(ctx, clip(name, 1).toUpperCase(), cx, cy, f(Math.floor(r), 'bold'), C.white, 0, 'center', 'middle'); }
  ctx.strokeStyle = ring || C.gold; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
}

// 배경
function background(ctx) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0b1120'); g.addColorStop(0.55, '#0C0E12'); g.addColorStop(1, '#111827');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // 은은한 상단 글로우
  const rg = ctx.createRadialGradient(W / 2, -60, 40, W / 2, -60, 420);
  rg.addColorStop(0, 'rgba(59,130,246,0.18)'); rg.addColorStop(1, 'rgba(59,130,246,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W, 220);
}

// 헤더 (타이틀 + 서브)
function header(ctx, sub, accent) {
  gtext(ctx, '🧠 QUIZ', PAD, 52, f(34, 'bold'), C.white, 10, 'left', 'alphabetic');
  gtext(ctx, 'NFL EXCLUSIVE', PAD, 74, f(13, 'bold'), C.brass, 0, 'left', 'alphabetic');
  if (sub) gtext(ctx, sub, W - PAD, 56, f(20, 'bold'), accent || C.cyan, 8, 'right', 'alphabetic');
}

// 카테고리 칩
const CAT_COLOR = { '상식': C.cyan, '게임': C.purple, '애니': '#ec4899', '영화': C.gold, '밈': C.green };
function catChip(ctx, cat, x, y) {
  if (!cat) return;
  const col = CAT_COLOR[cat] || C.cyan;
  ctx.save(); ctx.font = f(16, 'bold');
  const tw = ctx.measureText(cat).width + 28;
  rr(ctx, x, y, tw, 30, 15); ctx.fillStyle = col + '22'; ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.stroke();
  gtext(ctx, cat, x + tw / 2, y + 15, f(16, 'bold'), col, 0, 'center', 'middle');
  ctx.restore();
}

// 문제 텍스트 워드랩 (중앙 카드)
function wrapQuestion(ctx, text, maxW, font) {
  ctx.font = font;
  const words = String(text || '').split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? cur + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; }
    else cur = test;
  }
  if (cur) lines.push(cur);
  // 단어 하나가 너무 길면 글자 단위로 강제 분할
  const out = [];
  for (const ln of lines) {
    if (ctx.measureText(ln).width <= maxW) { out.push(ln); continue; }
    let buf = '';
    for (const ch of [...ln]) { if (ctx.measureText(buf + ch).width > maxW && buf) { out.push(buf); buf = ch; } else buf += ch; }
    if (buf) out.push(buf);
  }
  return out.slice(0, 5);
}

// 우측 미니 리더보드
function miniLeaders(ctx, leaders, x, y, w) {
  gtext(ctx, '🏆 현재 순위', x, y, f(16, 'bold'), C.gold, 0, 'left', 'alphabetic');
  const medal = ['🥇', '🥈', '🥉'];
  if (!leaders || !leaders.length) { gtext(ctx, '아직 득점 없음', x, y + 30, f(15), C.dim, 0, 'left', 'alphabetic'); return; }
  for (let i = 0; i < Math.min(3, leaders.length); i++) {
    const e = leaders[i]; const ly = y + 26 + i * 34;
    rr(ctx, x, ly - 2, w, 30, 8); ctx.fillStyle = C.card; ctx.fill();
    gtext(ctx, medal[i] + ' ' + clip(e.name, 6), x + 10, ly + 13, f(15, 'bold'), C.white, 0, 'left', 'middle');
    gtext(ctx, e.score + '점', x + w - 10, ly + 13, f(15, 'bold'), C.cyan, 0, 'right', 'middle');
  }
}

// 중앙 문제 카드
function questionCard(ctx, o, accentWin) {
  const cardX = PAD, cardY = 150, cardW = W - PAD * 2 - 230, cardH = 230;
  rr(ctx, cardX, cardY, cardW, cardH, 18); ctx.fillStyle = C.card; ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(248,250,252,0.08)'; ctx.stroke();

  gtext(ctx, '문제 ' + o.qNum + ' / ' + o.count, cardX + 20, cardY + 34, f(17, 'bold'), C.dim, 0, 'left', 'middle');
  catChip(ctx, o.category, cardX + cardW - 92, cardY + 18);

  const innerW = cardW - 44;
  const lines = wrapQuestion(ctx, o.question, innerW, f(24, 'bold'));
  const lh = 34; const startY = cardY + 76 + Math.max(0, (3 - lines.length)) * 10;
  for (let i = 0; i < lines.length; i++) gtext(ctx, lines[i], cardX + 22, startY + i * lh, f(24, 'bold'), C.white, 0, 'left', 'alphabetic');

  // 하단: 상태 라인
  if (o.phase === 'reveal') {
    if (o.solved) gtext(ctx, '✅ ' + clip(o.winnerName, 10) + ' 정답!  →  ' + o.answer, cardX + 22, cardY + cardH - 20, f(20, 'bold'), C.green, 8, 'left', 'alphabetic');
    else gtext(ctx, '⌛ 시간 초과  →  정답: ' + o.answer, cardX + 22, cardY + cardH - 20, f(20, 'bold'), C.red, 8, 'left', 'alphabetic');
  } else {
    gtext(ctx, '⌨️  정답을 채팅에 입력하세요', cardX + 22, cardY + cardH - 20, f(17, 'bold'), C.cyan, 0, 'left', 'alphabetic');
  }
  return { cardX, cardY, cardW, cardH };
}

// 카운트다운 화면
function drawCountdown(ctx, o) {
  header(ctx, '곧 시작', C.green);
  const cx = W / 2, cy = 250;
  ctx.save(); ctx.shadowColor = C.green; ctx.shadowBlur = 30;
  gtext(ctx, '5', cx, cy, f(120, 'bold'), C.green, 30, 'center', 'middle'); ctx.restore();
  gtext(ctx, '초 뒤 첫 문제가 출제됩니다', cx, cy + 90, f(22, 'bold'), C.white, 0, 'center', 'middle');
  gtext(ctx, '총 ' + o.count + '문제 · 상식·게임·애니·영화·밈 혼합 · 선착순 정답 +1점', cx, cy + 124, f(16), C.dim, 0, 'center', 'middle');
  gtext(ctx, '🥇 300P   🥈 150P   🥉 50P', cx, cy + 156, f(18, 'bold'), C.gold, 0, 'center', 'middle');
}

// 시상대 (ended)
async function drawPodium(ctx, o) {
  header(ctx, '최종 결과', C.gold);
  const board = o.podium || [];
  if (!board.length) {
    gtext(ctx, '아무도 점수를 내지 못했어요 😢', W / 2, 250, f(26, 'bold'), C.dim, 0, 'center', 'middle');
    return;
  }
  const imgs = await Promise.all(board.map(e => loadAvatar(e.avatarUrl)));
  const slots = [
    { x: W / 2, h: 150, rank: 0, ring: C.gold, medal: '🥇' },     // 1등 가운데
    { x: W / 2 - 230, h: 110, rank: 1, ring: '#cbd5e1', medal: '🥈' }, // 2등 왼쪽
    { x: W / 2 + 230, h: 85, rank: 2, ring: '#A98D52', medal: '🥉' },  // 3등 오른쪽
  ];
  const baseY = 420;
  for (const s of slots) {
    const e = board[s.rank]; if (!e) continue;
    const barW = 150;
    // 기둥
    rr(ctx, s.x - barW / 2, baseY - s.h, barW, s.h, 10);
    const g = ctx.createLinearGradient(0, baseY - s.h, 0, baseY);
    g.addColorStop(0, s.ring + '55'); g.addColorStop(1, s.ring + '15');
    ctx.fillStyle = g; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = s.ring; ctx.stroke();
    // 아바타
    const ay = baseY - s.h - 48;
    avatarCircle(ctx, imgs[s.rank], s.x, ay, 40, s.ring, e.name);
    gtext(ctx, s.medal, s.x - 48, ay - 24, f(30), C.white, 6, 'center', 'middle');
    // 이름/점수/상금
    gtext(ctx, clip(e.name, 8), s.x, baseY - s.h + 28, f(19, 'bold'), C.white, 0, 'center', 'middle');
    gtext(ctx, e.score + '점', s.x, baseY - s.h + 54, f(17, 'bold'), C.cyan, 0, 'center', 'middle');
    if (e.prize > 0) gtext(ctx, '+' + e.prize.toLocaleString() + 'P', s.x, baseY - 22, f(18, 'bold'), C.gold, 6, 'center', 'middle');
  }
}

async function drawQuiz(o) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  background(ctx);

  if (o.phase === 'countdown') { drawCountdown(ctx, o); }
  else if (o.phase === 'ended') { await drawPodium(ctx, o); }
  else {
    header(ctx, '문제 ' + o.qNum + '/' + o.count, o.phase === 'reveal' ? (o.solved ? C.green : C.red) : C.cyan);
    questionCard(ctx, o);
    miniLeaders(ctx, o.leaders, W - PAD - 206, 170, 206);
    // 타이머 안내 바(장식)
    if (o.phase === 'asking') {
      const by = 400, bw = W - PAD * 2 - 230;
      rr(ctx, PAD, by, bw, 8, 4); ctx.fillStyle = 'rgba(34,211,238,0.18)'; ctx.fill();
      rr(ctx, PAD, by, bw * 0.7, 8, 4); ctx.fillStyle = C.cyan; ctx.fill();
    }
  }
  gtext(ctx, 'NFL Quiz', W - PAD, H - 16, f(12, 'bold'), 'rgba(194,168,104,0.45)', 0, 'right', 'alphabetic');
  return canvas.toBuffer('image/png');
}

module.exports = { drawQuiz };
