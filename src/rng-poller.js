'use strict';

const EventEmitter = require('events');
const { db, queries, runWithGuild, listGuildDbIds } = require('./database');
const { chargeGameTax, bankDeposit } = require('./bank');
// ─── 배당률 (pragmatic parser 대체) ───
function getPayoutRate(betType, winner) {
  if (betType === winner) {
    if (betType === 'player') return 2;
    if (betType === 'banker') return 1.95;
    if (betType === 'tie')   return 9;
  }
  if (winner === 'tie' && (betType === 'player' || betType === 'banker')) return 1;
  return 0;
}
const { createShoe, reshuffleShoe, dealGame } = require('./rng-engine');
const fairness = require('./fairness');

const RNG_GAME_ID   = 'rng-baccarat-1';
const RNG_GAME_NAME = 'RNG 바카라';
const BETTING_MS      = 35_000;   // 실제 배팅 수락 시간 (35초)
const BETTING_DISP_MS = 30_000;   // 캔버스 표시용 카운트다운 (30초)
const CARD_STEP_MS   = 3_000;    // 카드 한 장당 오픈 딜레이
const RESULT_DELAY   = 3_000;    // 결과 표시 후 다음 라운드까지

class RngPoller extends EventEmitter {
  constructor() {
    super();
    this._shoeId       = null;
    this._shoeHash     = null;
    this._shoe         = this._makeShoe();
    this._running      = false;
    this._bettingOpen  = false;
    this._currentRound = null;
    this._beadPlate    = [];
  }

  // provably fair 슈 생성: 이전 슈 시드 공개(reveal) + 새 슈 시드 커밋(해시 공개)
  _makeShoe() {
    try {
      if (this._shoeId) fairness.roundReveal('baccarat', this._shoeId, true);
      this._shoeId = 'shoe-' + Date.now();
      const commit = fairness.roundCommit('baccarat', this._shoeId, true);
      this._shoeHash = commit.serverSeedHash;
      console.log(`[RNG] 새 슈 커밋: ${this._shoeId} 해시=${this._shoeHash.slice(0, 16)}…`);
      return createShoe(commit.rng);
    } catch (e) {
      console.error('[RNG] 슈 시드 생성 실패, 일반 셔플 폴백:', e.message);
      this._shoeId = null; this._shoeHash = null;
      return createShoe();
    }
  }

  // ─── sleep 유틸 ───
  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ─── 시작/중단 ───
  start() {
    this._running = true;
    console.log('[RNG] 게임 루프 시작');
    this.emit('connected');
    this._gameLoop().catch(e => console.error('[RNG] 루프 에러:', e));
  }

  stop() {
    this._running = false;
    this._bettingOpen = false;
    console.log('[RNG] 게임 루프 중단');
  }

  // ─── 메인 루프 — async/await 직렬 실행 ───
  async _gameLoop() {
    while (this._running) {
      await this._runRound();
    }
  }

  // ─── 상태 조회 (panel/index.js 인터페이스 호환) ───
  getGameState(gameId) {
    if (gameId !== RNG_GAME_ID) return null;
    return {
      bettingOpen:  this._bettingOpen,
      currentRound: this._currentRound,
      gameType:     'baccarat',
      minBet:       1000,
      maxBet:       5000000,
    };
  }

  getGame(gameId) {
    if (gameId !== RNG_GAME_ID) return null;
    return queries.getPragGame.get(gameId);
  }

  getEnabledGames() {
    return queries.getPragGames.all().filter(g => g.game_id === RNG_GAME_ID);
  }

  // PragmaticPoller 호환 — RNG에선 불필요
  addTable()    {}
  removeTable() {}

