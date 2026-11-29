'use strict';

const { db, queries } = require('./database');
const { ownerTimeoutImmune } = require('./owner-immune');

// 길드 컨텍스트별로 올바른 DB에서 조회 (모듈 로드 시점 바인딩 방지 → 멀티테넌트 안전)
const getItemAny = { get: (id) => db.prepare('SELECT * FROM shop_items WHERE id = ?').get(id) };

// KST(UTC+9) 기준 오늘 날짜 키 (YYYY-MM-DD) — 하루 한정 자정 리셋 기준
function getTodayKey() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function getSoldToday(itemId) {
  const r = queries.getLotterySold.get(itemId, getTodayKey());
  return r ? r.sold : 0;
}

// 오늘 남은 판매 수량 (무제한이면 Infinity)
function remainingToday(item) {
  const limit = item.lotto_daily_limit || 0;
  if (limit <= 0) return Infinity;
  return Math.max(0, limit - getSoldToday(item.id));
}

function _giveItem(discordId, itemId, qty) {
  const existing = queries.getInventoryItem.get(discordId, itemId);
  if (existing) {
    db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?').run(qty, discordId, itemId);
  } else {
    db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)').run(discordId, itemId, qty);
  }
}

// 복권 N장 구매 + 장별 판정 + 당첨분 지급 (원자적)
// opts.free = true → 관리자 지급용: 포인트 차감/잔액검사 없이 판정 (하루한정은 동일하게 체크·소모)
// 반환: { ok, error?, remain?, total?, timeoutWins, defenseWins, blanks, spent, balance, tItemName, dItemName }
function draw(user, item, qty, opts = {}) {
  const free  = !!opts.free;
  let _ld = 0; try { _ld = require('./title-badge').effval(db, user.discord_id, 'lotto_discount') || 0; } catch (_) {} // 칭호 로또 할인
  const total = free ? 0 : Math.floor(item.price * qty * (1 - Math.min(1, _ld)));

  // 하루 한정(서버 전체) 체크 — 지급(free)도 판매수량 소모
  const limit = item.lotto_daily_limit || 0;
  if (limit > 0) {
    const sold = getSoldToday(item.id);
    if (sold + qty > limit) {
      return { ok: false, error: 'daily_limit', remain: Math.max(0, limit - sold) };
    }
  }
  if (!free && user.balance < total) {
    return { ok: false, error: 'insufficient', total };
  }

  const tChance = parseFloat(item.lotto_timeout_chance) || 0;
  const dChance = parseFloat(item.lotto_defense_chance) || 0;
  const tItem   = item.lotto_timeout_item || 0;
  const dItem   = item.lotto_defense_item || 0;

  // 당첨물품 유효성 (활성/비활성 무관, 없으면 그 구간 꽝)
  const tShop = tItem ? getItemAny.get(tItem) : null;
  const dShop = dItem ? getItemAny.get(dItem) : null;

  const timeoutImmune = false; // 오너 탐아권 면제 해제 — 전원 정상 당첨
  let timeoutWins = 0, defenseWins = 0, blanks = 0;
  for (let i = 0; i < qty; i++) {
    const r = Math.random() * 100;
    if (r < tChance && tShop)                    { if (timeoutImmune) blanks++; else timeoutWins++; }
    else if (r < tChance + dChance && dShop)     defenseWins++;
    else                                         blanks++;
  }

  const give = db.transaction(() => {
    if (free) {
      queries.logTransaction.run(user.id, 'lottery_grant', 0, user.balance, `복권 지급 자동사용: ${item.name} x${qty}`, String(item.id));
    } else {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(total, user.discord_id);
      const updated = queries.getUser.get(user.discord_id);
      queries.logTransaction.run(user.id, 'lottery_buy', -total, updated.balance, `복권 구매: ${item.name} x${qty}`, String(item.id));
    }
    queries.addLotterySold.run(item.id, getTodayKey(), qty);
    if (timeoutWins > 0) _giveItem(user.discord_id, tItem, timeoutWins);
    if (defenseWins > 0) _giveItem(user.discord_id, dItem, defenseWins);
  });
  give();

  const balance = queries.getUser.get(user.discord_id).balance;
  return {
    ok: true, timeoutWins, defenseWins, blanks, spent: total, balance,
    tItemName: tShop ? tShop.name : null,
    dItemName: dShop ? dShop.name : null,
  };
}

