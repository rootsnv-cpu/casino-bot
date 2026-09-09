'use strict';

// ============================================================
//  커스텀 칭호 배지·효과 시스템
//  - 벡터 아이콘 20종 × 티어(색/희귀) 5단계 = 100종 배지
//  - 통합복권 커스텀칭호 "당첨 시 1회" 랜덤 롤 → 결과 고정 저장
//  - 효과: 세금 감면(6게임 승리 세금 chargeGameTax에 반영)
//  - DB: custom_title_grants.badge_icon(0~19,-1=없음) / badge_tier(0~4,-1) / tax_cut(0~1)
// ============================================================

// 아이콘 20종 (ui-canvas.js drawTitleIcon 이 실제 벡터 렌더)
const ICONS = [
  'star', 'crown', 'heart', 'diamond', 'spade', 'clover', 'bolt', 'flame',
  'snow', 'moon', 'sun', 'shield', 'sword', 'wing', 'trophy', 'ribbon',
  'hexmedal', 'cross', 'skull', 'flower',
];
const ICON_KO = [
  '별', '왕관', '하트', '다이아', '스페이드', '클로버', '번개', '불꽃',
  '눈송이', '초승달', '태양', '방패', '검', '날개', '트로피', '리본',
  '육각훈장', '십자', '해골', '꽃',
];

// 티어 5단계 (색 + 발광). rainbow=true는 캔버스에서 그라디언트 처리.
const TIERS = [
  { key: 'bronze',  name: '브론즈',   color: '#cd7f32', glow: 3,  rainbow: false },
  { key: 'silver',  name: '실버',     color: '#cbd5e1', glow: 4,  rainbow: false },
  { key: 'gold',    name: '골드',     color: '#fbbf24', glow: 6,  rainbow: false },
  { key: 'emerald', name: '에메랄드', color: '#10b981', glow: 9,  rainbow: false },
  { key: 'rainbow', name: '레인보우', color: '#a855f7', glow: 12, rainbow: true },
];

