'use strict';

// 멤버관리 공통 로직 (슬래시 명령 + 자연어 명령이 공유).
// 권한: 소유주/공동소유주이거나, 해당 디스코드 권한 보유 + 대상보다 역할이 높아야.

const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { db, LEGACY_GUILD } = require('./database');
const security = require('./security');

function canAct(actor, targetMember, perm) {
  if (!actor) return false;
  if (security.isOwnerOrCo(actor.guild, actor.id)) return true;
  if (!actor.permissions.has(perm)) return false;
  if (targetMember) {
    if (targetMember.id === actor.guild.ownerId) return false;
    if (targetMember.roles.highest.position >= actor.roles.highest.position) return false;
  }
  return true;
}
function botCanAct(guild, targetMember) {
  const me = guild.members.me;
  if (!me) return false;
  if (!targetMember) return true;
  return targetMember.id !== guild.ownerId && targetMember.roles.highest.position < me.roles.highest.position;
}

async function logAction(guild, color, title, desc) {
  const e = new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc).setTimestamp();
  await security.sendLog(guild, { embeds: [e], allowedMentions: { parse: [] } });
}

// 메인채팅방 공개 차단 공지. 채널 우선순위: 길드별 mod_announce_channel 설정 → (LEGACY=메인채팅방) → 시스템채널 → 첫 텍스트채널.
const LEGACY_MAIN_CHAT = '1513554970992181339'; // 도파민 메인 채팅방
async function resolveAnnounceChannel(guild) {
  let id = security.gv('mod_announce_channel'); // 현재 길드 컨텍스트의 bot_settings
  if (!id && guild.id === LEGACY_GUILD) id = LEGACY_MAIN_CHAT;
  if (!id && guild.systemChannelId) id = guild.systemChannelId;
  if (!id) { const tc = [...guild.channels.cache.values()].find(c => c.type === 0); if (tc) id = tc.id; }
  if (!id) return null;
  return guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
}
// 타임아웃 기간 표기: 분 단위를 일/시간/분으로.
function fmtDuration(mins) {
  if (mins >= 1440 && mins % 1440 === 0) return `${mins / 1440}일`;
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60}시간`;
  return `${mins}분`;
}

// 메인채팅방 공개 제재 공지(집행자 비노출). best-effort.
async function announceAction(guild, color, title, desc) {
  const ch = await resolveAnnounceChannel(guild);
  if (!ch) return;
  const ann = new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc).setTimestamp();
  ch.send({ embeds: [ann], allowedMentions: { parse: [] } }).catch(() => {});
}

async function ban(guild, actor, targetUser, reason) {
  const tm = await guild.members.fetch(targetUser.id).catch(() => null);
  if (!canAct(actor, tm, PermissionFlagsBits.BanMembers)) return { ok: false, error: '권한 부족 또는 대상이 더 높음' };
  if (tm && !botCanAct(guild, tm)) return { ok: false, error: '봇이 대상보다 역할이 낮아요' };
  await guild.members.ban(targetUser.id, { reason: `${actor.user.tag}: ${reason || '없음'}` });
  await logAction(guild, 0xef4444, '⛔ 차단', `<@${targetUser.id}> \`${targetUser.tag}\`\n· 집행 <@${actor.id}>\n· 사유 ${reason || '없음'}`);
  await announceAction(guild, 0x7f1d1d, '⛔ 유저 차단',
    `\`${targetUser.tag}\` 님이 서버에서 **차단**되었어요.\n· 사유: ${reason || '별도 사유 없음'}`);
  return { ok: true };
}

async function kick(guild, actor, targetUser, reason) {
  const tm = await guild.members.fetch(targetUser.id).catch(() => null);
  if (!tm) return { ok: false, error: '서버에 없는 유저' };
  if (!canAct(actor, tm, PermissionFlagsBits.KickMembers)) return { ok: false, error: '권한 부족 또는 대상이 더 높음' };
  if (!botCanAct(guild, tm)) return { ok: false, error: '봇이 대상보다 역할이 낮아요' };
  await tm.kick(`${actor.user.tag}: ${reason || '없음'}`);
  await logAction(guild, 0xf97316, '👢 추방', `<@${targetUser.id}> \`${targetUser.tag}\`\n· 집행 <@${actor.id}>\n· 사유 ${reason || '없음'}`);
  await announceAction(guild, 0xf97316, '👢 유저 추방',
    `\`${targetUser.tag}\` 님이 서버에서 **추방**되었어요.\n· 사유: ${reason || '별도 사유 없음'}`);
  return { ok: true };
}

async function timeout(guild, actor, targetUser, ms, reason) {
  const tm = await guild.members.fetch(targetUser.id).catch(() => null);
  if (!tm) return { ok: false, error: '서버에 없는 유저' };
  if (!canAct(actor, tm, PermissionFlagsBits.ModerateMembers)) return { ok: false, error: '권한 부족 또는 대상이 더 높음' };
  if (!botCanAct(guild, tm)) return { ok: false, error: '봇이 대상보다 역할이 낮아요' };
  await tm.timeout(ms, `${actor.user.tag}: ${reason || '없음'}`);
  const mins = Math.round(ms / 60000);
  await logAction(guild, 0xeab308, '⏱️ 타임아웃', `<@${targetUser.id}> \`${targetUser.tag}\`\n· ${mins}분\n· 집행 <@${actor.id}>\n· 사유 ${reason || '없음'}`);
  await announceAction(guild, 0xeab308, '⏱️ 유저 타임아웃',
    `\`${targetUser.tag}\` 님이 **${fmtDuration(mins)}** 타임아웃됐어요.\n· 사유: ${reason || '별도 사유 없음'}`);
  return { ok: true, mins };
}