  // ─── 라운드 1회 실행 ───
  async _runRound() {
    if (!this._running) return;

    // 슈 재셔플 필요 시 (이전 슈 시드 공개 + 새 슈 커밋)
    if (this._shoe.needsReshuffle) {
      this._shoe = this._makeShoe();
      console.log('[RNG] 슈 재셔플 완료');
    }

    const roundId = `RNG-${Date.now()}`;
    this._currentRound = roundId;
    this._bettingOpen  = true;

    // DB: 라운드 생성 (전체 길드 DB에 동일 라운드 — RNG 결과는 글로벌 공유)
    for (const gid of listGuildDbIds()) {
      runWithGuild(gid, () => queries.createRound.run(RNG_GAME_ID, roundId));
    }

    // ── 배팅 오픈 — 패널 편집 완료 후 카운트다운 시작 ──
    const panelReady = new Promise(resolve => {
      const timeout = setTimeout(resolve, 60000); // 안전 타임아웃 (onReady 콜백이 먼저 옴)
      this.emit('betting_open', {
        gameId:    RNG_GAME_ID,
        gameName:  RNG_GAME_NAME,
        roundId,
        dealer:    'RNG',
        players:   0,
        timeMs:    BETTING_DISP_MS,
        beadPlate: [...this._beadPlate],
        shoeId:    this._shoeId,
        shoeHash:  this._shoeHash,
        _onReady:  () => { clearTimeout(timeout); resolve(); },
      });
    });
    await panelReady;
    if (!this._running) return;

    const bettingStartedAt = Date.now();
    console.log(`[RNG:EMIT ] betting_open  roundId=${roundId} at=${bettingStartedAt}`);

    // 30초 배팅 대기 — 패널 표시 완료 후부터 카운트
    await this._sleep(BETTING_MS);
    if (!this._running) return;

    // ── 배팅 마감 ──
    this._bettingOpen = false;
    console.log(`[RNG:EMIT ] betting_closed roundId=${roundId} at=${Date.now()} elapsed=${Date.now()-bettingStartedAt}ms`);
    this.emit('betting_closed', { gameId: RNG_GAME_ID, roundId });

    // 카드 배분
    const result = dealGame(this._shoe);

    // DB: 라운드 결과 저장 (전체 길드 DB)
    for (const gid of listGuildDbIds()) {
      runWithGuild(gid, () => queries.updateRoundResult.run(
        result.winner,
        JSON.stringify({ player: result.playerCards, banker: result.bankerCards }),
        RNG_GAME_ID,
        roundId,
      ));
    }

    // ── 카드 한 장씩 오픈 연출 ──
    const pCards = result.playerCards;
    const bCards = result.bankerCards;

    const steps = [
      { title: '🃏 PLAYER 1st Card',          player: [pCards[0]],               banker: [] },
      { title: '🃏 BANKER 1st Card',          player: [pCards[0]],               banker: [bCards[0]] },
      { title: '🃏 PLAYER 2nd Card',          player: [pCards[0], pCards[1]],    banker: [bCards[0]] },
      { title: '🃏 BANKER 2nd Card',          player: [pCards[0], pCards[1]],    banker: [bCards[0], bCards[1]] },
    ];

    if (pCards.length > 2) {
      steps.push({
        title:  '🃏 PLAYER Draw! 3rd Card',
        player: [...pCards],
        banker: [bCards[0], bCards[1]],
      });
    }
    if (bCards.length > 2) {
      steps.push({
        title:  '🃏 BANKER Draw! 3rd Card',
        player: [...pCards],
        banker: [...bCards],
      });
    }

    for (const step of steps) {
      await this._sleep(CARD_STEP_MS);
      if (!this._running) return;
      this.emit('card_reveal', {
        gameId:   RNG_GAME_ID,
        gameName: RNG_GAME_NAME,
        roundId,
        title:    step.title,
        cards:    { player: step.player, banker: step.banker },
        allCards: { player: pCards, banker: bCards },
        scores:   { player: result.playerTotal, banker: result.bankerTotal },
      });
    }

    // 마지막 카드 이후 최종 딜레이
    await this._sleep(CARD_STEP_MS);
    if (!this._running) return;

    // ── 족보 갱신 ──
    this._beadPlate.push(result.winner);
    if (this._beadPlate.length > 30) this._beadPlate.shift();

    // ── 배팅 정산 ──
    try {
      this._settleBets(roundId, result);
    } catch (e) {
      console.error('[RNG] 정산 오류:', e.message);
    }

    // ── 게임 결과 emit ──
    this.emit('game_result', {
      gameId:     RNG_GAME_ID,
      gameName:   RNG_GAME_NAME,
      roundId,
      gameType:   'baccarat',
      winner:     result.winner,
      scores:     { player: result.playerTotal, banker: result.bankerTotal },
      playerPair: result.playerPair,
      bankerPair: result.bankerPair,
      cards:      { player: result.playerCards, banker: result.bankerCards },
      beadPlate:  [...this._beadPlate],
    });

    // 다음 라운드 대기
    await this._sleep(RESULT_DELAY);
  }

  // ─── 배팅 정산 (전체 길드 순회 — 각 길드 베팅은 자기 DB에서 정산) ───
  _settleBets(roundId, result) {
    for (const gid of listGuildDbIds()) {
      runWithGuild(gid, () => this._settleBetsForGuild(roundId, result));
    }
  }

  _settleBetsForGuild(roundId, result) {
    const bets = queries.getUnsettledBets.all(RNG_GAME_ID, roundId);
    if (!bets.length) return;

    db.transaction(() => {
      for (const bet of bets) {
        let betResult, payout;

        if (bet.bet_type === 'player_pair') {
          betResult = result.playerPair ? 'win'  : 'lose';
          payout    = result.playerPair ? bet.amount * 12 : 0;
        } else if (bet.bet_type === 'banker_pair') {
          betResult = result.bankerPair ? 'win'  : 'lose';
          payout    = result.bankerPair ? bet.amount * 12 : 0;
        } else {
          const rate = getPayoutRate(bet.bet_type, result.winner);
          payout = Math.floor(bet.amount * rate);
          if (payout > bet.amount)        betResult = 'win';
          else if (payout === bet.amount) betResult = 'push';
          else                            betResult = 'lose';
        }

        queries.settleBet.run(betResult, payout, bet.id);

        if (payout > 0) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?')
            .run(payout, bet.discord_id);
          const netWin = payout - bet.amount;
          if (netWin > 0) chargeGameTax(db, queries, bet.discord_id, netWin);
        } else if (betResult === 'lose') {
          // 패배 베팅분의 50%는 운영기금 적립, 50%는 소멸 (블랙잭과 동일)
          bankDeposit(db, queries, Math.floor(bet.amount * 0.5), '바카라 패배 50%');
        }

        const user = queries.getUser.get(bet.discord_id);
        if (user) {
          queries.logTransaction.run(
            user.id, 'prag_settle', payout - bet.amount, user.balance,
            `바카라 정산 (${bet.bet_type} → ${result.winner})`,
            `prag_${roundId}`
          );
        }

        const updatedUser = queries.getUser.get(bet.discord_id);

        this.emit('bet_result', {
          discordId: bet.discord_id,
          gameId:    RNG_GAME_ID,
          roundId,
          betType:   bet.bet_type,
          amount:    bet.amount,
          result:    betResult,
          payout,
          winner:    result.winner,
          balance:   updatedUser ? updatedUser.balance : null,
        });
      }
    })();
  }
}

module.exports = { RngPoller };
