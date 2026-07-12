'use strict';

// ============================================================
// Provably Fair — commit-reveal 공정성 시스템 (스테이크 방식)
//
// 원리:
//  1. 서버가 비밀 서버시드 생성 → SHA256(서버시드) 해시만 미리 공개(커밋)
//  2. 결과 = HMAC-SHA256(서버시드, "클라시드:nonce:round") 를 float(0~1)로 변환
//  3. 판마다 nonce 증가. 유저가 "시드 회전" 하면 이전 서버시드 원본 공개(reveal)
//  4. 유저는 공개된 서버시드로 SHA256 재계산 + 결과 재현 → 조작 불가 증명
//
// 게임 통합: fairness.draw(uid) → { rng, serverSeedHash, clientSeed, nonce }
//            게임 로직에서 rng() 사용 (Math.random 자리 그대로 대체, uniform 0~1)
// ============================================================

const crypto = require('crypto');
const { db, queries, globalDb } = require('./database');

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}
function randomSeed() {
  return crypto.randomBytes(32).toString('hex');
}
// 짧고 읽기 쉬운 클라이언트 시드 기본값 (유저가 바꿀 수 있음)
function defaultClientSeed() {
  return crypto.randomBytes(8).toString('hex');
}

// ── HMAC 기반 결정론적 RNG ──
// 한 nonce 안에서 무제한 float 생성 (round로 32바이트씩 확장). 완전 재현 가능.
function makeRng(serverSeed, clientSeed, nonce) {
  let round = 0, buf = null, idx = 0;
  return function rng() {
    if (!buf || idx >= 8) { // sha256 digest = 32B = 8 × uint32
      buf = crypto.createHmac('sha256', serverSeed)
        .update(`${clientSeed}:${nonce}:${round}`).digest();
      round++; idx = 0;
    }
    const val = buf.readUInt32BE(idx * 4) / 0x100000000;
    idx++;
    return val; // [0, 1)
  };
}

// ── 시드 보장(없으면 생성) ──
function ensure(uid) {
  let s = queries.getFairness.get(uid);
  if (!s) {
    const serverSeed = randomSeed();
    queries.setFairness.run(uid, serverSeed, sha256(serverSeed), defaultClientSeed());
    s = queries.getFairness.get(uid);
  }
  return s;
}

// ── 게임 시작 시 호출: 현재 nonce 소비 + rng 발급 ──
// 반환 nonce는 이번 판에 쓰인 값 (다음 판은 +1)
function draw(uid) {
  const s = ensure(uid);
  const nonce = s.nonce;
  queries.bumpFairnessNonce.run(uid); // nonce += 1
  return {
    rng: makeRng(s.server_seed, s.client_seed, nonce),
    serverSeedHash: s.server_seed_hash,
    clientSeed: s.client_seed,
    nonce,
  };
}

// ── 현재 시드 정보 조회 (서버시드 원본은 절대 노출 안 함) ──
function info(uid) {
  const s = ensure(uid);
  return {
    serverSeedHash: s.server_seed_hash,
    clientSeed: s.client_seed,
    nonce: s.nonce,
    prev: s.prev_server_seed ? {
      serverSeed: s.prev_server_seed,
      serverSeedHash: s.prev_server_seed_hash,
      clientSeed: s.prev_client_seed,
      rounds: s.prev_nonce, // 이전 시드로 돌린 판 수
    } : null,
  };
}

// ── 시드 회전(reveal): 현재 서버시드 공개 + 새 시드 커밋 ──
// newClientSeed 주면 클라시드도 교체(빈값이면 기존 유지). nonce는 0으로 리셋.
function rotate(uid, newClientSeed) {
  const s = ensure(uid);
  const nextServer = randomSeed();
  const nextClient = (newClientSeed && newClientSeed.trim()) ? newClientSeed.trim().slice(0, 64) : s.client_seed;
  queries.rotateFairness.run(
    nextServer, sha256(nextServer), nextClient,        // 새 활성 시드
    s.server_seed, s.server_seed_hash, s.client_seed, s.nonce, // prev로 이동(공개)
    uid,
  );
  return {
    revealed: { serverSeed: s.server_seed, serverSeedHash: s.server_seed_hash, clientSeed: s.client_seed, rounds: s.nonce },
    next: { serverSeedHash: sha256(nextServer), clientSeed: nextClient },
  };
}

