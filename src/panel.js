'use strict';

const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const { db, queries } = require('./database');
const { drawBaccaratCanvas } = require('./baccarat-canvas');

const BET_TYPE_KO = {
  player:      '🔵 플레이어',
  banker:      '🔴 뱅커',
  tie:         '🟢 타이',
  player_pair: '🃏 P 페어',
  banker_pair: '🃏 B 페어',
};

const WINNER_KO    = { player: '🟦 PLAYER WIN', banker: '🟥 BANKER WIN', tie: '🟩 TIE' };
const WINNER_COLOR = { player: 0x3b82f6, banker: 0xef4444, tie: 0x22c55e };

// ─── 버튼 생성 ───
function makeRows(gameId, disabled) {
  if (disabled === undefined) disabled = true;
  var bet = function(type, label, style) {
    return new ButtonBuilder()
      .setCustomId('bet_' + type + '|' + gameId)
      .setLabel(label)
      .setStyle(style)
      .setDisabled(disabled);
  };
  var util = function(id, label, style) {
    return new ButtonBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setDisabled(false);
  };
  return [
    new ActionRowBuilder().addComponents(
      bet('player',      'PLAYER 배팅 [1:1]',     ButtonStyle.Primary),
      bet('banker',      'BANKER 배팅 [1:0.95]',   ButtonStyle.Danger),
      bet('tie',         'TIE 배팅 [1:8]',         ButtonStyle.Success),
    ),
    new ActionRowBuilder().addComponents(
      bet('player_pair', '🃏 P 페어 (11:1)', ButtonStyle.Secondary),
      bet('banker_pair', '🃏 B 페어 (11:1)', ButtonStyle.Secondary),
    ),
    new ActionRowBuilder().addComponents(
      util('util_info', '🧑 내 정보 조회', ButtonStyle.Secondary),
    ),
  ];
}

function makeAttachment(opts) {
  var buf = drawBaccaratCanvas(opts);
  return new AttachmentBuilder(buf, { name: 'baccarat.png' });
}

class Panel {
  constructor(client) {
    this.client   = client;
    this.panels   = new Map();
    this._timers  = new Map();
    this._load();
  }

  _load() {
    const row = queries.getSetting.get('panel_data');
    if (!row || !row.value) return;
    try {
      for (const [gameId, info] of Object.entries(JSON.parse(row.value))) {
        this.panels.set(gameId, info);
      }
    } catch (e) {
      console.error('[Panel] panel_data JSON 파싱 실패:', e.message);
    }
  }

  _save() {
    const data = {};
    for (const [k, v] of this.panels) {
      const { _msg, ...rest } = v;
      data[k] = rest;
    }
    queries.setSetting.run('panel_data', JSON.stringify(data));
  }

  async _fetchMsg(gameId) {
    const info = this.panels.get(gameId);
    if (!info) return null;
    if (info._msg) return info._msg;
    try {
      const ch = this.client.channels.cache.get(info.channelId)
        || await this.client.channels.fetch(info.channelId);
      const msg = ch.messages.cache.get(info.messageId)
        || await ch.messages.fetch(info.messageId);
      if (typeof msg.edit !== 'function') { info._msg = null; return null; }
      info._msg = msg;
      return msg;
    } catch (e) {
      console.error(`[Panel] _fetchMsg 실패 gameId=${gameId} channelId=${info.channelId} messageId=${info.messageId}: ${e.message}`);
      info._msg = null;
      return null;
    }
  }

  async create(channelId, gameId, gameName) {
    const ch = await this.client.channels.fetch(channelId).catch(() => null);
    if (!ch) return null;

    const existing = await this._fetchMsg(gameId);
    if (existing) await existing.delete().catch(() => {});

    const attachment = makeAttachment({ phase: 'idle', beadPlate: [] });
    const msg = await ch.send({ files: [attachment], components: makeRows(gameId, true) });
    this.panels.set(gameId, { channelId, messageId: msg.id, gameName, _msg: msg });
    this._save();
    return msg;
  }

