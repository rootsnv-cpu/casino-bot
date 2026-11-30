'use strict';

// ──────────────────────────────────────────────────────────────────────────────
//  Admin API — 데스크톱 관리툴(exe) ↔ 카지노봇 관리 게이트웨이
//  Node 내장 http 모듈(외부 의존성 없음). 봇 프로세스 내부에서 기동 → 봇의 모듈/DB 재사용.
//  보안: 127.0.0.1 만 바인드(외부 노출 X). 접근은 SSH 터널(-L)로만. Bearer 토큰 인증.
//  인증: Authorization: Bearer <ADMIN_API_SECRET>  (또는 x-admin-secret 헤더)
//  대상: 메인 카지노 길드(LEGACY) DB.
// ──────────────────────────────────────────────────────────────────────────────

const http   = require('http');
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const ECO_CFG = require('./economy/config'); // 육성경제 config 로더(load/validateAll/clearCache)
const OG     = require('./owner-bg'); // 유저별 커스텀 배경
const { getGuildBundle, LEGACY_GUILD, runWithGuild, currentGuild, listGuildDbIds } = require('./database');
const credit = require('./credit');
const { calcInterest, approveLoan, forceCollect } = require('./loans');
const { BANK_BOT_ID } = require('./bank');
const freezeMod = require('./freeze');
const auction = require('./auction'); // 경매 관리(목록/생성/종료/취소)
const AUCTION_HOST_ID = '1476855845454217399'; // 경매 주최자 기본값(오너) — 낙찰품 전달 문의 대상
const MASTER_GUILD = '1503248193792639028'; // 마스터(라이센스 본부) — 탈퇴 금지 가드

const PORT   = parseInt(process.env.ADMIN_API_PORT || '8790', 10);
const HOST   = '127.0.0.1'; // SSH 터널 전용 — 외부 바인드 금지
const SECRET = process.env.ADMIN_API_SECRET || '';

let _client = null; // 디스코드 액션(닉네임 조회 등)용

const MAIN_CHANNEL = '1513554970992181345'; // 메인 채팅방 (대출 현황 공지 대상)

// ─── 실시간 로그 링버퍼 (console 후킹) ───
const LOG_CAP = 500;
const logBuf = [];
let logSeq = 0;
function pushLog(level, args) {
  let msg;
  try { msg = args.map(a => typeof a === 'string' ? a : require('util').inspect(a, { depth: 2 })).join(' '); }
  catch { msg = args.map(String).join(' '); }
  logSeq++;
  logBuf.push({ seq: logSeq, t: Date.now(), level, msg: msg.slice(0, 2000) });
  if (logBuf.length > LOG_CAP) logBuf.shift();
}
let _consoleHooked = false;
function hookConsole() {
  if (_consoleHooked) return;
  _consoleHooked = true;
  const orig = { log: console.log.bind(console), error: console.error.bind(console), warn: console.warn.bind(console) };
  console.log = (...a) => { try { pushLog('log', a); } catch {} orig.log(...a); };
  console.error = (...a) => { try { pushLog('error', a); } catch {} orig.error(...a); };
  console.warn = (...a) => { try { pushLog('warn', a); } catch {} orig.warn(...a); };
}

function bundle() { return getGuildBundle(currentGuild()); }

// ─── 유저별 커스텀 배경 (커스텀 캔버스 상품) ───
function listUserBg() {
  const rows = bundle().db.prepare(
    `SELECT b.discord_id, b.status, b.ext, b.updated_at, u.username
       FROM user_bg b LEFT JOIN users u ON u.discord_id = b.discord_id
      ORDER BY (b.status='pending') DESC, b.updated_at DESC`
  ).all();
  return { ok: true, items: rows.map((r) => ({ ...r, name: cachedDisplay(r.discord_id) || r.username || r.discord_id })) };
}
function userBgImage(id, kind) {
  id = String(id || '').trim();
  if (!/^\d{5,}$/.test(id)) return { ok: false, error: 'bad_id' };
  const dir = kind === 'pending' ? OG.PENDING_DIR : OG.BG_DIR;
  const f = OG.findFile(dir, id);
  if (!f) return { ok: false, error: 'no_image' };
  try {
    const buf = fs.readFileSync(f.path);
    const mime = f.ext === 'png' ? 'image/png' : f.ext === 'webp' ? 'image/webp' : 'image/jpeg';
    return { ok: true, image: 'data:' + mime + ';base64,' + buf.toString('base64'), ext: f.ext };
  } catch (e) { return { ok: false, error: 'read_fail' }; }
}
function userBgGrant(body) {
  const id = String((body || {}).discord_id || '').trim();
  if (!/^\d{5,}$/.test(id)) return { ok: false, error: 'bad_id' };
  bundle().db.prepare(
    `INSERT INTO user_bg(discord_id, status, granted_by, updated_at)
     VALUES(?, 'granted', ?, unixepoch())
     ON CONFLICT(discord_id) DO UPDATE SET granted_by=excluded.granted_by, updated_at=unixepoch()`
  ).run(id, String((body || {}).by || 'exe'));
  return { ok: true };
}
async function userBgApprove(body) {
  const id = String((body || {}).discord_id || '').trim();
  if (!/^\d{5,}$/.test(id)) return { ok: false, error: 'bad_id' };
  const pf = OG.findFile(OG.PENDING_DIR, id);
  if (!pf) return { ok: false, error: 'no_pending' };
  OG.cleanup(OG.BG_DIR, id); // 기존 active 제거(확장자 다를 수 있음)
  fs.renameSync(pf.path, OG.activePathOf(id, pf.ext));
  bundle().db.prepare(`UPDATE user_bg SET status='active', ext=?, updated_at=unixepoch() WHERE discord_id=?`).run(pf.ext, id);
  await OG.reloadUser(id);
  return { ok: true };
}
function userBgReject(body) {
  const id = String((body || {}).discord_id || '').trim();
  if (!/^\d{5,}$/.test(id)) return { ok: false, error: 'bad_id' };
  OG.cleanup(OG.PENDING_DIR, id);
  bundle().db.prepare(`UPDATE user_bg SET status='granted', updated_at=unixepoch() WHERE discord_id=?`).run(id);
  return { ok: true };
}
async function userBgRemove(body) {
  const id = String((body || {}).discord_id || '').trim();
  if (!/^\d{5,}$/.test(id)) return { ok: false, error: 'bad_id' };
  OG.cleanup(OG.PENDING_DIR, id);
  OG.cleanup(OG.BG_DIR, id);
  bundle().db.prepare('DELETE FROM user_bg WHERE discord_id=?').run(id);
  await OG.reloadUser(id);
  return { ok: true };
}

// ─── 전역 커스텀 배경 ───
//  배경 이미지 파일(assets/user-bg/<id>.ext)은 전역 1개/유저라 타 서버에서 설정해도 모든 서버 캔버스에 렌더됨.
//  user_bg DB 레코드는 길드별이라 현재 길드 목록(listUserBg)엔 타 서버 설정분이 안 보임 → 전역 파일 기준으로 전수 조회.
function listUserBgGlobal() {
  const scan = (dir, status) => {
    const out = {};
    try {
      for (const fn of fs.readdirSync(dir)) {
        const m = fn.match(/^(\d{5,})\.(png|jpg|jpeg|webp)$/i);
        if (!m) continue;
        let size = 0, mtime = 0;
        try { const st = fs.statSync(path.join(dir, fn)); size = st.size; mtime = Math.floor(st.mtimeMs / 1000); } catch {}
        out[m[1]] = { discord_id: m[1], ext: m[2].toLowerCase(), status, size, mtime };
      }
    } catch (_) {}
    return out;
  };
  const merged = { ...scan(OG.PENDING_DIR, 'pending'), ...scan(OG.BG_DIR, 'active') }; // active가 pending 덮음
  const guildIds = listGuildDbIds();
  const items = Object.values(merged).map(it => {
    const guilds = [];
    for (const gid of guildIds) {
      try {
        const row = getGuildBundle(gid).db.prepare('SELECT status FROM user_bg WHERE discord_id=?').get(it.discord_id);
        if (row) guilds.push({ guild: gid, status: row.status });
      } catch (_) {}
    }
    return { ...it, name: cachedDisplay(it.discord_id) || it.discord_id, guildCount: guilds.length };
  }).sort((a, b) => b.mtime - a.mtime);
  return { ok: true, items, total: items.length };
}
// 전역 삭제: 파일(active+pending) + 렌더캐시 + 전 길드 user_bg 레코드 일괄 제거
async function userBgRemoveGlobal(body) {
  const id = String((body || {}).discord_id || '').trim();
  if (!/^\d{5,}$/.test(id)) return { ok: false, error: 'bad_id' };
  OG.cleanup(OG.PENDING_DIR, id);
  OG.cleanup(OG.BG_DIR, id);
  await OG.reloadUser(id);
  let swept = 0;
  for (const gid of listGuildDbIds()) {
    try { swept += (getGuildBundle(gid).db.prepare('DELETE FROM user_bg WHERE discord_id=?').run(id).changes || 0); } catch (_) {}
  }
  return { ok: true, swept };
}

const now = () => Math.floor(Date.now() / 1000);
const fmtP = (n) => Number(n || 0).toLocaleString('en-US');
function kstDateKey() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
function kstMidnight() { const d = new Date(Date.now() + 9 * 3600 * 1000); d.setUTCHours(0, 0, 0, 0); return Math.floor(d.getTime() / 1000) - 9 * 3600; }

