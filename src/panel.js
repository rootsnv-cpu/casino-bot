'use strict';

const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const { db, queries, runWithGuild, currentGuild, LEGACY_GUILD } = require('./database');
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

// 패널 키: 길드별로 동일 gameId 패널을 구분 (멀티테넌트)
const pkey = (guildId, gameId) => `${guildId || LEGACY_GUILD}|${gameId}`;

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
      bet('player',      'PLAYER ⚡1:1',      ButtonStyle.Primary),
      bet('banker',      'BANKER ⚡1:0.97',   ButtonStyle.Danger),
      bet('tie',         'TIE ⚡1:2.85',      ButtonStyle.Success),
    ),
    new ActionRowBuilder().addComponents(
      bet('player_pair', '🃏 P 페어 11:1', ButtonStyle.Secondary),
      bet('banker_pair', '🃏 B 페어 11:1', ButtonStyle.Secondary),
    ),
    new ActionRowBuilder().addComponents(
      util('util_info', '🧑 내 정보 조회', ButtonStyle.Secondary),
      util('fair_what', '🔒 이건 뭔가요?', ButtonStyle.Secondary),
    ),
  ];
}

function makeAttachment(opts) {
  var buf = drawBaccaratCanvas(opts);
  return new AttachmentBuilder(buf, { name: 'baccarat.png' });
}

const EMPTY_TOTALS = { player: 0, banker: 0, tie: 0, player_pair: 0, banker_pair: 0 };

class Panel {
  constructor(client) {
    this.client   = client;
    this.panels   = new Map();   // key(`guild|game`) → { guildId, gameId, channelId, messageId, gameName, currentRound, beadPlate, timeMs, _msg }
    this._timers  = new Map();   // key → { interval, startMs, totalMs }
    this._load();
  }

