'use strict';

// ─────────────────────────────────────────────────────────────
//  서버 전반 감사로그 — 채팅/유저/역할 이벤트를 길드별 지정 채널로 라우팅.
//  추적성: "누가(집행자) 누굴(대상) 어떻게(행동)" 를 남긴다.
//   · 집행자는 Discord 감사로그(audit log)에서 역추적 (봇 ViewAuditLog 권한 필요).
//   · 삭제된 메시지의 첨부(사진)는 CDN에서 곧 사라지므로 즉시 받아서 재업로드.
//   · 처벌로그(모더/자동검열/테러방지)는 security.sendLog(sec_log_channel)이 담당.
//  설정키(bot_settings, 길드별): log_chat_channel / log_user_channel / log_role_channel
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder, PermissionFlagsBits, AuditLogEvent } = require('discord.js');
const { queries, runWithGuild } = require('./database');
const archive = require('./message-archive');

const KEYS = { chat: 'log_chat_channel', user: 'log_user_channel', role: 'log_role_channel', voice: 'log_voice_channel' };
const MAX_REUPLOAD = 4;                 // 재업로드할 첨부 최대 개수
const MAX_BYTES = 8 * 1024 * 1024;      // 개당 상한 (8MB — 비부스트 길드 안전선)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function clip(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// ── 중복 로그 억제 ──
//  discord.js는 한 동작(닉변/역할/음성입퇴장 등)에 guildMemberUpdate·voiceStateUpdate를
//  두 번 이상 쏘는 경우가 있고(캐시 스위핑·유저객체 번들·게이트웨이 리줌), 핸들러엔 dedup이 없어
//  같은 로그가 겹쳐 찍혔다. (키=행동 시그니처) 기준 TTL 창 안의 중복을 접는다.
//  억제될 때 콘솔 1줄 → 실제로 두 번 오는지 라이브로 확인 가능. 인메모리(재시작 초기화, 무해).
const _dedup = new Map(); // sigKey -> 만료 ts(ms)
function dupSeen(key, ttlMs = 5000) {
  const now = Date.now();
  if (_dedup.size > 1000) for (const [k, exp] of _dedup) if (exp <= now) _dedup.delete(k); // 기회적 정리
  const exp = _dedup.get(key);
  if (exp && exp > now) { console.log('[ServerLog] 중복 억제:', key); return true; }
  _dedup.set(key, now + ttlMs);
  return false;
}

// 음성 체류시간 계산용 — 입장 시각을 메모리에 보관(`guildId:userId`). 재시작 시 초기화(허용).
const voiceSessions = new Map();
function fmtDur(ms) {
  if (ms == null || ms < 0) return null;
  const sec = Math.floor(ms / 1000);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), r = sec % 60;
  const parts = [];
  if (h) parts.push(h + '시간');
  if (m) parts.push(m + '분');
  if (!h && !m) parts.push(r + '초');  // 1분 미만만 초 단위 표기
  return parts.join(' ');
}

function channelFor(guild, kind) {
  const row = runWithGuild(guild.id, () => queries.getSetting.get(KEYS[kind]));
  const id = row && row.value;
  if (!id) return null;
  return guild.channels.cache.get(id) || null;
}

async function emit(guild, kind, embed, files) {
  try {
    const ch = channelFor(guild, kind);
    if (!ch) return;
    await ch.send({ embeds: [embed], files: files || [], allowedMentions: { parse: [] } }).catch(() => {});
  } catch (e) { console.error('[ServerLog] emit:', e.message); }
}

// 삭제된 메시지의 첨부를 즉시 받아 버퍼로 백업. { files, notes } 반환.
async function backupAttachments(msg) {
  const files = [];
  const notes = [];
  if (!msg.attachments || !msg.attachments.size) return { files, notes };
  for (const att of msg.attachments.values()) {
    const name = att.name || ('file_' + att.id);
    const isImg = (att.contentType && att.contentType.startsWith('image/')) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
    const reuploadable = isImg && files.length < MAX_REUPLOAD && att.size <= MAX_BYTES;
    if (reuploadable) {
      try {
        const r = await fetch(att.url);
        if (r.ok) { files.push({ attachment: Buffer.from(await r.arrayBuffer()), name }); continue; }
      } catch (_) { /* CDN 만료 등 — 아래 폴백 */ }
      notes.push('🖼️ ' + name + ' *(백업 실패 — CDN 만료)*');
    } else {
      notes.push('📎 ' + name + ' (' + Math.round(att.size / 1024) + 'KB)' + (isImg ? ' *(용량 초과 — 미첨부)*' : ''));
    }
  }
  return { files, notes };
}

