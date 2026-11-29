'use strict';

// 🎡 Crazy Time 패널 — 길드별(bot_settings.crazy_panel_channel) 채널에 라운드 캔버스+버튼 표시.
//  bank-panel 스타일(심플 멀티테넌트). 이벤트: betting_open/closed/spin_result/bonus_open/bonus_result.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const { queries, runWithGuild, listGuildDbIds } = require('./database');
const { drawCrazyWheel, drawCrazyBonus } = require('./crazy-time-canvas');

const GAME_ID = 'crazy-time-1';
const CHANNEL_KEY = 'crazy_panel_channel';
const MSG_KEY     = 'crazy_panel_message_id';
let _client = null;
const _messages = new Map();

function chId(gid) { return runWithGuild(gid, () => { const r = queries.getSetting.get(CHANNEL_KEY); return r && r.value ? r.value : null; }); }
function activeGuilds() { const out = []; for (const g of listGuildDbIds()) { try { if (chId(g)) out.push(g); } catch (_) {} } return out; }

const SPOTS = [['1','1️⃣ ×1'],['2','2️⃣ ×2'],['5','5️⃣ ×5'],['10','🔟 ×10'],['coinflip','🪙 코인'],['pachinko','🔵 파친코'],['cashhunt','📦 헌트'],['crazytime','🎡 크레이지']];
function betRows(disabled) {
  const b = (spot, label, style) => new ButtonBuilder().setCustomId('ctbet_' + spot + '|' + GAME_ID).setLabel(label).setStyle(style).setDisabled(disabled);
  return [
    new ActionRowBuilder().addComponents(b('1',SPOTS[0][1],ButtonStyle.Primary), b('2',SPOTS[1][1],ButtonStyle.Primary), b('5',SPOTS[2][1],ButtonStyle.Primary), b('10',SPOTS[3][1],ButtonStyle.Primary)),
    new ActionRowBuilder().addComponents(b('coinflip',SPOTS[4][1],ButtonStyle.Success), b('pachinko',SPOTS[5][1],ButtonStyle.Success), b('cashhunt',SPOTS[6][1],ButtonStyle.Success), b('crazytime',SPOTS[7][1],ButtonStyle.Danger)),
    new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ctpre_num|' + GAME_ID).setLabel('🔢 숫자 올인').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('ctpre_bonus|' + GAME_ID).setLabel('🎁 보너스 올인').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('ctpre_high|' + GAME_ID).setLabel('💎 5·10·보너스').setStyle(ButtonStyle.Danger)),
    new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ctinfo').setLabel('🧑 내 베팅').setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId('ctfair').setLabel('🔒 공정성').setStyle(ButtonStyle.Secondary)),
  ];
}
function bonusRows(seg, roundId) {
  const rows = [];
  if (seg === 'coinflip') {
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ctbonus_coinflip_red|' + roundId).setLabel('🔴 빨강').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('ctbonus_coinflip_blue|' + roundId).setLabel('🔵 파랑').setStyle(ButtonStyle.Primary)));
  } else if (seg === 'crazytime') {
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ctbonus_crazytime_blue|' + roundId).setLabel('🔵 파랑').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('ctbonus_crazytime_green|' + roundId).setLabel('🟢 초록').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('ctbonus_crazytime_yellow|' + roundId).setLabel('🟡 노랑').setStyle(ButtonStyle.Secondary)));
  } else if (seg === 'cashhunt') {
    for (let r = 0; r < 3; r++) { const row = new ActionRowBuilder(); for (let c = 0; c < 4; c++) { const i = r * 4 + c; row.addComponents(new ButtonBuilder().setCustomId('ctbonus_cashhunt_' + i + '|' + roundId).setLabel('📦' + (i + 1)).setStyle(ButtonStyle.Secondary)); } rows.push(row); }
  }
  return rows;
}

// 길드별 직렬화 락 — betting_open/closed/spin/bonus 이벤트가 동시에 _send 를 호출하면
//  첫 send 가 _messages 캐시에 반영되기 전 다음 호출이 또 신규 생성 → 패널 중복 게시 버그.
//  gid 단위로 순차 실행해 첫 호출만 생성, 이후는 캐시 편집으로 수렴.
const _locks = new Map(); // gid -> 직전 작업 Promise(큐 꼬리)
function _withLock(gid, fn) {
  const prev = _locks.get(gid) || Promise.resolve();
  const next = prev.then(fn, fn); // 이전 성공/실패 무관하게 이어서 실행
  _locks.set(gid, next.catch(() => {}));
  return next;
}

// 길드별 채널에 전송/갱신. 실패는 로깅(이전엔 무로깅이라 깜깜이 디버깅 불가였음).
function _send(gid, payload) {
  return _withLock(gid, () => _sendInner(gid, payload));
}

