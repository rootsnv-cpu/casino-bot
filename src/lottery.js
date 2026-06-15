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
// 반환: { ok, error?, remain?, total?, timeoutWins, defenseWins, blanks, spent, balance, tItemName, dItemName }
function draw(user, item, qty) {
  const total = item.price * qty;

  // 하루 한정(서버 전체) 체크
  const limit = item.lotto_daily_limit || 0;
  if (limit > 0) {
    const sold = getSoldToday(item.id);
    if (sold + qty > limit) {
      return { ok: false, error: 'daily_limit', remain: Math.max(0, limit - sold) };
    }
  }
  if (user.balance < total) {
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
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(total, user.discord_id);
    const updated = queries.getUser.get(user.discord_id);
    queries.logTransaction.run(user.id, 'lottery_buy', -total, updated.balance, `복권 구매: ${item.name} x${qty}`, String(item.id));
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

// 리필(충전): 오늘 판매량을 차감해서 더 팔 수 있게. qty=null이면 전량 리셋(sold=0)
function refill(itemId, qty) {
  const key  = getTodayKey();
  const cur  = getSoldToday(itemId);
  const next = (qty == null) ? 0 : Math.max(0, cur - qty);
  db.prepare(`INSERT INTO lottery_sales (item_id, date_key, sold) VALUES (?, ?, ?)
    ON CONFLICT(item_id, date_key) DO UPDATE SET sold = excluded.sold`).run(itemId, key, next);
  return { before: cur, after: next };
}

module.exports = { draw, getSoldToday, remainingToday, getTodayKey, refill };
