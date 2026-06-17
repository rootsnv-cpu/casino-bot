'use strict';

// ─────────────────────────────────────────────────────────────
//  라이센스 만료 알림 스케줄러 (payback.js 패턴)
//  - 매일 KST 10:00 1회 점검 (봇 재시작 안전: license_notifier_last 날짜 가드)
//  - 만료 D-7 / D-3 / D-1 사전 알림 + 만료 시 알림 (milestone 중복방지)
//  - 알림 수신: 길드 공지채널 + 등록 관리자 DM (둘 다)
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder } = require('discord.js');
const { db, queries } = require('./database');
const license = require('./license');

const setSetting = db.prepare("INSERT INTO bot_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
const getSetting = queries.getSetting;

const TARGET_MIN = 10 * 60; // KST 10:00

function kstParts() {
  const k = new Date(Date.now() + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return {
    date: `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())}`,
    mins: k.getUTCHours() * 60 + k.getUTCMinutes(),
  };
}
function fmtKST(sec) {
  if (!sec) return '-';
  const k = new Date(sec * 1000 + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())} KST`;
}

async function notify(client, binding, title, desc, color) {
  const embed = new EmbedBuilder().setTitle(title).setColor(color).setDescription(desc);
  try {
    const guild = await client.guilds.fetch(binding.guild_id).catch(() => null);
    if (guild) {
      let ch = guild.systemChannel;
      if (!ch || !ch.permissionsFor(guild.members.me)?.has('SendMessages')) {
        ch = guild.channels.cache.find((c) => c.type === 0 && c.viewable
          && c.permissionsFor(guild.members.me)?.has('SendMessages'));
      }
      if (ch) await ch.send({ embeds: [embed] }).catch(() => {});
    }
  } catch (e) { console.error('[LicenseNotifier] 채널 알림 실패:', e.message); }
  try {
    if (binding.activated_by_user_id) {
      const u = await client.users.fetch(binding.activated_by_user_id).catch(() => null);
      if (u) await u.send({ embeds: [embed] }).catch(() => {});
    }
  } catch (e) { console.error('[LicenseNotifier] DM 알림 실패:', e.message); }
}

async function runDailyCheck(client) {
  const now = license.nowSec();

  // ── 만료 임박 (7일 이내) ──
  const upcoming = queries.getExpiringLicenses.all(now, now + 7 * 86400);
  for (const lic of upcoming) {
    const d = Math.ceil((lic.expires_at - now) / 86400);
    let ms = null;
    if (d <= 1) ms = 'd1'; else if (d <= 3) ms = 'd3'; else if (d <= 7) ms = 'd7';
    if (!ms) continue;
    for (const b of queries.getBindingsByLicense.all(lic.id)) {
      if (queries.hasNotice.get(lic.id, b.guild_id, ms)) continue;
      await notify(client, b, `⏰ 라이센스 만료 ${d}일 전`,
        `이 서버의 라이센스가 곧 만료됩니다.\n만료일: **${fmtKST(lic.expires_at)}**\n\`/라이센스 등록 <코드>\` 로 갱신하세요.`, 0xf39c12);
      queries.markNotice.run(lic.id, b.guild_id, ms);
    }
  }

  // ── 이미 만료 (active인데 기간 지남) ──
  const expired = queries.getActiveExpired.all(now);
  for (const lic of expired) {
    queries.setLicenseStatus.run('expired', lic.id);
    for (const b of queries.getBindingsByLicense.all(lic.id)) {
      if (queries.hasNotice.get(lic.id, b.guild_id, 'expired')) continue;
      await notify(client, b, '⛔ 라이센스 만료',
        '라이센스 기간이 만료되어 기능이 제한됩니다.\n`/라이센스 등록 <코드>` 로 갱신하면 다시 사용할 수 있습니다.', 0xe74c3c);
      queries.markNotice.run(lic.id, b.guild_id, 'expired');
    }
  }
}

function startScheduler(client) {
  async function tick() {
    try {
      const { date, mins } = kstParts();
      if (mins < TARGET_MIN) return;
      const last = getSetting.get('license_notifier_last');
      if (last && last.value === date) return;
      setSetting.run('license_notifier_last', date);
      await runDailyCheck(client);
      console.log('[LicenseNotifier] 일일 점검 완료', date);
    } catch (e) { console.error('[LicenseNotifier] tick 오류:', e.message); }
  }
  setInterval(tick, 60000);
  console.log('[LicenseNotifier] 스케줄러 시작 (KST 10:00 일일 점검)');
}

module.exports = { startScheduler, runDailyCheck };
