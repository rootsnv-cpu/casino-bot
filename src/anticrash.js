// src/anticrash.js — 채팅 렉/크래시(렉코드) 자동방어 필터
// 감지 시: 메시지 삭제 + 28일 타임아웃 + 채널 공개 임베드 + 관리자 DM(무해화 원문)
// 전 길드(멀티테넌트) 공통 적용. messageCreate 최상단에서 guard(msg) 호출.

const { EmbedBuilder } = require('discord.js');

const OWNER_ID = '1476855845454217399';
const TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000; // 28일 = 디스코드 타임아웃 상한(2,419,200,000ms)

// ── 테스트 설정 (테스트 시 대상 유저ID 넣으면 화이트리스트 무시하고 강제검사, 타임아웃 30초) ──
const FORCE_CHECK = [];             // 비어있음 = 정상 운영(화이트리스트 적용, 28일 타임아웃). 테스트 시 유저ID 추가
const FORCE_CHECK_CHANNEL = '';     // 강제검사 한정 채널(테스트 시 채널ID 지정)
const TEST_TIMEOUT_MS = 30 * 1000;                 // 강제검사 대상 전용 짧은 타임아웃

// ── 임계값 (한국어 서버 기준: 한글 완성형은 결합문자 미사용 → Zalgo 오탐 거의 0) ──
const TH = {
  combiningTotal: 220,  // 결합문자(\p{M}) 총합 (흩뿌리기 대량삽입만 방어 — 정상 채팅 도달 불가)
  combiningRun:   12,   // 결합문자 연속 개수 (Zalgo 핵심지표 — 스택형만 잡음)
  // combiningRatio(밀도) 지표 제거: 흩뿌린 꾸밈글(폰트앱 ㅋㅋ)과 쌓인 Zalgo를 구분 못 해 오탐 근원이었음.
  // 판정은 연속(run)=스택형, 총합(total)=대량삽입 두 축으로만. 밀도는 어차피 이 둘로 커버됨.
  bracket:        40,   // [ + ] 총합 (중첩 대괄호 폭탄)
  maskedLink:     12,   // ]( 시퀀스 (마스크드 링크 폭탄)
  headerLines:    8,    // 헤더 라인(#, ##, ###) 수
  mdSymbolRatio:  0.35, // 마크다운 기호 밀도 (길이 200자 이상일 때)
  emoji:          60,   // 이모지(유니코드 + 커스텀) 수 (도배 허용 — 진짜 렉코드는 수백~수천)
  charRun:        150,  // 동일문자 연속 반복 (보수적: ㅋㅋ 도배 오탐 방지)
  mentions:       15,   // 유저 + 롤 멘션 수
  zeroWidth:      25,   // 제로폭 문자 수
  controlDir:     3,    // 방향제어문자(RTL override 등) 수
  renderCost:     5000, // 렌더 비용(마크다운 파싱 작업량 추정) — 정상 최대 185, 구조폭탄 수천~수억
  renderDepth:    8,    // 마크다운 중첩 깊이 — 정상 채팅은 0~1, 깊은 중첩 렉코드는 수십~수천
};

