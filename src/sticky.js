'use strict';

const { EmbedBuilder } = require('discord.js');
const { queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('./database');

// 멀티테넌트: 길드별 스티키 채널은 각 길드 bot_settings 에 저장
const CHANNEL_KEY   = 'sticky_channel';       // 길드별: 스티키 채널 ID
const LEGACY_STICKY = '1513554970992181345';  // 도파민(LEGACY) 기존 스티키 채널 폴백
const COOLDOWN_MS = 5000;
// 메시지 N개마다 스티키 갱신
const MIN_MSGS = 50;
const MAX_MSGS = 50;

function pickThreshold() {
  return MIN_MSGS + Math.floor(Math.random() * (MAX_MSGS - MIN_MSGS + 1));
}

let _client = null;
// 길드별 상태: guildId -> { lastStickyId, lastPostedAt, msgCount, nextThreshold }
const _state = new Map();
function stateOf(gid) {
  let s = _state.get(gid);
  if (!s) { s = { lastStickyId: null, lastPostedAt: 0, msgCount: 0, nextThreshold: pickThreshold() }; _state.set(gid, s); }
  return s;
}

// 길드별 스티키 채널 (설정 없으면 LEGACY 만 기존 채널 폴백, 그 외 길드는 미설정=비활성)
function stickyChannelId(guildId) {
  return runWithGuild(guildId, () => {
    const r = queries.getSetting.get(CHANNEL_KEY);
    return (r && r.value) ? r.value : (guildId === LEGACY_GUILD ? LEGACY_STICKY : null);
  });
}

function buildStickyEmbed(guildId) {
  const bpCh = guildId ? runWithGuild(guildId, () => { const r = queries.getSetting.get('bank_panel_channel'); return r && r.value ? r.value : null; }) : null;
  const loanLink = bpCh ? `<#${bpCh}> — 버튼 한 번으로 즉시 셀프 대출! (신용등급별 한도·이자)` : '운영기금 패널에서 버튼 한 번으로 즉시 셀프 대출! (신용등급별 한도·이자)';
  return new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle('💸 포인트가 부족하다면?')
    .addFields(
      {
        name: '🪙 /뽀찌',
        value: '하루 최대 **5회** · 회당 **300P** 무료 지급!\n✨ **rare 칭호** 보유 시 하루 **10회** · 회당 **500P**!',
        inline: false,
      },
      {
        name: '💳 /대출',
        value: '유저 간 대출로 포인트를 빌리세요!',
        inline: false,
      },
      {
        name: '🏦 대출은?',
        value: loanLink,
        inline: false,
      },
      {
        name: '🏦 관리자 대출 문의',
        value: '유저 대출이 후달린다면 관리자에게 문의!\n운영기금으로 직접 대출해드립니다.',
        inline: false,
      },
      {
        name: '─────────────────────',
        value: '**💰 포인트 사용처**',
        inline: false,
      },
      {
        name: '📤 /송금',
        value: '다른 유저에게 포인트 송금',
        inline: true,
      },
      {
        name: '🛒 /상점',
        value: '탐아권 · 방어권 · 복권 구매',
        inline: true,
      },
      {
        name: '⚡ /부스트',
        value: '24h 적립률 3배 부스트',
        inline: true,
      },
      {
        name: '🃏 /블랙잭',
        value: '블랙잭 베팅',
        inline: true,
      },
      {
        name: '✂️ /가위바위보',
        value: '가위바위보 베팅',
        inline: true,
      },
      {
        name: '🎲 /홀짝',
        value: '주사위 홀짝 맞히면 1.95배',
        inline: true,
      },
      {
        name: '🃏 /하이로우',
        value: '카드 배당 사다리, 캐시아웃 타이밍!',
        inline: true,
      },
    )
    .setFooter({ text: '자동 공지 | 채팅 시 갱신됩니다' })
    .setTimestamp();
}

// 스티키 채널이 설정된 길드 목록
function _activeGuilds() {
  const out = [];
  for (const gid of listGuildDbIds()) {
    try { if (stickyChannelId(gid)) out.push(gid); } catch (_) {}
  }
  return out;
}

// 기존 봇 스티키 삭제 후 새로 전송
async function _postFresh(gid, channel) {
  try {
    const messages = await channel.messages.fetch({ limit: 10 });
    const old = messages.find(m =>
      m.author.id === _client.user.id &&
      m.embeds.length > 0 &&
      m.embeds[0]?.data?.title === '💸 포인트가 부족하다면?'
    );
    if (old) await old.delete().catch(() => {});
  } catch (_) {}
  const sent = await channel.send({ embeds: [buildStickyEmbed(gid)] });
  const st = stateOf(gid);
  st.lastStickyId = sent.id; st.lastPostedAt = Date.now(); st.msgCount = 0; st.nextThreshold = pickThreshold();
  return sent;
}

async function initSticky(client) {
  _client = client;
  for (const gid of _activeGuilds()) {
    try {
      const chId = stickyChannelId(gid);
      const channel = await client.channels.fetch(chId).catch(() => null);
      if (!channel) { console.error('[Sticky] ' + gid + ' 채널 못찾음: ' + chId); continue; }
      const sent = await _postFresh(gid, channel);
      console.log('[Sticky] ' + gid + ' 초기 전송: ' + sent.id);
    } catch (e) { console.error('[Sticky] ' + gid + ' init error:', e.message); }
  }
  // 범용 스티키(채널별)도 재게시
  await initBoards();
}

async function handleStickyMessage(msg) {
  if (!msg.guildId) return;
  // 범용 스티키(채널별)는 홍보 스티키와 독립적으로 처리 — 어느 채널이든 설정돼 있으면 동작
  handleBoardMessage(msg);
  const chId = stickyChannelId(msg.guildId);
  if (!chId || msg.channelId !== chId) return;
  // 스티키 자기 자신만 스킵 (봇 전체 스킵 X — 게임결과/잭팟 등도 갱신 트리거)
  if (msg.embeds?.[0]?.data?.title === '💸 포인트가 부족하다면?') return;

  const st = stateOf(msg.guildId);
  // 메시지 N개 쌓일 때마다 갱신
  st.msgCount++;
  if (st.msgCount < st.nextThreshold) return;
  const now = Date.now();
  // 쿨다운 중엔 카운트 유지 — 다음 메시지에서 재시도
  if (now - st.lastPostedAt < COOLDOWN_MS) return;

  try {
    if (st.lastStickyId) {
      const old = await msg.channel.messages.fetch(st.lastStickyId).catch(() => null);
      if (old) await old.delete().catch(() => {});
    }
    const sent = await msg.channel.send({ embeds: [buildStickyEmbed(msg.guildId)] });
    st.lastStickyId = sent.id; st.lastPostedAt = Date.now(); st.msgCount = 0; st.nextThreshold = pickThreshold();
    console.log('[Sticky] ' + msg.guildId + ' 갱신: ' + sent.id + ' <- ' + msg.author.username + ' | 다음 ' + st.nextThreshold + '개');
  } catch (e) { console.error('[Sticky] handle error:', e.message); }
}

// 관리자패널/exe 연동: 채널 지정 + 즉시 재게시 (명시 guildId)
async function setChannel(guildId, channelId) {
  runWithGuild(guildId, () => queries.setSetting.run(CHANNEL_KEY, String(channelId)));
  const st = stateOf(guildId); st.lastStickyId = null; st.msgCount = 0;
  if (_client) {
    const channel = await _client.channels.fetch(channelId).catch(() => null);
    if (channel) { const sent = await _postFresh(guildId, channel); return sent.id; }
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════
//  범용 스티키(채널별 고정 메시지) — 홍보 스티키와 독립 동작.
//  채널마다 /스티키 로 지정한 문구를 하단에 유지한다. 여러 채널 동시 가능.
// ═══════════════════════════════════════════════════════════════

const BOARD_COOLDOWN_MS = 4000; // 과도한 재게시 방지(디스코드 rate limit 여유)
// channelId -> { msgCount, lastPostedAt, lastMsgId }
const _boardState = new Map();
function boardStateOf(chId) {
  let s = _boardState.get(chId);
  if (!s) { s = { msgCount: 0, lastPostedAt: 0, lastMsgId: null }; _boardState.set(chId, s); }
  return s;
}

function boardRow(guildId, channelId) {
  return runWithGuild(guildId, () => queries.getStickyBoard.get(channelId));
}

function boardPayload(row) {
  if (row.as_embed) {
    return { embeds: [new EmbedBuilder().setColor(0x5865f2).setDescription(String(row.content).slice(0, 4096))] };
  }
  // allowedMentions 비활성 — 스티키가 반복 게시될 때 멘션 핑을 쏘지 않도록
  return { content: String(row.content).slice(0, 2000), allowedMentions: { parse: [] } };
}

// 이전 스티키 삭제 후 하단에 새로 게시 + DB/상태 갱신
async function _postBoardFresh(guildId, channel, row) {
  const st = boardStateOf(channel.id);
  const prevId = row.last_msg_id || st.lastMsgId;
  if (prevId) {
    const old = await channel.messages.fetch(prevId).catch(() => null);
    if (old) await old.delete().catch(() => {});
  }
  const sent = await channel.send(boardPayload(row));
  runWithGuild(guildId, () => queries.setStickyBoardMsg.run(sent.id, channel.id));
  st.lastMsgId = sent.id; st.lastPostedAt = Date.now(); st.msgCount = 0;
  return sent;
}

// messageCreate 훅 — 해당 채널에 스티키가 있으면 채팅이 쌓일 때마다 하단으로 재게시
async function handleBoardMessage(msg) {
  try {
    if (!msg.guildId) return;
    const st = boardStateOf(msg.channelId);
    // 스티키 자기 자신이 트리거하는 무한루프 차단
    if (st.lastMsgId && msg.id === st.lastMsgId) return;
    const row = boardRow(msg.guildId, msg.channelId);
    if (!row) return;
    st.msgCount++;
    const threshold = Math.max(1, row.threshold || 3);
    if (st.msgCount < threshold) return;
    if (Date.now() - st.lastPostedAt < BOARD_COOLDOWN_MS) return; // 쿨다운 중엔 카운트 유지
    // 재게시 진행 중이면 스킵 — 동시 메시지가 _postBoardFresh await 사이에 2차 진입해 스티키가
    // 2개씩 게시되던 race 차단. msgCount도 즉시 리셋해 2중 트리거 봉쇄.
    if (st.posting) return;
    st.posting = true;
    st.msgCount = 0;
    try { await _postBoardFresh(msg.guildId, msg.channel, row); }
    finally { st.posting = false; }
  } catch (e) { console.error('[StickyBoard] handle error:', e.message); }
}

// 재시작 시 전 길드 스티키 재게시
async function initBoards() {
  if (!_client) return;
  for (const gid of listGuildDbIds()) {
    let rows = [];
    try { rows = runWithGuild(gid, () => queries.listStickyBoards.all()); } catch (_) { continue; }
    for (const row of rows) {
      try {
        const channel = await _client.channels.fetch(row.channel_id).catch(() => null);
        if (!channel) { console.error('[StickyBoard] ' + gid + ' 채널 못찾음: ' + row.channel_id); continue; }
        const sent = await _postBoardFresh(gid, channel, row);
        console.log('[StickyBoard] ' + gid + ' 초기 게시: ' + row.channel_id + ' -> ' + sent.id);
      } catch (e) { console.error('[StickyBoard] ' + gid + ' init error:', e.message); }
    }
  }
}

// /스티키 설정 — upsert + 즉시 게시. 성공 시 게시 메시지 ID 반환.
async function setBoard(guildId, channelId, content, opts = {}) {
  const asEmbed   = opts.asEmbed ? 1 : 0;
  const threshold = Math.min(50, Math.max(1, opts.threshold || 3));
  runWithGuild(guildId, () => queries.upsertStickyBoard.run({
    channel_id: String(channelId), content: String(content),
    as_embed: asEmbed, threshold, created_by: opts.createdBy ? String(opts.createdBy) : null,
  }));
  if (!_client) return null;
  const channel = await _client.channels.fetch(channelId).catch(() => null);
  if (!channel) throw new Error('채널을 찾을 수 없습니다.');
  const row = runWithGuild(guildId, () => queries.getStickyBoard.get(channelId));
  const sent = await _postBoardFresh(guildId, channel, row);
  return sent.id;
}

// /스티키 해제 — 마지막 스티키 삭제 + DB 제거
async function removeBoard(guildId, channelId) {
  const row = runWithGuild(guildId, () => queries.getStickyBoard.get(channelId));
  const st  = _boardState.get(channelId);
  const prevId = (row && row.last_msg_id) || (st && st.lastMsgId);
  if (prevId && _client) {
    const channel = await _client.channels.fetch(channelId).catch(() => null);
    if (channel) {
      const old = await channel.messages.fetch(prevId).catch(() => null);
      if (old) await old.delete().catch(() => {});
    }
  }
  runWithGuild(guildId, () => queries.deleteStickyBoard.run(channelId));
  _boardState.delete(channelId);
}

function listBoards(guildId) {
  try { return runWithGuild(guildId, () => queries.listStickyBoards.all()); } catch (_) { return []; }
}

module.exports = {
  initSticky, handleStickyMessage, setChannel,
  // 범용 스티키(채널별)
  handleBoardMessage, initBoards, setBoard, removeBoard, listBoards,
};