// ── 임베드 한 줄 푸터 ──
function footer(fair) {
  if (!fair) return '🔒 Provably Fair';
  return `🔒 Provably Fair · 서버해시 ${fair.serverSeedHash.slice(0, 16)}… · 클라 ${fair.clientSeed} · #${fair.nonce}`;
}

// ── 검증 헬퍼: 공개된 시드로 특정 nonce의 첫 N개 float 재현 ──
function reproduce(serverSeed, clientSeed, nonce, count = 5) {
  const rng = makeRng(serverSeed, clientSeed, nonce);
  const out = [];
  for (let i = 0; i < count; i++) out.push(rng());
  return out;
}

// ============================================================
// 라운드 시드 (공유 게임: 바카라 슈 · 경마 레이스)
//  개인 nonce 대신 "라운드 1개 = 시드 1개". 라운드 시작 시 해시 공개, 종료 후 시드 공개.
//  바카라 슈는 전 길드 공유 → globalDb. 경마 레이스는 길드별 → 현재 컨텍스트 db.
// ============================================================
const _gRoundGet    = globalDb.prepare("SELECT * FROM fairness_rounds WHERE game_key = ? AND round_id = ?");
const _gRoundSet    = globalDb.prepare("INSERT OR REPLACE INTO fairness_rounds (game_key, round_id, server_seed, server_seed_hash, revealed) VALUES (?, ?, ?, ?, 0)");
const _gRoundReveal = globalDb.prepare("UPDATE fairness_rounds SET revealed = 1 WHERE game_key = ? AND round_id = ?");
function roundStore(useGlobal) {
  return useGlobal
    ? { get: _gRoundGet, set: _gRoundSet, reveal: _gRoundReveal }
    : { get: queries.getFairRound, set: queries.setFairRound, reveal: queries.revealFairRound };
}

// 라운드 시작: 시드 생성+커밋(idempotent). { rng, serverSeedHash, roundId } 반환.
function roundCommit(gameKey, roundId, useGlobal) {
  const st = roundStore(useGlobal);
  let row = st.get.get(gameKey, String(roundId));
  if (!row) {
    const seed = randomSeed();
    st.set.run(gameKey, String(roundId), seed, sha256(seed));
    row = st.get.get(gameKey, String(roundId));
  }
  return { rng: makeRng(row.server_seed, gameKey, roundId), serverSeedHash: row.server_seed_hash, roundId: String(roundId) };
}

// 라운드 rng 재생성 (재시작/재개용 — 커밋 안 함, 없으면 null)
function roundRng(gameKey, roundId, useGlobal) {
  const row = roundStore(useGlobal).get.get(gameKey, String(roundId));
  return row ? makeRng(row.server_seed, gameKey, roundId) : null;
}

// 라운드 종료: 시드 공개(reveal). { serverSeed, serverSeedHash } 반환.
function roundReveal(gameKey, roundId, useGlobal) {
  const st = roundStore(useGlobal);
  const row = st.get.get(gameKey, String(roundId));
  if (!row) return null;
  st.reveal.run(gameKey, String(roundId));
  return { serverSeed: row.server_seed, serverSeedHash: row.server_seed_hash, roundId: String(roundId) };
}

function roundInfo(gameKey, roundId, useGlobal) {
  const row = roundStore(useGlobal).get.get(gameKey, String(roundId));
  if (!row) return null;
  return { serverSeedHash: row.server_seed_hash, serverSeed: row.revealed ? row.server_seed : null, revealed: !!row.revealed };
}

// 라운드용 임베드 한 줄 (진행 중 = 해시만, 종료 = 시드 공개)
function roundFooter(gameKey, roundId, useGlobal) {
  const i = roundInfo(gameKey, roundId, useGlobal);
  if (!i) return '🔒 Provably Fair';
  return i.revealed
    ? `🔓 Provably Fair · 시드 공개됨 ${i.serverSeed.slice(0, 16)}… (SHA256=커밋해시 검증 가능)`
    : `🔒 Provably Fair · 라운드 서버해시 ${i.serverSeedHash.slice(0, 16)}… (종료 후 시드 공개)`;
}

module.exports = {
  sha256, randomSeed, makeRng, draw, info, rotate, footer, reproduce, ensure,
  roundCommit, roundRng, roundReveal, roundInfo, roundFooter,
};
