'use strict';
// 정밀 캘리브레이션: RTP = baseEV + P(FS트리거) × FS세션EV 를 성분별 직접 측정
// (자연 트리거 대기 방식보다 FS EV 샘플이 수십 배 많아 헤비테일 게임에 정확)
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

// 1) 베이스 스핀: 순수 스핀 EV + FS 트리거 확률 (scale=1)
const rng1 = makeRng(0xB45E ^ gid.length * 2654435761);
let baseSum = 0, trig = 0;
for (let i = 0; i < BASE_SPINS; i++) {
  const r = eng.playSpin(gid, { rng: rng1 });
  baseSum += r.totalWin;
  if (r.fsTriggered) trig++;
}
const baseEV = baseSum / BASE_SPINS;
const pTrig = trig / BASE_SPINS;

// 2) FS 세션 직접 시뮬 (scale=1)
const rng2 = makeRng(0xF5F5 ^ gid.length * 40503);
let fsSum = 0;
for (let i = 0; i < FS_SESS; i++) {
  const s = eng.createFsSession(gid, { rng: rng2 });
  while (!s.done) s.spin();
  fsSum += s.totalWin;
}
const fsEV = fsSum / FS_SESS;

const totalEV = baseEV + pTrig * fsEV;
const calib = 0.96 / totalEV;
console.log(`${gid}: baseEV=${baseEV.toFixed(4)}  P(FS)=1/${(1 / pTrig).toFixed(0)}  fsEV=x${fsEV.toFixed(2)} (${FS_SESS.toLocaleString()}세션)`);
console.log(`  totalEV(raw)=${totalEV.toFixed(4)} → calib=${calib.toFixed(4)}  buyCost=x${Math.round(fsEV * calib / 0.96)}`);
