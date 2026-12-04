'use strict';

// 깡계(신규계정) 자동강퇴/차단. /깡계 컷 으로 켠 길드에서만 작동(기본 OFF).
// 입장 시 계정 생성일 < 기준일(기본 7일)이면 DM 사유 발송 후 강퇴.
// 계정당 누적 입장(컷) 횟수를 기록해 기준치(기본 3회) 이상이면 강퇴 대신 '차단(ban)'으로 격상.
// 수동 차단해제(guildBanRemove) 시 누적 횟수 초기화 → 소명 성공자는 다시 강퇴(유예)부터 시작.
// 환영 스킵은 index.js가 shouldCut로 처리.
// 로그: kkang_log_channel 지정 시 그 채널, 없으면 보안로그(sec_log_channel).

const { EmbedBuilder } = require('discord.js');
const { enterGuild } = require('./database');
const security = require('./security');

const DAY = 86400000;

// 차단 해제·소명 문의처(운영자 계정). 변경은 이 상수 편집.
const APPEAL_IDS = ['1445999121600217321', '1476855845454217399'];
function appealBlock() {
  return '\n\n📩 **차단 해제·소명 문의**\n' + APPEAL_IDS.map(id => `<@${id}>`).join('   ');
}

function enabled() { return security.gv('kkang_enabled') === '1'; }
function days() { const v = parseInt(security.gv('kkang_days')); return v > 0 ? v : 7; }
function banAt() { const v = parseInt(security.gv('kkang_ban_at')); return v > 0 ? v : 3; } // N회째 입장부터 차단
function announceChannelId() { return security.gv('kkang_announce_channel'); }
function logChannelId() { return security.gv('kkang_log_channel'); } // 전용 로그채널(없으면 보안로그 폴백)

// 계정별 누적 입장(컷) 횟수 — 길드 bot_settings에 저장
function joinCount(uid) { const v = parseInt(security.gv('kkang_join:' + uid)); return v > 0 ? v : 0; }
function bumpJoin(uid) { const n = joinCount(uid) + 1; security.sv('kkang_join:' + uid, String(n)); return n; }
function resetJoin(uid) { security.sv('kkang_join:' + uid, '0'); }

const counts = new Map(); // guildId -> { d, n } 오늘 집행 수
const seenJoin = new Map(); // guild:uid -> ts  입장 이벤트 더블파이어(게이트웨이 리줌 등) 방지
function today() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); } // KST
function bump(gid) { const d = today(); const c = counts.get(gid); if (!c || c.d !== d) { counts.set(gid, { d, n: 1 }); return 1; } c.n++; return c.n; }
function todayCount(gid) { const c = counts.get(gid); return (c && c.d === today()) ? c.n : 0; }

// 전용 로그채널 우선, 없으면 보안로그로 폴백
async function sendKkangLog(guild, payload) {
  const id = logChannelId();
  if (id) {
    const ch = guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
    if (ch) { await ch.send(typeof payload === 'string' ? { content: payload } : payload).catch(() => {}); return; }
  }
  await security.sendLog(guild, payload);
}

// 동기 사전판정(환영 스킵용). 실패 시 false(페일오픈).
function shouldCut(member) {
  try {
    if (!enabled()) return false;
    if (!member || !member.user || member.user.bot) return false;
    if (security.isOwnerOrCo(member.guild, member.id)) return false;
    if (security.isMemberWhitelisted(member)) return false;
    return (Date.now() - member.user.createdTimestamp) < days() * DAY;
  } catch (_) { return false; }
}

