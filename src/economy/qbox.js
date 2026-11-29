'use strict';

// ─────────────────────────────────────────────────────────────
//  물음표박스 — 구매 후 두드리기(단계 상승) / 스톱(현재 단계 보상).
//  · 실패 시 박스 파괴(보상 없음). 1분 무조작 파괴. 유저당 1세션.
//  · 입장료는 BANK 환수(sink), 보상은 BANK 상계(earn). 재시작 환불(refundAll).
//  · 세션은 인메모리(길드별 키) — 짧은 수명이라 DB 불필요.
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const prof = require('./profile');
const cd = require('./cooldown');

const qcfg = () => config.load('qbox');
const sessions = new Map(); // `${guild}:${uid}` → session

function key(uid) { return `${require('../database').currentGuild()}:${uid}`; }
function getSession(uid) { return sessions.get(key(uid)); }

function box(boxKey) { return qcfg().boxes.find(b => b.key === boxKey); }
function stageCfg(stage) { return qcfg().stages.find(s => s.stage === stage); }
function rewardAt(price, stage) {
  if (stage <= 0) return 0;
  return Math.floor(price * stageCfg(stage).mult);
}

// 구매+시작. 반환 {ok, reason?, session}
function buy(uid, boxKey) {
  if (getSession(uid)) return { ok: false, reason: 'active' };
  const b = box(boxKey);
  if (!b) return { ok: false, reason: 'bad_box' };
  const cool = cd.cooldownConsume(uid, 'qbox', qcfg().cooldown_sec);
  if (!cool.ok) return { ok: false, reason: 'cooldown', remainMs: cool.remainMs };
  if (!prof.ecoSink(uid, b.price, 'eco_qbox_buy', `물음표박스 ${b.label} 구매`)) return { ok: false, reason: 'insufficient', price: b.price };
  const s = { uid, boxKey, price: b.price, label: b.label, stage: 0, messageId: null, channelId: null };
  sessions.set(key(uid), s);
  return { ok: true, session: s };
}

// 두드리기. 반환 {result:'advance'|'fail', stage, reward, nextMult?, nextAdvance?}
function knock(uid) {
  const s = getSession(uid);
  if (!s) return { result: 'none' };
  const next = s.stage + 1;
  const sc = stageCfg(next);
  if (Math.random() < sc.advance) {
    s.stage = next;
    const atMax = next >= qcfg().max_stage;
    if (atMax) { // 최대단계 도달 → 자동 수령
      const reward = rewardAt(s.price, next);
      prof.ecoEarn(uid, reward, 'eco_qbox', `물음표박스 ${s.label} 단계${next} 최대`);
      sessions.delete(key(uid));
      return { result: 'max', stage: next, reward, balance: prof.getBalance(uid) };
    }
    const nx = stageCfg(next + 1);
    return { result: 'advance', stage: next, curReward: rewardAt(s.price, next), nextMult: nx.mult, nextAdvance: nx.advance };
  }
  sessions.delete(key(uid));
  return { result: 'fail', stage: s.stage, lost: s.price };
}

// 스톱(현재 단계 수령). 반환 {ok, reward, stage}
function stop(uid) {
  const s = getSession(uid);
  if (!s) return { ok: false };
  const reward = rewardAt(s.price, s.stage);
  if (reward > 0) prof.ecoEarn(uid, reward, 'eco_qbox', `물음표박스 ${s.label} 단계${s.stage} 수령`);
  sessions.delete(key(uid));
  return { ok: true, reward, stage: s.stage, price: s.price, balance: prof.getBalance(uid) };
}

// 방치 파괴 (보상 없음). 반환 세션(있었으면)
function destroy(uid) {
  const s = getSession(uid);
  if (s) sessions.delete(key(uid));
  return s;
}

// 재시작 시 전 세션 입장료 환불 (gracefulShutdown)
function refundAll() {
  const database = require('../database');
  let n = 0;
  for (const [k, s] of sessions) {
    const gid = k.split(':')[0];
    try { database.runWithGuild(gid, () => prof.ecoEarn(s.uid, s.price, 'eco_qbox_refund', '물음표박스 재시작 환불')); n++; } catch (_) {}
  }
  sessions.clear();
  return n;
}

module.exports = { qcfg, box, stageCfg, rewardAt, buy, knock, stop, destroy, getSession, refundAll };