async function clearTimeout(guild, actor, targetUser) {
  const tm = await guild.members.fetch(targetUser.id).catch(() => null);
  if (!tm) return { ok: false, error: '서버에 없는 유저' };
  if (!canAct(actor, tm, PermissionFlagsBits.ModerateMembers)) return { ok: false, error: '권한 부족' };
  await tm.timeout(null, `${actor.user.tag}: 타임아웃 해제`);
  await logAction(guild, 0x22c55e, '⏱️ 타임아웃 해제', `<@${targetUser.id}>\n· 집행 <@${actor.id}>`);
  return { ok: true };
}

function warnAdd(guild, actor, targetUser, reason) {
  security.ensureTables();
  db.prepare('INSERT INTO warnings(discord_id,mod_id,reason) VALUES(?,?,?)').run(targetUser.id, actor.id, reason || '사유 없음');
  const cnt = db.prepare('SELECT COUNT(*) c FROM warnings WHERE discord_id=?').get(targetUser.id).c;
  logAction(guild, 0xf59e0b, '⚠️ 경고', `<@${targetUser.id}> \`${targetUser.tag}\`\n· 누적 ${cnt}회\n· 집행 <@${actor.id}>\n· 사유 ${reason || '없음'}`);
  return { ok: true, count: cnt };
}
function warnRemove(id) { security.ensureTables(); const r = db.prepare('DELETE FROM warnings WHERE id=?').run(id); return { ok: r.changes > 0 }; }
function warnList(uid) { security.ensureTables(); return db.prepare('SELECT * FROM warnings WHERE discord_id=? ORDER BY created_at DESC').all(uid); }

async function verbalWarn(guild, actor, targetUser, text) {
  const e = new EmbedBuilder().setColor(0xf59e0b).setTitle('⚠️ 운영진 경고')
    .setDescription(`**${guild.name}** 운영진으로부터 경고가 도착했어요.\n\n> ${text}`).setTimestamp();
  let dm = true;
  await targetUser.send({ embeds: [e] }).catch(() => { dm = false; });
  await logAction(guild, 0xf59e0b, '🗯️ 구두경고(익명 DM)', `<@${targetUser.id}> \`${targetUser.tag}\`\n· 집행 <@${actor.id}>\n· DM ${dm ? '성공' : '실패(차단/설정)'}\n· 내용 ${text}`);
  return { ok: true, dm };
}

async function purge(channel, count) {
  const n = Math.min(100, Math.max(1, count));
  const deleted = await channel.bulkDelete(n, true).catch(() => null);
  return { ok: !!deleted, count: deleted ? deleted.size : 0 };
}

// ── 자연어: "솔이야 @유저 1시간 타임아웃해줘" ──
async function handleNaturalLanguage(msg) {
  try {
    const actor = msg.member;
    const text = msg.content.replace(/^솔이야\s*/, '');
    const target = msg.mentions.members.first() || msg.mentions.users.first();
    let action = null;
    if (/타임아웃|뮤트|조용/.test(text)) action = 'timeout';
    else if (/차단|밴\b/.test(text) || /\b밴/.test(text)) action = 'ban';
    else if (/추방|킥|내보/.test(text)) action = 'kick';
    else if (/경고/.test(text)) action = 'warn';
    if (!action) return msg.reply('사용법: `솔이야 @유저 1시간 타임아웃해줘` (차단/추방/타임아웃/경고)').catch(() => {});
    if (!target) return msg.reply('대상을 멘션해줘. 예: `솔이야 @유저 추방해줘`').catch(() => {});
    const user = target.user || target;
    const tm2 = text.match(/(\d+)\s*(초|분|시간|일)/);
    let ms = null;
    if (tm2) { const n = +tm2[1]; ms = { '초': 1000, '분': 60000, '시간': 3600000, '일': 86400000 }[tm2[2]] * n; }
    const reason = (text.match(/사유[:\s]*([^\n]+)/) || [])[1] || '자연어 명령';

    let r;
    if (action === 'ban') r = await ban(msg.guild, actor, user, reason);
    else if (action === 'kick') r = await kick(msg.guild, actor, user, reason);
    else if (action === 'timeout') r = await timeout(msg.guild, actor, user, ms || 600000, reason);
    else if (action === 'warn') r = warnAdd(msg.guild, actor, user, reason);

    if (!r || !r.ok) return msg.reply(`❌ 실패: ${r ? r.error : '알 수 없음'}`).catch(() => {});
    const label = { ban: '차단', kick: '추방', timeout: `타임아웃 ${r.mins || Math.round((ms || 600000) / 60000)}분`, warn: `경고(누적 ${r.count}회)` }[action];
    return msg.reply(`✅ <@${user.id}> ${label} 완료.`).catch(() => {});
  } catch (e) { console.error('[Mod] NL:', e.message); return msg.reply('❌ 처리 중 오류.').catch(() => {}); }
}

module.exports = { canAct, botCanAct, ban, kick, timeout, clearTimeout, warnAdd, warnRemove, warnList, verbalWarn, purge, handleNaturalLanguage };