// ─── 효과 카탈로그 (exe에서 칭호에 지정) ───
//  kind: 'pct'(0~1 저장, %표시) | 'mult'(배율, 1.0 기준)
//  agg : 여러 칭호 보유 시 병합 방식 max(최댓값) | sum(합산)
//  store: effects JSON에 { key: value } 로 저장. game_tax_cut은 레거시 tax_cut 컬럼과 호환.
//  hooked: 실제 적용 훅 구현 여부(true=작동, false=카탈로그만·적용예정)
const EFFECTS = [
  // ── 기존 8종 (작동) ──
  { key: 'game_tax_cut',    label: '게임 세금감면', emoji: '🏦', kind: 'pct',  agg: 'max', max: 1,   inflation: false, hooked: true,  desc: '게임 승리 세금 5%를 인하/면제' },
  { key: 'earn_mult',       label: '적립 부스트',   emoji: '💰', kind: 'mult', agg: 'max', max: 5,   inflation: true,  hooked: true,  desc: '채팅·보이스·잭팟 적립 배율' },
  { key: 'drop_bonus',      label: '드랍 보너스',   emoji: '🎁', kind: 'ppt',  agg: 'sum', max: 30,  inflation: false, hooked: true,  desc: '잭팟 탐아/방어권 드랍확률 +%p' },
  { key: 'payback_mult',    label: '페이백 부스트', emoji: '💵', kind: 'mult', agg: 'max', max: 5,   inflation: true,  hooked: true,  desc: '일일 자동 페이백률 배율' },
  { key: 'comp_mult',       label: '콤프 부스트',   emoji: '🎰', kind: 'mult', agg: 'max', max: 5,   inflation: true,  hooked: true,  desc: '롤링 콤프율 배율' },
  { key: 'attend_mult',     label: '출석 부스트',   emoji: '📅', kind: 'mult', agg: 'max', max: 5,   inflation: true,  hooked: true,  desc: '출석체크 보상 배율' },
  { key: 'loan_rate_cut',   label: '대출이자 감면', emoji: '🏧', kind: 'pct',  agg: 'max', max: 1,   inflation: false, hooked: true,  desc: '대출 이자율 인하' },
  { key: 'loan_limit_mult', label: '대출한도 증가', emoji: '📈', kind: 'mult', agg: 'max', max: 5,   inflation: false, hooked: true,  desc: '셀프대출 한도 배율' },
  // ── 쉬움 11종 ──
  { key: 'bump_mult',         label: '범프 보너스',       emoji: '🔼', kind: 'mult', agg: 'max', max: 5,  inflation: true,  hooked: false, desc: '디스코드 범프 적립 배율' },
  { key: 'invite_mult',       label: '초대 보상 부스트',  emoji: '✉️', kind: 'mult', agg: 'max', max: 5,  inflation: true,  hooked: false, desc: '초대 보상 배율' },
  { key: 'challenge_mult',    label: '도전과제 부스트',   emoji: '🏆', kind: 'mult', agg: 'max', max: 5,  inflation: true,  hooked: false, desc: '도전과제 보상 배율' },
  { key: 'jackpot_mult',      label: '잭팟 당첨금 부스트', emoji: '🎉', kind: 'mult', agg: 'max', max: 5,  inflation: true,  hooked: false, desc: '채팅 잭팟 당첨금 배율' },
  { key: 'shop_discount',     label: '상점 할인',         emoji: '🛒', kind: 'pct',  agg: 'max', max: 1,  inflation: false, hooked: false, desc: '상점 아이템 구매가 할인' },
  { key: 'lotto_discount',    label: '로또 할인',         emoji: '🎫', kind: 'pct',  agg: 'max', max: 1,  inflation: false, hooked: false, desc: '복권 구매가 할인' },
  { key: 'jackpot_cd_cut',    label: '잭팟 쿨타임 감소',  emoji: '⏳', kind: 'pct',  agg: 'max', max: 0.9, inflation: true,  hooked: false, desc: '채팅 잭팟 쿨타임 인하(더 자주 당첨 시도)' },
  { key: 'transfer_fee_waive',label: '송금 수수료 면제',  emoji: '💸', kind: 'pct',  agg: 'max', max: 1,  inflation: false, hooked: false, desc: '송금 수수료 인하/면제' },
  { key: 'horse_odds_mult',   label: '경마 배당 보너스',  emoji: '🐎', kind: 'mult', agg: 'max', max: 2,  inflation: true,  hooked: false, desc: '경마 적중 배당 배율' },
  { key: 'ppotji_mult',       label: '뽀찌 보너스',       emoji: '🧧', kind: 'mult', agg: 'max', max: 5,  inflation: true,  hooked: false, desc: '뽀찌 수령액 배율' },
  { key: 'prog_weight_mult',  label: '프로그레시브 가중', emoji: '💠', kind: 'mult', agg: 'max', max: 5,  inflation: false, hooked: false, desc: '프로그레시브 기여 가중치' },
  // ── 중간 7종 ──
  { key: 'jackpot_chance_bonus', label: '잭팟 확률↑',     emoji: '🍀', kind: 'ppt',  agg: 'sum', max: 20, inflation: true,  hooked: false, desc: '채팅 잭팟 당첨확률 +%p' },
  { key: 'jackpot_min_up',    label: '잭팟 최소당첨↑',    emoji: '🎯', kind: 'mult', agg: 'max', max: 5,  inflation: true,  hooked: false, desc: '채팅 잭팟 최소 당첨금 배율' },
  { key: 'boost_time_mult',   label: '부스트 지속 연장',  emoji: '⏰', kind: 'mult', agg: 'max', max: 3,  inflation: true,  hooked: false, desc: '/부스트 지속시간 배율' },
  { key: 'slot_buy_discount', label: '슬롯 프리스핀 할인', emoji: '🎡', kind: 'pct', agg: 'max', max: 1,  inflation: false, hooked: false, desc: '슬롯 프리스핀 구매가 할인' },
  { key: 'credit_recover',    label: '신용점수 회복',     emoji: '📊', kind: 'ppt',  agg: 'sum', max: 50, inflation: false, hooked: false, desc: '주기적 신용점수 회복 +' },
  { key: 'autorepay_cut',     label: '자동상환율 인하',   emoji: '🔧', kind: 'pct',  agg: 'max', max: 1,  inflation: false, hooked: false, desc: '대출 자동상환 비율 인하' },
  { key: 'daily_bonus',       label: '데일리 보너스',     emoji: '🎈', kind: 'mult', agg: 'max', max: 5,  inflation: true,  hooked: false, desc: '일일 로그인 보너스 배율' },
  // ── 복잡 4종 (밸런스 주의) ──
  { key: 'game_payout_bonus', label: '게임 배당 보너스',  emoji: '🎲', kind: 'pct',  agg: 'max', max: 0.5, inflation: true, hooked: false, desc: '게임 승리금 추가 %(하우스엣지 영향)' },
  { key: 'timeout_reduce',    label: '타임아웃 감형',     emoji: '⛓️', kind: 'pct',  agg: 'max', max: 1,  inflation: false, hooked: false, desc: '당한 타임아웃 시간 인하' },
  { key: 'defense_bonus',     label: '방어권 확률방어', emoji: '🛡️', kind: 'pct',  agg: 'max', max: 1, inflation: false, hooked: false, desc: '방어권 시간이 부족해도 확률로 완전 방어(1개 소모)' },
  { key: 'role_slot_priority',label: '역할복권 우선정원', emoji: '👑', kind: 'toggle', agg: 'max', max: 1, inflation: false, hooked: false, desc: '역할복권 정원 초과해도 당첨' },
];
const EFFECT_BY_KEY = {};
for (const e of EFFECTS) EFFECT_BY_KEY[e.key] = e;
// 실제 적용 훅이 구현된 효과 (배포마다 확장) — EFFECTS.hooked 일괄 갱신
const HOOKED_KEYS = new Set([
  'game_tax_cut', 'earn_mult', 'payback_mult', 'comp_mult', 'attend_mult', 'loan_rate_cut', 'loan_limit_mult',
  'bump_mult', 'invite_mult', 'challenge_mult', 'jackpot_mult', 'horse_odds_mult', 'ppotji_mult', 'transfer_fee_waive',
  'shop_discount', 'lotto_discount', 'jackpot_chance_bonus', 'boost_time_mult', 'autorepay_cut', 'jackpot_cd_cut', 'daily_bonus',
  'role_slot_priority', 'slot_buy_discount', 'prog_weight_mult',
  'credit_recover', 'timeout_reduce', 'game_payout_bonus', 'jackpot_min_up',
]);
for (const e of EFFECTS) e.hooked = HOOKED_KEYS.has(e.key);