async function _sendInner(gid, payload) {
  const c = chId(gid); if (!c) return;
  let fetchErr = null;
  const ch = await _client.channels.fetch(c).catch((e) => { fetchErr = e; return null; });
  if (!ch) {
    // 영구 실패(채널 삭제·접근불가)면 길드 패널 설정을 비워 activeGuilds에서 제외 → 무한 재시도 스팸 종료.
    if (fetchErr && [10003 /*Unknown Channel*/, 50001 /*Missing Access*/].includes(fetchErr.code)) {
      console.error('[CrazyPanel] ' + gid + ' 죽은 채널 자동 해제 ' + c + ' (' + fetchErr.message + ')');
      runWithGuild(gid, () => { try { queries.setSetting.run(CHANNEL_KEY, ''); queries.setSetting.run(MSG_KEY, ''); } catch (_) {} });
      _messages.delete(gid);
    } else {
      console.error('[CrazyPanel] ' + gid + ' 채널못찾음 ' + c + (fetchErr ? ': ' + fetchErr.message : ''));
    }
    return;
  }
  const cur = _messages.get(gid);
  if (cur) { try { await cur.edit(payload); return; } catch (e) { console.error('[CrazyPanel] ' + gid + ' edit실패: ' + e.message); _messages.delete(gid); } }
  const savedId = runWithGuild(gid, () => { const r = queries.getSetting.get(MSG_KEY); return r && r.value ? r.value : null; });
  if (savedId) { const old = await ch.messages.fetch(savedId).catch(() => null); if (old) { try { await old.edit(payload); _messages.set(gid, old); return; } catch (_) {} } }
  try {
    const sent = await ch.send(payload); _messages.set(gid, sent);
    runWithGuild(gid, () => queries.setSetting.run(MSG_KEY, sent.id));
    console.log('[CrazyPanel] ' + gid + ' 신규게시 ' + sent.id);
  } catch (e) { console.error('[CrazyPanel] ' + gid + ' send실패: ' + e.message); }
}
function _att(buf) { return new AttachmentBuilder(buf, { name: 'crazy.png' }); }

async function onBettingOpen(data) {
  for (const gid of activeGuilds()) {
    const buf = drawCrazyWheel({ phase: 'betting', timeMs: data.timeMs, history: data.history });
    const content = data.roundHash ? `🎡 **CRAZY TIME** · 🔒 라운드 \`${String(data.roundHash).slice(0,16)}…\`` : '🎡 **CRAZY TIME**';
    await _send(gid, { content, files: [_att(buf)], components: betRows(false) }).catch(() => {});
  }
}
async function onBettingClosed(data) {
  for (const gid of activeGuilds()) {
    const buf = drawCrazyWheel({ phase: 'betting', timeMs: 0, history: data.history || [] });
    await _send(gid, { files: [_att(buf)], components: betRows(true) }).catch(() => {});
  }
}
async function onSpinResult(data) {
  for (const gid of activeGuilds()) {
    const buf = drawCrazyWheel({ phase: 'result', seg: data.seg, tsSpot: data.tsSpot, tsMult: data.tsMult, history: data.history });
    await _send(gid, { content: '🎯 결과!', files: [_att(buf)], components: betRows(true) }).catch(() => {});
  }
}
async function onBonusOpen(data) {
  for (const gid of activeGuilds()) {
    const buf = drawCrazyBonus({ seg: data.seg, result: {} });
    const content = data.seg === 'pachinko' ? '🔵 **PACHINKO** 자동 진행...' : `🎁 **${data.seg.toUpperCase()} 보너스!** 선택하세요 (미선택 시 자동)`;
    await _send(gid, { content, files: [_att(buf)], components: bonusRows(data.seg, data.roundId) }).catch(() => {});
  }
}
async function onBonusResult(data) {
  for (const gid of activeGuilds()) {
    const buf = drawCrazyBonus({ seg: data.seg, result: data.result });
    await _send(gid, { content: `🎁 **${data.seg.toUpperCase()} 결과!**`, files: [_att(buf)], components: [] }).catch(() => {});
  }
}
async function onGameResult(_data) { /* spin_result/bonus_result 로 이미 표시 */ }
function onBetResult(_d) {}

function init(client) { _client = client; console.log('[CrazyPanel] 초기화'); }
async function setChannel(guildId, channelId) {
  runWithGuild(guildId, () => queries.setSetting.run(CHANNEL_KEY, String(channelId)));
  _messages.delete(guildId);
  return true;
}

module.exports = { init, setChannel, onBettingOpen, onBettingClosed, onSpinResult, onBonusOpen, onBonusResult, onGameResult, onBetResult, GAME_ID, SPOTS };
