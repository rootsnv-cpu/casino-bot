'use strict';

// ─────────────────────────────────────────────────────────────
//  레벨 시스템 (fold-in)
//  새 XP 화폐를 만들지 않는다. 레벨 XP = transactions의 "활동 적립" 누적.
//  단일 훅(setTransactionHook)으로 전 모듈의 적립을 자동 포획해 users 레코드에 적산한다.
//   · 활동 type만 집계(기본: 채팅/음성/출석/범프/초대/데일리). 도박·관리자지급 제외.
//   · 적립액엔 이미 태그·부스트 배수가 곱해져 있어 XP 부스터가 공짜로 따라온다.
//   · 채팅 포인트가 allowed_channels(블랙리스트)를 존중하므로 XP 제외 채널도 공짜.
//   · 주간/월간 XP는 key(KST 월요일/월) 비교로 lazy 리셋 → 스케줄러 없이 재시작 안전.
//  레벨은 lifetime_xp에서 공식으로 매번 계산한다(공식/배수를 바꾸면 자연히 재계산됨).
// ─────────────────────────────────────────────────────────────

const dbmod = require('./database');

// 기본 활동 집합 — level_xp_types(csv)로 길드별 덮어쓰기 가능
const DEFAULT_TYPES = ['chat_reward', 'voice_reward', 'attendance', 'bump_reward', 'invite_reward', 'daily'];

