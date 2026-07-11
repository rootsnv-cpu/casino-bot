'use strict';
// 슬롯 배포 전 스모크 테스트 (서버 실행용)
const eng = require('../src/slot-engine');

let fail = 0;
function check(name, cond) {
  console.log((cond ? '  ✅ ' : '  ❌ ') + name);
  if (!cond) fail++;
}

// 1) 엔진: 게임별 2만 스핀 + FS 세션
for (const gid of eng.GAME_ORDER) {
  const game = eng.GAMES[gid];
  const scale = eng.scaleOf(game, 96);
  let w = 0, fsTrig = 0, bad = 0;
  for (let i = 0; i < 20000; i++) {
    const r = eng.playSpin(gid, { scale });
    if (!Number.isFinite(r.totalWin) || r.totalWin < 0) bad++;
    if (!r.frames || !r.frames.length) bad++;
    w += r.totalWin;
    if (r.fsTriggered) {
      fsTrig++;
      const s = eng.createFsSession(gid, { scale });
      let guard = 0;
      while (!s.done && guard++ < 200) s.spin();
      if (!Number.isFinite(s.totalWin) || s.totalWin < 0 || !s.done) bad++;
      w += s.totalWin;
    }
  }
  console.log(`${game.emoji} ${gid}: RTP~${(w / 200).toFixed(1)}% · FS ${fsTrig}회 · 오류 ${bad}`);
  check(gid + ' 엔진 무결성', bad === 0);
}

// 2) RTP 스케일 반영 (90% 설정 시 배당표 축소)
const g = eng.GAMES.sugarpop;
check('RTP 스케일 계산', Math.abs(eng.scaleOf(g, 90) / eng.scaleOf(g, 96) - 90 / 96) < 1e-9);
check('배당표 표시 스케일', eng.displayPay(10, eng.scaleOf(g, 96)) > eng.displayPay(10, eng.scaleOf(g, 90)));

// 3) 캔버스 렌더 (서버 폰트 포함)
const cv = require('../src/slot-canvas');
for (const gid of eng.GAME_ORDER) {
  const r = eng.playSpin(gid, { scale: 1 });
  const buf = cv.drawSlotCanvas({
    game: eng.GAMES[gid], frame: r.frames[r.frames.length - 1],
    hud: { bet: 10000, balance: 1234567, win: 5000, totalWin: 10000, fsLeft: 3, fsTotal: 10, mode: 'fs', accum: 5 },
  });
  check(gid + ' 캔버스 (' + buf.length + 'B)', buf.length > 20000);
}
const spinBuf = cv.drawSlotCanvas({ game: g, frame: null, hud: { bet: 1000, balance: 1, mode: 'spin' }, spinning: true });
check('스피닝 프레임', spinBuf.length > 10000);

// 4) 커맨드 모듈 로드 (DB 마이그레이션 트리거 포함)
const cmd = require('../src/commands/슬롯.js');
check('커맨드 이름', cmd.data && cmd.data.name === '슬롯');
check('핸들러 존재', typeof cmd.handleButton === 'function' && typeof cmd.handleSelect === 'function'
  && typeof cmd.handleModal === 'function' && typeof cmd.startSweeper === 'function');

// 5) slot_games 테이블 생성 확인 (전 길드 DB)
const { queries, runWithGuild, listGuildDbIds } = require('../src/database');
let tableOk = 0, guilds = 0;
for (const gid of listGuildDbIds()) {
  guilds++;
  runWithGuild(gid, () => {
    try { queries.getSlot.get('0'); tableOk++; } catch (e) { console.log('  ❌ 테이블 누락:', gid, e.message); }
  });
}
check(`slot_games 테이블 (${tableOk}/${guilds} 길드)`, tableOk === guilds && guilds > 0);

console.log(fail === 0 ? '\n🎉 ALL PASS' : `\n💥 ${fail}개 실패`);
process.exit(fail === 0 ? 0 : 1);
