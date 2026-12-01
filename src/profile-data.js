'use strict';

// ─────────────────────────────────────────────────────────────
//  profile-data — /내정보 통합 프로필 데이터 수집기
//  잔액/인벤토리 커맨드에 복붙돼 있던 로직(부스트·아바타·오너∞카탈로그)을 단일화하고
//  레벨/칭호/대출/출석스트릭/게임전적을 한 번에 모아 drawProfile 이 쓸 객체로 반환.
// ─────────────────────────────────────────────────────────────

const { queries } = require('./database');
const level = require('./level');
const attendance = require('./attendance');
const loans = require('./loans');
const challenge = require('./challenge');

const OWNER_ID = '1476855845454217399';
const BOOST_ROLE_ID = '1527118770722570360';
const TYPE_LABEL = { general: '일반', timeout: '타임아웃', defense: '방어', admin: '타임아웃' };
const GAME_LABEL = {
  baccarat: '바카라', blackjack: '블랙잭', holdem: '홀덤', slot: '슬롯', highlow: '하이로우',
  oddeven: '홀짝', horse: '경마', crazytime: '크레이지타임', rps: '가위바위보', dice: '주사위',
  lotto: '로또', scratch: '복권', seven: '세븐', russian: '러시안룰렛', quiz: '퀴즈',
};
const fmtM = (m) => Number.isInteger(m) ? String(m) : m.toFixed(1);

// 적립 부스트 (24h 시간제 /부스트 × 상시 역할 부스트, 곱연산) → {multLabel,remainSec,roleActive,timeActive}|null
function gatherBoost(discordId, member, nowSec) {
  const roleActive = !!(member && member.roles && member.roles.cache.has(BOOST_ROLE_ID));
  let roleMult = 1;
  if (roleActive) {
    const rs = queries.getSetting.get('boost_multiplier');
    roleMult = (rs && parseFloat(rs.value)) || 3;
  }
  const boostRow = queries.getBoost.get(discordId);
  let timeMult = 1, remainSec = 0;
  if (boostRow && boostRow.expires_at > nowSec) {
    timeMult = parseFloat(boostRow.multiplier) || 3;
    remainSec = boostRow.expires_at - nowSec;
  }
  const totalMult = roleMult * timeMult;
  if (totalMult <= 1) return null;
  return { multLabel: fmtM(totalMult), remainSec, roleActive, timeActive: remainSec > 0 };
}

// 인벤토리 아이템(+오너 ∞ 카탈로그) → itemData[]
function gatherItems(discordId, isOwnerTarget) {
  const items = queries.getInventory.all(discordId);
  const itemData = items.map(it => ({
    name: it.name, typeLabel: TYPE_LABEL[it.item_type] || it.item_type, itemType: it.item_type,
    dur: it.item_type === 'timeout' ? it.duration_minutes : null, qty: it.quantity,
  }));
  if (isOwnerTarget) {
    const owned = new Set(items.map(it => it.item_id));
    const catalog = queries.getAllShopItems.all().filter(si =>
      (si.item_type === 'timeout' || si.item_type === 'admin') &&
      (si.duration_minutes > 0 || si.duration_seconds > 0) &&
      !owned.has(si.id)
    );
    for (const si of catalog) {
      itemData.push({
        name: si.name, typeLabel: TYPE_LABEL[si.item_type] || si.item_type, itemType: si.item_type,
        dur: si.item_type === 'timeout' ? si.duration_minutes : null, qty: 0,
      });
    }
  }
  return itemData;
}

// 보유 역할복권 역할 → roleData[] (이름/색은 길드 캐시에서 enrich)
function gatherRoles(discordId, guild, nowSec) {
  const roles = queries.getUserActiveRoleGrants.all(discordId, nowSec);
  return roles.map(g => {
    const r = guild ? guild.roles.cache.get(g.role_id) : null;
    return { name: r ? r.name : '역할', color: (r && r.color) ? r.hexColor : null, expiresSec: g.expires_at, tradeCount: g.trade_count || 0 };
  });
}

