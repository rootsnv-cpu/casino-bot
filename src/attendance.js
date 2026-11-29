'use strict';

const { EmbedBuilder } = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('./database');

// ─── 출석체크 설정 (채널/역할 고정값) ───
const ANNOUNCE_CHANNEL_ID = '1543270604201926786';
const ATTEND_ROLE_ID      = '1513554970304319537';
const DEFAULT_REWARD      = 10;

// ─── 설정 조회 헬퍼 ───
function isEnabled() {
  const r = queries.getSetting.get('attendance_enabled');
  return !r || r.value !== '0';
}
function getReward() {
  const r = queries.getSetting.get('attendance_reward');
  return r ? (parseInt(r.value) || DEFAULT_REWARD) : DEFAULT_REWARD;
}
// 등수제 ON/OFF (관리자 패널에서 제어)
function isRankEnabled() {
  const r = queries.getSetting.get('attendance_rank_enabled');
  return r && r.value === '1';
}
// 등수별 보상 (1~3등, 그외는 기본 보상)
function getRankReward(rank) {
  const defs = { 1: 50, 2: 30, 3: 20 };
  const r = queries.getSetting.get(`attend_rank${rank}_reward`);
  const n = r ? parseInt(r.value) : defs[rank];
  return Number.isFinite(n) && n >= 0 ? n : defs[rank];
}
// 연속 출석 보너스: N일 연속마다 지급 (0 = 끄기)
function getStreakDays() {
  const r = queries.getSetting.get('attend_streak_days');
  const n = r ? parseInt(r.value) : 7;
  return Number.isFinite(n) && n >= 0 ? n : 7;
}
function getStreakBonus() {
  const r = queries.getSetting.get('attend_streak_bonus');
  const n = r ? parseInt(r.value) : 50;
  return Number.isFinite(n) && n >= 0 ? n : 50;
}
// 연속 계산 기준일: 이 날짜 이전 출석은 연속으로 세지 않음 ('' = 제한 없음)
function getStreakFloor() {
  const r = queries.getSetting.get('attend_streak_floor_date');
  return r && /^\d{4}-\d{2}-\d{2}$/.test(r.value) ? r.value : '';
}

// ─── KST 기준 오늘 날짜 키 (YYYY-MM-DD) ───
function getKstDateKey() {
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  return kst.toISOString().slice(0, 10);
}

// ─── 다음 KST 00:00까지 남은 ms ───
function msUntilNextKstMidnight() {
  const now = Date.now();
  const kstNow = new Date(now + 9 * 3600 * 1000);
  const nextKstMidnightUtcFields = Date.UTC(
    kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate() + 1, 0, 0, 0, 0
  );
  // KST 자정의 실제 UTC 타임스탬프 = (KST 벽시계 자정) - 9시간
  const nextRealUtc = nextKstMidnightUtcFields - 9 * 3600 * 1000;
  return nextRealUtc - now;
}

// ─── 등수별 보상 (등수제 활성 시 1~3등 차등, 그외 기본) ───
function rewardForRank(rank) {
  if (!isRankEnabled()) return getReward();
  if (rank >= 1 && rank <= 3) return getRankReward(rank);
  return getReward();
}

// ─── 오늘 포함 연속 출석일수 계산 (오늘 출석 기록 이후 호출) ───
function calcStreak(discordId, todayKey) {
  const rows = db.prepare(
    'SELECT date_key FROM attendance WHERE discord_id = ? ORDER BY date_key DESC LIMIT 400'
  ).all(discordId);
  const days = new Set(rows.map(r => r.date_key));
  const floor = getStreakFloor();
  let streak = 0;
  let d = new Date(`${todayKey}T00:00:00Z`);
  for (;;) {
    const key = d.toISOString().slice(0, 10);
    if (floor && key < floor) break;
    if (!days.has(key)) break;
    streak++;
    d = new Date(d.getTime() - 86400000);
  }
  return streak;
}

