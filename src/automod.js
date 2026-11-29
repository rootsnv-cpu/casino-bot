'use strict';

// 자동검열(안티스팸): 초대링크 / 도배 / 전체멘션 / 욕설 / 피싱
// 관리자·소유주·공동소유주·화이트리스트는 제외. 걸리면 삭제+타임아웃+로그.

const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const security = require('./security');

const buf = new Map(); // guildId:userId -> [{c,t}]  (도배 판정용, 5초 윈도)

const INVITE_RE = /(?:discord(?:app)?\.com\/invite|discord\.gg|discord\.me|dsc\.gg)\/([a-z0-9-]+)/ig;
const PHISH_RES = [
  /free\s*nitro|무료\s*니트로|니트로\s*(공짜|무료|지급)|nitro\s*gift/i,
  /steamcommunity\.[^\s]*(trade|gift)|스팀\s*(선물|기프트)/i,
  /(disc[o0]rd|dlscord|discrod|dis-cord|discord-nitro)[a-z0-9.-]*\.(com|gg|xyz|ru|info|net|org)/i,
  /qr[- ]?코드[^\n]*로그인|로그인[^\n]*qr/i,
];
// 한국어 욕설 대표 사전 (config 확장 가능; 변형/초성 일부 포함)
const BADWORDS = ['시발', '씨발', 'ㅅㅂ', '병신', 'ㅂㅅ', 'ㅄ', '지랄', 'ㅈㄹ', '개새끼', '새끼', 'ㄱㅅㄲ', '좆', '좇', '씨팔', '니애미', '느금', '엠창', '창녀', '보지', '자지', '썅', '썅년', '꺼져', '닥쳐', '죽어', 'fuck', 'shit'];

function norm(s) { return (s || '').toLowerCase().replace(/[\s​.,_\-*~`'"!^]/g, '').replace(/(.)\1{2,}/g, '$1$1'); }

async function punish(msg, member, label, detail) {
  try {
    await msg.delete().catch(() => {});
    const ms = security.automodTimeoutMs();
    await member.timeout(ms, `자동검열: ${label}`).catch(() => {});
    const embed = new EmbedBuilder().setColor(0xef4444).setTitle('🛡️ 자동검열 적발')
      .setDescription(`<@${member.id}> — **${label}**\n· 채널 <#${msg.channelId}>\n· 타임아웃 ${Math.round(ms / 60000)}분${detail ? `\n· ${detail}` : ''}`)
      .setTimestamp();
    await security.sendLog(msg.guild, { embeds: [embed], allowedMentions: { parse: [] } });
  } catch (e) { console.error('[Automod] punish:', e.message); }
}

async function scan(msg) {
  const member = msg.member || await msg.guild.members.fetch(msg.author.id).catch(() => null);
  if (security.isAutomodExempt(member, msg.channel)) return false;
  const content = msg.content || '';

  // 1) 타 서버 초대링크
  if (security.automodOn('invite')) {
    const codes = [...content.matchAll(INVITE_RE)].map(m => m[1].toLowerCase());
    if (codes.length) {
      let ownSet = new Set();
      try { const inv = await msg.guild.invites.fetch(); ownSet = new Set(inv.map(i => i.code.toLowerCase())); } catch (_) {}
      if (msg.guild.vanityURLCode) ownSet.add(msg.guild.vanityURLCode.toLowerCase());
      if (codes.some(c => !ownSet.has(c))) { await punish(msg, member, '타 서버 초대링크'); return true; }
    }
  }

  // 2) 전체멘션 시도 / 대량 멘션
  if (security.automodOn('mention')) {
    const tries = /@everyone|@here/.test(content) && !member.permissions.has(PermissionFlagsBits.MentionEveryone);
    const cnt = (msg.mentions?.users?.size || 0) + (msg.mentions?.roles?.size || 0);
    if (tries || cnt >= 10) { await punish(msg, member, tries ? '전체멘션 시도' : '대량 멘션'); return true; }
  }

  // 3) 피싱/해킹 메시지
  if (security.automodOn('phishing') && PHISH_RES.some(r => r.test(content))) { await punish(msg, member, '피싱/사기 메시지'); return true; }

  // 4) 욕설
  if (security.automodOn('profanity')) {
    const n = norm(content);
    if (BADWORDS.some(w => n.includes(norm(w)))) { await punish(msg, member, '욕설'); return true; }
  }

  // 5) 도배/단타 (5초 윈도: 5개 이상 / 동일 3회 / 초장문 반복)
  if (security.automodOn('spam')) {
    const key = msg.guild.id + ':' + msg.author.id;
    const now = Date.now();
    const arr = (buf.get(key) || []).filter(e => now - e.t < 5000);
    const nc = norm(content);
    arr.push({ c: nc, t: now });
    buf.set(key, arr);
    const same = arr.filter(e => e.c === nc && nc.length > 0).length;
    const longRun = /(.)\1{200,}/.test(content) || content.length >= 1500;
    if (arr.length >= 5 || same >= 3 || longRun) { buf.set(key, []); await punish(msg, member, '도배/스팸'); return true; }
  }
  return false;
}

module.exports = { scan };