// 셀프/P2P 대출 요약 → {count, owed, nearestDue, statusText}|null
function gatherLoan(discordId) {
  let rows = [];
  try { rows = queries.getLoansBy.all(discordId); } catch (_) { return null; }
  if (!rows.length) return null;
  let owed = 0, nearestDue = null;
  for (const l of rows) {
    try { owed += loans.totalOwed(l); } catch (_) { owed += l.remaining || 0; }
    if (l.due_date && (nearestDue == null || l.due_date < nearestDue)) nearestDue = l.due_date;
  }
  // 대표 상태: 연체>진행>대기 순 우선
  const order = { overdue: 0, active: 1, pending: 2 };
  const rep = rows.slice().sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9))[0];
  return { count: rows.length, owed: Math.round(owed), nearestDue, statusText: loans.loanStatusText(rep) };
}

// 게임 전적 요약 → [{game,label,plays,wins,winPct,net}] (판수 내림차순)
function gatherStats(discordId) {
  let raw = [];
  try { raw = queries.getStatsByGame.all(discordId); } catch (_) { return []; }
  const map = {};
  for (const r of raw) {
    const g = map[r.game_type] || (map[r.game_type] = { game: r.game_type, plays: 0, wins: 0, bet: 0, payout: 0 });
    g.plays += r.cnt;
    if (r.result === 'win') g.wins += r.cnt;
    g.bet += r.total_bet || 0;
    g.payout += r.total_payout || 0;
  }
  return Object.values(map)
    .map(g => ({
      game: g.game, label: GAME_LABEL[g.game] || g.game, plays: g.plays, wins: g.wins,
      winPct: g.plays ? Math.round((g.wins / g.plays) * 100) : 0, net: (g.payout || 0) - (g.bet || 0),
    }))
    .sort((a, b) => b.plays - a.plays);
}

// ── 메인 수집기 ──
// target=User, member=GuildMember(nullable). interaction은 guild 접근용.
function gatherEconomy(discordId) {
  try {
    const prof   = require('./economy/profile');
    const mac    = require('./economy/macaron');
    const market = require('./economy/market');
    const inv    = require('./economy/inventory');
    const cd     = require('./economy/cooldown');
    const weaponMod = require('./economy/weapon');
    const config = require('./economy/config');

    const pr = prof.getProfile(discordId);
    if (!pr) return null;

    const dlimit = (track, def) => { try { return config.load(track).daily_limit || def; } catch (_) { return def; } };
    const daily = (() => { try { return cd.getDaily(discordId); } catch (_) { return {}; } })();
    const mkTrack = (lvField, expField, track, defLimit, cntField) => ({
      lv: pr[lvField] || 1,
      toNext: (() => { try { return prof.expToNext(track, pr[expField] || 0, pr[lvField] || 1); } catch (_) { return null; } })(),
      used: daily[cntField] || 0,
      limit: dlimit(track, defLimit),
    });
    const levels = {
      macaron: mkTrack('macaron_lv','macaron_exp','macaron',20,'macaron_cnt'),
      alba:    mkTrack('alba_lv','alba_exp','alba',50,'alba_cnt'),
      dig:     mkTrack('dig_lv','dig_exp','dig',200,'dig_cnt'),
    };

    let weapon = null;
    try {
      const w = prof.getWeapon(discordId);
      weapon = { name: weaponMod.weaponName(w.level), level: w.level, dur: w.dur, maxdur: w.maxdur,
                 shards: w.shards, sellPrice: (weaponMod.rowAt(w.level).sell_price) || 0, max: weaponMod.maxLevel() };
    } catch (_) {}

    let macarons = [], macaronValue = 0;
    try {
      const counts = mac.counts(discordId), labels = mac.GRADE_LABEL(), prices = market.getPrices();
      for (const g of market.GRADES) {
        const qty = counts[g] || 0;
        if (qty > 0) { const price = prices[g] || 0; macarons.push({ grade: g, label: labels[g] || g, qty, price }); macaronValue += qty * price; }
      }
    } catch (_) {}

    let bag = [];
    try { bag = inv.list(discordId).map(r => ({ label: inv.label(r.item_code), qty: r.qty })); } catch (_) {}

    return { levels, weapon, macarons, macaronValue, bag };
  } catch (_) { return null; }
}