// 역할 뽑기 복권: 차감 + 장별 판정 + 당첨 시 role_grant 누적(최대 max_stack 배수까지 캡)
// 실제 디스코드 역할 부여는 호출측(상점.js)에서 member.roles.add 로 처리
// opts.free = true → 관리자 지급용: 포인트 차감/잔액검사 없이 판정 (하루한정은 동일하게 체크·소모)
// 반환: { ok, error?, won, wins, blanks, spent, balance, roleId, expiresAt, days, remain? }
function drawRole(user, item, qty, guildId, opts = {}) {
  const free  = !!opts.free;
  const total = free ? 0 : item.price * qty;
  const limit = item.lotto_daily_limit || 0;
  if (limit > 0) {
    const sold = getSoldToday(item.id);
    if (sold + qty > limit) return { ok: false, error: 'daily_limit', remain: Math.max(0, limit - sold) };
  }
  if (!free && user.balance < total) return { ok: false, error: 'insufficient', total };
  if (!item.role_id) return { ok: false, error: 'no_role' };

  // ── 보유 중 재구매 차단 (독점 방지): 만료 후에만 다시 구매/지급 가능 ──
  const nowSec = Math.floor(Date.now() / 1000);
  const mine = queries.getRoleGrant.get(user.discord_id, item.role_id);
  if (mine && mine.expires_at > nowSec) {
    return { ok: false, error: 'already_holder', expiresAt: mine.expires_at };
  }
  // ── 역할 보유 정원 체크 (0=무제한) ──
  const maxHolders = parseInt(item.role_max_holders) || 0;
  let _rsp = 0; try { _rsp = require('./title-badge').effval(db, user.discord_id, 'role_slot_priority') || 0; } catch (_) {} // 칭호 역할복권 우선정원(1.0=정원무시)
  if (maxHolders > 0 && _rsp < 1) {
    const holders = queries.countActiveRoleHolders.get(item.role_id, nowSec).cnt;
    if (holders >= maxHolders) return { ok: false, error: 'role_full', holders, max: maxHolders };
  }

  const chance   = parseFloat(item.role_win_chance) || 0;
  const days     = parseInt(item.role_days) || 7;
  const maxStack = parseInt(item.role_max_stack) || 2;

  let wins = 0;
  for (let i = 0; i < qty; i++) if (Math.random() * 100 < chance) wins++;
  const blanks = qty - wins;

  const now = Math.floor(Date.now() / 1000);
  let expiresAt = null;
  const give = db.transaction(() => {
    if (free) {
      queries.logTransaction.run(user.id, 'role_lottery_grant', 0, user.balance, `역할복권 지급 자동사용: ${item.name} x${qty}`, String(item.id));
    } else {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(total, user.discord_id);
      const updated = queries.getUser.get(user.discord_id);
      queries.logTransaction.run(user.id, 'role_lottery_buy', -total, updated.balance, `역할복권 구매: ${item.name} x${qty}`, String(item.id));
    }
    queries.addLotterySold.run(item.id, getTodayKey(), qty);
    if (wins > 0) {
      const existing = queries.getRoleGrant.get(user.discord_id, item.role_id);
      const base = (existing && existing.expires_at > now) ? existing.expires_at : now;
      const cap  = now + maxStack * days * 86400;
      expiresAt  = Math.min(base + wins * days * 86400, cap);
      // 관리자는 카운팅 제외: 역할은 부여하되 role_grants 기록 생략
      if (!opts.isAdmin) queries.upsertRoleGrant.run(user.discord_id, item.role_id, guildId, expiresAt);
    }
  });
  give();

  const balance = queries.getUser.get(user.discord_id).balance;
  return { ok: true, won: wins > 0, wins, blanks, spent: total, balance, roleId: item.role_id, expiresAt, days };
}

