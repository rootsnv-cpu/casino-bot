'use strict';

// ─────────────────────────────────────────────────────────────
//  도전과제(미션/업적) 시스템 — 집계 엔진
//   · 일일: 요일별 테마(월슬롯/화하이로우/수채팅/목카드/금홀짝/토베팅/일종합) + 4주 난이도 변주
//   · 주간: 5주 로테이션(매주 다른 세트)
//   · 업적: 34개 고정(게임별 계단식 시리즈, 1회성 영구)
//   · 진행도는 실시간 lazy 집계(기존 game_stats/transactions 재활용)
//   · 저장은 challenge_claims 1개 테이블 — 중복 수령 방지용
//   · 보상은 운영기금에서 차감 지급 → 총 통화량 중립(인플레 0)
// ─────────────────────────────────────────────────────────────

const { db, queries } = require('./database');
const { BANK_BOT_ID } = require('./bank');
const OWNER_ID = '1476855845454217399'; // 운영기금(봇) 칭호는 이 오너 칭호를 미러링

const KST = 9 * 3600; // KST = UTC+9
const BET_TYPES = ['slot_bet', 'prag_bet', 'highlow_bet', 'oddeven_bet', 'horse_bet'];
const BET_IN = BET_TYPES.map(t => `'${t}'`).join(',');

// ─── 일일 미션 팩토리 ───
function fmtP(n) { return n >= 10000 ? (Number.isInteger(n / 10000) ? (n / 10000) : (n / 10000).toFixed(1)) + '만P' : n.toLocaleString() + 'P'; }
const ATTEND = { key: 'd_attend', metric: 'attend', target: 1, reward: 50, title: '출석 체크', desc: '오늘 출석하기' };
const chat = n => ({ key: 'd_chat', metric: 'chat',      target: n, reward: 100, title: `채팅 ${n}회`,     desc: `오늘 채팅 ${n}번` });
const game = n => ({ key: 'd_game', metric: 'game_play', target: n, reward: 100, title: `게임 ${n}판`,     desc: `오늘 아무 게임 ${n}판 플레이` });
const bet  = n => ({ key: 'd_bet',  metric: 'bet_total', target: n, reward: 100, title: `베팅 ${fmtP(n)}`, desc: `오늘 누적 베팅 ${n.toLocaleString()}P` });
const slot = n => ({ key: 'd_slot', metric: 'slot',      target: n, reward: 100, title: `슬롯 ${n}판`,     desc: `오늘 슬롯 ${n}판 플레이` });
const hilo = n => ({ key: 'd_hilo', metric: 'highlow',   target: n, reward: 100, title: `하이로우 ${n}판`, desc: `오늘 하이로우 ${n}판 플레이` });
const oe   = n => ({ key: 'd_oe',   metric: 'oddeven',   target: n, reward: 100, title: `홀짝 ${n}판`,     desc: `오늘 홀짝 ${n}판 플레이` });
const bj   = n => ({ key: 'd_bj',   metric: 'blackjack', target: n, reward: 100, title: `블랙잭 ${n}판`,   desc: `오늘 블랙잭 ${n}판 플레이` });
const holdem = n => ({ key: 'd_holdem', metric: 'casino_holdem', target: n, reward: 100, title: `카지노홀덤 ${n}판`, desc: `오늘 카지노 홀덤 ${n}판 플레이` });

// ─── 요일별 테마 (0=일 ~ 6=토) + 주차(wk 0~3) 난이도 변주 ───
const THEMES = ['🎯 종합 데이', '🎰 슬롯 데이', '🪜 하이로우 데이', '💬 채팅 데이', '🃏 카드 데이', '🎲 홀짝 데이', '💰 베팅 데이'];
const THEME_BUILDERS = [
  wk => [ATTEND, game(10 + wk * 2), hilo(8 + wk * 2),  chat(30 + wk * 5)],        // 일 종합
  wk => [ATTEND, slot(8 + wk * 2),  chat(30 + wk * 5),  bet(20000 + wk * 5000)],  // 월 슬롯
  wk => [ATTEND, hilo(10 + wk * 2), game(10 + wk * 2),  chat(25 + wk * 5)],       // 화 하이로우
  wk => [ATTEND, chat(35 + wk * 5), game(8 + wk * 2),   bet(15000 + wk * 5000)],  // 수 채팅
  wk => [ATTEND, bj(5 + wk),        holdem(4 + wk),     chat(30 + wk * 5)],       // 목 카드(블랙잭+홀덤)
  wk => [ATTEND, oe(10 + wk * 2),   game(10 + wk * 2),  chat(30 + wk * 5)],       // 금 홀짝
  wk => [ATTEND, bet(25000 + wk * 10000), game(12 + wk * 3), slot(10 + wk * 2)],  // 토 베팅
];

