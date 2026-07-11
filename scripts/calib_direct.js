'use strict';
// 정밀 캘리브레이션 v2: RTP = baseEV + P(FS트리거) × FS세션EV 를 성분별 직접 측정
// 스캐터 개수별 스핀 차등 반영: 자연진입 평균 스핀수 + 구매 추첨(88/10/2%) 기대 스핀수로 보정
const eng = require('../src/slot-engine');

function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const gid = process.argv[2];
const BASE_SPINS = parseInt(process.argv[3] || '3000000', 10);
const FS_SESS = parseInt(process.argv[4] || '300000', 10);
const game = eng.GAMES[gid];
if (!game) { console.error('unknown game'); process.exit(1); }

// 1) 베이스 스핀: 순수 스핀 EV + FS 트리거 확률 + 자연진입 평균 스핀수 (scale=1)
const rng1 = makeRng(0xB45E ^ gid.length * 2654435761);
let baseSum = 0, trig = 0, natSpinsSum = 0;
for (let i = 0; i < BASE_SPINS; i++) {
  const r = eng.playSpin(gid, { rng: rng1 });
  baseSum += r.totalWin;
  if (r.fsTriggered) { trig++; natSpinsSum += r.fsCount; }
}
const baseEV = baseSum / BASE_SPINS;
const pTrig = trig / BASE_SPINS;
const avgNatSpins = trig ? natSpinsSum / trig : game.scatter.freespins;

// 2) FS 세션 직접 시뮬 (기본 스핀수 S0, scale=1) + 리트리거율
const S0 = game.scatter.freespins;
const rng2 = makeRng(0xF5F5 ^ gid.length * 40503);
let fsSum = 0, retrig = 0;
for (let i = 0; i < FS_SESS; i++) {
  const s = eng.createFsSession(gid, { rng: rng2 });
  while (!s.done) s.spin();
  fsSum += s.totalWin;
  if (s.total > S0) retrig++;
}
const fsEV0 = fsSum / FS_SESS; // S0 스핀 기준 세션 EV

// 3) 스핀수 비례 근사로 자연/구매 EV 산출 (스핀수 차이 ≤ +50%라 선형 근사 오차 미미)
const natFsEV = fsEV0 * (avgNatSpins / S0);
const totalEV = baseEV + pTrig * natFsEV;
const calib = 0.96 / totalEV;

const t = game.scatter.trigger;
const buySpins = 0.88 * eng.spinsForScatters(game, t) + 0.10 * eng.spinsForScatters(game, t + 1) + 0.02 * eng.spinsForScatters(game, t + 2);
const buyEV = fsEV0 * (buySpins / S0) * calib;
const buyCost = Math.max(10, Math.round(buyEV / 0.96));

console.log(`${gid}: baseEV=${baseEV.toFixed(4)}  P(FS)=1/${(1 / pTrig).toFixed(0)}  자연평균스핀=${avgNatSpins.toFixed(2)}`);
console.log(`  fsEV(S0=${S0})=x${fsEV0.toFixed(2)} (${FS_SESS.toLocaleString()}세션)  리트리거율=${(retrig / FS_SESS * 100).toFixed(1)}%`);
console.log(`  totalEV(raw)=${totalEV.toFixed(4)} → calib=${calib.toFixed(4)}  구매 기대스핀=${buySpins.toFixed(1)} → buyCost=x${buyCost}`);
