'use strict';

// 슬롯 RTP 시뮬레이터 / 캘리브레이터
// 사용:
//   node scripts/sim_slot.js                    → 전 게임 calib=1 기준 측정 + calib/구매가 제안
//   node scripts/sim_slot.js --spins 2000000    → 스핀 수 지정
//   node scripts/sim_slot.js --verify           → config의 calib 적용 상태로 최종 RTP 검증
//   node scripts/sim_slot.js --verify --rtp 90  → 관리자 RTP 90% 설정 상태 검증
//   node scripts/sim_slot.js --game thunder     → 특정 게임만

const eng = require('../src/slot-engine');

const args = process.argv.slice(2);
function argOf(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
}
const SPINS = parseInt(argOf('spins', '1000000'), 10);
const VERIFY = args.includes('--verify');
const TARGET_RTP = parseFloat(argOf('rtp', '96'));
const ONLY = argOf('game', null);

// mulberry32 — 검증된 32비트 시드 RNG (재현 가능)
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SEED_OFF = parseInt(argOf('seedoff', '0'), 10);
function seedOf(gameId) { // 게임별 고유 시드 (문자 기반 해시, --seedoff로 변경 가능)
  let h = 20260712 + SEED_OFF * 1000003;
  for (let i = 0; i < gameId.length; i++) h = Math.imul(h ^ gameId.charCodeAt(i), 2654435761);
  return h >>> 0;
}

function simGame(gameId, spins, scale) {
  const rng = makeRng(seedOf(gameId));
  let totalWin = 0, hits = 0, fsTrig = 0, fsWinSum = 0;
  let maxWin = 0, sumSq = 0;
  for (let i = 0; i < spins; i++) {
    const r = eng.playSpin(gameId, { rng, scale });
    let w = r.totalWin;
    if (r.fsTriggered) {
      fsTrig++;
      const sess = eng.createFsSession(gameId, { rng, scale, spins: r.fsCount });
      while (!sess.done) sess.spin();
      fsWinSum += sess.totalWin;
      w += sess.totalWin;
    }
    totalWin += w;
    if (w > 0) hits++;
    if (w > maxWin) maxWin = w;
    sumSq += w * w;
  }
  const rtp = totalWin / spins; // 스핀당 1베팅
  const variance = sumSq / spins - rtp * rtp;
  return {
    rtp, hitRate: hits / spins,
    fsFreq: fsTrig ? spins / fsTrig : Infinity,
    fsEV: fsTrig ? fsWinSum / fsTrig : 0,
    maxWin, stddev: Math.sqrt(variance),
  };
}

console.log(`슬롯 시뮬 — ${SPINS.toLocaleString()} 스핀/게임, 모드: ${VERIFY ? `검증 (목표RTP ${TARGET_RTP}%)` : '캘리브레이션'}`);
console.log('='.repeat(100));

const suggestions = [];
for (const gid of eng.GAME_ORDER) {
  if (ONLY && gid !== ONLY) continue;
  const game = eng.GAMES[gid];
  const scale = VERIFY ? eng.scaleOf(game, TARGET_RTP) : 1;
  const t0 = Date.now();
  const r = simGame(gid, SPINS, scale);
  const dt = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(`\n${game.emoji} ${game.name} (${gid})  [${dt}s, scale=${scale.toFixed(4)}]`);
  console.log(`  RTP        : ${(r.rtp * 100).toFixed(2)}%`);
  console.log(`  히트율      : ${(r.hitRate * 100).toFixed(1)}%`);
  console.log(`  FS 트리거   : 1/${r.fsFreq.toFixed(0)} 스핀`);
  console.log(`  FS 평균가치 : x${r.fsEV.toFixed(1)}`);
  console.log(`  최대 당첨   : x${r.maxWin.toFixed(0)}  |  표준편차 x${r.stddev.toFixed(1)}`);

  if (!VERIFY) {
    const calib = 0.96 / r.rtp;
    const buyEV = r.fsEV * calib;              // calib 적용 후 FS 기대값
    const buyCost = Math.max(10, Math.round(buyEV / 0.96)); // 구매 RTP 96%
    console.log(`  → 제안 calib   : ${calib.toFixed(4)}`);
    console.log(`  → 제안 buyCost : x${buyCost} (구매 RTP 96%)`);
    suggestions.push({ gid, calib: +calib.toFixed(4), buyCost });
  } else {
    const ok = Math.abs(r.rtp * 100 - TARGET_RTP) < 0.5;
    console.log(`  → ${ok ? '✅ 목표 RTP 일치' : '❌ 목표 RTP 이탈!'} (목표 ${TARGET_RTP}%, 오차 ${(r.rtp * 100 - TARGET_RTP).toFixed(2)}%p)`);
  }
}

if (!VERIFY && suggestions.length) {
  console.log('\n' + '='.repeat(100));
  console.log('config 반영값:');
  for (const s of suggestions) console.log(`  ${s.gid}: calib: ${s.calib}, buyCost: ${s.buyCost}`);
}
