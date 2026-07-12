'use strict';
// Provably Fair 종합 스모크 (서버 실행, 더미유저 청소)
const fairness = require('../src/fairness');
const { db, queries, runWithGuild, listGuildDbIds } = require('../src/database');
const eng = require('../src/slot-engine');
const bj = require('../src/blackjack');

const GUILD = listGuildDbIds()[0];
const UID = 'fairtest_' + Date.now();
let fail = 0;
const ck = (n, c) => { console.log((c ? '  ✅ ' : '  ❌ ') + n); if (!c) fail++; };

runWithGuild(GUILD, () => {
  // 1) nonce 증가
  const d0 = fairness.draw(UID);
  const d1 = fairness.draw(UID);
  ck('draw nonce 0→1 증가', d0.nonce === 0 && d1.nonce === 1);

  const inf = fairness.info(UID);
  ck('info nonce=2, 해시 64자', inf.nonce === 2 && inf.serverSeedHash.length === 64);
  const clientBefore = inf.clientSeed;

  // 2) 회전 시 시드 공개 + SHA256 검증
  const rot = fairness.rotate(UID);
  ck('rotate 서버시드 공개(64자)', rot.revealed.serverSeed.length === 64);
  ck('공개 시드 SHA256 == 커밋 해시', fairness.sha256(rot.revealed.serverSeed) === rot.revealed.serverSeedHash);
  ck('회전 후 nonce=0 리셋', fairness.info(UID).nonce === 0);

  // 3) 공개 시드로 재현 (같은 파라미터 → 동일 시퀀스)
  const a = [], b = [];
  const rA = fairness.makeRng(rot.revealed.serverSeed, clientBefore, 0);
  const rB = fairness.makeRng(rot.revealed.serverSeed, clientBefore, 0);
  for (let i = 0; i < 8; i++) { a.push(rA()); b.push(rB()); }
  ck('공개 시드 결과 재현 일치', JSON.stringify(a) === JSON.stringify(b));

  // 4) 게임별 rng 주입 결정론
  const seed = 'deadbeefcafe', cl = 'client1', N = 3;
  const sA = eng.playSpin('thunder', { scale: 1, rng: fairness.makeRng(seed, cl, N) });
  const sB = eng.playSpin('thunder', { scale: 1, rng: fairness.makeRng(seed, cl, N) });
  ck('슬롯 재현', sA.totalWin === sB.totalWin && sA.scatters === sB.scatters);

  const dA = bj.makeDeck(fairness.makeRng(seed, cl, N));
  const dB = bj.makeDeck(fairness.makeRng(seed, cl, N));
  ck('블랙잭 덱 재현', JSON.stringify(dA) === JSON.stringify(dB));

  // 5) 커맨드 로드
  const cmds = ['공정성', '슬롯', '홀짝', '하이로우', '블랙잭', '로또'];
  let loadOk = 0;
  for (const c of cmds) {
    try { const m = require('../src/commands/' + c + '.js'); if (m.data && m.data.name) loadOk++; }
    catch (e) { console.log('  로드실패', c, e.message); }
  }
  ck(`커맨드 로드 ${loadOk}/${cmds.length}`, loadOk === cmds.length);

  // 청소
  db.prepare('DELETE FROM fairness_seeds WHERE discord_id = ?').run(UID);
  ck('더미 청소', !queries.getFairness.get(UID));
});

// 6) 전 길드 테이블 생성 확인
let t = 0, g = 0;
for (const gid of listGuildDbIds()) { g++; runWithGuild(gid, () => { try { queries.getFairness.get('0'); t++; } catch (e) {} }); }
ck(`fairness_seeds 테이블 ${t}/${g} 길드`, t === g && g > 0);

console.log(fail === 0 ? '\n🎉 Provably Fair ALL PASS' : `\n💥 ${fail}개 실패`);
process.exit(fail ? 1 : 0);
