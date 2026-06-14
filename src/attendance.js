'use strict';

const { EmbedBuilder } = require('discord.js');
const { db, queries } = require('./database');

// ─── 출석체크 설정 (채널/역할 고정값) ───
const ANNOUNCE_CHANNEL_ID = '1513554970992181339';
const ATTEND_ROLE_ID      = '1513554970304319537';
const DEFAULT_REWARD      = 1000;

// ─── 설정 조회 헬퍼 ───
function isEnabled() {
  const r = queries.getSetting.get('attendance_enabled');
  return !r || r.value !== '0';
}
function getReward() {
  const r = queries.getSetting.get('attendance_reward');
  return r ? (parseInt(r.value) || DEFAULT_REWARD) : DEFAULT_REWARD;
}
// 등수제 (현재 비활성 — 코드만 준비)
function isRankEnabled() {
  const r = queries.getSetting.get('attendance_rank_enabled');
  return r && r.value === '1';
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

// ─── 등수별 보상 (등수제 활성 시 사용, 현재 미사용) ───
function rewardForRank(rank) {
  if (!isRankEnabled()) return getReward();
  if (rank === 1) return 5000;
  if (rank === 2) return 3000;
  if (rank === 3) return 2000;
  return getReward();
}

// ─── 출석체크 처리 ───
// 반환: { already, reward, rank, balance }
function doCheckIn(discordId, username) {
  const dateKey = getKstDateKey();

  const existing = queries.getAttendanceToday.get(discordId, dateKey);
  if (existing) {
    const user = queries.getUser.get(discordId);
    return { already: true, reward: existing.reward, rank: existing.rank, balance: user ? user.balance : 0 };
  }

  const result = db.transaction(() => {
    const user = queries.getUser.get(discordId);
    if (!user) {
      queries.createUser.run(discordId, username);
    }
    const cnt  = queries.countAttendanceToday.get(dateKey).cnt;
    const rank = cnt + 1;
    const reward = rewardForRank(rank);

    queries.addAttendance.run(discordId, dateKey, rank, reward);
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(reward, discordId);
    const updated = queries.getUser.get(discordId);
    queries.logTransaction.run(updated.id, 'attendance', reward, updated.balance, '출석체크 보상', dateKey);
    return { already: false, reward, rank, balance: updated.balance };
  })();

  return result;
}

// ─── 자정 공지 발송 ───
async function sendDailyAnnounce(client) {
  try {
    if (!isEnabled()) {
      console.log('[Attendance] 출석체크 비활성 상태 — 공지 생략');
      return;
    }
    const channel = await client.channels.fetch(ANNOUNCE_CHANNEL_ID).catch(() => null);
    if (!channel) {
      console.error('[Attendance] 공지 채널을 찾을 수 없음:', ANNOUNCE_CHANNEL_ID);
      return;
    }
    const reward = getReward();
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('📅 출석체크 초기화!')
      .setDescription(
        `새로운 하루가 시작됐어요! ☀️\n` +
        `\`/출석체크\` 명령어로 출석하고 **${reward.toLocaleString()}P** 받아가세요!`
      )
      .setTimestamp();

    await channel.send({
      content: `<@&${ATTEND_ROLE_ID}>`,
      embeds: [embed],
      allowedMentions: { roles: [ATTEND_ROLE_ID] },
    });
    console.log('[Attendance] 출석체크 초기화 공지 발송 완료');
  } catch (e) {
    console.error('[Attendance] 공지 발송 실패:', e.message);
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
  getKstDateKey,
  doCheckIn,
  startScheduler,
  sendDailyAnnounce,
  getReward,
};