// ─── 출석체크 처리 ───
// 반환: { already, reward, rank, balance, streak, streakBonus }
function doCheckIn(discordId, username) {
  const dateKey = getKstDateKey();

  const existing = queries.getAttendanceToday.get(discordId, dateKey);
  if (existing) {
    const user = queries.getUser.get(discordId);
    return {
      already: true, reward: existing.reward, rank: existing.rank,
      balance: user ? user.balance : 0,
      streak: calcStreak(discordId, dateKey), streakBonus: 0,
    };
  }

  const result = db.transaction(() => {
    const user = queries.getUser.get(discordId);
    if (!user) {
      queries.createUser.run(discordId, username);
    }
    const cnt  = queries.countAttendanceToday.get(dateKey).cnt;
    const rank = cnt + 1;
    let reward = rewardForRank(rank);
    // 커스텀 칭호 출석 부스트 효과(attend_mult)
    try { reward = Math.floor(reward * (require('./title-badge').effval(db, discordId, 'attend_mult') || 1)); } catch (_) {}

    let bankShort = false;
    if (require('./bank').spendBankFund(db, queries, reward, `출석 보상 (${discordId})`, 'bank_attend_out')) {
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(reward, discordId);
    } else { bankShort = true; reward = 0; }
    queries.addAttendance.run(discordId, dateKey, rank, reward);
    let updated = queries.getUser.get(discordId);
    if (reward > 0) queries.logTransaction.run(updated.id, 'attendance', reward, updated.balance, '출석체크 보상', dateKey);

    // ── 연속 출석 보너스 (N일 연속마다) ──
    const streak = calcStreak(discordId, dateKey);
    const streakDays = getStreakDays();
    let streakBonus = 0;
    if (streakDays > 0 && streak > 0 && streak % streakDays === 0) {
      streakBonus = getStreakBonus();
      if (streakBonus > 0) {
        if (require('./bank').spendBankFund(db, queries, streakBonus, `연속출석 보너스 (${discordId})`, 'bank_attend_out')) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(streakBonus, discordId);
          updated = queries.getUser.get(discordId);
          queries.logTransaction.run(updated.id, 'attendance_streak', streakBonus, updated.balance, `연속 출석 ${streak}일 보너스`, dateKey);
        } else { bankShort = true; streakBonus = 0; }
      }
    }
    return { already: false, reward, rank, balance: updated.balance, streak, streakBonus, bankShort };
  })();

  // ── 신용점수 +2 (출석 = 신용 회복 루트) ──
  try {
    result.credit = require('./credit').addScore(discordId, 2, '출석체크');
  } catch (e) { console.error('[Attendance] 신용점수 반영 실패:', e.message); }

  // ── 셀프 대출 자동 상환 (보상+보너스의 설정 비율) ──
  const bankLoanMod = require('./bank-loan');
  result.loanRepay = bankLoanMod.autoRepay(discordId, result.reward + result.streakBonus, '출석 보상');
  if (result.loanRepay) {
    const u = queries.getUser.get(discordId);
    if (u) result.balance = u.balance;
  }

  return result;
}

// 출석 허용 채널 ID (설정 attend_channel → 운영길드 기본 채널 → 그 외 null=채널 제한 없음)
// 갈릭/셀프봇 등 신규 테넌트는 attend_channel 미설정 시 채널 제한 없이 어디서나 출석 가능.
function getRequiredChannelId(guildId) {
  const r = queries.getSetting.get('attend_channel');
  if (r && r.value) return r.value;
  return guildId === LEGACY_GUILD ? ANNOUNCE_CHANNEL_ID : null;
}

// 길드별 공지 채널 결정 (설정 attend_channel → 운영길드면 기존 채널 → systemChannel)
async function resolveChannel(client, guildId, settingKey, legacyDefault) {
  const r = queries.getSetting.get(settingKey);
  const chId = (r && r.value) ? r.value : (guildId === LEGACY_GUILD ? legacyDefault : '');
  let ch = chId ? await client.channels.fetch(chId).catch(() => null) : null;
  if (!ch && guildId) {
    const g = await client.guilds.fetch(guildId).catch(() => null);
    if (g) {
      ch = g.systemChannel && g.systemChannel.permissionsFor(g.members.me)?.has('SendMessages')
        ? g.systemChannel
        : g.channels.cache.find((c) => c.type === 0 && c.permissionsFor(g.members.me)?.has('SendMessages'));
    }
  }
  return ch || null;
}

// ─── 자정 공지 발송 (길드별) ───
async function announceGuild(client, guildId) {
  try {
    if (!isEnabled()) return; // 길드별 설정
    const channel = await resolveChannel(client, guildId, 'attend_channel', ANNOUNCE_CHANNEL_ID);
    if (!channel) { console.error('[Attendance] 공지 채널 없음:', guildId); return; }
    const reward = getReward();
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('📅 출석체크 초기화!')
      .setDescription(
        `새로운 하루가 시작됐어요! ☀️\n` +
        `\`/출석체크\` 명령어로 출석하고 **${reward.toLocaleString()}P** 받아가세요!`
      )
      .setTimestamp();
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    console.log('[Attendance] 출석 공지 발송:', guildId);
  } catch (e) {
    console.error('[Attendance] 공지 발송 실패:', guildId, e.message);
  }
}

// 전 길드 순회 공지 (comp/payback 동일 패턴)
async function sendDailyAnnounce(client) {
  for (const gid of listGuildDbIds()) {
    await runWithGuild(gid, () => announceGuild(client, gid));
  }
}

// ─── 스케줄러 시작 (다음 KST 자정에 발송 후 매일 재예약) ───
function startScheduler(client) {
  const schedule = () => {
    const delay = msUntilNextKstMidnight();
    console.log(`[Attendance] 다음 출석 공지까지 ${Math.round(delay / 60000)}분 후`);
    setTimeout(async () => {
      await sendDailyAnnounce(client);
      schedule(); // 다음 날 재예약
    }, delay);
  };
  schedule();
  console.log('[Attendance] 스케줄러 시작');
}

module.exports = {
  ANNOUNCE_CHANNEL_ID,
  ATTEND_ROLE_ID,
  getRequiredChannelId,
  getKstDateKey,
  doCheckIn,
  startScheduler,
  sendDailyAnnounce,
  getReward,
  calcStreak, // /내정보 프로필 연속 출석 집계용
};