// ─── 디스코드 표시이름(서버 닉네임) 해석 ───
// _client 멤버 캐시 우선, 캐시 미스는 개별 fetch(best-effort). 실패 시 null → 호출측에서 username/id 폴백.
function _guild() { try { return _client ? _client.guilds.cache.get(currentGuild()) : null; } catch { return null; } }
function cachedDisplay(id) {
  try {
    const g = _guild();
    if (g) {
      const m = g.members.cache.get(id);
      if (m) return m.displayName || (m.user && (m.user.globalName || m.user.username)) || null;
    }
    const u = _client && _client.users ? _client.users.cache.get(id) : null;
    if (u) return u.globalName || u.username || null;
  } catch {}
  return null;
}
async function resolveDisplays(ids) {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  const map = {};
  const miss = [];
  for (const id of uniq) { const d = cachedDisplay(id); if (d) map[id] = d; else miss.push(id); }
  const g = _guild();
  if (g && miss.length) {
    await Promise.allSettled(miss.map(async (id) => {
      try { const m = await g.members.fetch({ user: id, force: false }); if (m) map[id] = m.displayName || (m.user && (m.user.globalName || m.user.username)) || null; } catch {}
    }));
  }
  return map;
}

// 서버 이탈 '확정' 판별 — Unknown Member/User(10007/10013)만 이탈로 간주(네트워크/레이트 오인삭제 방지)
async function leftMembers(ids) {
  const g = _guild(); const left = new Set();
  if (!g) return left;
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  await Promise.allSettled(uniq.map(async (id) => {
    if (g.members.cache.get(id)) return;                 // 캐시에 있으면 재적
    try { await g.members.fetch({ user: id, force: false }); } // fetch 성공 = 재적
    catch (e) { if (e && (e.code === 10007 || e.code === 10013)) left.add(id); }
  }));
  return left;
}

// ─── 인증 (타이밍 안전 비교) ───
function authOk(req) {
  if (!SECRET) return false;
  let token = '';
  const h = req.headers['authorization'];
  if (h && h.startsWith('Bearer ')) token = h.slice(7).trim();
  else if (req.headers['x-admin-secret']) token = String(req.headers['x-admin-secret']).trim();
  if (!token) return false;
  const a = Buffer.from(token), b = Buffer.from(SECRET);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

// ─── 대시보드 개요 ───
function getOverview() {
  const { db, queries } = bundle();
  const one = (sql, ...p) => { try { return db.prepare(sql).get(...p); } catch { return null; } };
  const bank = queries.getUser.get(BANK_BOT_ID);
  const totalUsers = one("SELECT COUNT(*) c FROM users WHERE discord_id != ?", BANK_BOT_ID);
  const totalBal   = one("SELECT COALESCE(SUM(balance),0) s FROM users WHERE discord_id != ?", BANK_BOT_ID);
  const activeLoan = one("SELECT COUNT(*) c FROM loans WHERE status IN ('active','overdue')");
  const pendLoan   = one("SELECT COUNT(*) c FROM loans WHERE status='pending'");
  const lottoToday = one("SELECT COALESCE(SUM(sold),0) s FROM lottery_sales WHERE date_key=?", kstDateKey());
  const burnToday  = one("SELECT COALESCE(SUM(-amount),0) s FROM transactions WHERE type='admin_take' AND created_at >= ?", kstMidnight());
  return {
    ok: true,
    totalUsers: totalUsers ? totalUsers.c : 0,
    totalBalance: totalBal ? totalBal.s : 0,
    bankBalance: bank ? bank.balance : 0,
    activeLoans: activeLoan ? activeLoan.c : 0,
    pendingLoans: pendLoan ? pendLoan.c : 0,
    lotterySoldToday: lottoToday ? lottoToday.s : 0,
    burnToday: burnToday ? burnToday.s : 0,
    ts: now(),
  };
}

// ─── 유저 검색/목록 ───
// q: discord_id / username(핸들) / 서버 닉네임(displayName) 모두 매칭
async function searchUsers(q, limit) {
  const { db } = bundle();
  limit = Math.min(parseInt(limit) || 30, 100);
  let rows;
  if (q) {
    const like = '%' + q + '%';
    rows = db.prepare(
      "SELECT discord_id, username, balance, credit_score FROM users WHERE (discord_id LIKE ? OR username LIKE ?) AND discord_id != ? ORDER BY balance DESC LIMIT ?"
    ).all(like, like, BANK_BOT_ID, limit * 2);
    // 서버 닉네임(별명)으로도 검색: 멤버 캐시에서 q 포함분 → DB 존재 유저만 합집합
    const g = _guild();
    if (g) {
      const ql = q.toLowerCase();
      const nickIds = [];
      g.members.cache.forEach(m => { if ((m.displayName || '').toLowerCase().includes(ql)) nickIds.push(m.id); });
      const have = new Set(rows.map(r => r.discord_id));
      const add = nickIds.filter(id => !have.has(id) && id !== BANK_BOT_ID).slice(0, limit);
      if (add.length) {
        const ph = add.map(() => '?').join(',');
        const extra = db.prepare(`SELECT discord_id, username, balance, credit_score FROM users WHERE discord_id IN (${ph})`).all(...add);
        rows = rows.concat(extra);
      }
    }
    rows.sort((a, b) => (b.balance || 0) - (a.balance || 0));
    rows = rows.slice(0, limit);
  } else {
    rows = db.prepare(
      "SELECT discord_id, username, balance, credit_score FROM users WHERE discord_id != ? ORDER BY balance DESC LIMIT ?"
    ).all(BANK_BOT_ID, limit);
  }
  const dmap = await resolveDisplays(rows.map(r => r.discord_id));
  return { ok: true, users: rows.map(u => ({
    ...u,
    display: dmap[u.discord_id] || u.username || null,
    credit_score: u.credit_score == null ? 500 : u.credit_score,
    tier: credit.tierLabel(u.credit_score == null ? 500 : u.credit_score),
  })) };
}

// ─── 유저 상세 ───
async function getUserDetail(discordId) {
  const { db, queries } = bundle();
  const user = queries.getUser.get(discordId);
  if (!user) return { ok: false, error: 'no_user' };
  const score = credit.getScore(discordId);
  const inv = db.prepare(
    "SELECT ui.item_id, ui.quantity, si.name FROM user_inventory ui LEFT JOIN shop_items si ON si.id = ui.item_id WHERE ui.discord_id = ? AND ui.quantity > 0"
  ).all(discordId);
  const roles = db.prepare(
    "SELECT role_id, expires_at FROM role_grants WHERE discord_id = ? AND expires_at > ?"
  ).all(discordId, now());
  const borrowed = queries.getLoansBy.all(discordId).map(l => ({
    id: l.id, lender_id: l.lender_id, status: l.status, principal: l.principal, remaining: l.remaining,
    interest: calcInterest(l.principal, l.interest_rate, l.created_at, l.due_date, l.lender_id === BANK_BOT_ID), due_date: l.due_date,
  }));
  const lent = queries.getLoansByLender.all(discordId).map(l => ({
    id: l.id, borrower_id: l.borrower_id, status: l.status, principal: l.principal, remaining: l.remaining,
  }));
  const tx = db.prepare("SELECT type, amount, balance, description, created_at FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 15").all(user.id);
  const dmap = await resolveDisplays([discordId, ...borrowed.map(l => l.lender_id), ...lent.map(l => l.borrower_id)]);
  borrowed.forEach(l => { l.lender_display = dmap[l.lender_id] || null; });
  lent.forEach(l => { l.borrower_display = dmap[l.borrower_id] || null; });
  // 통묶(freeze) 상태
  const frozen = freezeMod.isFrozen(discordId);
  let freezeExpires = null, freezePermanent = false;
  if (frozen) {
    try { const fr = db.prepare('SELECT expires_at FROM user_freezes WHERE discord_id = ?').get(discordId); if (fr) { freezeExpires = fr.expires_at; freezePermanent = freezeMod.isPermanent(fr.expires_at); } } catch {}
  }
  return {
    ok: true,
    user: {
      discord_id: user.discord_id, username: user.username, display: dmap[discordId] || user.username || null,
      balance: user.balance, credit_score: score, tier: credit.tierLabel(score), created_at: user.created_at,
      frozen, freezeExpires, freezePermanent,
    },
    inventory: inv, roles, borrowed, lent, transactions: tx,
    titles: db.prepare("SELECT id, title, color, won_at, set_at, badge_icon, badge_tier, tax_cut, effects FROM custom_title_grants WHERE discord_id = ? ORDER BY id").all(discordId),
  };
}

// ─── 커스텀 칭호 관리 (custom_title_grants, 메인 길드 DB) ───
// 효과 JSON 정규화 (문자열/객체 → 검증된 JSON 문자열, 최대 800자)
function normEffects(e) {
  if (e == null) return '{}';
  try {
    const obj = typeof e === 'string' ? JSON.parse(e) : e;
    if (obj && typeof obj === 'object') return JSON.stringify(obj).slice(0, 800);
  } catch (_) { /* 파싱 실패 시 빈 효과 */ }
  return '{}';
}
function titleGrant(b) {
  const { db } = bundle();
  const discordId = String(b.discord_id || '').trim();
  if (!/^\d{5,25}$/.test(discordId)) return { ok: false, error: 'bad_id' };
  const title = b.title != null && String(b.title).trim() ? String(b.title).trim().slice(0, 12) : null;
  const color = b.color ? String(b.color).trim().slice(0, 16) : null;
  const setAt = title ? Math.floor(Date.now() / 1000) : null;
  const bi = Number.isFinite(parseInt(b.badge_icon)) ? parseInt(b.badge_icon) : -1;
  const bt = Number.isFinite(parseInt(b.badge_tier)) ? parseInt(b.badge_tier) : -1;
  const tc = Number.isFinite(parseFloat(b.tax_cut)) ? Math.max(0, Math.min(1, parseFloat(b.tax_cut))) : 0;
  const eff = normEffects(b.effects);
  const info = db.prepare("INSERT INTO custom_title_grants (discord_id, title, color, set_at, badge_icon, badge_tier, tax_cut, effects) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(discordId, title, color, setAt, bi, bt, tc, eff);
  return { ok: true, id: info.lastInsertRowid };
}
function titleUpdate(b) {
  const { db } = bundle();
  const id = parseInt(b.id);
  if (!Number.isFinite(id)) return { ok: false, error: 'bad_id' };
  const cur = db.prepare("SELECT id, badge_icon, badge_tier, tax_cut, effects FROM custom_title_grants WHERE id = ?").get(id);
  if (!cur) return { ok: false, error: 'not_found' };
  const title = b.title != null && String(b.title).trim() ? String(b.title).trim().slice(0, 12) : null;
  const color = b.color ? String(b.color).trim().slice(0, 16) : null;
  // 배지/효과는 전달된 값만 갱신, 미전달 시 기존 유지
  const has = (v) => v !== undefined && v !== null && v !== '';
  const bi = has(b.badge_icon) ? parseInt(b.badge_icon) : cur.badge_icon;
  const bt = has(b.badge_tier) ? parseInt(b.badge_tier) : cur.badge_tier;
  const tc = has(b.tax_cut) ? Math.max(0, Math.min(1, parseFloat(b.tax_cut))) : cur.tax_cut;
  const eff = (b.effects !== undefined) ? normEffects(b.effects) : (cur.effects || '{}');
  db.prepare("UPDATE custom_title_grants SET title = ?, color = ?, set_at = ?, badge_icon = ?, badge_tier = ?, tax_cut = ?, effects = ? WHERE id = ?")
    .run(title, color, title ? Math.floor(Date.now() / 1000) : null, bi, bt, tc, eff, id);
  return { ok: true };
}
function titleDelete(b) {
  const { db } = bundle();
  const id = parseInt(b.id);
  if (!Number.isFinite(id)) return { ok: false, error: 'bad_id' };
  db.prepare("DELETE FROM custom_title_grants WHERE id = ?").run(id);
  return { ok: true };
}

// ─── 포인트 조작 (give/take/set) — 봇 로직과 동일하게 트랜잭션 로그 남김 ───
function pointsAction(discordId, action, amount, reason) {
  const { db, queries } = bundle();
  amount = parseInt(amount);
  if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: 'bad_amount' };
  let user = queries.getUser.get(discordId);
  if (!user) {
    if (action === 'take') return { ok: false, error: 'no_user' };
    queries.createUser.run(discordId, null);
    user = queries.getUser.get(discordId);
  }
  if (action === 'give') {
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, discordId);
    const u = queries.getUser.get(discordId);
    queries.logTransaction.run(user.id, 'admin_give', amount, u.balance, reason || '관리툴 지급', null);
    return { ok: true, balance: u.balance };
  }
  if (action === 'take') {
    const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(amount, discordId, amount);
    if (r.changes === 0) return { ok: false, error: 'insufficient', balance: user.balance };
    const u = queries.getUser.get(discordId);
    queries.logTransaction.run(user.id, 'admin_take', -amount, u.balance, reason || '관리툴 차감', null);
    return { ok: true, balance: u.balance };
  }
  if (action === 'set') {
    const before = user.balance;
    db.prepare('UPDATE users SET balance = ? WHERE discord_id = ?').run(amount, discordId);
    queries.logTransaction.run(user.id, 'admin_adjust', amount - before, amount, reason || '관리툴 잔액조정', null);
    return { ok: true, balance: amount };
  }
  return { ok: false, error: 'bad_action' };
}

