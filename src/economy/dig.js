'use strict';

// ─────────────────────────────────────────────────────────────
//  땅파기 — 하루 200회, 5초 쿨. 성공/실패/유물/막대기.
//  · roll(level): 순수 함수(시뮬 공용). apply 는 커맨드에서.
//  · 유물 등급은 레벨에 따라 가중치 이동(base + slope*(lv-1)).
//  · 막대기 발견 시 +30exp 즉시, 보상은 버튼 선택(rollStick).
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const prof = require('./profile');
const cd = require('./cooldown');
const gate = require('./gate');
const inv = require('./inventory');

const cfg = () => config.load('dig');

function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }

function pickByChance(rows) {
  const total = rows.reduce((s, r) => s + r.chance, 0);
  let x = Math.random() * total;
  for (const r of rows) { if ((x -= r.chance) < 0) return r; }
  return rows[rows.length - 1];
}

function pickRelicGrade(level) {
  const grades = cfg().relic_grades;
  const weighted = grades.map(g => ({ g, w: Math.max(0.01, g.base + g.slope * (level - 1)) }));
  const total = weighted.reduce((s, x) => s + x.w, 0);
  let r = Math.random() * total;
  for (const x of weighted) { if ((r -= x.w) < 0) return x.g; }
  return weighted[weighted.length - 1].g;
}

// 순수 1회 판정. 반환 {kind, money, exp, relic?}
function roll(level) {
  const c = cfg();
  const o = pickByChance(c.outcome).kind;
  if (o === 'success') return { kind: 'success', money: randInt(c.success_money[0], c.success_money[1]), exp: c.success_exp };
  if (o === 'fail')    return { kind: 'fail',    money: -randInt(c.fail_money[0], c.fail_money[1]), exp: c.fail_exp };
  if (o === 'stick')   return { kind: 'stick',   money: 0, exp: c.stick_exp };
  // relic
  const g = pickRelicGrade(level);
  const val = randInt(g.value[0], g.value[1]);
  return { kind: 'relic', money: val, exp: c.relic_exp, relic: { grade: g.grade, label: g.label } };
}

// 막대기 선택 보상 1회 (버튼 클릭 시)
function rollStick() {
  const r = pickByChance(cfg().stick_pick);
  return { code: r.code, qty: r.qty, label: r.label };
}

// 실제 적용. 반환 result 객체(커맨드가 임베드 구성).
function dig(discordId) {
  const c = cfg();
  const g = gate.canUse('dig', discordId);
  if (!g.ok) return { ok: false, reason: 'locked', need: g.need };

  const daily = cd.getDaily(discordId);
  if (daily.dig_cnt >= c.daily_limit) return { ok: false, reason: 'limit', count: daily.dig_cnt, limit: c.daily_limit };

  const cool = cd.cooldownConsume(discordId, 'dig', c.cooldown_sec);
  if (!cool.ok) return { ok: false, reason: 'cooldown', remainMs: cool.remainMs };

  const p = prof.getProfile(discordId);
  const r = roll(p.dig_lv);

  // 돈 적용
  if (r.money > 0) prof.ecoEarn(discordId, r.money, 'eco_dig', `땅파기 ${r.kind === 'relic' ? r.relic.label : '성공'}`);
  else if (r.money < 0) prof.ecoSink(discordId, -r.money, 'eco_dig_loss', '땅파기 실패', { allowNegative: true });

  // 경험치
  const exp = prof.addExp(discordId, 'dig', r.exp);

  // 카운트
  cd.incrDaily(discordId, 'dig_cnt');
  const count = daily.dig_cnt + 1;

  // 200회 달성 → 수고박스 1회
  let sugo = false;
  if (count >= c.sugo_box_at && !daily.sugo_box_given) {
    inv.add(discordId, 'box_sugo', 1);
    cd.setDaily(discordId, 'sugo_box_given', 1);
    sugo = true;
  }

  return {
    ok: true, kind: r.kind, money: r.money, expGain: r.exp,
    relic: r.relic || null, level: exp.lv, leveled: exp.leveled, prevLv: exp.prevLv,
    count, limit: c.daily_limit, sugo,
    balance: prof.getBalance(discordId),
  };
}

module.exports = { roll, rollStick, dig, cfg };
