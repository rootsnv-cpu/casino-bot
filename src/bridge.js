'use strict';

// ──────────────────────────────────────────────────────────────────────────────
//  MineFarm Bridge — 마크(Paper) 플러그인 ↔ 카지노봇 경제 연동 HTTP API
//  Node 내장 http 모듈 사용(외부 의존성 없음). 메인 카지노 길드(LEGACY) DB 대상.
//  인증: Authorization: Bearer <BRIDGE_SECRET>  (또는 x-bridge-secret 헤더)
// ──────────────────────────────────────────────────────────────────────────────

const http   = require('http');
const crypto = require('crypto');
const { getGuildBundle, LEGACY_GUILD } = require('./database');

const PORT   = parseInt(process.env.BRIDGE_PORT || '8787', 10);
const HOST   = process.env.BRIDGE_HOST || '0.0.0.0';
const SECRET = process.env.BRIDGE_SECRET || '';

// 메인 카지노 길드(casino.db) 번들 — 마인팜은 이 길드의 경제와 연동
function bundle() { return getGuildBundle(LEGACY_GUILD); }

// ─── 스키마: 연동/지급큐/연동코드 (기존 데이터 무손상, CREATE IF NOT EXISTS) ───
function ensureSchema() {
  const { db } = bundle();
  db.exec(`
    CREATE TABLE IF NOT EXISTS mc_links (
      discord_id TEXT PRIMARY KEY,
      mc_uuid    TEXT UNIQUE NOT NULL,
      mc_name    TEXT,
      linked_at  INTEGER
    );
    CREATE TABLE IF NOT EXISTS mc_payout_queue (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      mc_uuid    TEXT NOT NULL,
      kind       TEXT NOT NULL,          -- 'item' | 'effect' | 'points' | 'command'
      payload    TEXT NOT NULL,          -- JSON
      status     TEXT DEFAULT 'pending', -- pending | done | failed
      created_at INTEGER,
      done_at    INTEGER
    );
    CREATE TABLE IF NOT EXISTS mc_link_codes (
      code       TEXT PRIMARY KEY,
      mc_uuid    TEXT NOT NULL,
      mc_name    TEXT,
      created_at INTEGER,
      expires_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_payout_status ON mc_payout_queue(status);
  `);
}

const now = () => Math.floor(Date.now() / 1000);

