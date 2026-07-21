'use strict';

// ─────────────────────────────────────────────────────────────
//  NFL Automatic System V2 — 자동 포인트 회수·소각
//   · 매일 KST 11:00, 하루 1회 (autoburn_last 날짜락 → 재시작 안전)
//   · 기간: ~2026-08-05 (이후 자동 비활성)
//   · 대상: 메인 서버만. redistribute.getSeizeTargets = 잔액>0 중
//           7일 무활동 OR 서버 탈퇴자 (소유자·봇·은행 계정 자동 제외)
//   · 흐름: ① 대상 balance 운영기금으로 회수(auto_reclaim)
//           ② 운영기금에서 admin_take 소각 → /소각현황 자동 집계
//   · 소각 후 메인 채팅방에 리포트 임베드 공지 (대상 없으면 스킵)
// ─────────────────────────────────────────────────────────────

const { db, queries, runWithGuild } = require('./database');
const { BANK_BOT_ID } = require('./bank');
const redistribute = require('./redistribute');
const { EmbedBuilder } = require('discord.js');

const MAIN_GUILD   = '1513554970304319528'; // 메인 카지노 서버
const BURN_CHANNEL = '1513554970992181339'; // 메인 채팅방
const END_DATE     = '2026-08-05';          // 이 날짜까지만 (KST)
const RUN_HOUR     = 11;                     // KST 11:00

function kstParts() {
  const k = new Date(Date.now() + 9 * 3600 * 1000);
  const y = k.getUTCFullYear();
  const m = String(k.getUTCMonth() + 1).padStart(2, '0');
  const d = String(k.getUTCDate()).padStart(2, '0');
  return { date: `${y}-${m}-${d}`, mins: k.getUTCHours() * 60 + k.getUTCMinutes() };
}
function gv(key, def) {
  const r = queries.getSetting.get(key);
  return r && r.value != null ? r.value : def;
}

// 회수 + 소각 (현재 길드 컨텍스트 안에서 호출)
function runBurn(memberIdSet) {
  const victims = redistribute.getSeizeTargets(memberIdSet);
  if (!victims.length) return { count: 0, total: 0, inactiveCount: 0, leftCount: 0 };

  const list = victims.map(v => ({ ...v }));
  let total = 0;
  db.transaction(() => {
    // ① 대상 잔액 회수 → 운영기금
    for (const v of victims) {
      db.prepare('UPDATE users SET balance = 0 WHERE id = ?').run(v.id);
      queries.logTransaction.run(v.id, 'auto_reclaim', -v.balance, 0,
        v.left ? '자동 회수·소각 (서버 탈퇴)' : '자동 회수·소각 (무활동)', null);
      total += v.balance;
    }
    // ② 운영기금 경유 소각 (BANK +total 후 admin_take -total → BANK 순변화 0, /소각현황 집계)
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(total, BANK_BOT_ID);
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(total, BANK_BOT_ID);
    const bank = queries.getUser.get(BANK_BOT_ID);
    queries.logTransaction.run(bank.id, 'admin_take', -total, bank.balance,
      `자동 소각 (비활동/이탈 ${victims.length}명 회수분)`, null);
  })();

  const leftCount = list.filter(v => v.left).length;
  return { count: list.length, total, leftCount, inactiveCount: list.length - leftCount };
}

async function announce(client, summary) {
  try {
    const ch = await client.channels.fetch(BURN_CHANNEL).catch(() => null);
    if (!ch) { console.error('[AutoBurn] 공지 채널 없음'); return; }
    const embed = new EmbedBuilder()
      .setColor(0xef4444)
      .setTitle('🔥  자동 포인트 회수·소각 리포트')
      .setDescription(
        '> **NFL Automatic System** 이 비활동·이탈 계정의 잔여 포인트를\n' +
        '> 자동으로 회수하여 **영구 소각**했습니다. _(인플레이션 방지)_')
      .addFields(
        { name: '🎯 소각 인원', value: `**${summary.count}명**`, inline: true },
        { name: '🔥 총 소각액', value: `**${summary.total.toLocaleString()}P**`, inline: true },
        { name: '📊 구분',     value: `무활동 ${summary.inactiveCount} · 이탈 ${summary.leftCount}`, inline: true },
      )
      .setFooter({ text: 'NFL Automatic System V2 · Automated Deployment' })
      .setTimestamp();
    await ch.send({ embeds: [embed] }).catch(e => console.error('[AutoBurn] 전송 실패:', e.message));
  } catch (e) { console.error('[AutoBurn] 공지 실패:', e.message); }
}

function startScheduler(client) {
  const tick = async () => {
    try {
      const { date, mins } = kstParts();
      if (date > END_DATE) return;          // 8/5 이후 자동 종료
      if (mins < RUN_HOUR * 60) return;     // 아직 11:00 전

      const guild = await client.guilds.fetch(MAIN_GUILD).catch(() => null);
      if (!guild) return;

      await runWithGuild(MAIN_GUILD, async () => {
        if (gv('autoburn_last', '') === date) return; // 오늘 이미 실행 (메인길드 db)
        const memberIdSet = await redistribute.fetchMemberIdSet(guild);
        const summary = runBurn(memberIdSet);
        queries.setSetting.run('autoburn_last', date);
        console.log(`[AutoBurn] ${date} — ${summary.count}명 / ${summary.total.toLocaleString()}P 소각`);
        if (summary.count > 0) await announce(client, summary);
      });
    } catch (e) { console.error('[AutoBurn] 스케줄러 오류:', e.message); }
  };
  setInterval(tick, 60000);
  tick(); // 시작 직후 1회 (놓친 시각 보정)
  console.log(`[AutoBurn] 자동 회수·소각 스케줄러 시작 (메인서버, ~${END_DATE}, KST ${RUN_HOUR}:00)`);
}

module.exports = { runBurn, announce, startScheduler, kstParts };