function gatherExtra(discordId) {
  const out = {};
  try { const credit = require('./credit'); const score = credit.getScore(discordId); out.credit = { score, tier: credit.getTier(score) }; } catch (_) {}
  try {
    const ch = require('./challenge'); const pr = ch.getProgress(discordId);
    out.challenge = {
      dailyDone: pr.daily.filter(m => m.done).length, dailyTotal: pr.daily.length,
      weeklyDone: pr.weekly.filter(m => m.done).length, weeklyTotal: pr.weekly.length,
      claimable: pr.claimable, theme: pr.dailyTheme,
    };
  } catch (_) {}
  try { out.dungeonUsed = require('./economy/dungeon').usedToday(discordId); } catch (_) {}
  try {
    const db = require('./database').db;
    const inv = db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(qualified),0) AS q FROM invites WHERE inviter_id=?').get(discordId);
    out.invites = { total: inv.c || 0, qualified: inv.q || 0 };
    const bp = db.prepare('SELECT COUNT(*) AS c FROM bump_log WHERE discord_id=?').get(discordId);
    out.bumps = bp.c || 0;
  } catch (_) {}
  return out;
}

function gatherProfile(interaction, target, member) {
  const nowSec = Math.floor(Date.now() / 1000);
  const discordId = target.id;
  const user = queries.getUser.get(discordId);
  if (!user) return null; // 계정 없음 → 호출측에서 안내

  const nick = (member && member.displayName) || target.username;
  const avatarUrl = (member && member.displayAvatarURL)
    ? member.displayAvatarURL({ extension: 'png', size: 128 })
    : target.displayAvatarURL({ extension: 'png', size: 128 });
  const isOwner = discordId === OWNER_ID;
  const isAdmin = !!(member && member.permissions && member.permissions.has('Administrator'));

  // 랭킹 (TOP10 기준; 밖이면 0)
  const top10 = queries.getBalanceRank.all();
  const rank = top10.findIndex(u => u.discord_id === discordId) + 1;

  // 레벨/XP
  let lvl = null;
  try {
    const p = level.getProgress(queries, discordId);
    if (p) lvl = { level: p.level, into: p.into, need: p.need, pct: p.need > 0 ? Math.min(1, p.into / p.need) : 1, lifetimeXp: p.lifetimeXp, rank: p.rank };
  } catch (_) { /* 레벨 비활성 가능 */ }

  // 출석 스트릭
  let streak = 0;
  try { streak = attendance.calcStreak(discordId, attendance.getKstDateKey()); } catch (_) {}

  return {
    discord_id: discordId, username: nick, avatarUrl, isOwner, isAdmin,
    balance: user.balance, rank,
    level: lvl,
    titles: (() => { try { return challenge.getTitles(discordId); } catch (_) { return []; } })(),
    customTitles: (() => { try { return queries.getInvCustomTitles.all(discordId); } catch (_) { return []; } })(),
    boost: gatherBoost(discordId, member, nowSec),
    items: gatherItems(discordId, isOwner),
    roles: gatherRoles(discordId, interaction.guild, nowSec),
    loan: gatherLoan(discordId),
    streak,
    stats: gatherStats(discordId),
    eco: gatherEconomy(discordId),
    extra: gatherExtra(discordId),
  };
}

module.exports = { gatherProfile, GAME_LABEL, TYPE_LABEL };
