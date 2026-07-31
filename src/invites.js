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
  reward: '300',              // 초대자 보상 (초대 즉시 지급, 신단위)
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
      if (existing) return; // 재입장 등 중복 방지 (재입장 어뷰징 차단)
      queries.addInvite.run(inviter.id, member.id, guild.id, code || null, tooYoung ? 1 : 0);
      if (tooYoung) return; // 신규계정(기본 7일 미만)은 기록만, 보상 없음
      // ── 단순 초대 즉시 보상 ──
      const rec = queries.getInviteByInvitee.get(member.id, guild.id);
      if (rec) reward(member.client, guild, member.user, rec);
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

// 초대 보상은 입장 즉시 지급으로 변경됨 — 채팅 카운트 불필요 (index.js 호환용 no-op)
function onMessage(_msg) { /* no-op */ }

function reward(client, guild, _inviteeUser, rec) {
  try {
    let amount = parseInt(cfg('reward'), 10) || 0;
    try { amount = Math.floor(amount * (require('./title-badge').effval(db, rec.inviter_id, 'invite_mult') || 1)); } catch (_) {} // 칭호 초대 보상 부스트
    // 지급 (초대자 계정 없으면 생성)
    queries.createUser.run(rec.inviter_id, rec.inviter_id);
    if (!require('./bank').spendBankFund(db, queries, amount, `초대 보상 (${rec.inviter_id})`, 'bank_invite_out')) {
      queries.markInviteRewarded.run(rec.id);
      const chId0 = (queries.getSetting.get('welcome_channel') || {}).value;
      const ch0 = (chId0 && guild.channels.cache.get(chId0)) || guild.systemChannel || null;
      ch0?.send({ content: `<@${rec.inviter_id}> 🎉 초대 감사합니다! 하지만 💸 운영기금이 부족해 초대 보상을 지급하지 못했어요. 게임·활동으로 자금을 채워주세요!`, allowedMentions: { users: [rec.inviter_id] } }).catch(() => {});
      return;
    }
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, rec.inviter_id);
    const after = queries.getUser.get(rec.inviter_id);
    if (after) queries.logTransaction.run(after.id, 'invite_reward', amount, after.balance, `초대 보상 (초대: ${rec.invitee_id})`, null);
    queries.markInviteRewarded.run(rec.id);

    const cntRow = queries.countInvitesByInviter.get(rec.inviter_id, guild.id);
    const total = cntRow ? cntRow.cnt : 1;

    // 공지 채널: welcome_channel 설정 → 시스템 채널
    const chId = (queries.getSetting.get('welcome_channel') || {}).value;
    const channel = (chId && guild.channels.cache.get(chId)) || guild.systemChannel || null;

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🎉 초대 보상 지급!')
      .setDescription(
        `<@${rec.inviter_id}> 님이 <@${rec.invitee_id}> 님을 초대했어요!\n` +
        `💰 초대 보상 **${amount.toLocaleString()}P** 지급 완료`
      )
      .setFooter({ text: `누적 초대 ${total}회` })
      .setTimestamp();
    channel?.send({ embeds: [embed], allowedMentions: { users: [rec.inviter_id] } }).catch(() => {});
  } catch (e) {
    console.error('[Invite] reward 오류:', e.message);
  }
}

module.exports = { initCache, onInviteCreate, onInviteDelete, onMemberAdd, onMemberRemove, onMessage, cfg };