// 방어권 관련 획득 효과 비활성화 (2026-09-09): 탐아권 폐지 + 방어권 시스템방어 전환으로 무의미/과잉
const DISABLED_EFFECT_KEYS = new Set(['drop_bonus', 'defense_bonus']);

// 롤 효과 풀 — 작동 효과 중 부여 적합, [레어값, 에픽값, 전설값]
const ROLL_POOL = {
  game_tax_cut: [0.02, 0.035, 1.0],
  earn_mult:    [1.2, 1.5, 2.0],
  payback_mult: [1.2, 1.5, 2.0],
  comp_mult:    [1.2, 1.5, 2.0],
  attend_mult:  [1.3, 1.7, 2.5],
  loan_rate_cut:[0.2, 0.4, 1.0],
  loan_limit_mult: [1.3, 1.7, 2.5],
  bump_mult:    [1.3, 1.7, 2.5],
  invite_mult:  [1.3, 1.7, 2.5],
  challenge_mult: [1.2, 1.5, 2.0],
  jackpot_mult: [1.3, 1.7, 2.5],
  horse_odds_mult: [1.15, 1.3, 1.6],
  ppotji_mult:  [1.3, 1.7, 2.5],
  transfer_fee_waive: [0.3, 0.6, 1.0],
  shop_discount: [0.1, 0.2, 0.5],
  lotto_discount: [0.1, 0.2, 0.5],
  jackpot_chance_bonus: [1, 2, 5],
  boost_time_mult: [1.3, 1.7, 2.5],
  autorepay_cut: [0.2, 0.4, 1.0],
  jackpot_cd_cut: [0.2, 0.4, 0.7],
  daily_bonus:  [1.3, 1.7, 2.5],
  slot_buy_discount: [0.1, 0.2, 0.5],
  prog_weight_mult:  [1.15, 1.3, 1.6],
  credit_recover:    [10, 25, 50],
  timeout_reduce:    [0.2, 0.4, 0.7],
  game_payout_bonus: [0.05, 0.1, 0.2],
  jackpot_min_up:    [1.3, 1.7, 2.5],
};

