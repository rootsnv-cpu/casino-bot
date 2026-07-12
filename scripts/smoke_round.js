'use strict';
// 라운드 시드(공유게임) 재현성 스모크 — 바카라 슈 / 경마 레이스
const fairness = require('../src/fairness');
const { runWithGuild, listGuildDbIds, globalDb } = require('../src/database');
const { createShoe, dealGame } = require('../src/rng-engine');
const { HorseManager } = require('../src/horse');

const GUILD = listGuildDbIds()[0];
let fail = 0;
const ck = (n, c) => { console.log((c ? '  ✅ ' : '  ❌ ') + n); if (!c) fail++; };

// 1) 바카라 슈 (글로벌) — 커밋→재현→reveal→SHA256
const rid = 'test-shoe-' + Date.now();
const c1 = fairness.roundCommit('baccarat', rid, true);
const shoe1 = createShoe(c1.rng);
const shoe2 = createShoe(fairness.roundRng('baccarat', rid, true));
ck('바카라 슈 셔플 재현(동일 시드)', JSON.stringify(shoe1.cards) === JSON.stringify(shoe2.cards));
// 딜 결과도 재현 (같은 슈 → 같은 카드)
const s1 = createShoe(fairness.roundRng('baccarat', rid, true));
const s2 = createShoe(fairness.roundRng('baccarat', rid, true));
const g1 = dealGame(s1), g2 = dealGame(s2);
ck('바카라 딜 결과 재현', g1.winner === g2.winner && JSON.stringify(g1.playerCards) === JSON.stringify(g2.playerCards));
const rev = fairness.roundReveal('baccarat', rid, true);
ck('바카라 시드 공개 SHA256 == 커밋해시', fairness.sha256(rev.serverSeed) === c1.serverSeedHash);
ck('reveal 후 info.revealed', fairness.roundInfo('baccarat', rid, true).revealed === true);
globalDb.prepare("DELETE FROM fairness_rounds WHERE game_key='baccarat' AND round_id=?").run(rid);

// 2) 경마 레이스 (길드) — 말 라인업+승자 완전 재현
runWithGuild(GUILD, () => {
  const hm = new HorseManager();
  const cfg = { numHorses: 6, houseEdge: 0.1, betWindowSec: 30 };
  const raceId = 'test-race-' + Date.now();

  const rc = fairness.roundCommit('horse', raceId, false);
  const horsesA = hm.buildHorses(cfg, rc.rng);
  const winnerA = hm.pickWinner(horsesA, rc.rng); // buildHorses가 소비한 rng 이어서

  // 재현: 공개될 시드로 처음부터 (buildHorses→pickWinner 순서 동일)
  const rng2 = fairness.roundRng('horse', raceId, false);
  const horsesB = hm.buildHorses(cfg, rng2);
  const winnerB = hm.pickWinner(horsesB, rng2);

  ck('경마 말 라인업 재현', JSON.stringify(horsesA) === JSON.stringify(horsesB));
  ck('경마 승자 재현', winnerA === winnerB);

  const hrev = fairness.roundReveal('horse', raceId, false);
  ck('경마 시드 공개 SHA256 == 커밋해시', fairness.sha256(hrev.serverSeed) === rc.serverSeedHash);
  require('../src/database').db.prepare("DELETE FROM fairness_rounds WHERE game_key='horse' AND round_id=?").run(raceId);
});

// 3) fairness_rounds 테이블 (글로벌 + 전 길드)
let ok = 0, tot = 0;
try { globalDb.prepare("SELECT 1 FROM fairness_rounds LIMIT 1").get(); ok++; } catch (e) { console.log('  글로벌 테이블 없음:', e.message); }
tot++;
for (const gid of listGuildDbIds()) { tot++; runWithGuild(gid, () => { try { require('../src/database').queries.getFairRound.get('x', 'y'); ok++; } catch (e) {} }); }
ck(`fairness_rounds 테이블 ${ok}/${tot} (글로벌+길드)`, ok === tot);

console.log(fail === 0 ? '\n🎉 라운드 시드 ALL PASS' : `\n💥 ${fail}개 실패`);
process.exit(fail ? 1 : 0);