  _load() {
    let row = queries.getGlobalSetting.get('panel_data');
    if (!row || !row.value) {
      // 기존 bot_settings(운영 globalDb)에 있던 panel_data를 글로벌로 1회 마이그레이션
      const old = queries.getSetting.get('panel_data');
      if (old && old.value) { row = old; queries.setGlobalSetting.run('panel_data', old.value); }
    }
    if (!row || !row.value) return;
    try {
      for (const [k, info] of Object.entries(JSON.parse(row.value))) {
        // 하위호환: 기존 키가 gameId만이면 운영(LEGACY) 길드 패널로 마이그레이션
        if (k.includes('|')) {
          this.panels.set(k, info);
        } else {
          const guildId = info.guildId || LEGACY_GUILD;
          const gameId  = info.gameId || k;
          this.panels.set(pkey(guildId, gameId), { ...info, guildId, gameId });
        }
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
    queries.setGlobalSetting.run('panel_data', JSON.stringify(data));
  }

  // 특정 gameId의 모든 (길드별) 패널 [key, info]
  _targets(gameId) {
    return [...this.panels].filter(([, info]) => info.gameId === gameId);
  }

  async _fetchMsg(key) {
    const info = this.panels.get(key);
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
      info._msg = null;
      // 영구 실패(채널/메시지 삭제·접근불가)면 저장 참조를 제거해 무한 재시도 스팸을 끊는다.
      const dead = [10003 /*Unknown Channel*/, 10008 /*Unknown Message*/, 50001 /*Missing Access*/].includes(e && e.code);
      if (dead) {
        console.error(`[Panel] 죽은 패널 자동 제거 key=${key} (${e.message})`);
        this.panels.delete(key);
        try { this._save(); } catch (_) {}
      } else {
        console.error(`[Panel] _fetchMsg 실패 key=${key} channelId=${info.channelId} messageId=${info.messageId}: ${e.message}`);
      }
      return null;
    }
  }

  // 패널 생성 — guildId 미지정 시 현재 컨텍스트(명령 실행 길드)
  async create(channelId, gameId, gameName, guildId = null) {
    const gid = guildId || currentGuild();
    const key = pkey(gid, gameId);
    const ch = await this.client.channels.fetch(channelId).catch(() => null);
    if (!ch) return null;

    const existing = await this._fetchMsg(key);
    if (existing) await existing.delete().catch(() => {});

    const attachment = makeAttachment({ phase: 'idle', beadPlate: [] });
    const msg = await ch.send({ files: [attachment], components: makeRows(gameId, true) });
    this.panels.set(key, { guildId: gid, gameId, channelId, messageId: msg.id, gameName, _msg: msg });
    this._save();
    return msg;
  }

  async remove(gameId, guildId = null) {
    const gid = guildId || currentGuild();
    const key = pkey(gid, gameId);
    const msg = await this._fetchMsg(key);
    if (msg) await msg.delete().catch(() => {});
    this.panels.delete(key);
    this._clearTimer(key);
    this._save();
  }

  _startTimer(key, totalMs, startedAt) {
    this._clearTimer(key);
    const startMs = startedAt || Date.now();
    const info = this.panels.get(key);
    const guildId = info ? info.guildId : LEGACY_GUILD;
    const interval = setInterval(() => {
      const elapsed = Date.now() - startMs;
      const remain  = totalMs - elapsed;
      if (remain <= 0) { this._clearTimer(key); return; }
      runWithGuild(guildId, () => this._updateTimerEmbed(key, remain, totalMs))
        .catch(e => console.log(`[Panel:TIMER] EDIT FAIL: ${e.message}`));
    }, 5000);
    this._timers.set(key, { interval, startMs, totalMs });
  }

  _clearTimer(key) {
    const timer = this._timers.get(key);
    if (timer) { clearInterval(timer.interval); this._timers.delete(key); }
  }

  async _updateTimerEmbed(key, remainMs, totalMs) {
    const msg = await this._fetchMsg(key);
    if (!msg) return;
    const info = this.panels.get(key);
    const roundId   = info ? info.currentRound : null;
    const beadPlate = info ? info.beadPlate : [];
    let totals = { ...EMPTY_TOTALS };
    let grandTotal = 0;
    if (roundId) {
      const summary = this._buildBetSummary(info.gameId, roundId);
      totals = summary.totals;
      grandTotal = summary.grandTotal;
    }
    const attachment = makeAttachment({ phase: 'betting', beadPlate, lightningFee: true, timerRemain: remainMs, timerTotal: totalMs, totals, grandTotal });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(info.gameId, false) }).catch(() => {});
  }

  // 현재 컨텍스트(길드) DB에서 베팅 집계
  _buildBetSummary(gameId, roundId) {
    const bets = queries.getUnsettledBets.all(gameId, roundId);
    const totals = { ...EMPTY_TOTALS };
    let grandTotal = 0;
    for (const bet of bets) {
      if (totals[bet.bet_type] !== undefined) totals[bet.bet_type] += bet.amount;
      grandTotal += bet.amount;
    }
    return { totals, grandTotal, bets };
  }

  // ─── 배팅 오픈 (전체 길드 패널 broadcast) ───
  async onBettingOpen(data) {
    const onReady = data._onReady || (() => {});
    const targets = this._targets(data.gameId);
    for (const [key, info] of targets) {
      await runWithGuild(info.guildId, () => this._openOne(key, data)).catch((e) => console.error('[Panel] open err:', e.message));
    }
    onReady();
  }

  async _openOne(key, data) {
    const info = this.panels.get(key);
    if (info) { info.currentRound = data.roundId; info.beadPlate = data.beadPlate; info.timeMs = data.timeMs; }

    let msg = await this._fetchMsg(key);
    if (!msg) {
      const savedInfo = this.panels.get(key);
      if (savedInfo && savedInfo.channelId) {
        try { msg = await this.create(savedInfo.channelId, savedInfo.gameId, savedInfo.gameName || data.gameName || 'RNG 바카라', savedInfo.guildId); }
        catch (e) { console.error('[Panel] 자동 재생성 실패:', e.message); }
      }
      if (!msg) return;
    }
    if (info) info.lightning = null; // 새 라운드 — 이전 라이트닝 초기화
    const attachment = makeAttachment({
      phase: 'betting', beadPlate: data.beadPlate, lightningFee: true,
      timerRemain: data.timeMs, timerTotal: data.timeMs, totals: { ...EMPTY_TOTALS }, grandTotal: 0,
    });
    const fairLine = data.shoeHash
      ? `⚡ **XXXtreme Lightning Baccarat** · 메인베팅(P/B/T) **50% 라이트닝 수수료** · 이긴 손패가 라이트닝 카드면 배수 폭발!\n🔒 Provably Fair · 슈 해시 \`${data.shoeHash.slice(0, 16)}…\`${data.lightningHash ? ` · ⚡시드 \`${data.lightningHash.slice(0, 16)}…\`` : ''} (종료 시 공개)`
      : '';
    await msg.edit({ content: fairLine, files: [attachment], embeds: [], components: makeRows(data.gameId, false) }).catch(e => console.log(`[Panel:OPEN] edit FAIL: ${e.message}`));
    this._startTimer(key, data.timeMs, Date.now());
  }

  async onBettingClosed(data) {
    for (const [key, info] of this._targets(data.gameId)) {
      await runWithGuild(info.guildId, () => this._closeOne(key, data)).catch(() => {});
    }
  }

  async _closeOne(key, data) {
    const info = this.panels.get(key);
    if (info && info.currentRound && info.currentRound !== data.roundId) return;
    const msg = await this._fetchMsg(key);
    if (!msg) return;
    this._clearTimer(key);
    const beadPlate = info ? info.beadPlate : [];
    const roundId   = info ? info.currentRound : data.roundId;
    const { totals, grandTotal } = roundId ? this._buildBetSummary(info.gameId, roundId) : { totals: { ...EMPTY_TOTALS }, grandTotal: 0 };
    const attachment = makeAttachment({ phase: 'closed', beadPlate, totals, grandTotal });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, true) }).catch(() => {});
  }

  // ─── ⚡ 라이트닝 카드 공개 ───
  async onLightningReveal(data) {
    for (const [key, info] of this._targets(data.gameId)) {
      await runWithGuild(info.guildId, () => this._lightningOne(key, data)).catch(() => {});
    }
  }

  async _lightningOne(key, data) {
    const info = this.panels.get(key);
    if (info) info.lightning = data.lightning; // 이후 reveal/result에서 재사용
    const msg = await this._fetchMsg(key);
    if (!msg) return;
    const beadPlate = info ? info.beadPlate : [];
    const attachment = makeAttachment({ phase: 'lightning', beadPlate, lightning: data.lightning });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, true) }).catch(() => {});
  }

  async onCardReveal(data) {
    for (const [key, info] of this._targets(data.gameId)) {
      await runWithGuild(info.guildId, () => this._revealOne(key, data)).catch(() => {});
    }
  }

  async _revealOne(key, data) {
    const msg = await this._fetchMsg(key);
    if (!msg) return;
    const info = this.panels.get(key);
    const beadPlate = info ? info.beadPlate : [];
    const attachment = makeAttachment({
      phase: 'reveal', beadPlate,
      playerCards: data.cards.player, bankerCards: data.cards.banker,
      playerScore: data.scores.player, bankerScore: data.scores.banker,
      allCards: data.allCards, title: data.title,
      lightning: data.lightning || (info ? info.lightning : null),
    });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, true) }).catch(() => {});
  }

  async onGameResult(data) {
    for (const [key, info] of this._targets(data.gameId)) {
      await runWithGuild(info.guildId, () => this._resultOne(key, data)).catch(() => {});
    }
  }

  async _resultOne(key, data) {
    const msg = await this._fetchMsg(key);
    if (!msg) return;
    const info = this.panels.get(key);
    const settledBets = queries.getSettledBets.all(data.gameId, data.roundId);
    const wins = settledBets.filter(b => b.result === 'win');
    const winnerList = wins.length > 0
      ? wins.map(b => `@${b.discord_id} +${(b.payout - b.amount).toLocaleString()}P`).join(', ')
      : 'None';
    const attachment = makeAttachment({
      phase: 'result', beadPlate: data.beadPlate,
      playerCards: data.cards ? data.cards.player : [], bankerCards: data.cards ? data.cards.banker : [],
      playerScore: data.scores ? data.scores.player : 0, bankerScore: data.scores ? data.scores.banker : 0,
      winner: data.winner, playerPair: data.playerPair, bankerPair: data.bankerPair,
      winnerList,
      allCards: data.cards ? { player: data.cards.player, banker: data.cards.banker } : { player: [], banker: [] },
      lightning: data.lightning || (info ? info.lightning : null),
      mults: data.mults || null,
    });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, true) }).catch(() => {});
  }

  onBetResult(_data) { /* no-op */ }

  // 베팅 시점 — 베팅한 길드(현재 컨텍스트) 패널만 갱신
  async onBetPlaced(data) {
    const key = pkey(currentGuild(), data.gameId);
    const info = this.panels.get(key);
    if (!info) return;
    const msg = await this._fetchMsg(key);
    if (!msg) return;
    const roundId = info.currentRound || data.roundId;
    if (!roundId) return;
    const { totals, grandTotal } = this._buildBetSummary(data.gameId, roundId);
    const timer = this._timers.get(key);
    let timerRemain = 0, timerTotal = 30000;
    if (timer) { timerRemain = Math.max(0, timer.totalMs - (Date.now() - timer.startMs)); timerTotal = timer.totalMs; }
    const beadPlate = info.beadPlate || [];
    const attachment = makeAttachment({ phase: 'betting', beadPlate, lightningFee: true, timerRemain, timerTotal, totals, grandTotal });
    await msg.edit({ files: [attachment], embeds: [], components: makeRows(data.gameId, false) }).catch(() => {});
  }
}

module.exports = { Panel, BET_TYPE_KO };