// ─── 칭호 강화/리롤 설정 (기본값 — bot_settings 로 조정 가능, exe 기능설정 노출) ───
const MAX_TITLE_EFFECTS = 3;                    // 강화로 누적 가능한 최대 효과 종수
const ENHANCE_CHANCES   = [0.80, 0.50, 0.25];   // 현재 종수(0/1/2) → 다음 강화 성공확률
// bot_settings 숫자 오버라이드 (없으면 기본값). db.prepare 직접 조회(호출측이 db 전달)
function _settingNum(db, key, def) {
  try {
    const r = db.prepare('SELECT value FROM bot_settings WHERE key = ?').get(key);
    if (r && r.value != null && r.value !== '') { const n = parseFloat(r.value); if (Number.isFinite(n)) return n; }
  } catch (_) { /* 테이블 없으면 기본값 */ }
  return def;
}
function maxTitleEffects(db) { return Math.max(1, Math.round(_settingNum(db, 'title_max_effects', MAX_TITLE_EFFECTS))); }
// 현재 효과 종수(count)에서 다음 1종 강화 성공확률 (0~1)
function enhanceChance(db, count) {
  const idx = Math.min(count, ENHANCE_CHANCES.length - 1);
  const def = ENHANCE_CHANCES[idx];
  return Math.max(0, Math.min(1, _settingNum(db, `title_enhance_chance_${idx}`, def)));
}

// 티어 인덱스 → 표시 정보 (범위 밖이면 null)
function tierInfo(idx) {
  return (idx != null && idx >= 0 && idx < TIERS.length) ? TIERS[idx] : null;
}
function iconName(idx) {
  return (idx != null && idx >= 0 && idx < ICONS.length) ? ICONS[idx] : null;
}
function iconLabel(idx) {
  return (idx != null && idx >= 0 && idx < ICON_KO.length) ? ICON_KO[idx] : '없음';
}

// ─── 당첨 시 1회 롤 → { badge_icon, badge_tier, tax_cut, grade } ───
//   꽝55% / 일반25%(브론즈·실버) / 레어12%(골드+세금2%) / 에픽6%(에메랄드+3.5%) / 전설2%(레인보우+면제)
function rollReward(rng = Math.random) {
  const r = rng() * 100;
  const icon = Math.floor(rng() * ICONS.length);
  // 커스텀칭호 자체가 희귀 → 당첨 시 배지+효과 1종 무조건 부여. 등급 높을수록 배지 티어·효과값 강함.
  const keys = Object.keys(ROLL_POOL);
  const key  = keys[Math.floor(rng() * keys.length)];
  let tier, grade, vi;
  if (r < 55)      { tier = 0; grade = '일반'; vi = 0; }  // 55% 브론즈
  else if (r < 80) { tier = 1; grade = '고급'; vi = 0; }  // 25% 실버
  else if (r < 92) { tier = 2; grade = '레어'; vi = 1; }  // 12% 골드
  else if (r < 98) { tier = 3; grade = '에픽'; vi = 1; }  //  6% 에메랄드
  else             { tier = 4; grade = '전설'; vi = 2; }  //  2% 레인보우
  return { badge_icon: icon, badge_tier: tier, effects: { [key]: ROLL_POOL[key][vi] }, grade };
}

// ─── 등급(티어) 롤만 분리 (강화 시 효과값 등급 결정용, rollReward 와 동일 분포) ───
function _rollGradeVi(rng = Math.random) {
  const r = rng() * 100;
  if (r < 55) return { grade: '일반', vi: 0, tier: 0 };
  if (r < 80) return { grade: '고급', vi: 0, tier: 1 };
  if (r < 92) return { grade: '레어', vi: 1, tier: 2 };
  if (r < 98) return { grade: '에픽', vi: 1, tier: 3 };
  return { grade: '전설', vi: 2, tier: 4 };
}

// ─── 유저 대표 칭호 레코드 (title 설정된 것 우선, 없으면 최소 id) ───
function getPrimaryTitleGrant(db, discordId) {
  try {
    return db.prepare(
      `SELECT * FROM custom_title_grants WHERE discord_id = ?
       ORDER BY (title IS NOT NULL AND title != '') DESC, id ASC LIMIT 1`
    ).get(discordId) || null;
  } catch (_) { return null; }
}