  async remove(gameId) {
    const msg = await this._fetchMsg(gameId);
    if (msg) await msg.delete().catch(() => {});
    this.panels.delete(gameId);
    this._clearTimer(gameId);
    this._save();
  }

  _startTimer(gameId, totalMs, startedAt) {
    this._clearTimer(gameId);
    const startMs = startedAt || Date.now();
    console.log(`[Panel:TIMER] START totalMs=${totalMs} startMs=${startMs} now=${Date.now()}`);
    const interval = setInterval(() => {
      const elapsed = Date.now() - startMs;
      const remain  = totalMs - elapsed;
      console.log(`[Panel:TIMER] TICK remain=${remain}ms`);
      if (remain <= 0) { this._clearTimer(gameId); return; }
      this._updateTimerEmbed(gameId, remain, totalMs).catch(e => {
        console.log(`[Panel:TIMER] EDIT FAIL: ${e.message}`);
      });
    }, 5000);
    this._timers.set(gameId, { interval, startMs, totalMs });
  }

  _clearTimer(gameId) {
    const timer = this._timers.get(gameId);
    if (timer) {
      console.log(`[Panel:TIMER] CLEAR at=${Date.now()}`);
      clearInterval(timer.interval);
      this._timers.delete(gameId);
    }
  }

  async _updateTimerEmbed(gameId, remainMs, totalMs) {
    const msg = await this._fetchMsg(gameId);
    if (!msg) return;

    const info = this.panels.get(gameId);
    const roundId   = info ? info.currentRound : null;
    const beadPlate = info ? info.beadPlate : [];
    let totals = { player: 0, banker: 0, tie: 0, player_pair: 0, banker_pair: 0 };
    let grandTotal = 0;
    if (roundId) {
      const summary = this._buildBetSummary(gameId, roundId);
      totals = summary.totals;
      grandTotal = summary.grandTotal;
    }

    const attachment = makeAttachment({
      phase: 'betting',
      beadPlate,
      timerRemain: remainMs,
      timerTotal: totalMs,
      totals,
      grandTotal,
    });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(gameId, false) }).catch(() => {});
  }

  _buildBetSummary(gameId, roundId) {
    const bets = queries.getUnsettledBets.all(gameId, roundId);
    const totals = { player: 0, banker: 0, tie: 0, player_pair: 0, banker_pair: 0 };
    let grandTotal = 0;
    for (const bet of bets) {
      if (totals[bet.bet_type] !== undefined) totals[bet.bet_type] += bet.amount;
      grandTotal += bet.amount;
    }
    return { totals, grandTotal, bets };
  }

  async onBettingOpen(data) {
    const _now = Date.now();
    console.log(`[Panel:OPEN ] ${data.roundId} at=${_now}`);
    const onReady = data._onReady || (() => {});

    const info = this.panels.get(data.gameId);
    if (info) {
      info.currentRound = data.roundId;
      info.beadPlate    = data.beadPlate;
      info.timeMs       = data.timeMs;
    }

    let msg = await this._fetchMsg(data.gameId);
    if (!msg) {
      const savedInfo = this.panels.get(data.gameId);
      if (savedInfo && savedInfo.channelId) {
        console.warn(`[Panel] onBettingOpen: 메시지 없음 — 자동 재생성 시도 gameId=${data.gameId} channelId=${savedInfo.channelId}`);
        try {
          msg = await this.create(savedInfo.channelId, data.gameId, savedInfo.gameName || data.gameName || 'RNG 바카라');
        } catch (e) {
          console.error('[Panel] 자동 재생성 실패:', e.message);
        }
      }
      if (!msg) { onReady(); return; }
    }

    const attachment = makeAttachment({
      phase: 'betting',
      beadPlate: data.beadPlate,
      timerRemain: data.timeMs,
      timerTotal: data.timeMs,
      totals: { player: 0, banker: 0, tie: 0, player_pair: 0, banker_pair: 0 },
      grandTotal: 0,
    });

    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, false) })
      .then(() => console.log(`[Panel:OPEN ] msg.edit OK at=${Date.now()}`))
      .catch(e => console.log(`[Panel:OPEN ] msg.edit FAIL: ${e.message}`));

    onReady();
    this._startTimer(data.gameId, data.timeMs, Date.now());
  }

  async onBettingClosed(data) {
    const _now = Date.now();
    console.log(`[Panel:CLOSE] ${data.roundId} at=${_now}`);
    const info = this.panels.get(data.gameId);
    if (info && info.currentRound && info.currentRound !== data.roundId) {
      console.log(`[Panel:CLOSE] SKIP stale=${data.roundId} current=${info.currentRound}`);
      return;
    }
    console.log(`[Panel:CLOSE] EXEC roundId=${data.roundId} currentRound=${info ? info.currentRound : 'N/A'}`);

    const msg = await this._fetchMsg(data.gameId);
    if (!msg) return;
    this._clearTimer(data.gameId);

    const beadPlate = info ? info.beadPlate : [];
    const roundId   = info ? info.currentRound : data.roundId;
    const { totals, grandTotal } = roundId ? this._buildBetSummary(data.gameId, roundId) : { totals: { player: 0, banker: 0, tie: 0, player_pair: 0, banker_pair: 0 }, grandTotal: 0 };

    const attachment = makeAttachment({ phase: 'closed', beadPlate, totals, grandTotal });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, true) }).catch(() => {});
  }

  async onCardReveal(data) {
    const msg = await this._fetchMsg(data.gameId);
    if (!msg) return;

    const info      = this.panels.get(data.gameId);
    const beadPlate = info ? info.beadPlate : [];

    const attachment = makeAttachment({
      phase: 'reveal',
      beadPlate,
      playerCards: data.cards.player,
      bankerCards:  data.cards.banker,
      playerScore:  data.scores.player,
      bankerScore:  data.scores.banker,
      allCards: data.allCards,
      title: data.title,
    });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, true) }).catch(() => {});
  }

  async onGameResult(data) {
    const msg = await this._fetchMsg(data.gameId);
    if (!msg) { console.warn('[Panel] onGameResult: 패널 메시지를 찾을 수 없음 — gameId:', data.gameId); return; }

    const settledBets = queries.getSettledBets.all(data.gameId, data.roundId);
    const wins = settledBets.filter(b => b.result === 'win');
    const winnerList = wins.length > 0
      ? wins.map(b => {
          const net = b.payout - b.amount;
          return `@${b.discord_id} +${net.toLocaleString()}P`;
        }).join(', ')
      : 'None';

    const attachment = makeAttachment({
      phase: 'result',
      beadPlate: data.beadPlate,
      playerCards: data.cards ? data.cards.player : [],
      bankerCards:  data.cards ? data.cards.banker : [],
      playerScore:  data.scores ? data.scores.player : 0,
      bankerScore:  data.scores ? data.scores.banker : 0,
      winner: data.winner,
      playerPair: data.playerPair,
      bankerPair: data.bankerPair,
      winnerList,
      allCards: data.cards ? { player: data.cards.player, banker: data.cards.banker } : { player: [], banker: [] },
    });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, true) }).catch(() => {});
  }

  onBetResult(_data) { /* no-op */ }

  async onBetPlaced(data) {
    const msg = await this._fetchMsg(data.gameId);
    if (!msg) return;

    const info    = this.panels.get(data.gameId);
    const roundId = info ? info.currentRound : data.roundId;
    if (!roundId) return;

    const { totals, grandTotal } = this._buildBetSummary(data.gameId, roundId);

    const timer = this._timers.get(data.gameId);
    let timerRemain = 0;
    let timerTotal  = 30000;
    if (timer) {
      const elapsed = Date.now() - timer.startMs;
      timerRemain = Math.max(0, timer.totalMs - elapsed);
      timerTotal  = timer.totalMs;
    }

    const beadPlate = info ? info.beadPlate : [];
    const attachment = makeAttachment({
      phase: 'betting',
      beadPlate,
      timerRemain,
      timerTotal,
      totals,
      grandTotal,
    });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, false) }).catch(() => {});
  }
}

module.exports = { Panel, BET_TYPE_KO };
