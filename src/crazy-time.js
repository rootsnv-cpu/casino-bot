'use strict';

// 🎡 Crazy Time (Evolution) RNG 버전 — 라운드제 자동 반복 엔진.
//  머니휠 54칸 + Top Slot + 보너스 4종. prag_rounds/prag_bets 재사용(game_id=crazy-time-1).
//  정산 = bankSettle 제로섬. 당첨 절대 상한 1억P. 배수 캡 없음.
const EventEmitter = require('events');
const { db, queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('./database');
const { chargeGameTax, bankSettle, applyPayoutBonus } = require('./bank');
const fairness = require('./fairness');

const GAME_ID   = 'crazy-time-1';
const GAME_NAME = '🎡 Crazy Time';
const BETTING_MS      = 30_000;   // 기본 베팅시간(설정 crazy_betting_sec 로 오버라이드)

// 베팅 윈도우(ms). 엔진은 전역 단일 루프라 메인(LEGACY) 길드 설정을 전역값으로 사용.
// 설정 없음/범위밖(5~300s)이면 기본 30초. 읽기 실패해도 폴백 → 루프 절대 안 죽음.
function bettingMs() {
  try {
    const v = runWithGuild(LEGACY_GUILD, () => {
      const r = queries.getSetting.get('crazy_betting_sec');
      return r && r.value != null ? parseInt(r.value) : 0;
    });
    return (Number.isFinite(v) && v >= 5 && v <= 300) ? v * 1000 : BETTING_MS;
  } catch { return BETTING_MS; }
}
const BONUS_SELECT_MS = 30_000;   // 보너스 선택 대기(미선택 자동)
const RESULT_DELAY    = 8_000;
const MAX_PAYOUT      = 100_000_000; // 당첨 절대 상한 1억P

const WHEEL = [].concat(
  Array(21).fill('1'), Array(13).fill('2'), Array(7).fill('5'), Array(4).fill('10'),
  Array(4).fill('coinflip'), Array(2).fill('pachinko'), Array(2).fill('cashhunt'), Array(1).fill('crazytime')
);
const NUM_PAYOUT = { '1': 1, '2': 2, '5': 5, '10': 10 };
const BET_SPOTS  = ['1', '2', '5', '10', 'coinflip', 'pachinko', 'cashhunt', 'crazytime'];
const BONUS_SEGS = ['coinflip', 'pachinko', 'cashhunt', 'crazytime'];
const TOPSLOT_MULTS  = [1, 2, 2, 3, 3, 3, 4, 5, 5, 7];
// 보너스 배수 풀 (7단계 시뮬 캘리브 예정 — 지금은 임시값)
const CF_MULTS       = [3, 5, 7, 10, 15, 20, 25, 30, 40, 90];       // 코인플립 색별
const CH_MULTS       = [2, 3, 5, 7, 10, 15, 20, 25, 30, 50, 100]; // 보물상자
const CT_MULTS       = [10, 15, 20, 25, 30, 40, 50, 60, 75, 80]; // 크레이지타임 초기(DOUBLE/TRIPLE 증폭)
const PACHINKO_MULTS = [3, 5, 7, 10, 12, 18, 22, 28, 40, 60];
const CASHHUNT_BOXES = 12;

class CrazyTimePoller extends EventEmitter {
  constructor() {
    super();
    this._running = false; this._bettingOpen = false; this._currentRound = null;
    this._roundHash = null; this._history = [];
  }
  start() { this._running = true; this.emit('connected'); console.log('[CrazyTime] 게임 루프 시작'); this._loop().catch(e => console.error('[CrazyTime] 루프 에러:', e)); }
  stop()  { this._running = false; this._bettingOpen = false; console.log('[CrazyTime] 게임 루프 중단'); }
  _sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  async _loop() { while (this._running) { await this._runRound(); } }
  getGameState(id) { if (id !== GAME_ID) return null; return { bettingOpen: this._bettingOpen, currentRound: this._currentRound, gameType: 'crazytime', minBet: 10, maxBet: 5000000 }; }
  getGame(id) { return id === GAME_ID ? queries.getPragGame.get(GAME_ID) : null; }
  addTable() {} removeTable() {}

  _spin(roundId) {
    let rng;
    try { const c = fairness.roundCommit('crazytime', roundId, true); this._roundHash = c.serverSeedHash; rng = c.rng; }
    catch (e) { console.error('[CrazyTime] 시드 실패, 폴백:', e.message); this._roundHash = null; rng = Math.random; }
    const seg    = WHEEL[Math.floor(rng() * WHEEL.length)];
    const tsSpot = BET_SPOTS[Math.floor(rng() * BET_SPOTS.length)];
    const tsMult = TOPSLOT_MULTS[Math.floor(rng() * TOPSLOT_MULTS.length)];
    return { seg, tsSpot, tsMult, rng };
  }

  // ── 보너스 결과 생성 (결정론 rng) ──
  _genBonusResult(seg, rng) {
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    if (seg === 'coinflip') {
      return { type: 'coinflip', resultColor: rng() < 0.5 ? 'red' : 'blue', red: pick(CF_MULTS), blue: pick(CF_MULTS) };
    }
    if (seg === 'cashhunt') {
      return { type: 'cashhunt', boxes: Array.from({ length: CASHHUNT_BOXES }, () => pick(CH_MULTS)) };
    }
    if (seg === 'pachinko') {
      let mult = pick(PACHINKO_MULTS); let guard = 0;
      while (rng() < 0.15 && guard++ < 8) mult *= 2;   // DOUBLE 재낙하
      return { type: 'pachinko', mult: Math.min(mult, 10000) };
    }
    // crazytime — 3색 배수 + DOUBLE/TRIPLE 재스핀 누적
    let mults = { blue: pick(CT_MULTS), green: pick(CT_MULTS), yellow: pick(CT_MULTS) };
    let flag = ''; let guard = 0;
    while (guard++ < 10) {
      const r = rng();
      if (r < 0.10)      { mults = { blue: mults.blue * 2, green: mults.green * 2, yellow: mults.yellow * 2 }; flag = 'DOUBLE'; }
      else if (r < 0.14) { mults = { blue: mults.blue * 3, green: mults.green * 3, yellow: mults.yellow * 3 }; flag = 'TRIPLE'; }
      else break;
    }
    for (const k of ['blue', 'green', 'yellow']) mults[k] = Math.min(mults[k], 20000);
    return { type: 'crazytime', mults, flag };
  }

  // ── 유저 보너스 선택 수집 (index 버튼 핸들러 → 호출) ──
  setBonusChoice(guildId, discordId, roundId, seg, choice) {
    try {
      const changes = runWithGuild(guildId, () => {
        const r = db.prepare("UPDATE prag_bets SET bonus_choice = ? WHERE game_id = ? AND round_id = ? AND discord_id = ? AND bet_type = ?")
          .run(String(choice), GAME_ID, roundId, discordId, seg);
        return r.changes;
      });
      return changes > 0;
    } catch (e) { console.error('[CrazyTime] 선택 저장 실패:', e.message); return false; }
  }

  _autoFillChoices(roundId, seg, rng) {
    const bets = db.prepare("SELECT id FROM prag_bets WHERE game_id = ? AND round_id = ? AND bet_type = ? AND (bonus_choice IS NULL OR bonus_choice = '')").all(GAME_ID, roundId, seg);
    for (const b of bets) {
      let choice;
      if (seg === 'coinflip')      choice = rng() < 0.5 ? 'red' : 'blue';
      else if (seg === 'crazytime') choice = ['blue', 'green', 'yellow'][Math.floor(rng() * 3)];
      else if (seg === 'cashhunt')  choice = String(Math.floor(rng() * CASHHUNT_BOXES));
      else continue;
      db.prepare("UPDATE prag_bets SET bonus_choice = ? WHERE id = ?").run(choice, b.id);
    }
  }

  async _runBonus(seg, roundId, rng) {
    const result = this._genBonusResult(seg, rng); // 결과 미리 확정(공정성)
    this.emit('bonus_open', { gameId: GAME_ID, gameName: GAME_NAME, roundId, seg, selectMs: BONUS_SELECT_MS });
    if (seg !== 'pachinko') {          // 파친코는 선택 없음(자동)
      await this._sleep(BONUS_SELECT_MS);
      if (!this._running) return result;
      for (const gid of listGuildDbIds()) runWithGuild(gid, () => this._autoFillChoices(roundId, seg, rng));
    }
    this.emit('bonus_result', { gameId: GAME_ID, gameName: GAME_NAME, roundId, seg, result });
    return result;
  }

  async _runRound() {
    if (!this._running) return;
    const roundId = `CT-${Date.now()}`;
    this._currentRound = roundId; this._bettingOpen = true;
    for (const gid of listGuildDbIds()) runWithGuild(gid, () => queries.createRound.run(GAME_ID, roundId));

    const betMs = bettingMs();
    this.emit('betting_open', { gameId: GAME_ID, gameName: GAME_NAME, roundId, timeMs: betMs, roundHash: this._roundHash, history: [...this._history] });
    await this._sleep(betMs);
    if (!this._running) return;

    this._bettingOpen = false;
    this.emit('betting_closed', { gameId: GAME_ID, roundId });

    const { seg, tsSpot, tsMult, rng } = this._spin(roundId);
    for (const gid of listGuildDbIds()) runWithGuild(gid, () => queries.updateRoundResult.run(seg, JSON.stringify({ seg, tsSpot, tsMult }), GAME_ID, roundId));
    this.emit('spin_result', { gameId: GAME_ID, gameName: GAME_NAME, roundId, seg, tsSpot, tsMult, history: [...this._history] });

    let bonusResult = null;
    if (BONUS_SEGS.includes(seg)) bonusResult = await this._runBonus(seg, roundId, rng);
    if (!this._running) return;

    try { this._settleBets(roundId, seg, tsSpot, tsMult, bonusResult); }
    catch (e) { console.error('[CrazyTime] 정산 오류:', e.message); }

    this._history.push(seg); if (this._history.length > 30) this._history.shift();
    this.emit('game_result', { gameId: GAME_ID, gameName: GAME_NAME, roundId, seg, tsSpot, tsMult, bonusResult, history: [...this._history] });
    try { fairness.roundReveal('crazytime', roundId, true); } catch (_) {}
    await this._sleep(RESULT_DELAY);
  }

  _settleBets(roundId, seg, tsSpot, tsMult, bonusResult) {
    for (const gid of listGuildDbIds()) runWithGuild(gid, () => this._settleForGuild(roundId, seg, tsSpot, tsMult, bonusResult));
  }

  // 보너스 bet의 유저별 배수 계산
  _bonusMultFor(seg, bet, bonusResult) {
    if (!bonusResult) return 0;
    const choice = bet.bonus_choice;
    if (seg === 'coinflip')  return (choice && choice === bonusResult.resultColor) ? (bonusResult[choice] || 0) : 0; // 예측 맞추기
    if (seg === 'crazytime') return (choice && bonusResult.mults[choice]) ? bonusResult.mults[choice] : 0;           // 선택색 무조건
    if (seg === 'cashhunt')  { const i = Number(choice); return (Number.isInteger(i) && bonusResult.boxes[i]) ? bonusResult.boxes[i] : 0; }
    if (seg === 'pachinko')  return bonusResult.mult || 0; // 전원 동일
    return 0;
  }

  _settleForGuild(roundId, seg, tsSpot, tsMult, bonusResult) {
    const bets = queries.getUnsettledBets.all(GAME_ID, roundId);
    if (!bets.length) return;
    db.transaction(() => {
      for (const bet of bets) {
        let betResult = 'lose', payout = 0, mult = 0;
        if (bet.bet_type === seg) {
          if (NUM_PAYOUT[seg] !== undefined) {
            mult = NUM_PAYOUT[seg];
            if (tsSpot === seg) mult *= tsMult;
            payout = Math.min(bet.amount * (1 + mult), MAX_PAYOUT); betResult = 'win';
          } else {
            mult = this._bonusMultFor(seg, bet, bonusResult);
            payout = mult > 0 ? Math.min(bet.amount * (1 + mult), MAX_PAYOUT) : 0;
            betResult = mult > 0 ? 'win' : 'lose';
          }
        }
        queries.settleBet.run(betResult, payout, bet.id);
        if (payout > 0) {
          payout = applyPayoutBonus(db, bet.discord_id, payout, bet.amount);
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payout, bet.discord_id);
          const netWin = payout - bet.amount;
          if (netWin > 0) chargeGameTax(db, queries, bet.discord_id, netWin);
          bankSettle(db, queries, netWin, '크레이지타임 승리 정산');
        } else if (betResult === 'lose') {
          bankSettle(db, queries, -bet.amount, '크레이지타임 패배 정산');
        }
        const user = queries.getUser.get(bet.discord_id);
        if (user) queries.logTransaction.run(user.id, 'prag_settle', payout - bet.amount, user.balance, `크레이지타임 정산 (${bet.bet_type} → ${seg}${mult > 1 ? ` x${mult}` : ''})`, `prag_${roundId}`);
        const uu = queries.getUser.get(bet.discord_id);
        this.emit('bet_result', { discordId: bet.discord_id, gameId: GAME_ID, roundId, betType: bet.bet_type, amount: bet.amount, result: betResult, payout, mult, seg, balance: uu ? uu.balance : null });
      }
    })();
  }
}

module.exports = { CrazyTimePoller, GAME_ID, GAME_NAME, WHEEL, NUM_PAYOUT, BET_SPOTS, BONUS_SEGS, TOPSLOT_MULTS, CASHHUNT_BOXES };