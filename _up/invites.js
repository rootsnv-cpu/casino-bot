'use strict';

// ─────────────────────────────────────────────────────────────
//  초대 보상 (조건부 지급)
//  - guildMemberAdd 시 초대코드 사용횟수 diff 로 초대자 판별 → invites 기록
//  - 초대된 사람이 채팅 N회(기본 10) 달성 시 초대자에게 포인트 지급
//  - 어뷰징 방지: 셀프초대·봇·신규계정(기본 7일 미만)·중복입장·조기이탈 무효화
//  ※ 봇에 "서버 관리(Manage Guild)" 권한이 없으면 초대목록 조회 불가 → 기능 비활성
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder } = require('discord.js');
const { db, queries, runWithGuild } = require('./database');

// guildId → Map<code, uses>
const cache = new Map();

const DEFAULTS = {
  enabled: '1',
  reward: '30000',            // 초대자 보상 (구단위; 리디노미 ÷100 대상)
  chat_threshold: '10',       // 초대된 사람이 이만큼 채팅하면 지급
  min_account_age_days: '7',  // 신규계정 어뷰징 방지
};
function cfg(key) {
  const row = queries.getSetting.get('invite_' + key);
  return (row && row.value != null && row.value !== '') ? row.value : DEFAULTS[key];
}

function usesMap(collection) {
  const m = new Map();
  collection.forEach(inv => m.set(inv.code, inv.uses || 0));
  return m;
}

async function initCache(client) {
  for (const [, guild] of client.guilds.cache) {
    try {
      const col = await guild.invites.fetch();
      cache.set(guild.id, usesMap(col));
    } catch (e) {
      console.warn(`[Invite] ${guild.id} 초대 캐시 실패 (봇 '서버 관리' 권한 필요?):`, e.code || e.message);
    }
  }
  console.log('[Invite] 초대 캐시 초기화 완료');
}

function onInviteCreate(inv) {
  const m = cache.get(inv.guild?.id);
  if (m) m.set(inv.code, inv.uses || 0);
}
function onInviteDelete(inv) {
  const m = cache.get(inv.guild?.id);
  if (m) m.delete(inv.code);
}

async function onMemberAdd(member) {
  try {
    if (cfg('enabled') !== '1') return;
    if (member.user.bot) return;
    const guild = member.guild;
    const before = cache.get(guild.id) || new Map();

    let collection;
    try { collection = await guild.invites.fetch(); }
    catch (e) { return; } // 권한 없음 → 조용히 스킵
    cache.set(guild.id, usesMap(collection));

    // 사용횟수가 늘어난 초대코드 → 초대자
    let inviter = null, code = null;
    for (const inv of collection.values()) {
      if ((inv.uses || 0) > (before.get(inv.code) || 0)) { inviter = inv.inviter; code = inv.code; break; }
    }
    if (!inviter || inviter.bot) return;          // 배니티/알수없음/봇 → 스킵
    if (inviter.id === member.id) return;         // 셀프

    // 신규계정 어뷰징 방지: 너무 어린 계정이면 기록하되 무효 처리(지급 안 됨)
    const ageDays = (Date.now() - member.user.createdTimestamp) / 86400000;
    const tooYoung = ageDays < parseFloat(cfg('min_account_age_days'));

    runWithGuild(guild.id, () => {
      const existing = queries.getInviteByInvitee.get(member.id, guild.id);
      if (existing) return; // 재입장 등 중복 방지
      queries.addInvite.run(inviter.id, member.id, guild.id, code || null, tooYoung ? 1 : 0);
    });
  } catch (e) {
    console.error('[Invite] onMemberAdd 오류:', e.message);
  }
}

function onMemberRemove(member) {
  try {
    if (!member.guild) return;
    runWithGuild(member.guild.id, () => {
      queries.markInviteLeft.run(member.id, member.guild.id);
    });
  } catch (e) { /* noop */ }
}

function onMessage(msg) {
  try {
    if (msg.author.bot || !msg.guild) return;
    if (cfg('enabled') !== '1') return;
    runWithGuild(msg.guild.id, () => {
      const rec = queries.getInviteByInvitee.get(msg.author.id, msg.guild.id);
      if (!rec || rec.rewarded || rec.disqualified) return;
      const newCount = (rec.chat_count || 0) + 1;
      queries.setInviteChat.run(newCount, rec.id);
      const threshold = parseInt(cfg('chat_threshold'), 10) || 10;
      if (newCount >= threshold) {
        reward(msg.client, msg.guild, msg.channel, rec);
      }
    });
  } catch (e) { /* noop */ }
}

function reward(client, guild, channel, rec) {
  try {
    const amount = parseInt(cfg('reward'), 10) || 0;
    // 지급 (초대자 계정 없으면 생성)
    queries.createUser.run(rec.inviter_id, rec.inviter_id);
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, rec.inviter_id);
    const after = queries.getUser.get(rec.inviter_id);
    if (after) queries.logTransaction.run(after.id, 'invite_reward', amount, after.balance, `초대 보상 (초대: ${rec.invitee_id})`, null);
    queries.markInviteRewarded.run(rec.id);

    const cntRow = queries.countInvitesByInviter.get(rec.inviter_id, guild.id);
    const total = cntRow ? cntRow.cnt : 1;

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🎉 초대 보상 지급!')
      .setDescription(
        `<@${rec.inviter_id}> 님이 초대한 <@${rec.invitee_id}> 님이 활동 조건을 달성했어요!\n` +
        `💰 초대 보상 **${amount.toLocaleString()}P** 지급 완료`
      )
      .setFooter({ text: `누적 초대 성공 ${total}회` })
      .setTimestamp();
    channel?.send({ embeds: [embed], allowedMentions: { users: [rec.inviter_id] } }).catch(() => {});
  } catch (e) {
    console.error('[Invite] reward 오류:', e.message);
  }
}

module.exports = { initCache, onInviteCreate, onInviteDelete, onMemberAdd, onMemberRemove, onMessage, cfg };