function register(client) {
  client.on('guildMemberAdd', async member => {
    try {
      if (!member.guild) return;
      enterGuild(member.guild.id);
      // 입장 더블파이어 방지 — 안 막으면 bumpJoin 누적횟수가 2씩 뛰고 이중 강퇴/로그 발생
      const _sk = member.guild.id + ':' + member.id, _snow = Date.now();
      if (seenJoin.get(_sk) > _snow - 15000) return;
      seenJoin.set(_sk, _snow);
      if (seenJoin.size > 500) for (const [k, t] of seenJoin) if (t <= _snow - 15000) seenJoin.delete(k);
      if (!shouldCut(member)) return;
      const d = days();
      const ageDays = Math.floor((Date.now() - member.user.createdTimestamp) / DAY);

      // 이번 입장 포함 누적 횟수 → 기준 이상이면 차단(ban)으로 격상
      const attempt = bumpJoin(member.id);
      const doBan = attempt >= banAt();

      // ── DM 사유 발송(집행 전; 차단 후엔 상호 길드 없어 DM 실패) ──
      let dm = true;
      const dmEmbed = new EmbedBuilder()
        .setColor(doBan ? 0x7f1d1d : 0xef4444)
        .setTitle(doBan ? '⛔ 입장 차단 안내' : '🚫 자동 강퇴 안내')
        .setDescription(
          `**${member.guild.name}** 입장이 ${doBan ? '**영구 차단**' : '거부'}됐어요.\n` +
          `· 사유: **계정 생성 ${d}일 미만** (깡계 방지)\n` +
          `· 현재 계정 나이: 약 ${ageDays}일\n` +
          `· 누적 입장 시도: **${attempt}회**` +
          (doBan
            ? `\n· **${banAt()}회 이상 반복 입장**으로 차단으로 격상됐어요.`
            : `\n· 계정이 ${d}일 이상 된 뒤 다시 입장해주세요.\n· ⚠️ **${banAt()}회 이상 반복 시 영구 차단**됩니다.`) +
          appealBlock())
        .setTimestamp();
      await member.send({ embeds: [dmEmbed] }).catch(() => { dm = false; });

      // ── 집행: 차단 또는 강퇴 ──
      let done = true, err = '';
      try {
        if (doBan) await member.ban({ reason: `깡계 차단(격상): 계정 ${ageDays}일 / 누적 ${attempt}회 (기준 ${d}일·${banAt()}회)` });
        else await member.kick(`깡계 컷: 계정 ${ageDays}일 (기준 ${d}일 미만) / 누적 ${attempt}회`);
      } catch (ex) { done = false; err = ex.message || ex.code; }
      const n = done ? bump(member.guild.id) : 0;

      // ── 보안/전용 로그(비공개) ──
      const actLabel = doBan ? '차단(격상)' : '강퇴';
      const log = new EmbedBuilder()
        .setColor(done ? (doBan ? 0x7f1d1d : 0xb91c1c) : 0xf59e0b)
        .setTitle(done ? `🚫 깡계 자동${actLabel}` : `⚠️ 깡계 ${actLabel} 실패`)
        .setDescription(
          `<@${member.id}> \`${member.user.tag}\`\n` +
          `· 계정 나이 ~${ageDays}일 (기준 ${d}일 미만)\n` +
          `· 누적 입장 시도 **${attempt}회** (차단 기준 ${banAt()}회)\n` +
          `· 생성 <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>\n` +
          `· DM ${dm ? '성공' : '실패(차단/비공개)'}` +
          (done ? `\n· 오늘 ${n}번째 집행` : `\n· ❌ ${actLabel} 실패: ${err} (봇 추방/차단 권한·역할 위계 확인)`))
        .setTimestamp();
      await sendKkangLog(member.guild, { embeds: [log], allowedMentions: { parse: [] } });

      // ── 공개 알림(메인채팅 등) — 집행 성공 시만 ──
      if (done) {
        const annId = announceChannelId();
        if (annId) {
          const ch = member.guild.channels.cache.get(annId) || await member.guild.channels.fetch(annId).catch(() => null);
          if (ch) {
            const ann = new EmbedBuilder()
              .setColor(doBan ? 0x7f1d1d : 0xb91c1c)
              .setTitle(doBan ? '⛔ 신규계정 반복입장 자동 차단' : '🚫 신규계정 자동 강퇴')
              .setDescription(
                `\`${member.user.tag}\` 님이 ${doBan ? '**차단**' : '강퇴'}됐어요.\n` +
                `· 사유: **계정 생성 ${d}일 미만** (깡계 방지)\n` +
                `· 계정 나이 약 ${ageDays}일 · 누적 ${attempt}회`)
              .setTimestamp();
            ch.send({ embeds: [ann], allowedMentions: { parse: [] } }).catch(() => {});
          }
        }
      }
    } catch (e) { console.error('[Kkang] memberAdd:', e.message); }
  });

  // 수동 차단해제 → 누적 횟수 초기화(소명 성공자 유예 복원)
  client.on('guildBanRemove', async ban => {
    try {
      if (!ban.guild) return;
      enterGuild(ban.guild.id);
      resetJoin(ban.user.id);
      console.log(`[Kkang] 차단해제 감지 → ${ban.user.tag} 누적 입장 초기화`);
    } catch (e) { console.error('[Kkang] banRemove:', e.message); }
  });

  console.log('[Kkang] 깡계 컷 감시 등록 완료');
}

module.exports = { register, shouldCut, enabled, days, banAt, todayCount, announceChannelId, logChannelId };
