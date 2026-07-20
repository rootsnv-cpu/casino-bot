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
const { getGuildBundle, LEGACY_GUILD } = require('./database');
const credit = require('./credit');
const { calcInterest, approveLoan, forceCollect } = require('./loans');
const { BANK_BOT_ID } = require('./bank');
const freezeMod = require('./freeze');

const PORT   = parseInt(process.env.ADMIN_API_PORT || '8790', 10);
const HOST   = '127.0.0.1'; // SSH 터널 전용 — 외부 바인드 금지
const SECRET = process.env.ADMIN_API_SECRET || '';

let _client = null; // 디스코드 액션(닉네임 조회 등)용

const MAIN_CHANNEL = '1513554970992181339'; // 메인 채팅방 (대출 현황 공지 대상)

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

function bundle() { return getGuildBundle(LEGACY_GUILD); }
const now = () => Math.floor(Date.now() / 1000);
const fmtP = (n) => Number(n || 0).toLocaleString('en-US');
function kstDateKey() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
function kstMidnight() { const d = new Date(Date.now() + 9 * 3600 * 1000); d.setUTCHours(0, 0, 0, 0); return Math.floor(d.getTime() / 1000) - 9 * 3600; }

// ─── 디스코드 표시이름(서버 닉네임) 해석 ───
// _client 멤버 캐시 우선, 캐시 미스는 개별 fetch(best-effort). 실패 시 null → 호출측에서 username/id 폴백.
function _guild() { try { return _client ? _client.guilds.cache.get(LEGACY_GUILD) : null; } catch { return null; } }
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
    titles: db.prepare("SELECT id, title, color, won_at, set_at FROM custom_title_grants WHERE discord_id = ? ORDER BY id").all(discordId),
  };
}

// ─── 커스텀 칭호 관리 (custom_title_grants, 메인 길드 DB) ───
function titleGrant(b) {
  const { db } = bundle();
  const discordId = String(b.discord_id || '').trim();
  if (!/^\d{5,25}$/.test(discordId)) return { ok: false, error: 'bad_id' };
  const title = b.title != null && String(b.title).trim() ? String(b.title).trim().slice(0, 12) : null;
  const color = b.color ? String(b.color).trim().slice(0, 16) : null;
  const setAt = title ? Math.floor(Date.now() / 1000) : null;
  const info = db.prepare("INSERT INTO custom_title_grants (discord_id, title, color, set_at) VALUES (?, ?, ?, ?)").run(discordId, title, color, setAt);
  return { ok: true, id: info.lastInsertRowid };
}
function titleUpdate(b) {
  const { db } = bundle();
  const id = parseInt(b.id);
  if (!Number.isFinite(id)) return { ok: false, error: 'bad_id' };
  if (!db.prepare("SELECT id FROM custom_title_grants WHERE id = ?").get(id)) return { ok: false, error: 'not_found' };
  const title = b.title != null && String(b.title).trim() ? String(b.title).trim().slice(0, 12) : null;
  const color = b.color ? String(b.color).trim().slice(0, 16) : null;
  db.prepare("UPDATE custom_title_grants SET title = ?, color = ?, set_at = ? WHERE id = ?")
    .run(title, color, title ? Math.floor(Date.now() / 1000) : null, id);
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
  return { ok: true, loans: mapped };
}

// ─── 대출 현황 공지 (메인 채팅방으로 임베드 전송) ───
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

  // 채널 전송 (캐시 우선, 없으면 fetch)
  let ch = null;
  try { ch = _client && _client.channels ? _client.channels.cache.get(MAIN_CHANNEL) : null; } catch {}
  if (!ch && _client && _client.channels) { try { ch = await _client.channels.fetch(MAIN_CHANNEL); } catch {} }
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
  '환영 메시지': ['welcome_enabled', 'welcome_channel', 'welcome_role'],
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
function opsEconomyReset(body) {
  const { db, queries } = bundle();
  if (body.confirm !== '경제초기화확인') return { ok: false, error: 'confirm_mismatch' };
  const keep = parseInt(body.keep) || 0;
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get();
  const count = countRow ? countRow.cnt : 0;
  let loanCount = 0;
  db.transaction(() => {
    db.prepare('UPDATE users SET balance = ?').run(keep);
    loanCount = db.prepare("UPDATE loans SET status='cancelled', updated_at=unixepoch() WHERE status IN ('pending','active','overdue')").run().changes;
    db.prepare('UPDATE users SET credit_score = 500').run();
    db.prepare('DELETE FROM credit_log').run();
    queries.createReset.run('manual', keep, null, 'admin-tool');
  })();
  return { ok: true, count, keep, loanCount };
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

// ─── 라우팅 ───
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const method = req.method;

  if (p === '/admin/ping') return send(res, 200, { ok: true, service: 'admin-api', ts: now() });
  if (!authOk(req)) return send(res, 401, { ok: false, error: 'unauthorized' });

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
      return send(res, 200, opsEconomyReset(b));
    }
    if (method === 'POST' && p === '/admin/loans/announce') {
      return send(res, 200, await announceLoans());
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
