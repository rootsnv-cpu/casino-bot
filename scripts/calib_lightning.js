'use strict';
// XXXtreme Lightning Baccarat 캘리브레이션 시뮬 — RTP 목표 ~93% (무제한 배수 유지, 확률로 조정)
// 실제 rng-engine의 슈/딜 룰 사용. 라이트닝 카드=특정 카드면(rank+suit) count장, 매칭 시 배수 곱.
const eng = require('/opt/casino-bot/src/rng-engine');

// ── 튜닝 파라미터 ──
const P = {
  // 라이트닝 카드 장수 분포 (4~8장) — [4,5,6,7,8] 가중치
  cardCountWeights: { 4: 19, 5: 22, 6: 23, 7: 20, 8: 16 },
  // 배수 값 분포 (2,3,4,5,8,10) — 가중치 (고배수 희소 → RTP 억제)
  multWeights: { 2: 40, 3: 23, 4: 15, 5: 10, 8: 7, 10: 5 },
  // 베이스 배당 (winnings per unit) — player 1:1, banker 3%커미션, tie
  baseOdds: { player: 1.0, banker: 0.97, tie: 2.85 },
  fee: 0.5, // 메인베팅 50% 수수료
};

const FACES = [];
for (const r of ['A','2','3','4','5','6','7','8','9','T','J','Q','K']) for (const s of ['H','D','C','S']) FACES.push(r+s);

function weightedPick(weights, rng) {
  let tot = 0; for (const k in weights) tot += weights[k];
  let x = rng() * tot;
  for (const k in weights) { x -= weights[k]; if (x < 0) return parseInt(k, 10); }
  return parseInt(Object.keys(weights)[0], 10);
}

// count장 서로 다른 카드면 뽑고 각자 배수 부여 → Map(face -> mult)
function genLightning(rng) {
  const count = weightedPick(P.cardCountWeights, rng);
  const pool = FACES.slice();
  const map = new Map();
  for (let i = 0; i < count; i++) {
    const j = Math.floor(rng() * pool.length);
    const face = pool.splice(j, 1)[0];
    map.set(face, weightedPick(P.multWeights, rng));
  }
  return map;
}

// 이긴 손패 카드들의 라이트닝 매칭 배수 곱 (없으면 1)
function multProduct(cards, lightning) {
  let m = 1;
  for (const c of cards) { const lm = lightning.get(c); if (lm) m *= lm; }
  return m;
}

function simulate(N) {
  let shoe = eng.createShoe();
  const stake = { player: 0, banker: 0, tie: 0 };
  const ret   = { player: 0, banker: 0, tie: 0 };
  let maxMult = { player: 1, banker: 1, tie: 1 };
  const feeMul = 1 + P.fee;

  for (let i = 0; i < N; i++) {
    if (shoe.needsReshuffle) shoe = eng.createShoe();
    const res = eng.dealGame(shoe);
    const L = genLightning(Math.random);

    // 각 베팅 타입에 1유닛씩 (독립)
    for (const bt of ['player', 'banker', 'tie']) {
      stake[bt] += feeMul; // 스테이크 = 1 + 수수료
      if (res.winner === bt) {
        let mp;
        if (bt === 'tie') mp = multProduct([...res.playerCards, ...res.bankerCards], L);
        else mp = multProduct(bt === 'player' ? res.playerCards : res.bankerCards, L);
        const winnings = P.baseOdds[bt] * mp;      // 배수는 winnings에 적용
        ret[bt] += 1 + winnings;                    // 원금 + 당첨금
        if (mp > maxMult[bt]) maxMult[bt] = mp;
      } else if (res.winner === 'tie' && (bt === 'player' || bt === 'banker')) {
        ret[bt] += 1; // 타이 시 P/B 푸시(원금 반환)
      }
      // 그 외 패배: 0
    }
  }
  return { stake, ret, maxMult };
}

const N = parseInt(process.argv[2] || '3000000', 10);
console.log(`시뮬 ${N.toLocaleString()} 라운드 · 수수료 ${P.fee*100}% · 배수 무제한`);
console.log('배수분포:', JSON.stringify(P.multWeights), '장수:', JSON.stringify(P.cardCountWeights), '타이베이스:', P.baseOdds.tie);
const t0 = Date.now();
const { stake, ret, maxMult } = simulate(N);
for (const bt of ['player', 'banker', 'tie']) {
  const rtp = (ret[bt] / stake[bt] * 100);
  console.log(`  ${bt.padEnd(7)} RTP=${rtp.toFixed(2)}%  (스테이크당 반환 ${(ret[bt]/stake[bt]).toFixed(4)})  최대배수 x${maxMult[bt].toLocaleString()}`);
}
console.log(`소요 ${((Date.now()-t0)/1000).toFixed(1)}s`);
