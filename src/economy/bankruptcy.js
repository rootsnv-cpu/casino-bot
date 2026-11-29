'use strict';

// ─────────────────────────────────────────────────────────────
//  /파산 — 빚(마이너스 잔액) 전액 탕감. 대가: 신용 바닥 + 24h 격리 + 공개공지.
//  · 주 1회 쿨. 파산신청서 보유 시 쿨타임 무시(소모).
//  · DB 작업(탕감/신용/쿨)만 여기서. 타임아웃·공지는 커맨드(디스코드측).
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const prof = require('./profile');
const cd = require('./cooldown');
const inv = require('./inventory');
const credit = require('../credit');
const { db, queries } = require('../database');

function bcfg() { return config.load('general').bankruptcy; }

// 반환 {ok, reason?, remainMs?} 사전 점검
function canDeclare(uid) {
  if (prof.getBalance(uid) >= 0) return { ok: false, reason: 'no_debt' };
  const remain = cd.cooldownRemain(uid, 'bankrupt', bcfg().cooldown_days * 86400);
  if (remain > 0 && inv.count(uid, 'bankrupt_form') <= 0) return { ok: false, reason: 'cooldown', remainMs: remain };
  return { ok: true };
}

// 실제 선언. 반환 {ok, reason?, wiped, usedForm, scoreBefore}
function declare(uid) {
  const bal = prof.getBalance(uid);
  if (bal >= 0) return { ok: false, reason: 'no_debt' };

  const cdSec = bcfg().cooldown_days * 86400;
  const remain = cd.cooldownRemain(uid, 'bankrupt', cdSec);
  let usedForm = false;
  if (remain > 0) {
    if (!inv.consume(uid, 'bankrupt_form', 1)) return { ok: false, reason: 'cooldown', remainMs: remain };
    usedForm = true;
  }

  const scoreBefore = credit.getScore(uid);
  const user = queries.getUser.get(uid);
  db.transaction(() => {
    db.prepare('UPDATE users SET balance = 0 WHERE discord_id = ?').run(uid);
    queries.logTransaction.run(user.id, 'eco_bankrupt', -bal, 0, '파산 선언 (빚 탕감)', null);
  })();
  credit.setScore(uid, bcfg().score_floor, '파산 선언 — 신용 바닥');
  cd.cooldownSet(uid, 'bankrupt');

  return { ok: true, wiped: -bal, usedForm, scoreBefore, scoreAfter: bcfg().score_floor, timeoutHours: bcfg().timeout_hours };
}

function announceChannelId() {
  const r = queries.getSetting.get(bcfg().announce_setting_key);
  return (r && r.value) ? r.value : null;
}

module.exports = { bcfg, canDeclare, declare, announceChannelId };