// ─── 신용도 조정 ───
function creditAction(discordId, action, value, reason) {
  value = parseInt(value);
  if (!Number.isFinite(value)) return { ok: false, error: 'bad_value' };
  const res = action === 'set'
    ? credit.setScore(discordId, value, reason || '관리툴 신용조정')
    : credit.addScore(discordId, value, reason || '관리툴 신용조정');
  if (!res) return { ok: false, error: 'no_user' };
  return { ok: true, ...res, tier: credit.tierLabel(res.after) };
}

// ─── 상점/복권 아이템 ───
function listShop() {
  const { db } = bundle();
  const items = db.prepare("SELECT * FROM shop_items ORDER BY id").all();
  return { ok: true, items };
}

// ─── 통합복권(도파민복권) 인하 프로모 + 목표 판매 시 자동 원복 설정 ───
//  _lottoprice_watch.js(crontab */5)가 이 bot_settings 값을 읽어 판매량 도달 시 자동 원복+공지.
function lottoPromoGet() {
  const { db, queries } = bundle();
  const gv = (k) => { try { const r = queries.getSetting.get(k); return r ? r.value : null; } catch { return null; } };
  const itemId = parseInt(gv('lotto_promo_item')) || 24;
  const item = db.prepare("SELECT id, name, price FROM shop_items WHERE id=?").get(itemId) || null;
  const sold = db.prepare("SELECT COALESCE(SUM(sold),0) s FROM lottery_sales WHERE item_id=?").get(itemId).s;
  const baseline = parseInt(gv('lotto_promo_baseline')) || 0;
  const target = parseInt(gv('lotto_promo_target')) || 0;
  // 통합복권(unified) + 로또류 상품 후보 목록(드롭다운용)
  const candidates = db.prepare("SELECT id, name, price FROM shop_items WHERE item_type IN ('unified','lottery','role_lottery') ORDER BY id").all();
  return {
    ok: true,
    active: gv('lotto_promo_active') === '1',
    itemId,
    itemName: item ? item.name : null,
    currentPrice: item ? item.price : null,
    baseline,
    target,
    revertPrice: parseInt(gv('lotto_promo_revert_price')) || 0,
    sold,
    promoSold: Math.max(0, sold - baseline),
    remaining: Math.max(0, target - Math.max(0, sold - baseline)),
    candidates,
  };
}

function lottoPromoSet(body) {
  const { db, queries } = bundle();
  const sv = (k, v) => queries.setSetting.run(k, String(v));
  const b = body || {};
  const active = b.active ? 1 : 0;
  if (!active) { sv('lotto_promo_active', '0'); return lottoPromoGet(); } // 비활성화(가격은 유지)

  const itemId = parseInt(b.itemId) || 24;
  const item = db.prepare("SELECT id, name, price FROM shop_items WHERE id=?").get(itemId);
  if (!item) return { ok: false, error: 'item_not_found' };
  const price  = parseInt(b.price);        // 인하가(현재 판매가)
  const target = parseInt(b.target);       // 목표 판매량(이만큼 팔리면 원복)
  const revert = parseInt(b.revertPrice);  // 원복 가격
  if (!(price > 0) || !(target > 0) || !(revert > 0)) return { ok: false, error: 'bad_params' };
  const sold = db.prepare("SELECT COALESCE(SUM(sold),0) s FROM lottery_sales WHERE item_id=?").get(itemId).s;
  const tx = db.transaction(() => {
    db.prepare("UPDATE shop_items SET price=? WHERE id=?").run(price, itemId);
    sv('lotto_promo_item', itemId);
    sv('lotto_promo_baseline', sold); // 지금 누적을 기준 → 지금부터 target장
    sv('lotto_promo_target', target);
    sv('lotto_promo_revert_price', revert);
    sv('lotto_promo_active', '1');
  });
  tx();
  // ── 프로모 시작(게시) 공지 — 원복 공지와 대칭, fire-and-forget ──
  const _oldPrice = item.price; // tx 전 SELECT 스냅샷 = 인하 전 가격
  (async () => {
    try {
      const chId = announceChannelId();
      if (!_client || !chId) return;
      const ch = _client.channels.cache.get(chId) || await _client.channels.fetch(chId).catch(() => null);
      if (!ch) return;
      await ch.send({ embeds: [{
        title: '🎟️ 통합복권 인하 이벤트 시작!',
        description: `**${item.name}** 가격이 ~~${_oldPrice.toLocaleString()}원~~ → **${price.toLocaleString()}원**으로 인하됐어! 🔥\n\n총 **${target.toLocaleString()}장** 판매되면 **${revert.toLocaleString()}원**으로 원복되니까 기회 놓치지 마!`,
        color: 0x22c55e,
        footer: { text: '지금이 기회!' },
        timestamp: new Date().toISOString(),
      }] });
      console.log(`[LottoPromo] ${currentGuild()} 시작 공지 전송 → ${item.name} ${_oldPrice}→${price}원 (목표 ${target}장)`);
    } catch (e) { console.error('[LottoPromo] 시작공지 실패:', e.message); }
  })();
  return lottoPromoGet();
}

// ─── 뽀찌 설정 (운영기금 소액 지원) ───
function pobchiGet() {
  const { queries } = bundle();
  const gv = (k, d) => { const r = queries.getSetting.get(k); return (r && r.value != null && r.value !== '') ? r.value : d; };
  return {
    ok: true,
    enabled: gv('pobchi_enabled', '1') === '1',
    amount: parseInt(gv('pobchi_amount', '300')) || 300,
    maxBalance: parseInt(gv('pobchi_max_balance', '10')) || 0,
    dailyLimit: parseInt(gv('pobchi_daily_limit', '5')) || 5,
    overdueLimit: parseInt(gv('pobchi_overdue_limit', '3')) || 3,
  };
}
function pobchiSet(body) {
  const { queries } = bundle();
  const sv = (k, v) => queries.setSetting.run(k, String(v));
  const b = body || {};
  const setNum = (key, val, min) => { const n = parseInt(val); if (Number.isFinite(n) && n >= (min == null ? 0 : min)) sv(key, n); };
  if (b.enabled != null) sv('pobchi_enabled', b.enabled ? '1' : '0');
  setNum('pobchi_amount', b.amount, 1);
  setNum('pobchi_max_balance', b.maxBalance, 0);
  setNum('pobchi_daily_limit', b.dailyLimit, 0);
  setNum('pobchi_overdue_limit', b.overdueLimit, 0);
  return pobchiGet();
}

// ─── 복권 리필 (오늘 판매량 차감/리셋 — 하루한정 복권 재판매) ───
function lotteryRefill(body) {
  const { db } = bundle();
  const itemId = parseInt((body || {}).itemId);
  if (!Number.isFinite(itemId)) return { ok: false, error: 'bad_id' };
  const item = db.prepare('SELECT id, name, item_type FROM shop_items WHERE id=?').get(itemId);
  if (!item || !['lottery', 'role_lottery', 'unified'].includes(item.item_type)) return { ok: false, error: 'not_lottery' };
  const qtyRaw = (body || {}).qty;
  const qty = (qtyRaw == null || qtyRaw === '') ? null : parseInt(qtyRaw);
  if (qty !== null && (!Number.isFinite(qty) || qty < 1)) return { ok: false, error: 'bad_qty' };
  const res = require('./lottery').refill(itemId, qty);
  return { ok: true, name: item.name, before: res.before, after: res.after, reset: qty === null };
}

