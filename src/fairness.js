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
const { db, queries } = require('./database');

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

module.exports = {
  sha256, randomSeed, makeRng, draw, info, rotate, footer, reproduce, ensure,
};