// ─── 주간 미션 팩토리 + 5주 로테이션 ───
const wchat = n => ({ key: 'w_chat', metric: 'chat',      target: n, reward: 3000, title: `주간 채팅 ${n}회`,     desc: `이번 주 채팅 ${n}번` });
const wgame = n => ({ key: 'w_game', metric: 'game_play', target: n, reward: 3000, title: `주간 게임 ${n}판`,     desc: `이번 주 게임 ${n}판 플레이` });
const wturn = n => ({ key: 'w_turn', metric: 'bet_total', target: n, reward: 5000, title: `주간 턴오버 ${fmtP(n)}`, desc: `이번 주 누적 베팅 ${n.toLocaleString()}P` });
const wjack = n => ({ key: 'w_jack', metric: 'jackpot',   target: n, reward: 2000, title: `주간 잭팟 ${n}회`,     desc: `이번 주 채팅 잭팟 ${n}회 당첨` });
const wslot = n => ({ key: 'w_slot', metric: 'slot',      target: n, reward: 3000, title: `주간 슬롯 ${n}판`,     desc: `이번 주 슬롯 ${n}판 플레이` });
const whilo = n => ({ key: 'w_hilo', metric: 'highlow',   target: n, reward: 3000, title: `주간 하이로우 ${n}판`, desc: `이번 주 하이로우 ${n}판 플레이` });
const woe   = n => ({ key: 'w_oe',   metric: 'oddeven',   target: n, reward: 3000, title: `주간 홀짝 ${n}판`,     desc: `이번 주 홀짝 ${n}판 플레이` });
const wbj   = n => ({ key: 'w_bj',   metric: 'blackjack', target: n, reward: 3000, title: `주간 블랙잭 ${n}판`,   desc: `이번 주 블랙잭 ${n}판 플레이` });
const wholdem = n => ({ key: 'w_holdem', metric: 'casino_holdem', target: n, reward: 3000, title: `주간 카지노홀덤 ${n}판`, desc: `이번 주 카지노 홀덤 ${n}판 플레이` });
const WEEKLY_SCHEDULE = [
  [wturn(500000),  wjack(5), wgame(180)],  // 주기 0
  [wslot(100),     wchat(300), wturn(700000)], // 1
  [whilo(150),     wjack(7), wgame(250)],  // 2
  [wbj(50),        wturn(1000000), wchat(400)], // 3
  [woe(120),       wgame(300), wjack(6)],  // 4
  [wholdem(40),    wturn(800000), wjack(6)], // 5 (카지노 홀덤)
];