// ─── 크레이지타임 설정 (경마 대체 게임) ───
//  panel_channel : 길드별 패널 표시 채널(bot_settings.crazy_panel_channel)
//  betting_sec   : 전역 베팅시간(5~300초). 엔진은 단일 루프라 메인 길드 값만 유효.
function crazyConfigGet() {
  const { queries } = bundle();
  const gv = (k) => { try { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : ''; } catch { return ''; } };
  return { ok: true, config: {
    panel_channel: gv('crazy_panel_channel'),
    betting_sec:   gv('crazy_betting_sec'),
  } };
}
function crazyConfigSet(body) {
  const { queries } = bundle();
  const b = body || {};
  const out = {};
  if ('panel_channel' in b) {
    const ch = String(b.panel_channel || '').trim();
    queries.setSetting.run('crazy_panel_channel', ch);
    out.panel_channel = ch;
    // 패널 모듈 메시지 캐시 초기화 → 다음 라운드부터 새 채널에 게시
    try { const g = _guild(); if (g) require('./crazy-panel').setChannel(g.id, ch); } catch {}
  }
  if ('betting_sec' in b) {
    const v = parseInt(b.betting_sec);
    if (Number.isFinite(v) && v >= 5 && v <= 300) { queries.setSetting.run('crazy_betting_sec', String(v)); out.betting_sec = v; }
    else return { ok: false, error: 'betting_sec_range(5~300)' };
  }
  return { ok: true, ...out };
}