// ─── 인증 (타이밍 안전 비교) ───
// 헤더(Authorization: Bearer / x-bridge-secret) 또는 쿼리(?secret=) 둘 다 허용.
// 쿼리 허용 이유: 1.12.2 Skript의 download(=GET)는 헤더를 못 붙임.
function authOk(req, url) {
  if (!SECRET) return false; // 시크릿 미설정이면 전부 거부(안전)
  let token = '';
  const h = req.headers['authorization'];
  if (h && h.startsWith('Bearer ')) token = h.slice(7).trim();
  else if (req.headers['x-bridge-secret']) token = String(req.headers['x-bridge-secret']).trim();
  else if (url && url.searchParams.get('secret')) token = String(url.searchParams.get('secret')).trim();
  if (!token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(SECRET);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

// fmt=plain 이면 파이프 구분 텍스트, 아니면 JSON (Skript 파싱 간소화용)
function reply(res, url, jsonObj, plainStr) {
  if (url.searchParams.get('fmt') === 'plain') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(plainStr);
  } else {
    send(res, 200, jsonObj);
  }
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

// ─── 연동 조회 ───
function linkByUuid(uuid)   { return bundle().db.prepare('SELECT * FROM mc_links WHERE mc_uuid = ?').get(uuid); }
function linkByDiscord(did) { return bundle().db.prepare('SELECT * FROM mc_links WHERE discord_id = ?').get(did); }

// ─── 잔액 조회 ───
function getBalanceInfo(uuid) {
  const link = linkByUuid(uuid);
  if (!link) return { ok: true, linked: false, balance: 0 };
  const u = bundle().queries.getUser.get(link.discord_id);
  return {
    ok: true, linked: true,
    discord_id: link.discord_id,
    mc_name: link.mc_name,
    username: u ? u.username : null,
    balance: u ? u.balance : 0,
  };
}

// ─── 차감(구매) — 원자적, 잔액부족 시 실패 ───
function debit(uuid, amount, reason) {
  const link = linkByUuid(uuid);
  if (!link) return { ok: false, error: 'not_linked' };
  const { db, queries } = bundle();
  const u0 = queries.getUser.get(link.discord_id);
  if (!u0) return { ok: false, error: 'no_user' };
  const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?')
              .run(amount, link.discord_id, amount);
  if (r.changes === 0) return { ok: false, error: 'insufficient', balance: u0.balance };
  const u = queries.getUser.get(link.discord_id);
  queries.logTransaction.run(u.id, 'mc_purchase', -amount, u.balance, reason || '마인팜 구매', 'mc:' + uuid);
  return { ok: true, balance: u.balance };
}

// ─── 적립(보상) ───
function credit(uuid, amount, reason) {
  const link = linkByUuid(uuid);
  if (!link) return { ok: false, error: 'not_linked' };
  const { db, queries } = bundle();
  const u0 = queries.getUser.get(link.discord_id);
  if (!u0) return { ok: false, error: 'no_user' };
  db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, link.discord_id);
  const u = queries.getUser.get(link.discord_id);
  queries.logTransaction.run(u.id, 'mc_reward', amount, u.balance, reason || '마인팜 보상', 'mc:' + uuid);
  return { ok: true, balance: u.balance };
}

// ─── 연동코드 발급(마크 → 코드 → 디스코드 /연동 입력) ───
function startLink(uuid, name) {
  const { db } = bundle();
  db.prepare('DELETE FROM mc_link_codes WHERE mc_uuid = ? OR expires_at < ?').run(uuid, now());
  const code = String(crypto.randomInt(100000, 1000000)); // 6자리
  const t = now();
  db.prepare('INSERT OR REPLACE INTO mc_link_codes (code, mc_uuid, mc_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(code, uuid, name || null, t, t + 600);
  return { ok: true, code, expires_in: 600 };
}

// ─── 지급 큐 (봇 → 마크 방향: 향후 디코 상점에서 마크보상 구매 등) ───
function pullPayouts(uuid, limit) {
  const { db } = bundle();
  const rows = uuid
    ? db.prepare("SELECT * FROM mc_payout_queue WHERE status='pending' AND mc_uuid=? ORDER BY id LIMIT ?").all(uuid, limit)
    : db.prepare("SELECT * FROM mc_payout_queue WHERE status='pending' ORDER BY id LIMIT ?").all(limit);
  return { ok: true, payouts: rows };
}
function ackPayouts(ids) {
  const { db } = bundle();
  const stmt = db.prepare("UPDATE mc_payout_queue SET status='done', done_at=? WHERE id=?");
  const tx = db.transaction((arr) => { for (const id of arr) stmt.run(now(), id); });
  tx(ids);
  return { ok: true, acked: ids.length };
}

// ─── 라우팅 ───
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  // health (인증 불필요)
  if (p === '/api/ping') return send(res, 200, { ok: true, service: 'minefarm-bridge', ts: now() });

  // ─── 경로 기반 엔드포인트 (Skript 전용: 쿼리 '&'가 색상코드로 변환되는 문제 회피) ───
  // 형식: /mf/<secret>/<action>/<...>  — 항상 plain 텍스트(파이프 구분) 응답
  if (p.startsWith('/mf/')) {
    const seg = p.split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
    const sendPlain = (t) => { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(t); };
    if (!SECRET || seg[1] !== SECRET) return sendPlain('unauthorized|0');
    const action = seg[2];
    try {
      if (action === 'balance') {
        const info = getBalanceInfo(seg[3]);
        return sendPlain((info.linked ? 'linked' : 'unlinked') + '|' + (info.balance || 0));
      }
      if (action === 'debit' || action === 'credit') {
        const uuid = seg[3];
        const amount = parseInt(seg[4], 10);
        if (!uuid || !Number.isFinite(amount) || amount <= 0) return sendPlain('bad_params|0');
        if (amount > 1_000_000_000) return sendPlain('amount_too_large|0');
        const out = action === 'debit' ? debit(uuid, amount, 'minefarm shop') : credit(uuid, amount, 'minefarm reward');
        return sendPlain((out.ok ? 'ok' : out.error) + '|' + (out.balance || 0));
      }
      if (action === 'link') {
        const ls = startLink(seg[3], seg[4] || null);
        return sendPlain(String(ls.code || 'error'));
      }
      return sendPlain('unknown_action|0');
    } catch (e) {
      console.error('[Bridge] /mf 오류:', e.message);
      return sendPlain('error|0');
    }
  }

  if (!authOk(req, url)) return send(res, 401, { ok: false, error: 'unauthorized' });

  try {
    // 잔액조회 (GET)
    if (p === '/api/balance') {
      const uuid = url.searchParams.get('mc_uuid');
      if (!uuid) return send(res, 400, { ok: false, error: 'missing_uuid' });
      const info = getBalanceInfo(uuid);
      return reply(res, url, info, (info.linked ? 'linked' : 'unlinked') + '|' + (info.balance || 0));
    }

    // 차감/적립 — GET(쿼리) 또는 POST(바디) 둘 다 허용 (Skript는 GET만 가능)
    if (p === '/api/debit' || p === '/api/credit') {
      let uuid, amountRaw, reason;
      if (req.method === 'GET') {
        uuid = url.searchParams.get('mc_uuid');
        amountRaw = url.searchParams.get('amount');
        reason = url.searchParams.get('reason');
      } else {
        const body = await readBody(req);
        if (!body) return send(res, 400, { ok: false, error: 'bad_json' });
        uuid = body.mc_uuid; amountRaw = body.amount; reason = body.reason;
      }
      const amount = parseInt(amountRaw, 10);
      if (!uuid || !Number.isFinite(amount) || amount <= 0) return send(res, 400, { ok: false, error: 'bad_params' });
      if (amount > 1_000_000_000) return send(res, 400, { ok: false, error: 'amount_too_large' });
      const out = p === '/api/debit' ? debit(uuid, amount, reason) : credit(uuid, amount, reason);
      return reply(res, url, out, (out.ok ? 'ok' : out.error) + '|' + (out.balance || 0));
    }

    // 연동코드 발급 — GET 또는 POST
    if (p === '/api/link/start') {
      let uuid, name;
      if (req.method === 'GET') { uuid = url.searchParams.get('mc_uuid'); name = url.searchParams.get('mc_name'); }
      else { const body = await readBody(req); if (!body) return send(res, 400, { ok: false, error: 'bad_json' }); uuid = body.mc_uuid; name = body.mc_name; }
      if (!uuid) return send(res, 400, { ok: false, error: 'missing_uuid' });
      const ls = startLink(uuid, name);
      return reply(res, url, ls, String(ls.code || 'error'));
    }

    if (req.method === 'GET' && p === '/api/link/status') {
      const uuid = url.searchParams.get('mc_uuid');
      if (!uuid) return send(res, 400, { ok: false, error: 'missing_uuid' });
      const link = linkByUuid(uuid);
      return send(res, 200, { ok: true, linked: !!link, discord_id: link ? link.discord_id : null });
    }

    if (req.method === 'GET' && p === '/api/payouts') {
      const uuid = url.searchParams.get('mc_uuid') || null;
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 200);
      return send(res, 200, pullPayouts(uuid, limit));
    }

    if (req.method === 'POST' && p === '/api/payouts/ack') {
      const body = await readBody(req);
      if (!body || !Array.isArray(body.ids)) return send(res, 400, { ok: false, error: 'missing_ids' });
      return send(res, 200, ackPayouts(body.ids.map(Number).filter(Number.isFinite)));
    }

    return send(res, 404, { ok: false, error: 'not_found' });
  } catch (e) {
    console.error('[Bridge] 처리 오류:', e.message);
    return send(res, 500, { ok: false, error: 'internal' });
  }
}

let server = null;
function startBridge() {
  if (server) return;
  if (!SECRET) {
    console.warn('[Bridge] BRIDGE_SECRET 미설정 — 브릿지 비활성화 (.env에 설정 필요)');
    return;
  }
  ensureSchema();
  server = http.createServer((req, res) => { handle(req, res).catch(() => send(res, 500, { ok: false })); });
  server.on('error', (e) => { console.error('[Bridge] 서버 시작 실패:', e.message); server = null; });
  server.listen(PORT, HOST, () => {
    console.log(`[Bridge] MineFarm 브릿지 가동 → ${HOST}:${PORT} (메인 길드 ${LEGACY_GUILD})`);
  });
}

module.exports = { startBridge, ensureSchema };
