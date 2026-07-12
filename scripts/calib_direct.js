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

// 2) FS 세션 직접 시뮬 v3 — 선형근사 제거 (썬더 누적멀티 비선형 대응)
//    자연진입: 베이스 패스에서 수집한 fsCount 실분포로 시작 스핀수 샘플링
//    구매진입: rollBuyScatters(88/10/2%)로 시작 스핀수 샘플링
const S0 = game.scatter.freespins;
const natDist = []; // 자연진입 스핀수 표본 (base 패스에서 채움 — 아래서 재수집)
{
  // base 패스에서 natSpinsSum만 모았으므로 분포 재수집 (가볍게 30만 스핀)
  const rngD = makeRng(0xD157 ^ gid.length * 7919);
  for (let i = 0; i < 300000 && natDist.length < 3000; i++) {
    const r = eng.playSpin(gid, { rng: rngD });
    if (r.fsTriggered) natDist.push(r.fsCount);
  }
  if (!natDist.length) natDist.push(S0);
}
const rng2 = makeRng(0xF5F5 ^ gid.length * 40503);
let natSum = 0, buySum = 0, retrig = 0;
for (let i = 0; i < FS_SESS; i++) {
  // 자연진입 세션
  const sN = eng.createFsSession(gid, { rng: rng2, spins: natDist[Math.floor(rng2() * natDist.length)] });
  while (!sN.done) sN.spin();
  natSum += sN.totalWin;
  // 구매진입 세션
  const roll = eng.rollBuyScatters(gid, rng2);
  const sB = eng.createFsSession(gid, { rng: rng2, spins: roll.spins });
  while (!sB.done) sB.spin();
  buySum += sB.totalWin;
  if (sB.total > roll.spins) retrig++;
}
const natFsEV = natSum / FS_SESS; // 자연진입 세션 EV (raw, 실분포)
const buyFsEV = buySum / FS_SESS; // 구매진입 세션 EV (raw, 추첨 반영)

const totalEV = baseEV + pTrig * natFsEV;
const calib = 0.96 / totalEV;
const buyCost = Math.max(10, Math.round((buyFsEV * calib / 0.96) * 10) / 10); // 0.1 단위

console.log(`${gid}: baseEV=${baseEV.toFixed(4)}  P(FS)=1/${(1 / pTrig).toFixed(0)}  자연평균스핀=${avgNatSpins.toFixed(2)}`);
console.log(`  자연 fsEV=x${natFsEV.toFixed(2)} · 구매 fsEV=x${buyFsEV.toFixed(2)} (각 ${FS_SESS.toLocaleString()}세션)  구매 리트리거율=${(retrig / FS_SESS * 100).toFixed(1)}%`);
console.log(`  totalEV(raw)=${totalEV.toFixed(4)} → calib=${calib.toFixed(4)}  buyCost=x${buyCost} (구매 RTP 96%)`);