// ─── 육성경제 config 편집 (src/economy/config/*.json 직접 편집 + 확률합 검증 후 핫리로드) ───
const ECO_CFG_DIR = path.join(__dirname, 'economy', 'config');
function ecoSafeName(n) { return /^[a-z0-9_]+$/i.test(n || '') ? n : null; }
function ecoConfigList() {
  try {
    const files = fs.readdirSync(ECO_CFG_DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort();
    return { ok: true, files };
  } catch (e) { return { ok: false, error: e.message }; }
}
function ecoConfigGet(name) {
  const n = ecoSafeName(name);
  if (!n) return { ok: false, error: 'bad_name' };
  try { return { ok: true, name: n, content: fs.readFileSync(path.join(ECO_CFG_DIR, n + '.json'), 'utf8') }; }
  catch (e) { return { ok: false, error: 'read: ' + e.message }; }
}
function ecoConfigSave(body) {
  const { name, content } = body || {};
  const n = ecoSafeName(name);
  if (!n) return { ok: false, error: 'bad_name' };
  const file = path.join(ECO_CFG_DIR, n + '.json');
  if (!fs.existsSync(file)) return { ok: false, error: 'no_such_file' };
  // 1) JSON 문법 검증
  let parsed;
  try { parsed = JSON.parse(content); } catch (e) { return { ok: false, error: 'json_syntax: ' + e.message }; }
  if (!parsed || typeof parsed !== 'object') return { ok: false, error: 'not_object' };
  // 2) 백업 → 기록 → 캐시버스트 → validateAll(확률표). 실패 시 원복(런타임 안전 유지).
  let backup = null;
  try { backup = fs.readFileSync(file, 'utf8'); } catch {}
  try {
    fs.writeFileSync(file, content, 'utf8');
    ECO_CFG.clearCache();
    ECO_CFG.validateAll();            // 확률합 어긋나면 throw
    return { ok: true, name: n, note: 'lazy 소비 모듈은 즉시 반영. inventory(general)만 재시작 후 반영.' };
  } catch (e) {
    try { if (backup != null) fs.writeFileSync(file, backup, 'utf8'); } catch {}
    try { ECO_CFG.clearCache(); } catch {}
    return { ok: false, error: 'validate: ' + e.message };
  }
}

// 통합복권 역할 상품 드롭다운용 길드 역할 목록
function listRoles() {
  const g = _guild();
  if (!g) return { ok: true, roles: [] };
  try {
    const roles = [...g.roles.cache.values()]
      .filter(r => r.id !== g.id && !r.managed && r.name !== '@everyone')
      .sort((a, b) => b.position - a.position)
      .map(r => ({ id: r.id, name: r.name }));
    return { ok: true, roles };
  } catch (e) { return { ok: true, roles: [], error: e.message }; }
}

// 표시 이름 해석(캐시 우선, best-effort)
function _dispName(id) {
  try {
    const g = _guild();
    const m = g && g.members ? g.members.cache.get(id) : null;
    if (m) return m.displayName || (m.user && (m.user.globalName || m.user.username)) || null;
    const u = _client && _client.users ? _client.users.cache.get(id) : null;
    if (u) return u.globalName || u.username || null;
  } catch (_) {}
  return null;
}

// 소각 현황 상세 (운영기금 admin_take 집계 — /소각현황 미러)
function burnStatus() {
  const { db, queries } = bundle();
  const bank = queries.getUser.get(BANK_BOT_ID);
  if (!bank) return { ok: true, today: 0, burn24: 0, burnAll: 0, inflowToday: 0, inflow24: 0, rate24: 0, recent: [] };
  const kstMid = kstMidnight(), since24 = now() - 86400;
  const burnQ = (s) => db.prepare("SELECT COALESCE(SUM(-amount),0) s, COUNT(*) n FROM transactions WHERE user_id=? AND type='admin_take' AND created_at>=?").get(bank.id, s);
  const inQ   = (s) => db.prepare("SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE user_id=? AND amount>0 AND created_at>=?").get(bank.id, s).s;
  const bT = burnQ(kstMid), b24 = burnQ(since24);
  const inT = inQ(kstMid), in24 = inQ(since24);
  const bAll = db.prepare("SELECT COALESCE(SUM(-amount),0) s, COUNT(*) n FROM transactions WHERE user_id=? AND type='admin_take'").get(bank.id);
  const recent = db.prepare("SELECT amount, created_at, description FROM transactions WHERE user_id=? AND type='admin_take' ORDER BY id DESC LIMIT 10").all(bank.id)
    .map(r => ({ amount: -r.amount, at: r.created_at, desc: r.description }));
  return { ok: true, today: bT.s, todayN: bT.n, burn24: b24.s, burn24N: b24.n, burnAll: bAll.s, burnAllN: bAll.n,
    inflowToday: inT, inflow24: in24, rate24: in24 > 0 ? (b24.s / in24 * 100) : 0, recent };
}

// 통묶(freeze) 활성 목록
function frozenList() {
  const { db } = bundle();
  const PERM = 4102444800, nowSec = now();
  let rows = [];
  try { rows = db.prepare("SELECT discord_id, expires_at, created_by, created_at FROM user_freezes WHERE expires_at > ? ORDER BY created_at DESC").all(nowSec); } catch (_) {}
  const frozen = rows.map(r => ({
    discord_id: r.discord_id, expires_at: r.expires_at, permanent: r.expires_at >= PERM,
    created_by: r.created_by, display: _dispName(r.discord_id) || r.discord_id,
  }));
  return { ok: true, frozen };
}

// 적립 부스트 지급/해제
function userBoost(body) {
  const { queries } = bundle();
  const id = body && body.discord_id;
  if (!id) return { ok: false, error: 'no_user' };
  const hours = parseFloat(body.hours) || 0;
  const mult  = parseFloat(body.multiplier) || 3;
  if (hours <= 0) { queries.deleteBoost.run(id); return { ok: true, removed: true }; }
  const expires = now() + Math.round(hours * 3600);
  queries.setBoost.run(id, expires, mult);
  return { ok: true, expires_at: expires, multiplier: mult };
}

// 프로그레시브 잭팟 현황 (대시보드용)
function progressiveStatus() {
  try {
    const { queries } = bundle();
    const prog = require('./progressive');
    const pool = (typeof prog.getPool === 'function') ? prog.getPool() : null;
    const running = (queries.getSetting.get('prog_running') || {}).value;
    return { ok: true, pool: Number.isFinite(pool) ? pool : null, running: running === '1' || running === 'true' };
  } catch (_) { return { ok: true, pool: null, running: false }; }
}

// 화이트리스트 필드만 수정 허용
const SHOP_EDITABLE = new Set([
  'name', 'description', 'price', 'item_type', 'is_enabled', 'stock',
  'duration_minutes', 'duration_seconds',
  'lotto_timeout_chance', 'lotto_defense_chance', 'lotto_timeout_item', 'lotto_defense_item', 'lotto_daily_limit',
  'role_id', 'role_win_chance', 'role_days', 'role_max_stack', 'role_max_holders', 'prize_config',
]);
function updateShop(id, fields) {
  const { db } = bundle();
  id = parseInt(id);
  const item = db.prepare("SELECT * FROM shop_items WHERE id = ?").get(id);
  if (!item) return { ok: false, error: 'no_item' };
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(fields || {})) {
    if (!SHOP_EDITABLE.has(k)) continue;
    sets.push(`${k} = ?`); vals.push(v);
  }
  if (!sets.length) return { ok: false, error: 'no_fields' };
  vals.push(id);
  db.prepare(`UPDATE shop_items SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return { ok: true, item: db.prepare("SELECT * FROM shop_items WHERE id = ?").get(id) };
}

// ─── 대출 목록 ───
async function listLoans() {
  const { db } = bundle();
  const loans = db.prepare("SELECT * FROM loans WHERE status IN ('active','overdue','pending') ORDER BY created_at DESC LIMIT 100").all();
  const mapped = loans.map(l => ({
    ...l, interest: calcInterest(l.principal, l.interest_rate, l.created_at, l.due_date, l.lender_id === BANK_BOT_ID),
    is_self: l.lender_id === BANK_BOT_ID,
  }));
  const dmap = await resolveDisplays([...mapped.map(l => l.borrower_id), ...mapped.map(l => l.lender_id)]);
  mapped.forEach(l => { l.borrower_display = dmap[l.borrower_id] || null; l.lender_display = dmap[l.lender_id] || null; });
  const leftSet = await leftMembers(mapped.map(l => l.borrower_id));
  mapped.forEach(l => { l.borrower_left = leftSet.has(String(l.borrower_id)); });
  return { ok: true, loans: mapped };
}

// 대출 개별 삭제 (id 지정)
function loanDelete(loanId) {
  const { db } = bundle();
  const id = parseInt(loanId);
  const l = db.prepare("SELECT id, borrower_id, principal, remaining, status FROM loans WHERE id=?").get(id);
  if (!l) return { ok: false, error: 'no_loan' };
  db.prepare("DELETE FROM loans WHERE id=?").run(id);
  return { ok: true, deleted: l };
}

// 서버 이탈자의 미상환 대출(active/overdue/pending) 일괄 삭제 — 상환완료 이력은 보존
async function loansPurgeLeft() {
  const { db } = bundle();
  const loans = db.prepare("SELECT id, borrower_id, remaining, status FROM loans WHERE status IN ('active','overdue','pending')").all();
  const leftSet = await leftMembers(loans.map(l => l.borrower_id));
  const targets = loans.filter(l => leftSet.has(String(l.borrower_id)));
  const del = db.prepare("DELETE FROM loans WHERE id=?");
  db.transaction(() => { for (const t of targets) del.run(t.id); })();
  return { ok: true, deleted: targets.length,
    loans: targets.map(t => ({ id: t.id, borrower_id: t.borrower_id, display: _dispName(t.borrower_id) || t.borrower_id, remaining: t.remaining })) };
}

// ─── 대출 현황 공지 (메인 채팅방으로 임베드 전송) ───
// 대출 현황 공지 채널: LEGACY(도파민)는 메인채팅방, 그 외 길드는 시스템채널/첫 텍스트채널 폴백
function announceChannelId() {
  if (currentGuild() === LEGACY_GUILD) return MAIN_CHANNEL;
  const g = _guild();
  if (g) {
    if (g.systemChannelId) return g.systemChannelId;
    try { const tc = [...g.channels.cache.values()].find(c => c.type === 0); if (tc) return tc.id; } catch {}
  }
  return null;
}

async function announceLoans() {
  const { db } = bundle();
  const nowS = now();
  // 상환 기한 임박순 (무기한은 뒤로), 활성/연체만
  const loans = db.prepare(
    "SELECT * FROM loans WHERE status IN ('active','overdue') ORDER BY (due_date IS NULL) ASC, due_date ASC, created_at ASC LIMIT 40"
  ).all();
  const mapped = loans.map(l => ({
    ...l, interest: calcInterest(l.principal, l.interest_rate, l.created_at, l.due_date, l.lender_id === BANK_BOT_ID),
    is_self: l.lender_id === BANK_BOT_ID,
  }));
  const dmap = await resolveDisplays(mapped.flatMap(l => [l.borrower_id, l.lender_id]));

  const totalOut = mapped.reduce((s, l) => s + (l.remaining || 0) + (l.interest || 0), 0);
  const selfCnt = mapped.filter(l => l.is_self).length;
  const p2pCnt = mapped.length - selfCnt;
  const overdueCnt = mapped.filter(l => l.status === 'overdue').length;

  const lines = mapped.map(l => {
    const who = dmap[l.borrower_id] || l.borrower_id;
    const kind = l.is_self ? '🏦 셀프' : '👥 P2P';
    const od = l.status === 'overdue' ? ' · ⚠️연체' : '';
    let due;
    if (l.due_date) due = l.due_date <= nowS ? `⏰ 기한초과 <t:${l.due_date}:R>` : `⏳ 상환 <t:${l.due_date}:R>`;
    else due = '♾️ 무기한';
    let extra = '';
    if (!l.is_self) { const ld = dmap[l.lender_id] || l.lender_id; extra = ` · 빌려준이 **${ld}**`; }
    return `**${who}** · ${kind}${od}${extra}\n└ 잔여 ${fmtP(l.remaining)}P (+이자 ${fmtP(l.interest)}P) · ${due}`;
  });

  let desc = lines.length ? lines.join('\n\n') : '현재 진행 중인 대출이 없어. 🎉';
  if (desc.length > 3900) desc = desc.slice(0, 3900) + '\n\n…(이하 생략)';

  const embed = {
    title: '💳 현재 대출 현황',
    description: desc,
    color: 0x5865f2,
    fields: [
      { name: '활성 대출', value: `${mapped.length}건 (🏦${selfCnt} · 👥${p2pCnt})`, inline: true },
      { name: '연체', value: `${overdueCnt}건`, inline: true },
      { name: '미상환 총액', value: `${fmtP(totalOut)}P`, inline: true },
    ],
    footer: { text: '상환 기한 임박순' },
    timestamp: new Date().toISOString(),
  };

  // 채널 전송 (캐시 우선, 없으면 fetch) — 선택 길드의 공지채널
  let ch = null;
  const _annCh = announceChannelId();
  try { ch = (_annCh && _client && _client.channels) ? _client.channels.cache.get(_annCh) : null; } catch {}
  if (!ch && _annCh && _client && _client.channels) { try { ch = await _client.channels.fetch(_annCh); } catch {} }
  if (!ch) return { ok: false, error: 'no_channel' };
  try { await ch.send({ embeds: [embed] }); } catch (e) { return { ok: false, error: 'send_failed:' + e.message }; }
  return { ok: true, count: mapped.length, totalOut };
}

// ─── 리더보드 ───
async function leaderboard(limit) {
  const { db } = bundle();
  limit = Math.min(parseInt(limit) || 20, 100);
  const rows = db.prepare("SELECT discord_id, username, balance FROM users WHERE discord_id != ? ORDER BY balance DESC LIMIT ?").all(BANK_BOT_ID, limit);
  const dmap = await resolveDisplays(rows.map(r => r.discord_id));
  return { ok: true, users: rows.map(u => ({ ...u, display: dmap[u.discord_id] || u.username || null })) };
}

// ─── 실시간 로그 조회 (커서 기반 폴링) ───
function recentLogs(after, limit) {
  after = parseInt(after) || 0;
  limit = Math.min(parseInt(limit) || 200, LOG_CAP);
  let rows = logBuf.filter(l => l.seq > after);
  if (rows.length > limit) rows = rows.slice(rows.length - limit);
  return { ok: true, logs: rows, lastSeq: logSeq };
}

// ─── 채널 목록 (원격 공지 대상 선택용) ───
function listChannels() {
  const g = _guild();
  if (!g) return { ok: true, channels: [] };
  const chans = [];
  g.channels.cache.forEach(c => {
    if (c.type === 0 || c.type === 5) chans.push({ id: c.id, name: c.name, parent: c.parent ? c.parent.name : null }); // 0=text, 5=announcement
  });
  chans.sort((a, b) => (a.parent || '').localeCompare(b.parent || '') || a.name.localeCompare(b.name));
  return { ok: true, channels: chans };
}

// ─── 원격 공지/메시지 전송 ───
async function postMessage(body) {
  const { channelId, content, title, description, color } = body || {};
  if (!channelId) return { ok: false, error: 'no_channel' };
  let ch = null;
  try { ch = _client && _client.channels ? _client.channels.cache.get(channelId) : null; } catch {}
  if (!ch && _client && _client.channels) { try { ch = await _client.channels.fetch(channelId); } catch {} }
  if (!ch) return { ok: false, error: 'channel_not_found' };
  const payload = {};
  if (content) payload.content = String(content).slice(0, 2000);
  if (title || description) {
    payload.embeds = [{
      title: title ? String(title).slice(0, 256) : undefined,
      description: description ? String(description).slice(0, 4000) : undefined,
      color: typeof color === 'number' ? color : 0x5865f2,
      timestamp: new Date().toISOString(),
    }];
  }
  if (!payload.content && !payload.embeds) return { ok: false, error: 'empty' };
  try { const m = await ch.send(payload); return { ok: true, id: m.id, channel: ch.name }; }
  catch (e) { return { ok: false, error: 'send_failed:' + e.message }; }
}

// ─── 유저 제재 (통묶/소명/타임아웃/역할) ───
function freezeUser(discordId, seconds, reason) {
  if (!discordId) return { ok: false, error: 'no_user' };
  const exp = freezeMod.freeze(discordId, 'admin-tool', parseInt(seconds) || 0); // 0 이하 = 영구
  return { ok: true, expiresAt: exp, permanent: freezeMod.isPermanent(exp) };
}
function unfreezeUser(discordId) {
  if (!discordId) return { ok: false, error: 'no_user' };
  freezeMod.unfreeze(discordId);
  return { ok: true };
}
async function timeoutUser(discordId, minutes, reason) {
  const g = _guild();
  if (!g) return { ok: false, error: 'no_guild' };
  let member; try { member = await g.members.fetch(discordId); } catch { return { ok: false, error: 'member_not_found' }; }
  try {
    const ms = (parseInt(minutes) || 0) * 60000;
    await member.timeout(ms > 0 ? Math.min(ms, 28 * 86400 * 1000) : null, reason || '관리툴'); // 0 이하 = 해제, 최대 28일
    return { ok: true, until: ms > 0 ? Date.now() + ms : null };
  } catch (e) { return { ok: false, error: 'timeout_failed: ' + e.message }; }
}
async function roleAction(discordId, roleId, action) {
  if (!discordId || !roleId) return { ok: false, error: 'missing' };
  const g = _guild();
  if (!g) return { ok: false, error: 'no_guild' };
  let member; try { member = await g.members.fetch(discordId); } catch { return { ok: false, error: 'member_not_found' }; }
  try {
    if (action === 'remove') await member.roles.remove(roleId, '관리툴');
    else await member.roles.add(roleId, '관리툴');
    return { ok: true, result: action === 'remove' ? 'removed' : 'added' };
  } catch (e) { return { ok: false, error: 'role_failed: ' + e.message }; }
}

// ─── 대출 관리 (승인/거절/강제징수/발행/설정) ───
function loanApprove(loanId) {
  const { queries } = bundle();
  const loan = queries.getLoan.get(parseInt(loanId));
  if (!loan) return { ok: false, error: 'no_loan' };
  const res = approveLoan(parseInt(loanId));
  return res.ok ? { ok: true, payout: res.payout, frontFee: res.frontFee } : { ok: false, error: res.msg || 'approve_failed' };
}
function loanReject(loanId) {
  const { queries } = bundle();
  const loan = queries.getLoan.get(parseInt(loanId));
  if (!loan) return { ok: false, error: 'no_loan' };
  if (loan.status !== 'pending') return { ok: false, error: 'not_pending' };
  queries.updateLoanStatus.run('cancelled', parseInt(loanId));
  return { ok: true };
}
function loanCollect(borrowerId) {
  if (!borrowerId) return { ok: false, error: 'no_user' };
  const res = forceCollect(borrowerId, 'admin-tool');
  return res.ok ? { ok: true, collected: res.collected } : { ok: false, error: res.msg || 'collect_failed' };
}
function loanCreate(body) {
  const { queries } = bundle();
  const { discord_id, amount, ratePct, days, note } = body || {};
  const amt = parseInt(amount);
  if (!discord_id || !Number.isFinite(amt) || amt <= 0) return { ok: false, error: 'bad_input' };
  if (!queries.getUser.get(discord_id)) return { ok: false, error: 'no_user' };
  const rate = (ratePct != null && ratePct !== '' ? parseFloat(ratePct) : 5) / 100;
  const dueDate = days ? Math.floor(Date.now() / 1000) + parseInt(days) * 86400 : null;
  const frontFee = Math.floor(amt * 0.10);
  const info = queries.createLoan.run(discord_id, BANK_BOT_ID, amt, amt, rate, 1, dueDate, 'pending', note || '관리툴 발행', frontFee);
  const loanId = info.lastInsertRowid;
  const res = approveLoan(loanId); // 즉시 승인+지급
  if (!res.ok) return { ok: false, error: res.msg || 'approve_failed', loanId };
  return { ok: true, loanId, payout: res.payout, frontFee: res.frontFee };
}
const BANKLOAN_KEYS = ['bank_loan_enabled', 'bank_loan_amount', 'bank_loan_rate', 'bank_loan_autorepay', 'bank_loan_due_days'];
function loanConfigGet() {
  const { queries } = bundle();
  const config = {};
  for (const k of BANKLOAN_KEYS) { try { const r = queries.getSetting.get(k); config[k] = r ? r.value : null; } catch { config[k] = null; } }
  return { ok: true, config };
}
function loanConfigSet(body) {
  const { queries } = bundle();
  const { key, value } = body || {};
  if (!BANKLOAN_KEYS.includes(key)) return { ok: false, error: 'bad_key' };
  try { queries.setSetting.run(key, String(value)); return { ok: true, key, value: String(value) }; }
  catch (e) { return { ok: false, error: 'set_failed: ' + e.message }; }
}

// ─── 상점 아이템 생성/삭제 + 아이템 지급 + 인벤 삭제 ───
function shopCreate(body) {
  const { queries } = bundle();
  const { name, description, price, item_type, duration_minutes, stock, duration_seconds } = body || {};
  if (!name || !item_type) return { ok: false, error: 'missing' };
  try {
    const info = queries.addShopItem.run(
      String(name), description || '', parseInt(price) || 0, String(item_type),
      parseInt(duration_minutes) || 0, stock != null && stock !== '' ? parseInt(stock) : -1, parseInt(duration_seconds) || 0
    );
    return { ok: true, id: info.lastInsertRowid };
  } catch (e) { return { ok: false, error: 'create_failed: ' + e.message }; }
}
function shopDelete(id) {
  const { db, queries } = bundle();
  id = parseInt(id);
  const item = db.prepare("SELECT id FROM shop_items WHERE id = ?").get(id);
  if (!item) return { ok: false, error: 'no_item' };
  queries.deleteShopItem.run(id);
  return { ok: true };
}
function itemGrant(body) {
  const { db, queries } = bundle();
  const { discord_id, item_id, quantity } = body || {};
  const iid = parseInt(item_id), qty = parseInt(quantity) || 1;
  if (!discord_id || !Number.isFinite(iid) || qty <= 0) return { ok: false, error: 'bad_input' };
  const item = db.prepare("SELECT name FROM shop_items WHERE id = ?").get(iid);
  if (!item) return { ok: false, error: 'no_item' };
  const existing = queries.getInventoryItem.get(discord_id, iid);
  if (existing) db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?').run(qty, discord_id, iid);
  else db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)').run(discord_id, iid, qty);
  return { ok: true, item: item.name, quantity: qty };
}
function inventoryClear(body) {
  const { db } = bundle();
  const { discord_id, item_id } = body || {};
  if (!discord_id) return { ok: false, error: 'no_user' };
  const r = item_id
    ? db.prepare("DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ?").run(discord_id, parseInt(item_id))
    : db.prepare("DELETE FROM user_inventory WHERE discord_id = ?").run(discord_id);
  return { ok: true, removed: r.changes };
}

// ─── 기능 설정 (bot_settings 그룹별 화이트리스트 GUI) ───
// ─── 레벨 / 티켓 / 감쇠 (exe 제어용) ───
function ticketStats() {
  try {
    const { db } = bundle(); const q = require('./ticket-db').tq(db);
    const all = q.countAll.get().c, open = q.countOpen.get().c;
    return { ok: true, all, open, closed: all - open, avgFirstResp: q.avgFirstResp.get().a, avgHandle: q.avgHandle.get().a, stars: q.avgStars.get() };
  } catch (e) { return { ok: false, error: e.message }; }
}
function ticketPanels() {
  try {
    const { db } = bundle(); const q = require('./ticket-db').tq(db);
    return { ok: true, panels: q.listPanels.all().map(p => ({ id: p.id, name: p.name, category_id: p.category_id, support_roles: p.support_roles, transcript_channel: p.transcript_channel, feedback: p.feedback, max_per_user: p.max_per_user, form_id: p.form_id })) };
  } catch (e) { return { ok: false, error: e.message }; }
}
function levelTop(limit) {
  try {
    const { queries } = bundle(); const level = require('./level');
    const rows = queries.rankLifetime.all(Math.min(parseInt(limit) || 10, 50), 0);
    return { ok: true, users: rows.map((r, i) => ({ rank: i + 1, discord_id: r.discord_id, username: r.username, xp: r.lifetime_xp, level: level.levelOfXp(queries, r.lifetime_xp) })) };
  } catch (e) { return { ok: false, error: e.message }; }
}
function decayRunNow() {
  try { const r = require('./inactivity-decay').decayGuild(currentGuild(), true); return { ok: true, result: r || { affected: 0, total: 0 } }; }
  catch (e) { return { ok: false, error: e.message }; }
}

const SETTINGS_GROUPS = {
  '출석': ['attendance_enabled', 'attendance_reward'],
  '출석 등수': ['attendance_rank_enabled', 'attend_rank1_reward', 'attend_rank2_reward', 'attend_rank3_reward'],
  '연속 출석': ['attend_streak_days', 'attend_streak_bonus'],
  '범프': ['bump_enabled', 'bump_reward', 'bump_streak_every', 'bump_streak_bonus'],
  '페이백': ['payback_enabled', 'payback_hour', 'payback_minute', 'payback_max_cap'],
  '콤프': ['comp_enabled', 'comp_hour', 'comp_minute', 'comp_rate', 'comp_min'],
  '채팅 잭팟': ['chat_jackpot_chance', 'chat_jackpot_cooldown_ms', 'chat_jackpot_max', 'jackpot_channel'],
  '잭팟 드랍': ['jackpot_timeout_chance', 'jackpot_defense_chance'],
  '태그/부스트': ['tag_bonus_enabled', 'tag_bonus_multiplier'],
  '프로그레시브': ['prog_running', 'prog_seed', 'prog_min_bet', 'prog_period_days', 'prog_dist', 'prog_adjust',
    'prog_rate_baccarat', 'prog_rate_blackjack', 'prog_rate_highlow', 'prog_rate_lotto', 'prog_rate_oddeven', 'prog_rate_rps', 'prog_rate_slot'],
  '슬롯 RTP': ['slot_rtp_gemrush', 'slot_rtp_sevens', 'slot_rtp_sugarpop', 'slot_rtp_thunder', 'slot_rtp_wolfmoon'],
  '적립': ['chat_reward', 'chat_reward_enabled', 'voice_reward', 'voice_reward_enabled'],
  '음성/도박 노브': ['voice_reward_interval_sec', 'voice_require_mic', 'game_cooldown_enabled', 'game_cooldown_sec'],
  '테러방지(안티뉴크)': ['an_enabled', 'an_threshold', 'an_window', 'an_suspicious_bot'],
  '자동검열(오토모드)': ['am_invite', 'am_spam', 'am_mention', 'am_profanity', 'am_phishing', 'am_timeout_ms'],
  '보안 코어/격리': ['sec_setup_done', 'sec_log_channel', 'quarantine_mod_role'],
  '환영 메시지': ['welcome_enabled', 'welcome_channel', 'welcome_role'],
  '커스텀칭호 강화': ['title_max_effects', 'title_enhance_chance_0', 'title_enhance_chance_1', 'title_enhance_chance_2'],
  '뽀찌': ['pobchi_enabled', 'pobchi_amount', 'pobchi_max_balance', 'pobchi_daily_limit', 'pobchi_overdue_limit'],
  '뽀찌 rare우대': ['pobchi_rare_role', 'pobchi_rare_amount', 'pobchi_rare_daily_limit'],
  '레벨 시스템': ['level_enabled', 'level_formula', 'level_xp_mult', 'level_xp_types', 'level_stack_mode', 'level_announce_mode', 'level_announce_channel', 'level_announce_text', 'level_top_role'],
  '비활성 감쇠': ['decay_enabled', 'decay_days', 'decay_pct', 'decay_amount', 'decay_min', 'decay_floor', 'decay_interval_hours', 'decay_announce'],
  '티켓 노브': ['ticket_server_max', 'ticket_msgticket_perm'],
  '기타': ['transfer_fee', 'shop_enabled'],
};
const SETTINGS_WL = new Set(Object.values(SETTINGS_GROUPS).flat());
function settingsGet() {
  const { queries } = bundle();
  const groups = {};
  for (const [label, keys] of Object.entries(SETTINGS_GROUPS)) {
    groups[label] = keys.map(k => { let v = null; try { const r = queries.getSetting.get(k); v = r ? r.value : null; } catch {} return { key: k, value: v }; });
  }
  return { ok: true, groups };
}
function settingsSet(body) {
  const { queries } = bundle();
  const { key, value } = body || {};
  if (!SETTINGS_WL.has(key)) return { ok: false, error: 'bad_key' };
  try { queries.setSetting.run(key, String(value)); return { ok: true, key, value: String(value) }; }
  catch (e) { return { ok: false, error: 'set_failed: ' + e.message }; }
}

// ─── 운영 액션 (재분배 / 추첨 / 경제초기화) ───
async function opsRedistribute(body) {
  const redistribute = require('./redistribute'); // lazy — 순환 require 방지
  const { mode, n, targetId, targetName } = body || {};
  const g = _guild();
  let memberIdSet = null;
  if (g) { try { memberIdSet = await redistribute.fetchMemberIdSet(g); } catch {} }
  if (mode === 'single') {
    if (!targetId) return { ok: false, error: 'no_target' };
    return redistribute.executeSingle(targetId, targetName || null, memberIdSet);
  }
  return redistribute.execute(parseInt(n) || 1, memberIdSet);
}
async function opsAirdropCollect(body) {
  const airdrop = require('./airdrop');
  const g = _guild();
  if (!g) return { ok: false, error: 'no_guild' };
  try { const r = airdrop.startCollect(g, parseInt(body.activeDays) || 7, parseInt(body.minChats) || 5); return { ok: true, result: r || null }; }
  catch (e) { return { ok: false, error: e.message }; }
}
function opsAirdropStatus() {
  const airdrop = require('./airdrop');
  try { return { ok: true, status: airdrop.getStatus(), candidates: airdrop.getCandidates().length }; }
  catch (e) { return { ok: false, error: e.message }; }
}
async function opsAirdropDraw(body) {
  const airdrop = require('./airdrop');
  const total = parseInt(body.total) || 0;
  if (total <= 0) return { ok: false, error: 'bad_total' };
  try { const r = await airdrop.draw(_client, parseInt(body.n) || 1, total); return { ok: true, result: r || null }; }
  catch (e) { return { ok: false, error: e.message }; }
}
async function opsEconomyReset(body) {
  const { db, queries } = bundle();
  if (body.confirm !== '경제초기화확인') return { ok: false, error: 'confirm_mismatch' };
  const keep = parseInt(body.keep) || 0;
  const full = body.full === true || /^\s*(y|yes|true|1|ㅇ|전체)/i.test(String(body.full || ''));
  const r = await require('./economy-reset').resetEconomy(db, queries, { keep, full, client: _client, by: 'admin-tool' });
  return { ok: true, ...r };
}

// ─── 적립 채널 관리 (allowed_channels) ───
function rewardChannelsList() {
  const { queries } = bundle();
  try { return { ok: true, channels: queries.getAllowedChannels.all() }; }
  catch (e) { return { ok: false, error: e.message }; }
}
function rewardChannelAdd(body) {
  const { queries } = bundle();
  const { channel_id, channel_name, channel_type } = body || {};
  if (!channel_id) return { ok: false, error: 'no_channel' };
  const type = ['chat', 'voice', 'both', 'blacklist'].includes(channel_type) ? channel_type : 'both';
  try { queries.addChannel.run(channel_id, channel_name || null, type); return { ok: true, channel_id, channel_type: type }; }
  catch (e) { return { ok: false, error: e.message }; }
}
function rewardChannelRemove(body) {
  const { queries } = bundle();
  if (!body.channel_id) return { ok: false, error: 'no_channel' };
  queries.removeChannel.run(body.channel_id);
  return { ok: true };
}

// ─── 봇이 속한 길드 목록 (서버 선택 드롭다운용) ───
function listBotGuilds() {
  const dbIds = new Set(listGuildDbIds());
  const out = [];
  try {
    if (_client && _client.guilds) {
      _client.guilds.cache.forEach(g => {
        out.push({ id: g.id, name: g.name || null, memberCount: g.memberCount || null, hasDb: dbIds.has(g.id), isLegacy: g.id === LEGACY_GUILD });
        dbIds.delete(g.id);
      });
    }
  } catch {}
  // 봇 캐시엔 없지만 DB만 남은 길드(이탈 등)도 노출
  dbIds.forEach(id => out.push({ id, name: null, memberCount: null, hasDb: true, isLegacy: id === LEGACY_GUILD }));
  out.sort((a, b) => (b.isLegacy ? 1 : 0) - (a.isLegacy ? 1 : 0) || (b.memberCount || 0) - (a.memberCount || 0));
  return { ok: true, guilds: out };
}

// ─── 서버(길드) 삭제: 봇이 속해 있으면 탈퇴 + 길드 DB 아카이브 ───
//  · 메인(LEGACY)/마스터 길드는 가드로 거부(치명적 오탈퇴 방지).
//  · 봇이 이미 나간(캐시에 없는) 길드는 DB만 아카이브 → 선택 목록에서 사라짐.
//  · DB는 삭제가 아니라 .bak_left_<ts> 로 리네임(복구 가능).
async function guildLeave(b) {
  const gid = String((b && b.guild_id) || '').trim();
  if (!gid) return { ok: false, error: 'no_guild' };
  if (gid === LEGACY_GUILD) return { ok: false, error: '운영(메인) 길드는 삭제할 수 없습니다' };
  if (gid === MASTER_GUILD) return { ok: false, error: '마스터(라이센스 본부) 길드는 삭제할 수 없습니다' };

  let left = false, dbArchived = false, guildName = null;
  try {
    const g = _client && _client.guilds ? _client.guilds.cache.get(gid) : null;
    if (g) { guildName = g.name; await g.leave(); left = true; }
  } catch (e) { return { ok: false, error: 'leave_failed:' + e.message }; }

  try {
    const p = path.join(__dirname, '..', 'data', 'guilds', gid + '.db');
    if (fs.existsSync(p)) {
      const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      fs.renameSync(p, p + '.bak_left_' + ts);
      dbArchived = true;
    }
  } catch (_) { /* DB 아카이브 실패는 치명 아님 — 탈퇴는 이미 됨 */ }

  if (!left && !dbArchived) return { ok: false, error: 'nothing_removed (봇 비소속 + DB 없음)' };
  return { ok: true, left, dbArchived, name: guildName };
}

// ─── 라우팅 ───
// ─── 경매 관리 ───
function auctionList() {
  const { queries } = bundle();
  let rows = [];
  try { rows = queries.aucGetActive.all(); } catch (_) { return { ok: true, auctions: [] }; }
  const list = rows.map(a => {
    let channel = a.channel_id, topName = a.top_bidder_id;
    try { const ch = _client && _client.channels ? _client.channels.cache.get(a.channel_id) : null; if (ch) channel = '#' + ch.name; } catch {}
    try { if (a.top_bidder_id) { const u = _client && _client.users ? _client.users.cache.get(a.top_bidder_id) : null; if (u) topName = u.username; } } catch {}
    let bidders = 0; try { bidders = queries.aucCountBidders.get(a.id).cnt; } catch {}
    return {
      id: a.id, item: a.item_text, channel_id: a.channel_id, channel,
      start_price: a.start_price, min_increment: a.min_increment, buyout_price: a.buyout_price,
      top_bid: a.top_bid, top_bidder_id: a.top_bidder_id, top_bidder: topName,
      bid_count: a.bid_count, bidders, end_at: a.end_at, status: a.status,
    };
  });
  return { ok: true, auctions: list };
}
async function auctionCreate(b) {
  const channelId = b.channel_id;
  const item = String(b.item_text || '').trim();
  if (!channelId) return { ok: false, error: 'no_channel' };
  if (!item) return { ok: false, error: 'no_item' };
  const durationSec = auction.parseDuration(b.duration || '');
  if (!durationSec || durationSec < 30) return { ok: false, error: 'bad_duration (예: 30m, 2h, 3d)' };
  if (durationSec > 90 * 86400) return { ok: false, error: 'duration_too_long (최대 90일)' };
  let ch = null;
  try { ch = _client && _client.channels ? (_client.channels.cache.get(channelId) || await _client.channels.fetch(channelId)) : null; } catch {}
  if (!ch) return { ok: false, error: 'channel_not_found' };
  const startPrice = Math.max(0, parseInt(b.start_price) || 0);
  const increment = Math.max(1, parseInt(b.min_increment) || 1);
  const buyout = b.buyout_price ? Math.max(startPrice + 1, parseInt(b.buyout_price)) : null;
  const antiSnipe = Math.max(0, parseInt(b.anti_snipe_sec) || 0);
  try {
    const res = await auction.createAuction(_client, {
      channel: ch, host_id: b.host_id || AUCTION_HOST_ID, item_text: item, desc_text: b.desc_text || null,
      start_price: startPrice, min_increment: increment, buyout_price: buyout,
      anti_snipe_sec: antiSnipe, duration_sec: durationSec,
    });
    return { ok: true, id: res.id };
  } catch (e) { return { ok: false, error: 'create_failed:' + e.message }; }
}
async function auctionEnd(b, mode) {
  const id = parseInt(b.id);
  if (!id) return { ok: false, error: 'no_id' };
  const { queries } = bundle();
  const a = queries.aucGet.get(id);
  if (!a) return { ok: false, error: 'not_found' };
  if (a.status !== 'active') return { ok: false, error: 'already_closed' };
  try { const r = await auction.endAuction(_client, id, mode); return { ok: true, result: r }; }
  catch (e) { return { ok: false, error: 'end_failed:' + e.message }; }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const method = req.method;

  if (p === '/admin/ping') return send(res, 200, { ok: true, service: 'admin-api', ts: now() });
  if (!authOk(req)) return send(res, 401, { ok: false, error: 'unauthorized' });

  // 봇이 속한 길드 목록 (길드 컨텍스트 불필요)
  if (method === 'GET' && p === '/admin/guilds') return send(res, 200, listBotGuilds());
  // 서버 삭제(봇 탈퇴 + DB 아카이브) — 특정 길드 대상, 길드 컨텍스트 불필요
  if (method === 'POST' && p === '/admin/guild/leave') {
    const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
    return send(res, 200, await guildLeave(b));
  }

  // 요청 대상 길드 컨텍스트로 감싸 이후 모든 라우트가 해당 길드의 DB/채널/역할을 바라보게 함
  const gid = url.searchParams.get('guild') || LEGACY_GUILD;
  return runWithGuild(gid, async () => {
   try {
    if (method === 'GET' && p === '/admin/overview') return send(res, 200, getOverview());
    if (method === 'GET' && p === '/admin/users')    return send(res, 200, await searchUsers(url.searchParams.get('q'), url.searchParams.get('limit')));
    if (method === 'GET' && p === '/admin/user') {
      const id = url.searchParams.get('id');
      if (!id) return send(res, 400, { ok: false, error: 'missing_id' });
      return send(res, 200, await getUserDetail(id));
    }
    if (method === 'GET' && p === '/admin/shop')        return send(res, 200, listShop());
    if (method === 'GET' && p === '/admin/loans')       return send(res, 200, await listLoans());
    if (method === 'GET' && p === '/admin/leaderboard') return send(res, 200, await leaderboard(url.searchParams.get('limit')));
    if (method === 'GET' && p === '/admin/logs/recent') return send(res, 200, recentLogs(url.searchParams.get('after'), url.searchParams.get('limit')));
    if (method === 'GET' && p === '/admin/channels')    return send(res, 200, listChannels());
    if (method === 'GET' && p === '/admin/roles')       return send(res, 200, listRoles());
    if (method === 'GET' && p === '/admin/burn-status')  return send(res, 200, burnStatus());
    if (method === 'GET' && p === '/admin/frozen')       return send(res, 200, frozenList());
    if (method === 'GET' && p === '/admin/progressive')  return send(res, 200, progressiveStatus());
    if (method === 'GET' && p === '/admin/auctions')     return send(res, 200, auctionList());
    if (method === 'POST' && p === '/admin/auction/create') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await auctionCreate(b));
    }
    if (method === 'POST' && p === '/admin/auction/end') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await auctionEnd(b, 'draw'));
    }
    if (method === 'POST' && p === '/admin/auction/cancel') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await auctionEnd(b, 'cancel'));
    }

    if (method === 'POST' && p === '/admin/message') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await postMessage(b));
    }
    if (method === 'POST' && p === '/admin/points') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, pointsAction(b.discord_id, b.action, b.amount, b.reason));
    }
    if (method === 'POST' && p === '/admin/credit') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, creditAction(b.discord_id, b.action, b.value, b.reason));
    }
    if (method === 'POST' && p === '/admin/user/freeze') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, freezeUser(b.discord_id, b.seconds, b.reason));
    }
    if (method === 'POST' && p === '/admin/user/unfreeze') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, unfreezeUser(b.discord_id));
    }
    if (method === 'POST' && p === '/admin/user/timeout') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await timeoutUser(b.discord_id, b.minutes, b.reason));
    }
    if (method === 'POST' && p === '/admin/user/role') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await roleAction(b.discord_id, b.role_id, b.action));
    }
    if (method === 'POST' && p === '/admin/user/boost') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, userBoost(b));
    }
    if (method === 'POST' && p === '/admin/shop/update') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, updateShop(b.id, b.fields));
    }
    if (method === 'POST' && p === '/admin/shop/create') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, shopCreate(b));
    }
    if (method === 'POST' && p === '/admin/shop/delete') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, shopDelete(b.id));
    }
    if (method === 'GET' && p === '/admin/lotto-promo') return send(res, 200, lottoPromoGet());
    if (method === 'POST' && p === '/admin/lotto-promo') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, lottoPromoSet(b));
    }
    if (method === 'GET' && p === '/admin/pobchi') return send(res, 200, pobchiGet());
    if (method === 'POST' && p === '/admin/pobchi') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, pobchiSet(b));
    }
    if (method === 'POST' && p === '/admin/lottery/refill') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, lotteryRefill(b));
    }
    if (method === 'GET' && p === '/admin/crazy/config') return send(res, 200, crazyConfigGet());
    if (method === 'POST' && p === '/admin/crazy/config') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, crazyConfigSet(b));
    }
    if (method === 'GET' && p === '/admin/economy/configs') return send(res, 200, ecoConfigList());
    if (method === 'GET' && p === '/admin/economy/config')  return send(res, 200, ecoConfigGet(url.searchParams.get('name')));
    if (method === 'POST' && p === '/admin/economy/config') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, ecoConfigSave(b));
    }
    if (method === 'POST' && p === '/admin/item/grant') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, itemGrant(b));
    }
    if (method === 'POST' && p === '/admin/inventory/clear') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, inventoryClear(b));
    }
    if (method === 'POST' && p === '/admin/title/grant') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, titleGrant(b));
    }
    if (method === 'POST' && p === '/admin/title/update') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, titleUpdate(b));
    }
    if (method === 'POST' && p === '/admin/title/delete') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, titleDelete(b));
    }
    // ── 유저별 커스텀 배경 ──
    if (method === 'GET'  && p === '/admin/userbg/list')  return send(res, 200, listUserBg());
    if (method === 'GET'  && p === '/admin/userbg/global') return send(res, 200, listUserBgGlobal());
    if (method === 'POST' && p === '/admin/userbg/remove-global') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await userBgRemoveGlobal(b));
    }
    if (method === 'GET'  && p === '/admin/userbg/image') return send(res, 200, userBgImage(url.searchParams.get('id'), url.searchParams.get('kind')));
    if (method === 'POST' && p === '/admin/userbg/grant') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, userBgGrant(b));
    }
    if (method === 'POST' && p === '/admin/userbg/approve') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await userBgApprove(b));
    }
    if (method === 'POST' && p === '/admin/userbg/reject') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, userBgReject(b));
    }
    if (method === 'POST' && p === '/admin/userbg/remove') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await userBgRemove(b));
    }
    if (method === 'GET' && p === '/admin/tickets/stats')  return send(res, 200, ticketStats());
    if (method === 'GET' && p === '/admin/tickets/panels') return send(res, 200, ticketPanels());
    if (method === 'GET' && p === '/admin/level/top')      return send(res, 200, levelTop(url.searchParams.get('limit')));
    if (method === 'POST' && p === '/admin/decay/run')     return send(res, 200, decayRunNow());
    if (method === 'GET' && p === '/admin/settings') return send(res, 200, settingsGet());
    if (method === 'POST' && p === '/admin/settings') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, settingsSet(b));
    }
    if (method === 'GET' && p === '/admin/ops/airdrop/status') return send(res, 200, opsAirdropStatus());
    if (method === 'GET' && p === '/admin/reward-channels') return send(res, 200, rewardChannelsList());
    if (method === 'POST' && p === '/admin/reward-channels/add') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, rewardChannelAdd(b));
    }
    if (method === 'POST' && p === '/admin/reward-channels/remove') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, rewardChannelRemove(b));
    }
    if (method === 'POST' && p === '/admin/ops/redistribute') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await opsRedistribute(b));
    }
    if (method === 'POST' && p === '/admin/ops/airdrop/collect') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await opsAirdropCollect(b));
    }
    if (method === 'POST' && p === '/admin/ops/airdrop/draw') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await opsAirdropDraw(b));
    }
    if (method === 'POST' && p === '/admin/ops/economy/reset') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, await opsEconomyReset(b));
    }
    if (method === 'POST' && p === '/admin/loans/announce') {
      return send(res, 200, await announceLoans());
    }
    if (method === 'POST' && p === '/admin/loan/delete') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, loanDelete(b.loanId));
    }
    if (method === 'POST' && p === '/admin/loans/purge-left') {
      return send(res, 200, await loansPurgeLeft());
    }
    if (method === 'GET' && p === '/admin/loan/config') return send(res, 200, loanConfigGet());
    if (method === 'POST' && p === '/admin/loan/approve') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, loanApprove(b.loanId));
    }
    if (method === 'POST' && p === '/admin/loan/reject') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, loanReject(b.loanId));
    }
    if (method === 'POST' && p === '/admin/loan/collect') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, loanCollect(b.borrowerId));
    }
    if (method === 'POST' && p === '/admin/loan/create') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, loanCreate(b));
    }
    if (method === 'POST' && p === '/admin/loan/config') {
      const b = await readBody(req); if (!b) return send(res, 400, { ok: false, error: 'bad_json' });
      return send(res, 200, loanConfigSet(b));
    }

    return send(res, 404, { ok: false, error: 'not_found' });
   } catch (e) {
    console.error('[AdminAPI] 처리 오류:', e.message);
    return send(res, 500, { ok: false, error: 'internal' });
   }
  });
}

let server = null;
function startAdminApi(client) {
  if (server) return;
  _client = client || null;
  if (!SECRET) {
    console.warn('[AdminAPI] ADMIN_API_SECRET 미설정 — 관리 API 비활성화 (.env에 설정 필요)');
    return;
  }
  hookConsole(); // 실시간 로그 스트리밍용 console 후킹
  server = http.createServer((req, res) => { handle(req, res).catch(() => send(res, 500, { ok: false })); });
  server.on('error', (e) => { console.error('[AdminAPI] 서버 시작 실패:', e.message); server = null; });
  server.listen(PORT, HOST, () => {
    console.log(`[AdminAPI] 관리 API 가동 → ${HOST}:${PORT} (SSH 터널 전용)`);
  });
}

module.exports = { startAdminApi };