// ─── 누적 업적: 이름 있는 마일스톤 34개 (계단식 시리즈, 1회성 영구) ───
const ACHIEVE_NAMED = [
  // 베팅(하이롤러)
  { key: 'a_bet1m',  metric: 'bet_total', target: 1000000,  reward: 1500, title: '하이롤러 I',   desc: '누적 베팅 1,000,000P' },
  { key: 'a_bet3m',  metric: 'bet_total', target: 3000000,  reward: 2500, title: '하이롤러 II',  desc: '누적 베팅 3,000,000P' },
  { key: 'a_bet5m',  metric: 'bet_total', target: 5000000,  reward: 3500, title: '하이롤러 III', desc: '누적 베팅 5,000,000P' },
  { key: 'a_bet10m', metric: 'bet_total', target: 10000000, reward: 5000, title: '하이롤러 IV',  desc: '누적 베팅 10,000,000P' },
  { key: 'a_bet30m', metric: 'bet_total', target: 30000000, reward: 8000, title: '큰손',         desc: '누적 베팅 30,000,000P' },
  // 게임 판수(베테랑)
  { key: 'a_game100', metric: 'game_play', target: 100,   reward: 500,  title: '초보 겜블러',   desc: '게임 누적 100판' },
  { key: 'a_game500', metric: 'game_play', target: 500,   reward: 1500, title: '숙련 겜블러',   desc: '게임 누적 500판' },
  { key: 'a_game1k',  metric: 'game_play', target: 1000,  reward: 2500, title: '베테랑 겜블러', desc: '게임 누적 1,000판' },
  { key: 'a_game3k',  metric: 'game_play', target: 3000,  reward: 4000, title: '게임 중독자',   desc: '게임 누적 3,000판' },
  { key: 'a_game10k', metric: 'game_play', target: 10000, reward: 8000, title: '게임의 신',     desc: '게임 누적 10,000판' },
  // 잭팟(헌터)
  { key: 'a_jack10',  metric: 'jackpot', target: 10,  reward: 700,  title: '잭팟 입문', desc: '채팅 잭팟 누적 10회' },
  { key: 'a_jack50',  metric: 'jackpot', target: 50,  reward: 1500, title: '잭팟 헌터', desc: '채팅 잭팟 누적 50회' },
  { key: 'a_jack100', metric: 'jackpot', target: 100, reward: 2500, title: '잭팟 마스터', desc: '채팅 잭팟 누적 100회' },
  { key: 'a_jack300', metric: 'jackpot', target: 300, reward: 5000, title: '잭팟 전설', desc: '채팅 잭팟 누적 300회' },
  { key: 'a_jack500', metric: 'jackpot', target: 500, reward: 8000, title: '잭팟 킹',   desc: '채팅 잭팟 누적 500회' },
  // 채팅
  { key: 'a_chat1k',  metric: 'chat', target: 1000,  reward: 1000, title: '수다쟁이',     desc: '채팅 누적 1,000회' },
  { key: 'a_chat5k',  metric: 'chat', target: 5000,  reward: 2000, title: '채팅 마니아',   desc: '채팅 누적 5,000회' },
  { key: 'a_chat10k', metric: 'chat', target: 10000, reward: 3500, title: '채팅 중독',     desc: '채팅 누적 10,000회' },
  { key: 'a_chat30k', metric: 'chat', target: 30000, reward: 6000, title: '채팅의 화신',   desc: '채팅 누적 30,000회' },
  // 출석
  { key: 'a_att7',   metric: 'attend', target: 7,   reward: 500,   title: '한 주 개근',  desc: '누적 출석 7일' },
  { key: 'a_att30',  metric: 'attend', target: 30,  reward: 1500,  title: '한 달 개근',  desc: '누적 출석 30일' },
  { key: 'a_att100', metric: 'attend', target: 100, reward: 3500,  title: '백일 개근',   desc: '누적 출석 100일' },
  { key: 'a_att365', metric: 'attend', target: 365, reward: 10000, title: '일 년 개근',  desc: '누적 출석 365일' },
  // 슬롯
  { key: 'a_slot100', metric: 'slot', target: 100,  reward: 1000, title: '슬롯 애호가', desc: '슬롯 누적 100판' },
  { key: 'a_slot500', metric: 'slot', target: 500,  reward: 2000, title: '슬롯 마니아', desc: '슬롯 누적 500판' },
  { key: 'a_slot1k',  metric: 'slot', target: 1000, reward: 3500, title: '릴 마스터',   desc: '슬롯 누적 1,000판' },
  // 하이로우
  { key: 'a_hilo100', metric: 'highlow', target: 100,  reward: 1000, title: '사다리 타기',   desc: '하이로우 누적 100판' },
  { key: 'a_hilo500', metric: 'highlow', target: 500,  reward: 2000, title: '사다리 장인',   desc: '하이로우 누적 500판' },
  { key: 'a_hilo1k',  metric: 'highlow', target: 1000, reward: 3500, title: '하이로우 마스터', desc: '하이로우 누적 1,000판' },
  // 홀짝
  { key: 'a_oe100', metric: 'oddeven', target: 100, reward: 1000, title: '홀짝 입문', desc: '홀짝 누적 100판' },
  { key: 'a_oe500', metric: 'oddeven', target: 500, reward: 2000, title: '홀짝 장인', desc: '홀짝 누적 500판' },
  // 블랙잭
  { key: 'a_bj50',  metric: 'blackjack', target: 50,  reward: 1000, title: '블랙잭 딜러',   desc: '블랙잭 누적 50판' },
  { key: 'a_bj200', metric: 'blackjack', target: 200, reward: 2000, title: '블랙잭 마스터', desc: '블랙잭 누적 200판' },
  { key: 'a_bj500', metric: 'blackjack', target: 500, reward: 3500, title: '21의 지배자',   desc: '블랙잭 누적 500판' },
  // 카지노 홀덤
  { key: 'a_holdem50',  metric: 'casino_holdem', target: 50,  reward: 1000, title: '홀덤 딜러',   desc: '카지노 홀덤 누적 50판' },
  { key: 'a_holdem200', metric: 'casino_holdem', target: 200, reward: 2000, title: '홀덤 마스터', desc: '카지노 홀덤 누적 200판' },
  { key: 'a_holdem500', metric: 'casino_holdem', target: 500, reward: 3500, title: '포커페이스',   desc: '카지노 홀덤 누적 500판' },
];