// 미러에 저장된 첨부 메타({name,url,contentType,size}[])로 복원 시도.
// URL 은 Discord 서명 만료(≈24h)가 있어 실패하면 파일명만 안내.
async function backupAttachmentList(list) {
  const files = [];
  const notes = [];
  if (!Array.isArray(list) || !list.length) return { files, notes };
  for (const att of list) {
    const name = att.name || 'file';
    const isImg = (att.contentType && att.contentType.startsWith('image/')) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
    const reuploadable = isImg && att.url && files.length < MAX_REUPLOAD && (att.size || 0) <= MAX_BYTES;
    if (reuploadable) {
      try {
        const r = await fetch(att.url);
        if (r.ok) { files.push({ attachment: Buffer.from(await r.arrayBuffer()), name }); continue; }
      } catch (_) { /* CDN 서명 만료 등 */ }
      notes.push('🖼️ ' + name + ' *(복원 실패 — CDN 만료)*');
    } else {
      notes.push('📎 ' + name + (att.size ? ' (' + Math.round(att.size / 1024) + 'KB)' : '') + (isImg ? ' *(미복원)*' : ''));
    }
  }
  return { files, notes };
}

// ── 감사로그에서 집행자 역추적 ──
async function auditActor(guild, type, targetId, opts) {
  opts = opts || {};
  const maxAgeMs = opts.maxAgeMs || 8000;
  const channelId = opts.channelId || null;
  try {
    const me = guild.members.me;
    if (!me || !me.permissions.has(PermissionFlagsBits.ViewAuditLog)) return { perm: false };
    const logs = await guild.fetchAuditLogs({ type, limit: 6 });
    const now = Date.now();
    for (const e of logs.entries.values()) {
      if (targetId && e.targetId !== targetId) continue;
      if ((now - e.createdTimestamp) > maxAgeMs) continue;
      if (channelId && e.extra && e.extra.channel && e.extra.channel.id !== channelId) continue;
      return { perm: true, executor: e.executor, entry: e };
    }
    return { perm: true, executor: null };
  } catch (err) { return { perm: true, executor: null }; }
}
function actorLine(res, selfLabel) {
  if (!res || res.perm === false) return '추적불가 (봇 감사로그 권한 없음)';
  if (!res.executor) return selfLabel;
  return '<@' + res.executor.id + '> `' + res.executor.tag + '`' + (res.executor.bot ? ' 🤖' : '');
}

// 봇 시작/재시작 시 현재 통화방에 있는 사람들로 voiceSessions 시딩.
//  voiceSessions는 인메모리라 재시작하면 날아가 → 재시작 전부터 음성에 있던 사람이 나갈 때
//  '머문 시간'이 안 떴음. 이제 부팅 시점을 시작으로 세팅해 머문시간이 끊기지 않게 한다
//  (재시작 전 체류분은 포함 못 하지만, 상시가동이면 이후 정확).
function seedVoiceSessions(client) {
  const now = Date.now();
  let seeded = 0;
  try {
    client.guilds.cache.forEach(guild => {
      guild.channels.cache.forEach(ch => {
        if (!ch || typeof ch.isVoiceBased !== 'function' || !ch.isVoiceBased() || !ch.members) return;
        ch.members.forEach(m => {
          if (m.user && m.user.bot) return;
          voiceSessions.set(guild.id + ':' + m.id, { channelId: ch.id, since: now });
          seeded++;
        });
      });
    });
  } catch (_) {}
  if (seeded) console.log('[ServerLog] 음성 세션 시딩:', seeded + '명 (재시작 후 머문시간 복원)');
}