// 커스텀 칭호 당첨권 테이블 (통합복권 당첨 시 기록, /칭호설정으로 유저가 칭호 텍스트 설정)
function ensureCustomTitleTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS custom_title_grants (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT NOT NULL,
    title      TEXT,
    won_at     INTEGER DEFAULT (unixepoch()),
    set_at     INTEGER
  );`);
  // 배지/효과 컬럼 (구 테이블 호환 — database.js와 동일 보장)
  for (const c of ['badge_icon INTEGER DEFAULT -1', 'badge_tier INTEGER DEFAULT -1', 'tax_cut REAL DEFAULT 0', "effects TEXT DEFAULT '{}'"]) {
    try { db.exec(`ALTER TABLE custom_title_grants ADD COLUMN ${c}`); } catch (_) { /* 이미 있으면 무시 */ }
  }
}

// 통합 복권: JSON 확률표(prize_config)로 한 장에서 여러 상품을 판정
//   밴드 예: [{t:'timeout',item:7,pct:10},{t:'defense',item:8,pct:10},
//            {t:'role',role:'..',pct:5,days:7,max:0},{t:'role',role:'..',pct:5},
//            {t:'refund',pct:20,back:50}]   (합 미만 나머지는 자동 꽝)
//   역할은 이미 보유중/정원초과면 그 밴드 꽝, 한 구매(batch)에서 역할별 최대 1회
//   refund = 티켓 1장 가격의 back% 포인트 환급
//   실제 디스코드 역할 부여는 호출측(상점.js)에서 res.roleWins 로 처리
// opts.free = true → 관리자 지급용(차감/잔액검사 없음, 하루한정은 동일 소모)
function ensurePersonalRoleTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS personal_role_grants (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT NOT NULL,
    guild_id   TEXT,
    variant    TEXT NOT NULL DEFAULT 'solid',
    role_id    TEXT,
    won_at     INTEGER DEFAULT (unixepoch()),
    set_at     INTEGER
  );`);
}