// 대표 레코드가 실제로 보유한 효과 key 집합 (effects JSON + 레거시 tax_cut 컬럼)
function _grantEffectKeys(grant) {
  const keys = new Set();
  if (grant && grant.effects) {
    try { const e = JSON.parse(grant.effects); if (e && typeof e === 'object') for (const k in e) if (e[k]) keys.add(k); } catch (_) {}
  }
  if (grant && grant.tax_cut && grant.tax_cut > 0) keys.add('game_tax_cut');
  return keys;
}
// 대표 칭호의 현재 효과 종수 (강화 상한 판정용)
function titleEffectCount(db, discordId) {
  const g = getPrimaryTitleGrant(db, discordId);
  return g ? _grantEffectKeys(g).size : 0;
}

// ─── 강화권: 확률 판정 후 성공 시 미보유 효과 1종 추가 (실패=변화 없음) ───
//  반환: { ok, error?, success, chance, count, max, addedKey?, addedVal?, grade?, effectsAll? }
function enhanceTitle(db, discordId, rng = Math.random) {
  const grant = getPrimaryTitleGrant(db, discordId);
  if (!grant) return { ok: false, error: 'no_title' };
  const keys  = _grantEffectKeys(grant);
  const maxN  = maxTitleEffects(db);
  if (keys.size >= maxN) return { ok: false, error: 'max_reached', count: keys.size, max: maxN };
  const chance = enhanceChance(db, keys.size);
  if (rng() >= chance) return { ok: true, success: false, chance, count: keys.size, max: maxN };
  // 성공 → 미보유 효과 풀에서 1종, 등급 롤로 값 결정
  const poolKeys = Object.keys(ROLL_POOL).filter(k => !keys.has(k));
  if (!poolKeys.length) return { ok: false, error: 'no_pool', count: keys.size, max: maxN };
  const g   = _rollGradeVi(rng);
  const key = poolKeys[Math.floor(rng() * poolKeys.length)];
  const val = ROLL_POOL[key][g.vi];
  let eff = {};
  try { eff = grant.effects ? JSON.parse(grant.effects) : {}; } catch (_) { eff = {}; }
  if (!eff || typeof eff !== 'object') eff = {};
  if (grant.tax_cut && grant.tax_cut > 0 && eff.game_tax_cut == null) eff.game_tax_cut = grant.tax_cut; // 레거시 흡수
  eff[key] = val;
  db.prepare('UPDATE custom_title_grants SET effects = ? WHERE id = ?').run(JSON.stringify(eff), grant.id);
  return { ok: true, success: true, chance, count: keys.size + 1, max: maxN, addedKey: key, addedVal: val, grade: g.grade, effectsAll: eff };
}

// ─── 리롤권: 배지·효과 통째 재굴림 (rollReward 결과로 대표 레코드 덮어씀) ───
//  반환: { ok, error?, before:{keys,tier}, roll:{badge_icon,badge_tier,effects,grade} }
function rerollTitle(db, discordId, rng = Math.random) {
  const grant = getPrimaryTitleGrant(db, discordId);
  if (!grant) return { ok: false, error: 'no_title' };
  const before = { keys: [..._grantEffectKeys(grant)], tier: grant.badge_tier };
  const roll = rollReward(rng);
  db.prepare('UPDATE custom_title_grants SET badge_icon = ?, badge_tier = ?, effects = ?, tax_cut = 0 WHERE id = ?')
    .run(roll.badge_icon, roll.badge_tier, JSON.stringify(roll.effects || {}), grant.id);
  return { ok: true, before, roll };
}

// ─── 효과 병합 (여러 칭호 보유 시 key별 max/sum) ───
function mergeEffect(out, key, val) {
  val = parseFloat(val) || 0;
  if (!val) return;
  const meta = EFFECT_BY_KEY[key];
  const agg = meta ? meta.agg : 'max';
  if (out[key] == null) out[key] = val;
  else out[key] = (agg === 'sum') ? out[key] + val : Math.max(out[key], val);
}