// 정규식 (전역/유니코드). 제어문자는 안전하게 유니코드 이스케이프로 명시.
const RE_COMBINING = /\p{M}/gu;
const RE_MASKED    = /\]\(/g;
const RE_HEADER    = /^ {0,3}#{1,3}\s/gm;
const RE_MDSYM     = /[\[\]()*_~|>#`]/g;
const RE_UNIEMOJI  = /\p{Extended_Pictographic}/gu;
const RE_CUSTOMEMO = /<a?:\w{2,}:\d+>/g;
const RE_CTRLDIR   = /[‪-‮⁦-⁩]/g; // LRE..RLO, LRI..PDI (방향제어)
const RE_ZEROWIDTH = /[​-‍﻿⁠]/g;  // ZWSP, ZWNJ, ZWJ, BOM, WJ

// 렌더 비용 추정기: 디스코드 마크다운 파서가 이 메시지를 처리할 때 드는 작업량을 근사.
// 패턴을 몰라도 "렌더를 터뜨리는 구조"면 비용이 폭증 → 감지. 봇 자신이 렉코드에 당하지 않도록
// 파싱 대상 길이(N_CAP)와 작업량(STEP_CAP)에 상한을 둬서 절대 멈추지 않게 함.
function estimateRenderCost(content) {
  const N_CAP = 8000;        // 파싱 대상 문자 상한(그 이상은 이미 위험 취급)
  const STEP_CAP = 500000;   // 작업량 상한: 도달 시 즉시 '폭발' 판정하고 중단(봇 보호)
  const n = Math.min(content.length, N_CAP);
  let steps = 0;
  let depth = 0, maxDepth = 0;
  let linkAttempts = 0;
  let openStack = 0; // 아직 안 닫힌 '[' 개수
  for (let i = 0; i < n; i++) {
    steps++;
    if (steps > STEP_CAP) return { cost: Infinity, maxDepth, linkAttempts, unclosed: openStack, exploded: true, truncated: true };
    const c = content[i];
    if (c === '[') { openStack++; depth++; if (depth > maxDepth) maxDepth = depth; }
    else if (c === ']') {
      if (openStack > 0) { openStack--; depth--; }
      if (content[i + 1] === '(') { linkAttempts++; steps += depth * 12; } // 중첩 링크 파싱 = 백트래킹 근사(깊이 비례)
    }
    else if (c === '*' || c === '_' || c === '~' || c === '|' || c === '`' || c === '>' || c === '#') {
      steps += 2; // 마크다운 토큰 렌더 비용
    }
  }
  steps += openStack * openStack; // 안 닫힌 깊은 중첩 = 제곱 비용(파서 백트래킹 근사)
  const cost = steps + maxDepth * maxDepth * 40 + linkAttempts * 80;
  return { cost, maxDepth, linkAttempts, unclosed: openStack, exploded: false, truncated: content.length > N_CAP };
}

// 문자열 분석 (순수 함수, 콘텐츠만 검사)
function analyze(content) {
  const reasons = [];
  const chars = Array.from(content); // 코드포인트 단위
  const len = chars.length;
  if (!len) return { danger: false, reasons, stats: {} };

  // 1) 결합문자 (Zalgo)
  const combining = (content.match(RE_COMBINING) || []).length;
  let combRun = 0, combMax = 0;
  for (const ch of chars) {
    if (/\p{M}/u.test(ch)) { combRun++; if (combRun > combMax) combMax = combRun; }
    else combRun = 0;
  }
  if (combining >= TH.combiningTotal) reasons.push(`결합문자 ${combining}개`);
  if (combMax >= TH.combiningRun) reasons.push(`결합문자 연속 ${combMax}개`);
  // 밀도(ratio) 판정 제거 — 흩뿌린 꾸밈글 오탐 방지. 총합/연속으로만 판정.

  // 2) 마크다운 파서 폭탄
  let openB = 0, closeB = 0;
  for (const ch of content) { if (ch === '[') openB++; else if (ch === ']') closeB++; }
  const bracket = openB + closeB;
  const masked = (content.match(RE_MASKED) || []).length;
  const headerLines = (content.match(RE_HEADER) || []).length;
  const mdSym = (content.match(RE_MDSYM) || []).length;
  if (bracket >= TH.bracket) reasons.push(`대괄호 ${bracket}개`);
  if (masked >= TH.maskedLink) reasons.push(`마스크드링크 ${masked}개`);
  if (headerLines >= TH.headerLines) reasons.push(`헤더 ${headerLines}줄`);
  if (len >= 200 && mdSym / len >= TH.mdSymbolRatio) reasons.push(`마크다운기호밀도 ${Math.floor(mdSym / len * 100)}%`);

  // 3) 이모지 도배
  const emoji = (content.match(RE_UNIEMOJI) || []).length + (content.match(RE_CUSTOMEMO) || []).length;
  if (emoji >= TH.emoji) reasons.push(`이모지 ${emoji}개`);

  // 4) 동일문자 연속 반복
  let cRun = 1, cMax = 1, prev = null;
  for (const ch of chars) {
    if (ch === prev) { cRun++; if (cRun > cMax) cMax = cRun; }
    else { cRun = 1; prev = ch; }
  }
  if (cMax >= TH.charRun) reasons.push(`동일문자 ${cMax}연속`);

  // 5) 방향제어/제어문자
  const ctrlDir = (content.match(RE_CTRLDIR) || []).length;
  if (ctrlDir >= TH.controlDir) reasons.push(`방향제어문자 ${ctrlDir}개`);

  // 7) 제로폭 문자
  const zeroW = (content.match(RE_ZEROWIDTH) || []).length;
  if (zeroW >= TH.zeroWidth) reasons.push(`제로폭문자 ${zeroW}개`);

  // 8) 렌더 비용 (구조형 렉코드 일반 감지 — 특정 패턴 몰라도 파싱 작업량/중첩깊이 폭증하면 감지)
  const rc = estimateRenderCost(content);
  if (rc.exploded) reasons.push('렌더비용 폭발(파싱상한 도달)');
  else {
    if (rc.cost >= TH.renderCost) reasons.push(`렌더비용 ${rc.cost}`);
    if (rc.maxDepth >= TH.renderDepth) reasons.push(`중첩깊이 ${rc.maxDepth}`);
  }

  return {
    danger: reasons.length > 0,
    reasons,
    stats: { len, combining, combMax, bracket, masked, headerLines, emoji, cMax, ctrlDir, zeroW, renderCost: rc.cost, depth: rc.maxDepth },
  };
}

// 관리자 DM/미리보기용 무해화: 결합문자·제로폭·방향제어·백틱 제거 후 공백정리
function sanitize(s) {
  return String(s)
    .replace(RE_COMBINING, '')
    .replace(RE_ZEROWIDTH, '')
    .replace(RE_CTRLDIR, '')
    .replace(/`/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// messageCreate 훅. 위험하면 처벌 발동 후 true 반환(호출측에서 이후 처리 중단).
function guard(msg) {
  try {
    if (!msg || !msg.guild || !msg.author || msg.author.bot) return false;

    const member = msg.member;
    const forced = FORCE_CHECK.includes(msg.author.id) && msg.channel.id === FORCE_CHECK_CHANNEL; // 테스트: 지정 채널에서만 강제검사
    if (!forced) {
      if ((msg.author.id === OWNER_ID || msg.author.id === '1513191828629884981')) return false; // 오너 화이트리스트
      if (member && (member.permissions.has('Administrator') || member.permissions.has('ModerateMembers'))) {
        return false; // 관리자/모드 화이트리스트
      }
    }

    const content = msg.content || '';
    const res = analyze(content);

    // 6) 멘션 폭탄 (msg 객체 필요)
    const mentionCount = (msg.mentions?.users?.size || 0) + (msg.mentions?.roles?.size || 0);
    if (mentionCount >= TH.mentions) { res.reasons.push(`멘션 ${mentionCount}개`); res.danger = true; }

    if (!res.danger) return false;

    const reasonText = res.reasons.join(', ');

    // ── 처벌 (비동기, fire-and-forget) ──
    (async () => {
      // 1) 삭제
      const deleted = await msg.delete().then(() => true).catch(() => false);

      // 2) 타임아웃 (테스트 대상은 30초, 실전은 28일)
      const isTest = forced;
      const toMs = isTest ? TEST_TIMEOUT_MS : TIMEOUT_MS;
      const toLabel = isTest ? '30초(테스트)' : '28일';
      let timedOut = false;
      if (member && member.moderatable) {
        timedOut = await member.timeout(toMs, `렉코드: ${reasonText}`.slice(0, 500))
          .then(() => true).catch(() => false);
      }

      // 3) 채널 공개 임베드
      const pub = new EmbedBuilder()
        .setColor(0xED4245)
        .setDescription(
          `# ^^1발련아 나가\n\n` +
          `<@${msg.author.id}> **렉코드** → 삭제 + **${toLabel} 타임아웃**\n\n` +
          `⚠️ 오탐이면 관리자 <@${OWNER_ID}> ㄱ`
        )
        .setFooter({ text: '채팅 테러 자동방어' })
        .setTimestamp();
      await msg.channel.send({ embeds: [pub] }).catch(() => {});

      // 4) 관리자 DM (오탐 확인용, 무해화 원문 + 수치)
      const preview = sanitize(content).slice(0, 180) || '(빈 내용 / 전부 특수문자)';
      const s = res.stats;
      const dm = new EmbedBuilder()
        .setColor(0xFEE75C)
        .setTitle('🚨 렉코드 자동차단 — 오탐 확인')
        .setDescription([
          `**서버:** ${msg.guild.name} (\`${msg.guild.id}\`)`,
          `**채널:** <#${msg.channel.id}>`,
          `**유저:** ${msg.author.tag} (\`${msg.author.id}\`)`,
          `**감지사유:** ${reasonText}`,
          `**처리:** 삭제 ${deleted ? '✅' : '❌'} / 28일격리 ${timedOut ? '✅' : '❌'}`,
          `**수치:** 길이 ${s.len} · 결합 ${s.combining} · 대괄호 ${s.bracket} · 링크 ${s.masked} · 헤더 ${s.headerLines} · 이모지 ${s.emoji} · 반복 ${s.cMax} · 방향 ${s.ctrlDir} · 제로폭 ${s.zeroW} · 렌더 ${s.renderCost} · 깊이 ${s.depth}`,
          `**미리보기(무해화):**`,
          '```',
          preview,
          '```',
          `_오탐이면 위 유저 타임아웃 해제해줘._`,
        ].join('\n'))
        .setTimestamp();
      const owner = await msg.client.users.fetch(OWNER_ID).catch(() => null);
      if (owner) await owner.send({ embeds: [dm] }).catch(() => {});

      console.log(`[ANTICRASH] blocked ${msg.author.tag}(${msg.author.id}) @${msg.guild.id} — ${reasonText}`);
    })();

    return true;
  } catch (e) {
    console.error('[ANTICRASH] guard error:', e);
    return false; // 방어 로직 오류가 정상 채팅을 막지 않도록
  }
}

module.exports = { guard, analyze, sanitize, estimateRenderCost, TH };