// ─── 등급(tier) 체계 ───
const TIERS = [
  { name: '일반', color: '#cbd5e1', glow: 4 },
  { name: '고급', color: '#22c55e', glow: 6 },
  { name: '희귀', color: '#22d3ee', glow: 8 },
  { name: '영웅', color: '#a855f7', glow: 10 },
  { name: '전설', color: '#fbbf24', glow: 12 },
];
function rewardTierIdx(reward) { // 이름 마일스톤용 (reward 기준)
  if (reward >= 8000) return 4;
  if (reward >= 5000) return 3;
  if (reward >= 3500) return 2;
  if (reward >= 2000) return 1;
  return 0;
}

// ─── 레벨식 대량 칭호 (마일스톤을 잘게 쪼갠 Lv 시리즈) ───
//   등급은 레벨 구간(5등분)으로 → 색 다양성 유지. 보상은 인플레 방지 위해 소액(일반30~전설190).
function genLevels(prefix, metric, unit, count, base) {
  const arr = [];
  for (let i = 1; i <= count; i++) {
    const target = unit * i;
    const ratio = i / count;
    const tierIdx = ratio > 0.8 ? 4 : ratio > 0.6 ? 3 : ratio > 0.4 ? 2 : ratio > 0.2 ? 1 : 0;
    const reward = 30 + tierIdx * 40; // 일반30 ~ 전설190 (소액)
    arr.push({ key: `a_${prefix}_${i}`, metric, target, reward, tierIdx, title: `${base} Lv.${i}`, desc: `${base} 누적 ${target.toLocaleString()}` });
  }
  return arr;
}
const ACHIEVE_LEVELS = [
  ...genLevels('bigspender', 'bet_total', 2000000, 129, '빅스펜더'),   // 베팅
  ...genLevels('player',     'game_play', 80,      129, '플레이어'),   // 게임 판수
  ...genLevels('talker',     'chat',      300,     129, '토커'),       // 채팅
  ...genLevels('lucky',      'jackpot',   4,       129, '럭키가이'),   // 잭팟
  ...genLevels('attender',   'attend',    2,       128, '개근왕'),     // 출석
  ...genLevels('spinner',    'slot',      40,      128, '스피너'),     // 슬롯
  ...genLevels('climber',    'highlow',   40,      128, '클라이머'),   // 하이로우
  ...genLevels('flipper',    'oddeven',   40,      128, '홀짝러'),     // 홀짝
  ...genLevels('carder',     'blackjack', 40,      128, '카드마스터'), // 블랙잭
  ...genLevels('holder',     'casino_holdem', 40,  128, '홀덤러'),     // 카지노 홀덤
];
// ─── 경제 육성 업적 (무기/유물/던전/강화/육성레벨) — 칭호로 자동 연동 ───
const ACHIEVE_ECO = [
  { key: 'e_wpn20',  metric: 'weapon_level', target: 20,  reward: 1500,  title: '대장장이',          desc: '무기 Lv.20 달성' },
  { key: 'e_wpn30',  metric: 'weapon_level', target: 30,  reward: 3500,  title: '명장',              desc: '무기 Lv.30 달성' },
  { key: 'e_wpn40',  metric: 'weapon_level', target: 40,  reward: 6000,  title: '무기 장인',         desc: '무기 Lv.40 달성' },
  { key: 'e_wpn44',  metric: 'weapon_level', target: 44,  reward: 8000,  title: '전설의 대장장이',   desc: '무기 Lv.44 달성' },
  { key: 'e_wpn50',  metric: 'weapon_level', target: 50,  reward: 10000, title: '최종병기의 주인',   desc: '무기 Lv.50 달성' },
  { key: 'e_relic10',  metric: 'eco_relic', target: 10,  reward: 700,  title: '유물 수집가 I',  desc: '유물 10개 발굴' },
  { key: 'e_relic50',  metric: 'eco_relic', target: 50,  reward: 2000, title: '유물 수집가 II', desc: '유물 50개 발굴' },
  { key: 'e_relic200', metric: 'eco_relic', target: 200, reward: 5000, title: '고고학자',       desc: '유물 200개 발굴' },
  { key: 'e_dun10',  metric: 'eco_dungeon', target: 10,  reward: 700,  title: '던전 탐험가',  desc: '던전 토벌 10회' },
  { key: 'e_dun50',  metric: 'eco_dungeon', target: 50,  reward: 2000, title: '던전 정복자',  desc: '던전 토벌 50회' },
  { key: 'e_dun200', metric: 'eco_dungeon', target: 200, reward: 5000, title: '성의 주인',    desc: '던전 토벌 200회' },
  { key: 'e_enh100', metric: 'eco_enhance', target: 100,  reward: 1000, title: '강화 입문',  desc: '강화 100회 시도' },
  { key: 'e_enh500', metric: 'eco_enhance', target: 500,  reward: 2500, title: '강화 중독',  desc: '강화 500회 시도' },
  { key: 'e_enh2k',  metric: 'eco_enhance', target: 2000, reward: 5000, title: '강화의 신',  desc: '강화 2,000회 시도' },
  { key: 'e_mac10',  metric: 'macaron_level', target: 10, reward: 2000, title: '파티시에', desc: '마카롱 Lv.10 달성' },
  { key: 'e_alba10', metric: 'alba_level',    target: 10, reward: 2000, title: '알바왕',   desc: '알바 Lv.10 달성' },
  { key: 'e_dig10',  metric: 'dig_level',     target: 10, reward: 2000, title: '땅굴왕',   desc: '땅파기 Lv.10 달성' },
];