function drawUnified(user, item, qty, guildId, opts = {}) {
  const free  = !!opts.free;
  const total = free ? 0 : item.price * qty;

  const limit = item.lotto_daily_limit || 0;
  if (limit > 0) {
    const sold = getSoldToday(item.id);
    if (sold + qty > limit) return { ok: false, error: 'daily_limit', remain: Math.max(0, limit - sold) };
  }
  if (!free && user.balance < total) return { ok: false, error: 'insufficient', total };

  let bands = [];
  try { bands = JSON.parse(item.prize_config || '[]'); } catch { bands = []; }
  if (!Array.isArray(bands)) bands = [];

  const nowSec = Math.floor(Date.now() / 1000);
  const timeoutImmune = false; // 오너 탐아권 면제 해제 — 전원 정상
  // 밴드 사전 준비: 상품 유효성 + 역할 수령가능 여부
  for (const b of bands) {
    if (b.t === 'timeout' || b.t === 'defense') b._shop = b.item ? getItemAny.get(b.item) : null;
    if (b.t === 'item') b._shop = b.item ? getItemAny.get(b.item) : null;
    if (b.t === 'personal_role') {
      ensurePersonalRoleTable();
      b._variant = (b.variant === 'gradient') ? 'gradient' : 'solid';
      b._eligible = db.prepare("SELECT COUNT(*) c FROM personal_role_grants WHERE discord_id = ? AND variant = ? AND role_id IS NULL").get(user.discord_id, b._variant).c === 0;
      b._won = false;
    }
    if (b.t === 'role') {
      b._eligible = !!b.role;
      b._full = null;
      if (b._eligible) {
        const mine = queries.getRoleGrant.get(user.discord_id, b.role);
        if (mine && mine.expires_at > nowSec) b._eligible = false; // 이미 보유
        const max = parseInt(b.max) || 0;
        if (b._eligible && max > 0) {
          const holders = queries.countActiveRoleHolders.get(b.role, nowSec).cnt;
          if (holders >= max) { b._eligible = false; b._full = { holders, max }; } // 정원 마감
        }
      }
      b._won = false;
    }
    if (b.t === 'custom_title') {
      b._eligible = true;
      ensureCustomTitleTable();
      // 1인 1커스텀칭호: 이미 보유(설정/미설정권) 시 꽝 (exe 관리자 지급은 이 경로 아님)
      if (db.prepare('SELECT COUNT(*) c FROM custom_title_grants WHERE discord_id = ?').get(user.discord_id).c > 0) b._eligible = false;
      const max = parseInt(b.max) || 0;
      if (max > 0) {
        if (db.prepare('SELECT COUNT(*) c FROM custom_title_grants').get().c >= max) b._eligible = false; // 정원 마감 → 꽝
      }
      b._won = false;
    }
    if (b.t === 'userbg') {
      // 커스텀 배경권: 이미 배경권/배경 보유(granted/pending/active) 시 꽝. 당첨 시 user_bg에 granted 등록 → exe 커스텀배경 탭에 표시.
      b._eligible = !db.prepare('SELECT 1 FROM user_bg WHERE discord_id = ?').get(user.discord_id);
      const max = parseInt(b.max) || 0;
      if (b._eligible && max > 0) {
        if (db.prepare('SELECT COUNT(*) c FROM user_bg').get().c >= max) b._eligible = false; // 정원 마감 → 꽝
      }
      b._won = false;
    }
  }
  // 정원 마감된 역할 밴드 (구매 결과에 안내)
  const fullRoles = bands.filter(b => b.t === 'role' && b._full).map(b => ({ role: b.role, holders: b._full.holders, max: b._full.max }));

  const timeoutW = {}, defenseW = {}, itemW = {}; // itemId -> count
  let refundTotal = 0, blanks = 0;
  const price = item.price || 0;

  for (let i = 0; i < qty; i++) {
    const r = Math.random() * 100;
    let cum = 0, hit = null;
    for (const b of bands) { cum += (parseFloat(b.pct) || 0); if (r < cum) { hit = b; break; } }
    if (!hit) { blanks++; continue; }
    if (hit.t === 'timeout' && hit._shop)       { if (timeoutImmune) blanks++; else timeoutW[hit.item] = (timeoutW[hit.item] || 0) + 1; }
    else if (hit.t === 'defense' && hit._shop)  defenseW[hit.item] = (defenseW[hit.item] || 0) + 1;
    else if (hit.t === 'role' && hit._eligible && !hit._won) hit._won = true;
    else if (hit.t === 'refund')                refundTotal += Math.floor(price * (parseFloat(hit.back) || 0) / 100);
    else if (hit.t === 'custom_title' && hit._eligible && !hit._won) hit._won = true;
    else if (hit.t === 'userbg' && hit._eligible && !hit._won) hit._won = true;
    else if (hit.t === 'item' && hit._shop) itemW[hit.item] = (itemW[hit.item] || 0) + 1;
    else if (hit.t === 'personal_role' && hit._eligible && !hit._won) hit._won = true;
    else blanks++;
  }

  const roleWins = [];
  const personalRoleWins = [];
  let customTitleWin = false;
  let customTitleRoll = null; // 당첨 시 배지·효과 롤 결과(등급 안내용)
  let userbgWin = false;      // 커스텀 배경권 당첨
  const give = db.transaction(() => {
    if (free) {
      queries.logTransaction.run(user.id, 'lottery_grant', 0, user.balance, `통합복권 지급 자동사용: ${item.name} x${qty}`, String(item.id));
    } else {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(total, user.discord_id);
      const updated = queries.getUser.get(user.discord_id);
      queries.logTransaction.run(user.id, 'lottery_buy', -total, updated.balance, `통합복권 구매: ${item.name} x${qty}`, String(item.id));
    }
    queries.addLotterySold.run(item.id, getTodayKey(), qty);
    for (const [id, cnt] of Object.entries(timeoutW)) _giveItem(user.discord_id, parseInt(id), cnt);
    for (const [id, cnt] of Object.entries(defenseW)) _giveItem(user.discord_id, parseInt(id), cnt);
    for (const [id, cnt] of Object.entries(itemW)) _giveItem(user.discord_id, parseInt(id), cnt);
    for (const b of bands) {
      if (b.t === 'role' && b._won) {
        const days = parseInt(b.days) || 7;
        const exp  = nowSec + days * 86400;
        // 관리자는 카운팅 제외: 디스코드 역할은 부여하되 role_grants 기록 생략(정원/보유수 미포함)
        if (!opts.isAdmin) queries.upsertRoleGrant.run(user.discord_id, b.role, guildId, exp);
        roleWins.push({ role: b.role, expiresAt: exp });
      }
      if (b.t === 'custom_title' && b._won) {
        // 당첨 시 1회 랜덤 롤 → 배지 아이콘/티어/세금감면 확정 저장
        const roll = require('./title-badge').rollReward();
        db.prepare('INSERT INTO custom_title_grants (discord_id, badge_icon, badge_tier, effects) VALUES (?, ?, ?, ?)')
          .run(user.discord_id, roll.badge_icon, roll.badge_tier, JSON.stringify(roll.effects || {}));
        customTitleWin = true;
        customTitleRoll = roll;
      }
      if (b.t === 'userbg' && b._won) {
        // 배경권 당첨 → user_bg에 granted 등록(중복이면 유지). 이후 유저 /배경설정 → exe 승인 흐름.
        db.prepare("INSERT INTO user_bg(discord_id, status, note, updated_at) VALUES(?, 'granted', '통합복권 당첨', unixepoch()) ON CONFLICT(discord_id) DO NOTHING").run(user.discord_id);
        userbgWin = true;
      }
      if (b.t === 'personal_role' && b._won) {
        db.prepare("INSERT INTO personal_role_grants (discord_id, guild_id, variant) VALUES (?, ?, ?)").run(user.discord_id, guildId, b._variant);
        personalRoleWins.push({ variant: b._variant });
      }
    }
    if (refundTotal > 0) {
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(refundTotal, user.discord_id);
      const u2 = queries.getUser.get(user.discord_id);
      queries.logTransaction.run(user.id, 'lottery_refund', refundTotal, u2.balance, `통합복권 환급: ${item.name}`, String(item.id));
    }
  });
  give();

  const nameOf = id => { const s = getItemAny.get(parseInt(id)); return s ? s.name : `#${id}`; };
  const timeoutWins = Object.entries(timeoutW).map(([id, c]) => ({ name: nameOf(id), count: c }));
  const defenseWins = Object.entries(defenseW).map(([id, c]) => ({ name: nameOf(id), count: c }));
  const itemWins = Object.entries(itemW).map(([id, c]) => ({ name: nameOf(id), count: c }));
  const balance = queries.getUser.get(user.discord_id).balance;
  return { ok: true, timeoutWins, defenseWins, roleWins, refundTotal, blanks, spent: total, balance, fullRoles, customTitleWin, customTitleRoll, userbgWin, itemWins, personalRoleWins };
}

// 리필(충전): 오늘 판매량을 차감해서 더 팔 수 있게. qty=null이면 전량 리셋(sold=0)
function refill(itemId, qty) {
  const key  = getTodayKey();
  const cur  = getSoldToday(itemId);
  const next = (qty == null) ? 0 : Math.max(0, cur - qty);
  db.prepare(`INSERT INTO lottery_sales (item_id, date_key, sold) VALUES (?, ?, ?)
    ON CONFLICT(item_id, date_key) DO UPDATE SET sold = excluded.sold`).run(itemId, key, next);
  return { before: cur, after: next };
}

// 현재 역할 보유자 수 (만료 안 된 grant 기준)
function countRoleHolders(roleId) {
  return queries.countActiveRoleHolders.get(roleId, Math.floor(Date.now() / 1000)).cnt;
}

module.exports = { draw, drawRole, drawUnified, getSoldToday, remainingToday, getTodayKey, refill, countRoleHolders };