// ─── 유저의 모든 커스텀칭호 효과 병합 → { key: value } (title 설정 무관) ───
//  effects JSON 컬럼 + 레거시 tax_cut 컬럼(→game_tax_cut) 둘 다 흡수.
function getTitleEffects(db, discordId) {
  const out = {};
  try {
    const rows = db.prepare('SELECT effects, tax_cut FROM custom_title_grants WHERE discord_id = ?').all(discordId);
    for (const r of rows) {
      if (r.tax_cut && r.tax_cut > 0) mergeEffect(out, 'game_tax_cut', r.tax_cut);
      if (r.effects) { let e; try { e = JSON.parse(r.effects); } catch (_) { e = null; } if (e && typeof e === 'object') for (const k in e) mergeEffect(out, k, e[k]); }
    }
  } catch (_) { /* 테이블/컬럼 없으면 빈 효과 */ }
  return out;
}

// 편의 접근자 (mult류 기본 1, pct/ppt류 기본 0)
function effval(db, discordId, key) {
  if (DISABLED_EFFECT_KEYS.has(key)) { const _m = EFFECT_BY_KEY[key]; return _m && _m.kind === 'mult' ? 1 : 0; }
  const v = getTitleEffects(db, discordId)[key];
  const meta = EFFECT_BY_KEY[key];
  if (v == null) return meta && meta.kind === 'mult' ? 1 : 0;
  return v;
}

// 레거시 호환: 세금감면율(0~1)
function taxCutFor(db, discordId) { return Math.min(1, getTitleEffects(db, discordId).game_tax_cut || 0); }

// 짧은 라벨 (효과 요약 표시용)
const SHORT_LABEL = {
  game_tax_cut: '세금감면', earn_mult: '적립', drop_bonus: '드랍', payback_mult: '페이백', comp_mult: '콤프',
  attend_mult: '출석', loan_rate_cut: '대출이자', loan_limit_mult: '대출한도', bump_mult: '범프', invite_mult: '초대',
  challenge_mult: '도전과제', jackpot_mult: '잭팟', horse_odds_mult: '경마', ppotji_mult: '뽀찌', transfer_fee_waive: '송금료',
  shop_discount: '상점', lotto_discount: '로또', jackpot_chance_bonus: '잭팟확률', jackpot_min_up: '잭팟최소', boost_time_mult: '부스트시간',
  slot_buy_discount: '슬롯구매', credit_recover: '신용', autorepay_cut: '상환율', daily_bonus: '데일리', game_payout_bonus: '배당',
  timeout_reduce: '갈감형', defense_bonus: '방어', role_slot_priority: '역할우선', jackpot_cd_cut: '잭팟쿨', prog_weight_mult: '프로그',
};
// 값이 '내려가는' 효과(감면/할인/면제) → -표시
const CUT_KEYS = new Set(['game_tax_cut', 'loan_rate_cut', 'shop_discount', 'lotto_discount', 'transfer_fee_waive', 'slot_buy_discount', 'autorepay_cut', 'jackpot_cd_cut', 'timeout_reduce']);

// 효과 값 → 사람이 읽는 명확 텍스트 (예: '적립 +50%', '세금감면 -5%', '방어 30%', '신용 +25점')
const _pf = (x) => (Math.round(x * 100) / 100).toString(); // 소수 2자리까지, 후행0 제거 (0.5%·0.25% 등 표시)
function effectText(key, v) {
  const e = EFFECT_BY_KEY[key]; if (!e || v == null || v === 0) return '';
  const lbl = SHORT_LABEL[key] || e.label;
  let val;
  if (e.kind === 'mult')      val = '+' + _pf((v - 1) * 100) + '%';
  else if (e.kind === 'ppt')  val = '+' + v + (key === 'credit_recover' ? '점' : '%p');
  else if (key === 'defense_bonus') val = _pf(v * 100) + '%';             // 방어 확률
  else if (key === 'game_tax_cut' && v >= 1) return lbl + ' 면제';         // 세금 전액면제
  else if (CUT_KEYS.has(key))  val = _pf(v * 100) + '%↓';                 // 감면/할인 = 깎는 효과 → ↓
  else                         val = '+' + _pf(v * 100) + '%';            // 증가(game_payout 등)
  return lbl + ' ' + val;
}

module.exports = { ICONS, ICON_KO, TIERS, EFFECTS, EFFECT_BY_KEY, SHORT_LABEL, tierInfo, iconName, iconLabel, rollReward, taxCutFor, getTitleEffects, effval, mergeEffect, effectText,
  MAX_TITLE_EFFECTS, ENHANCE_CHANCES, maxTitleEffects, enhanceChance, getPrimaryTitleGrant, titleEffectCount, enhanceTitle, rerollTitle };