// ─── KST(UTC+9) 주/월 식별키 ───
const KST_OFFSET_MS = 9 * 3600 * 1000;
function kstDate(ms) { return new Date(ms + KST_OFFSET_MS); } // getUTC* 로 읽으면 KST 벽시계
function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function monthKey(ms) { const d = kstDate(ms); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`; }
function weekKey(ms) {
  // KST 월요일 00:00을 주 시작으로. 그 주 월요일의 날짜를 키로.
  const d = kstDate(ms);
  const dow = (d.getUTCDay() + 6) % 7;            // 월=0 ... 일=6
  const monday = new Date(d.getTime() - dow * 86400000);
  return `${monday.getUTCFullYear()}-${pad2(monday.getUTCMonth() + 1)}-${pad2(monday.getUTCDate())}`;
}

// ─── 공식 ───
//  costToNext(L) = L→(L+1)로 올라가는 데 필요한 XP. 누적합으로 레벨 경계를 만든다.
function costToNext(formula, L) {
  switch (formula) {
    case 'linear': return L * 100 + 75;
    case 'flat':   return 1000;
    case 'mee6':
    default:       return 5 * L * L + 50 * L + 100;
  }
}
const MAX_LEVEL = 1000; // 폭주 방지 상한
// 누적 XP(레벨 L 도달에 필요한 총 XP)
function cumulativeToReach(formula, L) {
  let sum = 0;
  for (let n = 0; n < L; n++) sum += costToNext(formula, n);
  return sum;
}
// lifetime_xp → 현재 레벨 + 레벨 내 진행도
function levelInfo(formula, xp) {
  let level = 0;
  let acc = 0; // 현재 레벨 시작 누적 XP
  while (level < MAX_LEVEL) {
    const need = costToNext(formula, level);
    if (xp < acc + need) break;
    acc += need;
    level++;
  }
  const need = costToNext(formula, level);
  return { level, into: xp - acc, need, floor: acc };
}

// ─── 길드 raw db별 prepared 캐시 ───
const _cache = new WeakMap();
function stmts(db) {
  let s = _cache.get(db);
  if (!s) {
    s = {
      getSetting: db.prepare('SELECT value FROM bot_settings WHERE key = ?'),
      getById:    db.prepare('SELECT id, discord_id, lifetime_xp, last_level, weekly_xp, monthly_xp, weekly_key, monthly_key FROM users WHERE id = ?'),
      bump:       db.prepare('UPDATE users SET lifetime_xp = lifetime_xp + ?, weekly_xp = ?, monthly_xp = ?, weekly_key = ?, monthly_key = ? WHERE id = ?'),
    };
    _cache.set(db, s);
  }
  return s;
}
function setting(db, key, def) { const r = stmts(db).getSetting.get(key); return r && r.value != null && r.value !== '' ? r.value : def; }

function cfg(db) {
  const enabled = setting(db, 'level_enabled', '1') !== '0';
  const types = new Set(setting(db, 'level_xp_types', DEFAULT_TYPES.join(',')).split(',').map(s => s.trim()).filter(Boolean));
  const mult = parseFloat(setting(db, 'level_xp_mult', '1')) || 1;
  const formula = setting(db, 'level_formula', 'mee6');
  return { enabled, types, mult, formula };
}

// ─── 트랜잭션 훅 본체 — 적립 1건마다 호출됨(raw guild db 컨텍스트) ───
//  적립(양수)만 집계. 차감/정산 음수는 레벨에 영향 없음(활동적립만 녹이는 결정).
function applyXp(db, info) {
  const amount = info.amount;
  if (!amount || amount <= 0) return;                 // 적립만
  const c = cfg(db);
  if (!c.enabled) return;
  if (!c.types.has(info.type)) return;                // 활동 type만(도박/admin 제외)
  const gain = Math.floor(amount * c.mult);
  if (gain <= 0) return;
  const s = stmts(db);
  const u = s.getById.get(info.user_id);
  if (!u) return;
  const now = Date.now();
  const wk = weekKey(now), mk = monthKey(now);
  const weekly  = (u.weekly_key  === wk ? (u.weekly_xp  || 0) : 0) + gain;
  const monthly = (u.monthly_key === mk ? (u.monthly_xp || 0) : 0) + gain;
  s.bump.run(gain, weekly, monthly, wk, mk, info.user_id);

  // (2026-11-30) 레벨=포인트 전환: 레벨은 더 이상 lifetime_xp에서 산출하지 않으므로
  // 활동 적립으로 인한 레벨업 알림/역할동기화 큐 적재를 중단한다. XP 적산(weekly/monthly/lifetime)은
  // 랭킹/데이터 보존용으로 그대로 유지. 레벨 표시는 balance 기반(pointLevel/getProgress).
}

// late-bind 등록 — index.js가 이 모듈을 require하는 순간 전 길드 적립에 훅이 걸린다.
dbmod.setTransactionHook(applyXp);

// ─────────────────────────────────────────────────────────────
//  레벨업 처리 — 보상역할 동기화 + 잠금채널 역할 + 알림
// ─────────────────────────────────────────────────────────────
const _pending = new Map(); // "guildId:discordId" → {guildId, discordId} (음성/출석 등 비채팅 경로)
let _client = null;
function attachClient(c) { _client = c; }

function qset(q, key, def) { try { const r = q.getSetting.get(key); return r && r.value != null && r.value !== '' ? r.value : def; } catch { return def; } }

// 관리 대상 역할(보상역할 ∪ 잠금채널 자동역할)을 현재 레벨에 맞게 add/remove.
//  · 보상역할: 누적 ON=자격 전부, OFF=최고 레벨 것만.
//  · 잠금채널 자동역할: 항상 누적(채널 접근은 stack 모드와 무관하게 유지).
async function syncRoles(guild, member, currentLevel, q) {
  const rewards = q.listLevelRewards.all();      // [{level, role_id}]
  const channels = q.listLevelChannels.all();    // [{..., required_level, auto_role_id}]
  const managed = new Set();
  rewards.forEach(r => managed.add(r.role_id));
  channels.forEach(c => { if (c.auto_role_id) managed.add(c.auto_role_id); });
  if (!managed.size) return { added: [], removed: [], warn: null };

  const stackOff = qset(q, 'level_stack_mode', '1') === '0';
  const earned = rewards.filter(r => r.level <= currentLevel);
  const keep = new Set();
  if (stackOff && earned.length) {
    const mx = Math.max(...earned.map(r => r.level));
    earned.filter(r => r.level === mx).forEach(r => keep.add(r.role_id));
  } else {
    earned.forEach(r => keep.add(r.role_id));
  }
  // 잠금채널 자동역할은 항상 누적
  channels.forEach(c => { if (c.auto_role_id && c.required_level <= currentLevel) keep.add(c.auto_role_id); });

  const me = guild.members.me;
  const added = [], removed = []; let warn = null;
  for (const rid of managed) {
    const role = guild.roles.cache.get(rid);
    if (!role) continue;
    const has = member.roles.cache.has(rid);
    const should = keep.has(rid);
    if (should === has) continue;
    if (!me || role.position >= me.roles.highest.position) { warn = role.name; continue; } // 위계 부족
    try {
      if (should) { await member.roles.add(rid, '레벨 보상'); added.push(role.name); }
      else        { await member.roles.remove(rid, '레벨 하향/재조정'); removed.push(role.name); }
    } catch (_) {}
  }
  return { added, removed, warn };
}

// 레벨업 알림 발송(모드: off/current/dm/channel)
async function announce(guild, member, newLevel, chatChannel, rewardNames, q) {
  const mode = qset(q, 'level_announce_mode', 'current');
  if (mode === 'off') return;
  const tmpl = qset(q, 'level_announce_text', '🎉 {유저}님, **Lv.{레벨}** 달성 축하해요!');
  const fill = (mention) => tmpl
    .replace(/{유저}/g, mention).replace(/{레벨}/g, newLevel)
    .replace(/{서버}/g, guild.name)
    .replace(/{역할}/g, rewardNames && rewardNames.length ? rewardNames.join(', ') : '');
  const roleLine = rewardNames && rewardNames.length ? `\n🎁 보상 역할: ${rewardNames.join(', ')}` : '';
  try {
    if (mode === 'dm') { await member.send(fill(member.displayName) + roleLine); }
    else if (mode === 'channel') { const ch = guild.channels.cache.get(qset(q, 'level_announce_channel', '')); if (ch && ch.isTextBased()) await ch.send(fill(`<@${member.id}>`) + roleLine); }
    else { if (chatChannel && chatChannel.isTextBased()) await chatChannel.send(fill(`<@${member.id}>`) + roleLine); }
  } catch (_) {}
}

// 한 유저 레벨 상태 정리(역할 동기화 + 레벨업 시 알림). chatChannel 있으면 current 모드에서 사용.
async function processMember(guild, member, chatChannel) {
  if (!guild || !member) return;
  const q = dbmod.getGuildBundle(guild.id).queries;
  if (qset(q, 'level_enabled', '1') === '0') return;
  const u = q.getLevelUser.get(member.id);
  if (!u) return;
  const lvl = levelInfo(qset(q, 'level_formula', 'mee6'), u.lifetime_xp || 0).level;
  const last = u.last_level || 0;
  if (lvl === last) return;
  const leveledUp = lvl > last;
  const { added, warn } = await syncRoles(guild, member, lvl, q);
  q.setLastLevel.run(lvl, member.id);
  if (leveledUp) await announce(guild, member, lvl, chatChannel, added, q);
  if (warn && _client) {
    try {
      const own = await _client.users.fetch('1476855845454217399');
      await own.send(`⚠️ [${guild.name}] 레벨 보상역할 **${warn}** 지급 실패 — 봇 역할이 그 역할보다 아래라서 건드릴 수 없어요. 서버설정에서 봇 역할을 위로 올려주세요.`);
    } catch (_) {}
  }
}

// 채팅 활동 직후 매 메시지 호출됨 → 레벨 변동(pending)이 있을 때만 즉시 처리(현재 채널로 알림).
//  변동 없으면 O(1) 즉시 반환. 변동분은 여기서 소비해 스위퍼 중복 방지.
async function onActivity(guild, member, channel) {
  if (!guild || !member) return;
  const key = guild.id + ':' + member.id;
  if (!_pending.has(key)) return;
  _pending.delete(key);
  try { await processMember(guild, member, channel); } catch (e) { console.error('[Level] onActivity:', e.message); }
}
// 재입장 시 보유 XP 기준 역할 재지급
async function onMemberAdd(member) {
  try { const q = dbmod.getGuildBundle(member.guild.id).queries; q.setLastLevel.run(-1, member.id); await processMember(member.guild, member, null); } catch (_) {}
}

// 비채팅 경로(음성/출석/범프 등) pending 처리 스위퍼
function startSweeper(client) {
  attachClient(client);
  setInterval(async () => {
    if (_pending.size === 0) return;
    const batch = [..._pending.values()].slice(0, 20);
    for (const { guildId, discordId } of batch) {
      _pending.delete(guildId + ':' + discordId);
      try {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) continue;
        const member = guild.members.cache.get(discordId) || await guild.members.fetch(discordId).catch(() => null);
        if (!member) continue;
        await dbmod.runWithGuild(guildId, () => processMember(guild, member, null));
      } catch (_) {}
    }
  }, 15000).unref?.();
}

// 1등 역할: 전체 레벨 1위에게 지정 역할 부여, 나머지 보유자에게서 회수
async function updateTopRole(guild) {
  const q = dbmod.getGuildBundle(guild.id).queries;
  const roleId = qset(q, 'level_top_role', '');
  if (!roleId) return;
  const role = guild.roles.cache.get(roleId);
  if (!role) return;
  const me = guild.members.me;
  if (!me || role.position >= me.roles.highest.position) return;
  const top = q.rankLifetime.all(1, 0)[0];
  const topId = top ? top.discord_id : null;
  for (const [, m] of role.members) { if (m.id !== topId) { try { await m.roles.remove(roleId, '레벨 1등 역할 갱신'); } catch (_) {} } }
  if (topId) {
    const tm = guild.members.cache.get(topId) || await guild.members.fetch(topId).catch(() => null);
    if (tm && !tm.roles.cache.has(roleId)) { try { await tm.roles.add(roleId, '레벨 1등'); } catch (_) {} }
  }
}
function startTopRoleScheduler(client) {
  const run = () => { for (const [, g] of client.guilds.cache) dbmod.runWithGuild(g.id, () => updateTopRole(g).catch(() => {})); };
  setInterval(run, 3600000).unref?.(); // 1시간마다 갱신
  setTimeout(run, 30000).unref?.();     // 부팅 30초 후 1회
}

// 전체 역할 동기화(/레벨관리 역할동기화) — 레이트리밋 완화 위해 천천히, 진행률 콜백
async function syncAllRoles(guild, onProgress) {
  const q = dbmod.getGuildBundle(guild.id).queries;
  const users = q.allLeveledUsers.all();
  let done = 0, changed = 0, warned = 0;
  for (const u of users) {
    const member = guild.members.cache.get(u.discord_id) || await guild.members.fetch(u.discord_id).catch(() => null);
    if (member) {
      const lvl = levelInfo(qset(q, 'level_formula', 'mee6'), u.lifetime_xp || 0).level;
      const r = await syncRoles(guild, member, lvl, q);
      q.setLastLevel.run(lvl, u.discord_id);
      if (r.added.length || r.removed.length) changed++;
      if (r.warn) warned++;
    }
    done++;
    if (onProgress && done % 10 === 0) await onProgress(done, users.length, changed, warned);
    await new Promise(r => setTimeout(r, 250)); // 레이트리밋 완화
  }
  return { total: users.length, changed, warned };
}

// ─── 조회 헬퍼(다른 커맨드/스케줄러에서 사용) ───
//  queries 프록시는 현재 길드 컨텍스트로 라우팅되므로, 커맨드에서 호출 시 interaction 길드 컨텍스트가 잡혀 있어야 한다.
function formulaOf(queries) {
  try { const r = queries.getSetting.get('level_formula'); return r && r.value ? r.value : 'mee6'; } catch { return 'mee6'; }
}
// 레벨=포인트 전환(2026-11-30): balance를 divisor로 나눠 레벨 공식에 투입.
//  · 쓰면↓ 벌면↑, 파산/음수 → clamp 0 → Lv.0.
//  · divisor는 bot_settings 'level_point_divisor'(기본 1)로 튜닝. 1 = balance 직접.
function pointDivisor(queries) {
  try { const v = parseInt((queries.getSetting.get('level_point_divisor') || {}).value, 10); return (Number.isFinite(v) && v > 0) ? v : 1; } catch { return 1; }
}
function pointLevel(queries, balance) {
  const pts = Math.max(0, Math.floor((balance || 0) / pointDivisor(queries)));
  return levelInfo(formulaOf(queries), pts);
}
// discordId의 레벨(=포인트 기반)/진행도/순위(=잔액 순위)
function getProgress(queries, discordId) {
  const u = queries.getLevelUser.get(discordId);
  if (!u) return null;
  const info = pointLevel(queries, u.balance || 0);
  let rank = 0;
  try { rank = (queries.myBalanceRank.get(discordId) || {}).rank || 0; } catch {}
  return {
    discordId, username: u.username, balance: u.balance,
    lifetimeXp: u.lifetime_xp || 0, weeklyXp: u.weekly_xp || 0, monthlyXp: u.monthly_xp || 0,
    voiceMinutes: u.voice_minutes || 0, lastLevel: u.last_level || 0,
    level: info.level, into: info.into, need: info.need, rank,
  };
}
function levelOfXp(queries, xp) { return levelInfo(formulaOf(queries), xp || 0).level; }
// balance 기반 레벨 숫자만 (랭킹/외부용)
function levelOfBalance(queries, balance) { return pointLevel(queries, balance).level; }

module.exports = {
  applyXp, levelInfo, cumulativeToReach, costToNext, weekKey, monthKey,
  getProgress, levelOfXp, levelOfBalance, pointLevel, DEFAULT_TYPES, MAX_LEVEL,
  attachClient, startSweeper, onActivity, onMemberAdd, processMember, syncRoles, syncAllRoles, qset,
  updateTopRole, startTopRoleScheduler,
};