// 전체 업적 = 이름 마일스톤 + 경제 육성 + 레벨 시리즈
const ACHIEVE = [
  ...ACHIEVE_NAMED.map(m => ({ ...m, tierIdx: rewardTierIdx(m.reward) })),
  ...ACHIEVE_ECO.map(m => ({ ...m, tierIdx: rewardTierIdx(m.reward) })),
  ...ACHIEVE_LEVELS,
];

// 고정 카테고리(achieve)만 key 인덱스 — daily/weekly는 날짜별 동적 조회
const BY_KEY = {};
for (const m of ACHIEVE) BY_KEY[m.key] = { ...m, category: 'achieve' };

// ─── 테이블 보장 (현재 길드 db) ───
function ensureTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS challenge_claims (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id    TEXT    NOT NULL,
    challenge_key TEXT    NOT NULL,
    period        TEXT    NOT NULL,
    reward        INTEGER NOT NULL,
    claimed_at    INTEGER DEFAULT (unixepoch()),
    UNIQUE(discord_id, challenge_key, period)
  );`);
}

// ─── 기간 계산 (KST 기준) ───
function epochDayKST(now)  { return Math.floor((now + KST) / 86400); }
function dayStartUtc(now)  { return epochDayKST(now) * 86400 - KST; }
function weekStartUtc(now) { const d = epochDayKST(now); const off = ((d - 4) % 7 + 7) % 7; return (d - off) * 86400 - KST; }
function ymd(utc)          { return new Date((utc + KST) * 1000).toISOString().slice(0, 10); }

// 경제초기화 기준시각 — 이 시각 이후 활동만 도전과제로 집계 (길드별 bot_settings).
// transactions를 안 지워도 누적 업적이 0부터 시작하게 하는 핵심.
function challengeResetAt() {
  try { const r = queries.getSetting.get('challenge_reset_at'); return (r && r.value) ? (parseInt(r.value, 10) || 0) : 0; }
  catch (_) { return 0; }
}

function periodInfo(category, now) {
  const resetAt = challengeResetAt();
  if (category === 'daily')  { const p = dayStartUtc(now);  return { since: Math.max(p, resetAt), key: ymd(p) }; }
  if (category === 'weekly') { const p = weekStartUtc(now); return { since: Math.max(p, resetAt), key: 'wk-' + ymd(p) }; }
  return { since: resetAt, key: 'ALL' }; // achieve: 경제초기화 이후 활동만
}

// 오늘의 일일 미션 세트 (요일 테마 + 주차 변주)
function dailySetFor(now) {
  const d = epochDayKST(now);
  const dow = (d + 4) % 7;         // 0=일 ~ 6=토
  const wk = Math.floor(d / 7) % 4; // 4주 난이도 변주
  return { theme: THEMES[dow], missions: THEME_BUILDERS[dow](wk) };
}
// 이번 주 주간 미션 세트 (5주 로테이션)
function weeklySetFor(now) {
  const mondayDay = Math.floor((weekStartUtc(now) + KST) / 86400);
  return WEEKLY_SCHEDULE[Math.floor(mondayDay / 7) % WEEKLY_SCHEDULE.length];
}

// ─── 길드별 도전과제 보상 배율 ───
//   bot_settings.challenge_reward_mult (기본 1.0). 경제 스케일 축소 시 길드별로 낮춤(예: 0.2).
//   표시(getProgress)와 지급(claim) 양쪽에 동일 적용 → 카드 금액과 실지급 일치.
function guildRewardMult() {
  try { const v = parseFloat((queries.getSetting.get('challenge_reward_mult') || {}).value); return (v > 0) ? v : 1; } catch (_) { return 1; }
}
// 완료 보상은 최소 1P 보장(배율이 작아도 0원 지급 방지)
function effReward(base) { return Math.max(1, Math.floor((base || 0) * guildRewardMult())); }

// ─── metric 집계 (discordId, uid, since) → 값 ───
const cntTx = (u, s, typeSql) => u ? db.prepare(`SELECT COUNT(*) c FROM transactions WHERE user_id=? AND ${typeSql} AND created_at>=?`).get(u, s).c : 0;
const METRICS = {
  chat:      (d, u, s) => cntTx(u, s, `type='chat_reward'`),
  jackpot:   (d, u, s) => cntTx(u, s, `type='chat_jackpot'`),
  game_play: (d, u, s) => cntTx(u, s, `type IN (${BET_IN})`),
  bet_total: (d, u, s) => u ? db.prepare(`SELECT COALESCE(SUM(ABS(amount)),0) v FROM transactions WHERE user_id=? AND type IN (${BET_IN}) AND created_at>=?`).get(u, s).v : 0,
  slot:      (d, u, s) => cntTx(u, s, `type='slot_bet'`),
  highlow:   (d, u, s) => cntTx(u, s, `type='highlow_bet'`),
  oddeven:   (d, u, s) => cntTx(u, s, `type='oddeven_bet'`),
  blackjack: (d, u, s) => db.prepare(`SELECT COUNT(*) c FROM game_stats WHERE discord_id=? AND game_type='blackjack' AND created_at>=?`).get(d, s).c,
  casino_holdem: (d, u, s) => db.prepare(`SELECT COUNT(*) c FROM game_stats WHERE discord_id=? AND game_type='casino_holdem' AND created_at>=?`).get(d, s).c,
  attend:    (d, u, s) => db.prepare(`SELECT COUNT(*) c FROM attendance WHERE discord_id=? AND created_at>=?`).get(d, s).c,
  // ── 경제 육성(현재레벨 상태 metric은 since 무시, 카운트형은 resetAt 이후) ──
  weapon_level:  (d) => { try { const r = db.prepare('SELECT weapon_level FROM eco_profile WHERE discord_id=?').get(d); return r ? r.weapon_level : 0; } catch { return 0; } },
  macaron_level: (d) => { try { const r = db.prepare('SELECT macaron_lv FROM eco_profile WHERE discord_id=?').get(d); return r ? r.macaron_lv : 0; } catch { return 0; } },
  alba_level:    (d) => { try { const r = db.prepare('SELECT alba_lv FROM eco_profile WHERE discord_id=?').get(d); return r ? r.alba_lv : 0; } catch { return 0; } },
  dig_level:     (d) => { try { const r = db.prepare('SELECT dig_lv FROM eco_profile WHERE discord_id=?').get(d); return r ? r.dig_lv : 0; } catch { return 0; } },
  eco_relic:     (d, u, s) => { try { return u ? db.prepare("SELECT COUNT(*) c FROM transactions WHERE user_id=? AND type='eco_dig' AND description LIKE '%유물%' AND created_at>=?").get(u, s).c : 0; } catch { return 0; } },
  eco_dungeon:   (d, u, s) => { try { return u ? db.prepare("SELECT COUNT(*) c FROM transactions WHERE user_id=? AND type='eco_dungeon' AND created_at>=?").get(u, s).c : 0; } catch { return 0; } },
  eco_enhance:   (d, u, s) => { try { return u ? db.prepare("SELECT COUNT(*) c FROM transactions WHERE user_id=? AND type='eco_enhance' AND created_at>=?").get(u, s).c : 0; } catch { return 0; } },
};

// ─── 유저 전체 도전과제 진행 현황 ───
function getProgress(discordId) {
  ensureTable();
  const now = Math.floor(Date.now() / 1000);
  const user = queries.getUser.get(discordId);
  const uid = user ? user.id : null;
  const out = { daily: [], weekly: [], achieve: [], claimable: 0, totalClaimable: 0, dailyTheme: '' };
  const daily = dailySetFor(now);
  out.dailyTheme = daily.theme;
  const sets = { daily: daily.missions, weekly: weeklySetFor(now), achieve: ACHIEVE };

  for (const category of ['daily', 'weekly', 'achieve']) {
    const { since, key } = periodInfo(category, now);
    // metric별 집계는 1회만 (achieve 1190개여도 metric 9종 → 최대 9쿼리)
    const mcache = {};
    const getCur = (metric) => { if (!(metric in mcache)) mcache[metric] = METRICS[metric](discordId, uid, since) || 0; return mcache[metric]; };
    // 이 기간 수령 기록은 한 번에 조회 → Set
    const claimedSet = new Set(db.prepare('SELECT challenge_key FROM challenge_claims WHERE discord_id=? AND period=?').all(discordId, key).map(r => r.challenge_key));
    for (const m of sets[category]) {
      const cur = getCur(m.metric);
      const done = cur >= m.target;
      const claimed = claimedSet.has(m.key);
      const shownReward = effReward(m.reward);
      if (done && !claimed) { out.claimable++; out.totalClaimable += shownReward; }
      out[category].push({ ...m, reward: shownReward, progress: Math.min(cur, m.target), current: cur, done, claimed, period: key });
    }
  }
  return out;
}

// ─── 수령 (완료+미수령만, 재집계 검증 후 운영기금 차감 지급) ───
function claim(discordId, challengeKey) {
  ensureTable();
  const now = Math.floor(Date.now() / 1000);
  // 미션 찾기: 일일→오늘 세트, 주간→이번주 세트, 업적→고정 인덱스
  let m = dailySetFor(now).missions.find(x => x.key === challengeKey);
  let category = 'daily';
  if (!m) { m = weeklySetFor(now).find(x => x.key === challengeKey); if (m) category = 'weekly'; }
  if (!m) { m = BY_KEY[challengeKey]; if (m) category = 'achieve'; }
  if (!m) return { ok: false, reason: '존재하지 않는 도전과제' };

  const { since, key } = periodInfo(category, now);
  const user = queries.getUser.get(discordId);
  if (!user) return { ok: false, reason: '계정이 없습니다' };

  const cur = METRICS[m.metric](discordId, user.id, since) || 0;
  if (cur < m.target) return { ok: false, reason: '아직 목표를 달성하지 않았습니다' };

  const dup = db.prepare('SELECT 1 FROM challenge_claims WHERE discord_id=? AND challenge_key=? AND period=?').get(discordId, challengeKey, key);
  if (dup) return { ok: false, reason: '이미 수령했습니다' };

  // 길드 보상 배율 먼저 적용(표시와 일치) → 그 위에 칭호 도전과제 부스트(challenge_mult). 둘 다 운영기금 차감이라 총량중립.
  let rew = effReward(m.reward);
  try { rew = Math.floor(rew * (require('./title-badge').effval(db, discordId, 'challenge_mult') || 1)); } catch (_) {}

  const bank = queries.getUser.get(BANK_BOT_ID);
  if (!bank || bank.balance < rew) return { ok: false, reason: '운영기금이 부족합니다. 잠시 후 다시 시도해주세요' };

  try {
    db.transaction(() => {
      db.prepare('INSERT INTO challenge_claims (discord_id, challenge_key, period, reward) VALUES (?,?,?,?)').run(discordId, challengeKey, key, rew);
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(rew, BANK_BOT_ID);
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rew, discordId);
      const nb = queries.getUser.get(discordId);
      queries.logTransaction.run(user.id, 'challenge_reward', rew, nb.balance, `도전과제 보상: ${m.title}`, null);
    })();
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return { ok: false, reason: '이미 수령했습니다' };
    return { ok: false, reason: '지급 처리 오류: ' + e.message };
  }
  return { ok: true, reward: rew, title: m.title };
}

// ─── 대표 칭호 (보유 업적 중 최고 등급) — 캔버스 배지용 ───
function titleTier(tierIdx) { return TIERS[tierIdx] || TIERS[0]; }
function getTopTitle(discordId) {
  ensureTable();
  let rows;
  try { rows = db.prepare("SELECT challenge_key FROM challenge_claims WHERE discord_id=? AND period='ALL'").all(discordId); }
  catch (e) { return null; }
  let best = null;
  for (const r of rows) {
    const m = BY_KEY[r.challenge_key]; // BY_KEY = 업적(achieve)만 인덱스 (tierIdx 포함)
    if (!m) continue;
    // 등급(tierIdx) 우선, 동급이면 목표치(target) 큰 것
    if (!best || m.tierIdx > best.tierIdx || (m.tierIdx === best.tierIdx && m.target > best.target)) best = m;
  }
  if (!best) return null;
  return { title: best.title, reward: best.reward, metric: best.metric, tier: TIERS[best.tierIdx] };
}

// ─── 커스텀(수동 부여) 칭호 — 특정 유저에게 대표 칭호와 별개로 추가 표시 ───
const CUSTOM_TITLES = {
  '383850482172428298':  { title: '군바리',       tier: { name: '군인', color: '#6b8e23', glow: 14 } },
};
// 유저의 모든 칭호 배지 — 커스텀(복권/설정/거래) 우선, 그다음 대표 도전과제·코드커스텀
//   공간 부족 시 앞쪽부터 그려지므로 커스텀 칭호를 맨 앞에 둠
function getTitles(discordId) {
  const arr = [];
  // ① 커스텀 칭호(통합복권 당첨/칭호설정/거래) — 맨 앞
  //    운영기금(봇)은 오너의 '커스텀 칭호'만 미러링 (도전과제/하드코딩 칭호는 미러 안 함)
  const customId = (discordId === BANK_BOT_ID) ? OWNER_ID : discordId;
  try {
    const rows = db.prepare("SELECT title, color, badge_icon, badge_tier FROM custom_title_grants WHERE discord_id=? AND title IS NOT NULL AND title != ''").all(customId);
    for (const r of rows) arr.push({ title: r.title, tier: { name: '커스텀', color: r.color || '#f472b6', glow: 14 }, badge: r.badge_icon, badgeTier: r.badge_tier });
  } catch (e) { /* 테이블 없으면 무시 */ }
  // ② 대표 도전과제 칭호
  const top = getTopTitle(discordId);
  if (top) arr.push(top);
  // ③ 코드 하드코딩 커스텀
  if (CUSTOM_TITLES[discordId]) arr.push(CUSTOM_TITLES[discordId]);
  return arr;
}

module.exports = { getProgress, claim, ensureTable, dailySetFor, weeklySetFor, THEMES, WEEKLY_SCHEDULE, ACHIEVE, BY_KEY, getTopTitle, getTitles, titleTier, CUSTOM_TITLES };