function register(client) {
  // 메시지 미러 시작 (채팅로그 켜진 길드만 적재) + 원문 적재 훅
  archive.start();
  // 현재 음성 접속자 시딩 (ready 이후 voice_states가 캐시됨). register는 ready 이전 호출이라 이벤트 대기.
  // 버전별 이벤트명 차이(ready/clientReady) 대응해 둘 다 listen — 재시딩은 멱등이라 무해.
  if (client.isReady && client.isReady()) seedVoiceSessions(client);
  else { client.once('ready', () => seedVoiceSessions(client)); client.once('clientReady', () => seedVoiceSessions(client)); }
  client.on('messageCreate', (msg) => { try { archive.record(msg); } catch (_) {} });

  // ── 채팅로그: 삭제 (누가 지웠나 + 사진 복원) ──
  client.on('messageDelete', async (msg) => {
    try {
      if (!msg.guild) return;
      if (msg.system) return;
      if (msg.author && msg.author.bot) return;
      if (dupSeen('del:' + msg.id, 10000)) return; // 같은 메시지 삭제 이벤트 중복 방지

      // 미러 보관본 조회 (캐시에 없거나 내용이 비었을 때 폴백)
      const arch = archive.get(msg.guild.id, msg.id);

      // 1) 첨부(사진) 즉시 백업 — 삭제 직후 CDN에서 곧 사라지므로 최우선.
      //    라이브 캐시에 첨부가 있으면 그걸, 없으면 미러 메타로 복원.
      let files, notes;
      if (msg.attachments && msg.attachments.size) {
        ({ files, notes } = await backupAttachments(msg));
      } else if (arch && arch.attachments) {
        ({ files, notes } = await backupAttachmentList(JSON.parse(arch.attachments || '[]')));
      } else {
        files = []; notes = [];
      }

      const author = msg.author
        ? ('<@' + msg.author.id + '> `' + msg.author.tag + '`')
        : (arch && arch.author_id ? ('<@' + arch.author_id + '> `' + (arch.author_tag || '?') + '` *(미러 기록)*') : '알 수 없음 (캐시 만료)');

      let content;
      if (!msg.partial && msg.content) {
        content = clip(msg.content, 1500);
      } else if (arch && arch.content) {
        content = clip(arch.content, 1500) + '  *(미러 기록)*';
      } else if (!msg.partial) {
        content = (files.length || notes.length) ? '*(텍스트 없음)*' : '*(텍스트 없음 — 첨부/임베드 등)*';
      } else {
        content = '*(내용이 캐시에도 미러에도 없음 — 미러 시작 전 메시지)*';
      }
      if (notes.length) content += '\n\n**첨부**\n' + notes.join('\n');

      // 2) 집행자 역추적
      const res = await auditActor(msg.guild, AuditLogEvent.MessageDelete, msg.author ? msg.author.id : null, { channelId: msg.channelId });
      const deleter = actorLine(res, '본인 삭제 (또는 추적불가)');

      const e = new EmbedBuilder().setColor(0xef4444).setTitle('🗑️ 메시지 삭제')
        .setDescription(
          '**작성자(대상)**: ' + author + '\n' +
          '**삭제자(집행)**: ' + deleter + '\n' +
          '**채널**: <#' + msg.channelId + '>\n' +
          '**내용**:\n' + content)
        .setFooter({ text: 'msg ' + msg.id }).setTimestamp();
      if (files.length) e.setImage('attachment://' + files[0].name); // 첫 사진은 임베드 안에 크게
      await emit(msg.guild, 'chat', e, files);
    } catch (err) { console.error('[ServerLog] messageDelete:', err.message); }
  });

  // ── 채팅로그: 수정 (편집은 항상 작성자 본인) ──
  client.on('messageUpdate', async (oldMsg, newMsg) => {
    try {
      const guild = newMsg.guild || oldMsg.guild;
      if (!guild) return;
      if (newMsg.partial) newMsg = await newMsg.fetch().catch(() => newMsg);
      if (newMsg.author && newMsg.author.bot) return;

      // 이전 내용(원문): 캐시 → 미러 순 폴백
      const arch = archive.get(guild.id, newMsg.id);
      const rawBefore = (!oldMsg.partial && oldMsg.content != null)
        ? oldMsg.content
        : (arch && arch.content != null ? arch.content : null);
      const newContent = newMsg.content != null ? newMsg.content : '';

      // 실제 텍스트 변화 없음(임베드/첨부만 변동 등) → 노이즈 방지
      if (rawBefore != null && rawBefore === newContent) {
        if (newMsg.content != null) archive.updateContent(guild.id, newMsg.id, newContent);
        return;
      }
      // 미러를 최신본으로 갱신 → 다음 수정의 "이전"이 정확해짐
      if (newMsg.content != null) archive.updateContent(guild.id, newMsg.id, newContent);

      if (dupSeen('edit:' + newMsg.id + ':' + clip(newContent, 80))) return; // 같은 수정 이벤트 중복 방지

      const before = rawBefore != null
        ? (rawBefore || '*(없음)*') + (oldMsg.partial || oldMsg.content == null ? '  *(미러 기록)*' : '')
        : '*(이전 내용이 캐시에도 미러에도 없음 — 미러 시작 전 메시지)*';
      const after = newContent || '*(없음)*';
      const who = newMsg.author ? ('<@' + newMsg.author.id + '> `' + newMsg.author.tag + '`') : '알 수 없음';
      const jump = 'https://discord.com/channels/' + guild.id + '/' + newMsg.channelId + '/' + newMsg.id;
      const e = new EmbedBuilder().setColor(0xeab308).setTitle('✏️ 메시지 수정')
        .setDescription('**작성자/수정자**: ' + who + ' *(편집은 본인만 가능)*\n**채널**: <#' + newMsg.channelId + '> · [이동](' + jump + ')')
        .addFields(
          { name: '이전', value: clip(before, 1000) },
          { name: '수정', value: clip(after, 1000) },
        ).setFooter({ text: 'msg ' + newMsg.id }).setTimestamp();
      await emit(guild, 'chat', e);
    } catch (err) { console.error('[ServerLog] messageUpdate:', err.message); }
  });

  // ── 유저로그: 입장 ──
  client.on('guildMemberAdd', async (member) => {
    try {
      if (dupSeen('add:' + member.guild.id + ':' + member.id)) return; // 입장 이벤트 중복 방지
      const created = Math.floor(member.user.createdTimestamp / 1000);
      const e = new EmbedBuilder().setColor(0x22c55e).setTitle('📥 멤버 입장')
        .setThumbnail(member.user.displayAvatarURL())
        .setDescription('<@' + member.id + '> `' + member.user.tag + '`' + (member.user.bot ? ' 🤖봇' : '') + '\n· 계정 생성 <t:' + created + ':R>\n· 현재 인원 ' + member.guild.memberCount + '명')
        .setFooter({ text: 'id ' + member.id }).setTimestamp();
      try { if (!member.user.bot) { const _inv = require('./invites'); const _src = await _inv.resolveJoinSource(member); e.addFields({ name: '🚪 입장 경로', value: _inv.formatSource(_src).slice(0, 1024) }); } } catch (_) {}
      await emit(member.guild, 'user', e);
    } catch (err) { console.error('[ServerLog] memberAdd:', err.message); }
  });

  // ── 유저로그: 퇴장 (자진 퇴장 / 추방 / 차단 + 집행자) ──
  client.on('guildMemberRemove', async (member) => {
    try {
      const guild = member.guild;
      if (dupSeen('rem:' + guild.id + ':' + member.id)) return; // 퇴장 이벤트 중복 방지
      const roles = member.roles
        ? [...member.roles.cache.filter(r => r.id !== guild.id).values()].map(r => r.name).slice(0, 15).join(', ')
        : '';
      await sleep(800); // 감사로그 반영 대기
      const ban  = await auditActor(guild, AuditLogEvent.MemberBanAdd, member.id, { maxAgeMs: 9000 });
      const kick = await auditActor(guild, AuditLogEvent.MemberKick,   member.id, { maxAgeMs: 9000 });
      let how, color, by = null;
      if (ban && ban.executor)        { how = '⛔ 차단(밴)'; color = 0xb91c1c; by = ban; }
      else if (kick && kick.executor) { how = '👢 추방(킥)'; color = 0xf97316; by = kick; }
      else                            { how = '🚪 자진 퇴장'; color = 0x6b7280; }
      const reason = by && by.entry && by.entry.reason ? ('\n· 사유: ' + clip(by.entry.reason, 300)) : '';
      const e = new EmbedBuilder().setColor(color).setTitle('📤 멤버 퇴장')
        .setThumbnail(member.user.displayAvatarURL())
        .setDescription(
          '<@' + member.id + '> `' + member.user.tag + '`\n' +
          '· 처리: **' + how + '**\n' +
          (by ? ('· 집행: ' + actorLine(by, '') + reason + '\n') : '') +
          '· 보유 역할: ' + (roles || '없음') + '\n' +
          '· 현재 인원 ' + guild.memberCount + '명')
        .setFooter({ text: 'id ' + member.id }).setTimestamp();
      await emit(guild, 'user', e);
    } catch (err) { console.error('[ServerLog] memberRemove:', err.message); }
  });

  // ── 유저로그(닉변) + 역할로그(역할 변동) — 누가 바꿨나 ──
  client.on('guildMemberUpdate', async (oldM, newM) => {
    try {
      const guild = newM.guild;
      if (!guild) return;

      // 닉네임 변경
      if (oldM.nickname !== newM.nickname &&
          !dupSeen('nick:' + guild.id + ':' + newM.id + ':' + (oldM.nickname || '∅') + '>' + (newM.nickname || '∅'))) {
        await sleep(500);
        const res = await auditActor(guild, AuditLogEvent.MemberUpdate, newM.id);
        // 유령 닉변경 거르기: 실제 닉변경(관리자/본인)이면 감사로그에 반드시 집행자 기록이 남는다.
        //  권한이 있는데(perm) 최근 집행자가 없으면 = 캐시 재적재로 oldM.nickname이 비어 생긴 오탐 → 스킵.
        //  (멤버 캐시 maxSize 2000 + 1h 스위퍼로 멤버가 자주 evict → 재적재 시 oldM.nickname=null)
        if (res && res.perm !== false && !res.executor) {
          console.log('[ServerLog] 유령 닉변경 스킵(감사로그 無):', guild.id, newM.id, oldM.nickname || '∅', '→', newM.nickname || '∅');
        } else {
          const by = actorLine(res, '본인 변경');
          const e = new EmbedBuilder().setColor(0x3b82f6).setTitle('✏️ 닉네임 변경')
            .setDescription(
              '**대상**: <@' + newM.id + '> `' + newM.user.tag + '`\n' +
              '**변경자**: ' + by + '\n' +
              '· 이전: ' + (oldM.nickname ? ('`' + clip(oldM.nickname, 80) + '`') : '없음') + '\n' +
              '· 변경: ' + (newM.nickname ? ('`' + clip(newM.nickname, 80) + '`') : '없음'))
            .setTimestamp();
          await emit(guild, 'user', e);
        }
      }

      // 역할 추가/제거
      const added   = newM.roles.cache.filter(r => !oldM.roles.cache.has(r.id));
      const removed = oldM.roles.cache.filter(r => !newM.roles.cache.has(r.id));
      if ((added.size || removed.size) &&
          !dupSeen('role:' + guild.id + ':' + newM.id + ':+' + [...added.keys()].sort().join(',') + '-' + [...removed.keys()].sort().join(','))) {
        await sleep(500);
        const res = await auditActor(guild, AuditLogEvent.MemberRoleUpdate, newM.id);
        // 유령 역할변경 거르기(닉과 동형): 캐시 재적재로 oldM.roles가 비면 보유역할 전체가 "부여"로 오탐.
        //  대량(3+) 부여 + 회수 없음 + 감사로그 집행자 없음 = 실제 변경 아님 → 스킵.
        //  (실제 대량 부여는 관리자/봇 집행자가 반드시 남으므로 정상 로깅됨)
        if (!(res && res.executor) && res && res.perm !== false && added.size >= 3 && removed.size === 0) {
          console.log('[ServerLog] 유령 역할변경 스킵(재적재 추정):', guild.id, newM.id, '+' + added.size);
        } else {
          const by = actorLine(res, '본인/시스템');
          const lines = [];
          if (added.size)   lines.push('➕ 부여: ' + [...added.values()].map(r => '<@&' + r.id + '>').join(' '));
          if (removed.size) lines.push('➖ 회수: ' + [...removed.values()].map(r => '<@&' + r.id + '>').join(' '));
          const e = new EmbedBuilder().setColor(0x8b5cf6).setTitle('🏷️ 역할 변경')
            .setDescription(
              '**대상**: <@' + newM.id + '> `' + newM.user.tag + '`\n' +
              '**변경자**: ' + by + '\n' +
              lines.join('\n'))
            .setTimestamp();
          await emit(guild, 'role', e);
        }
      }
    } catch (err) { console.error('[ServerLog] memberUpdate:', err.message); }
  });

  // ── 음성로그: 통화방 입장/퇴장/이동 ──
  client.on('voiceStateUpdate', async (oldState, newState) => {
    try {
      const guild = newState.guild || oldState.guild;
      if (!guild) return;
      const member = newState.member || oldState.member;
      if (!member || (member.user && member.user.bot)) return;  // 봇 제외

      const oldCh = oldState.channelId;
      const newCh = newState.channelId;
      if (oldCh === newCh) return;  // 음소거/화면공유 등 상태만 변동 — 입퇴장 아님

      const key = guild.id + ':' + member.id;
      const who = '<@' + member.id + '> `' + member.user.tag + '`';
      const now = Date.now();

      // 입장
      if (!oldCh && newCh) {
        voiceSessions.set(key, { channelId: newCh, since: now });
        if (dupSeen('vj:' + key + ':' + newCh, 1500)) return;
        const e = new EmbedBuilder().setColor(0x22c55e).setTitle('🔊 음성 입장')
          .setThumbnail(member.user.displayAvatarURL())
          .setDescription(who + '\n· 채널: <#' + newCh + '>')
          .setFooter({ text: 'id ' + member.id }).setTimestamp();
        return void emit(guild, 'voice', e);
      }

      // 퇴장
      if (oldCh && !newCh) {
        const sess = voiceSessions.get(key);
        voiceSessions.delete(key);
        const dur = sess && sess.channelId === oldCh ? fmtDur(now - sess.since) : null;
        if (dupSeen('vl:' + key + ':' + oldCh, 1500)) return;
        const e = new EmbedBuilder().setColor(0x6b7280).setTitle('🔇 음성 퇴장')
          .setThumbnail(member.user.displayAvatarURL())
          .setDescription(who + '\n· 채널: <#' + oldCh + '>' + (dur ? '\n· 머물 시간: **' + dur + '**' : ''))
          .setFooter({ text: 'id ' + member.id }).setTimestamp();
        return void emit(guild, 'voice', e);
      }

      // 이동 (둘 다 값 · 다른 채널)
      if (oldCh && newCh) {
        const sess = voiceSessions.get(key);
        const dur = sess && sess.channelId === oldCh ? fmtDur(now - sess.since) : null;
        voiceSessions.set(key, { channelId: newCh, since: now });
        if (dupSeen('vm:' + key + ':' + oldCh + '>' + newCh, 1500)) return;
        const e = new EmbedBuilder().setColor(0x3b82f6).setTitle('🔀 음성 이동')
          .setThumbnail(member.user.displayAvatarURL())
          .setDescription(who + '\n· 이전: <#' + oldCh + '>' + (dur ? ' (머물 시간 **' + dur + '**)' : '') + '\n· 이동: <#' + newCh + '>')
          .setFooter({ text: 'id ' + member.id }).setTimestamp();
        return void emit(guild, 'voice', e);
      }
    } catch (err) { console.error('[ServerLog] voiceStateUpdate:', err.message); }
  });

  console.log('[ServerLog] 서버로그(집행자 추적+첨부복원) 감시 등록 완료');
}

module.exports = { register, KEYS };
