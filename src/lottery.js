'use strict';

const { db, queries } = require('./database');

const getItemAny = db.prepare('SELECT * FROM shop_items WHERE id = ?');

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
  const total = free ? 0 : item.price * qty;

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

  let timeoutWins = 0, defenseWins = 0, blanks = 0;
  for (let i = 0; i < qty; i++) {
    const r = Math.random() * 100;
    if (r < tChance && tShop)                    timeoutWins++;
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
  if (maxHolders > 0) {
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
      queries.upsertRoleGrant.run(user.discord_id, item.role_id, guildId, expiresAt);
    }
  });
  give();

  const balance = queries.getUser.get(user.discord_id).balance;
  return { ok: true, won: wins > 0, wins, blanks, spent: total, balance, roleId: item.role_id, expiresAt, days };
}

// 통합 복권: 한 장에서 탐아권 / 방어권 / 역할 / 꽝을 확률표로 판정
//   밴드: [0,tChance) 탐아권 · [tChance,+dChance) 방어권 · [+,+rChance) 역할 · 나머지 꽝
//   역할은 이미 보유중/정원초과면 그 밴드도 꽝 처리, 한 구매(batch)에서 최대 1회만 당첨
//   실제 디스코드 역할 부여는 호출측(상점.js)에서 처리
// opts.free = true → 관리자 지급용(차감/잔액검사 없음, 하루한정은 동일 소모)
function drawUnified(user, item, qty, guildId, opts = {}) {
  const free  = !!opts.free;
  const total = free ? 0 : item.price * qty;

  const limit = item.lotto_daily_limit || 0;
  if (limit > 0) {
    const sold = getSoldToday(item.id);
    if (sold + qty > limit) return { ok: false, error: 'daily_limit', remain: Math.max(0, limit - sold) };
  }
  if (!free && user.balance < total) return { ok: false, error: 'insufficient', total };

  const tChance = parseFloat(item.lotto_timeout_chance) || 0;
  const dChance = parseFloat(item.lotto_defense_chance) || 0;
  const rChance = parseFloat(item.role_win_chance) || 0;
  const tItem   = item.lotto_timeout_item || 0;
  const dItem   = item.lotto_defense_item || 0;
  const tShop = tItem ? getItemAny.get(tItem) : null;
  const dShop = dItem ? getItemAny.get(dItem) : null;

  // 역할 수령 가능 여부 (이미 보유/정원초과면 역할밴드는 꽝)
  const nowSec   = Math.floor(Date.now() / 1000);
  const days     = parseInt(item.role_days) || 7;
  let roleEligible = !!item.role_id && rChance > 0;
  if (roleEligible) {
    const mine = queries.getRoleGrant.get(user.discord_id, item.role_id);
    if (mine && mine.expires_at > nowSec) roleEligible = false;
    const maxHolders = parseInt(item.role_max_holders) || 0;
    if (roleEligible && maxHolders > 0) {
      const holders = queries.countActiveRoleHolders.get(item.role_id, nowSec).cnt;
      if (holders >= maxHolders) roleEligible = false;
    }
  }

  let timeoutWins = 0, defenseWins = 0, blanks = 0, roleWon = false;
  for (let i = 0; i < qty; i++) {
    const r = Math.random() * 100;
    if (r < tChance && tShop) timeoutWins++;
    else if (r < tChance + dChance && dShop) defenseWins++;
    else if (r < tChance + dChance + rChance && roleEligible && !roleWon) roleWon = true;
    else blanks++;
  }

  let roleExpiresAt = null;
  const give = db.transaction(() => {
    if (free) {
      queries.logTransaction.run(user.id, 'lottery_grant', 0, user.balance, `통합복권 지급 자동사용: ${item.name} x${qty}`, String(item.id));
    } else {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(total, user.discord_id);
      const updated = queries.getUser.get(user.discord_id);
      queries.logTransaction.run(user.id, 'lottery_buy', -total, updated.balance, `통합복권 구매: ${item.name} x${qty}`, String(item.id));
    }
    queries.addLotterySold.run(item.id, getTodayKey(), qty);
    if (timeoutWins > 0) _giveItem(user.discord_id, tItem, timeoutWins);
    if (defenseWins > 0) _giveItem(user.discord_id, dItem, defenseWins);
    if (roleWon) {
      roleExpiresAt = nowSec + days * 86400;
      queries.upsertRoleGrant.run(user.discord_id, item.role_id, guildId, roleExpiresAt);
    }
  });
  give();

  const balance = queries.getUser.get(user.discord_id).balance;
  return {
    ok: true, timeoutWins, defenseWins, roleWon, roleExpiresAt, blanks, spent: total, balance,
    tItemName: tShop ? tShop.name : null,
    dItemName: dShop ? dShop.name : null,
    roleId: item.role_id || null,
  };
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
