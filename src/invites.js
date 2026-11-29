'use strict';

// ─────────────────────────────────────────────────────────────
//  초대 추적 + 초대 보상
//  - guildMemberAdd 시 초대코드 사용횟수 diff 로 입장 경로 판별
//    (일반초대 / 봇초대(Disboard 등) / 배니티URL / 불명) → resolveJoinSource
//  - 초대 보상: 일반초대(사람)만 즉시 지급. 봇/배니티/불명/셀프는 보상 없음(로그만).
//  - 어뷰징 방지: 셀프초대·봇·신규계정(기본 7일 미만)·중복입장·조기이탈 무효화
//  ※ 봇에 '서버 관리(Manage Guild)' 권한 없으면 초대목록 조회 불가 → 소스=불명
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder } = require('discord.js');
const { db, queries, runWithGuild } = require('./database');

// guildId → Map<code, uses>
const cache = new Map();
// guildId → 배니티 URL 사용횟수
const vanityCache = new Map();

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
    // 배니티 URL(부스트 3레벨 서버) 사용횟수 캐시
    if (guild.vanityURLCode) {
      try { const vd = await guild.fetchVanityData(); vanityCache.set(guild.id, vd.uses || 0); } catch (_) {}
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

// ── 입장 경로 판별 (초대코드 diff + 배니티 diff). Discord API 전용(DB 미사용). ──
// 반환: { kind:'invite'|'bot'|'vanity'|'unknown', code, inviterId, inviterTag, inviterBot, channelId, channelName, uses }
async function _computeSource(member) {
  const guild = member.guild;
  const before = cache.get(guild.id) || new Map();

  let collection;
  try { collection = await guild.invites.fetch(); }
  catch (e) { return { kind: 'unknown', reason: 'no_perm' }; }

  // 배니티 비교값 확보(증가분 판정용)
  const vanityBefore = vanityCache.get(guild.id);
  let vanityNow = null;
  if (guild.vanityURLCode) {
    try { const vd = await guild.fetchVanityData(); vanityNow = vd.uses || 0; vanityCache.set(guild.id, vanityNow); } catch (_) {}
  }

  // 사용횟수가 늘어난 초대코드 = 이번 입장에 쓰인 초대
  let used = null;
  for (const inv of collection.values()) {
    if ((inv.uses || 0) > (before.get(inv.code) || 0)) { used = inv; break; }
  }
  cache.set(guild.id, usesMap(collection));

  if (used) {
    const inviter = used.inviter;
    const botInv = inviter ? !!inviter.bot : false;
    return {
      kind: inviter ? (botInv ? 'bot' : 'invite') : 'unknown',
      code: used.code,
      inviterId: inviter ? inviter.id : null,
      inviterTag: inviter ? inviter.tag : null,
      inviterBot: botInv,
      channelId: used.channelId || (used.channel ? used.channel.id : null),
      channelName: used.channel ? used.channel.name : null,
      uses: used.uses || 0,
    };
  }
  if (vanityNow != null && vanityBefore != null && vanityNow > vanityBefore) {
    return { kind: 'vanity', code: guild.vanityURLCode };
  }
  return { kind: 'unknown' };
}

// ── 단일 fetch 메모이즈: onMemberAdd(보상)와 serverlog(로그)가 같은 결과 공유(레이스·중복fetch 방지) ──
const _sourcePromise = new Map();
function resolveJoinSource(member) {
  const key = member.guild.id + ':' + member.id;
  if (_sourcePromise.has(key)) return _sourcePromise.get(key);
  const p = _computeSource(member).catch(() => ({ kind: 'unknown' }));
  _sourcePromise.set(key, p);
  const t = setTimeout(() => _sourcePromise.delete(key), 30000); if (t.unref) t.unref();
  return p;
}

// ── 로그용 한글 문구 ──
function formatSource(src) {
  if (!src) return '❔ 불명';
  switch (src.kind) {
    case 'invite': {
      const ch = src.channelName ? ` → #${src.channelName}` : (src.channelId ? ` → <#${src.channelId}>` : '');
      return `🔗 초대 \`${src.code}\`${ch}\n· 만든 사람: <@${src.inviterId}> \`${src.inviterTag || src.inviterId}\`\n· 이 코드 누적 ${src.uses}회`;
    }
    case 'bot':
      return `🤖 봇 초대 \`${src.code}\` — ${src.inviterTag || '봇'}\n· 외부 유입(Disboard/디스보드 등 서버홍보봇 가능)`;
    case 'vanity':
      return `✨ 배니티 URL \`discord.gg/${src.code}\``;
    default:
      return '❔ 불명 — 디스커버리/위젯/서버목록, 또는 봇 오프라인 중 생성된 초대(캐시 미스)';
  }
}

async function onMemberAdd(member) {
  try {
    if (cfg('enabled') !== '1') return;
    if (member.user.bot) return;
    const guild = member.guild;

    const src = await resolveJoinSource(member);
    const inviterId = (src && !src.inviterBot) ? src.inviterId : null; // 봇초대/배니티/불명 → 보상 대상 아님
    const code = src ? src.code : null;
    if (!inviterId) return;                 // 로그는 serverlog가 처리, 보상만 스킵
    if (inviterId === member.id) return;    // 셀프

    // 신규계정 어뷰징 방지: 너무 어린 계정이면 기록하되 무효 처리(지급 안 됨)
    const ageDays = (Date.now() - member.user.createdTimestamp) / 86400000;
    const tooYoung = ageDays < parseFloat(cfg('min_account_age_days'));

    runWithGuild(guild.id, () => {
      const existing = queries.getInviteByInvitee.get(member.id, guild.id);
      if (existing) return; // 재입장 등 중복 방지 (재입장 어뷰징 차단)
      queries.addInvite.run(inviterId, member.id, guild.id, code || null, tooYoung ? 1 : 0);
      if (tooYoung) return; // 신규계정(기본 7일 미만)은 기록만, 보상 없음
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

// 초대 보상은 입장 즉시 지급 — 채팅 카운트 불필요 (index.js 호환용 no-op)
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

module.exports = { initCache, onInviteCreate, onInviteDelete, onMemberAdd, onMemberRemove, onMessage, cfg, resolveJoinSource, formatSource };
