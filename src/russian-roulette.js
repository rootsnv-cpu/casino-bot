'use strict';

// ============================================================
//  🔫 러시안룰렛 — 멀티플레이 파티전 (포인트 없음, 패널티 = 1분 타임아웃)
//  로비(최대 6명) → 참가순서 턴 → 방아쇠 → 실탄 맞은 사람 1분 타임아웃.
//  상태는 전부 인메모리(채널당 1게임). 공정성: commit-reveal(HMAC).
// ============================================================
const crypto = require('crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const { drawRussianRoulette } = require('./russian-roulette-canvas');

const CHAMBERS      = 6;        // 약실 수 (실탄 1발)
const LOBBY_MS      = 120_000;  // 로비 미시작 자동취소
const TURN_MS       = 30_000;   // 턴 미반응 자동 발사
const TIMEOUT_MS    = 60_000;   // 패배자 타임아웃 길이
const OWNER_ID      = '1476855845454217399';

const sessions     = new Map(); // gameId → session
const channelGames = new Map(); // channelId → gameId

// ── 공정성 ──
function makeSeed() { return crypto.randomBytes(16).toString('hex'); }
function hashSeed(seed) { return crypto.createHash('sha256').update(seed).digest('hex'); }
function bulletFrom(seed, gameId, chambers) {
  const h = crypto.createHmac('sha256', seed).update(gameId).digest('hex');
  return parseInt(h.slice(0, 8), 16) % chambers;
}
function genId() { return 'rr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

function displayName(interaction, user) {
  try { if (interaction.member && interaction.user && interaction.user.id === user.id && interaction.member.displayName) return interaction.member.displayName; } catch (_) {}
  return user.username;
}
function isNewbie(id) { try { return require('./newbie').isNewbie(id); } catch (_) { return false; } }

// ── 렌더 payload ──
function att(session) {
  const buf = drawRussianRoulette({
    phase: session.status,
    players: session.players.map(p => p.name),
    turnIdx: session.turnIdx,
    chambers: session.chambers,
    pullIndex: session.pullIndex,
    bulletIndex: session.bulletIndex,
    loserName: session.loser ? session.loser.name : null,
    outcome: session.outcome,
    seedHash: session.seedHash,
    serverSeed: session.status === 'ended' ? session.serverSeed : null,
    lastAuto: session.lastPull ? session.lastPull.auto : false,
  });
  return new AttachmentBuilder(buf, { name: 'rr.png' });
}
function btn(id, label, style) { return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style); }

function componentsFor(session) {
  if (session.status === 'lobby') {
    return [new ActionRowBuilder().addComponents(
      btn('rr_join|' + session.id, '🔫 참가', ButtonStyle.Success),
      btn('rr_start|' + session.id, '▶️ 시작', ButtonStyle.Primary),
      btn('rr_cancel|' + session.id, '🚫 취소', ButtonStyle.Secondary),
    )];
  }
  if (session.status === 'playing') {
    return [new ActionRowBuilder().addComponents(
      btn('rr_pull|' + session.id, '🔫 방아쇠 당기기', ButtonStyle.Danger),
      btn('rr_fair|' + session.id, '🔒 공정성', ButtonStyle.Secondary),
    )];
  }
  // ended
  return [new ActionRowBuilder().addComponents(
    btn('rr_new|' + session.id, '🔁 새 게임', ButtonStyle.Success),
    btn('rr_fair|' + session.id, '🔒 공정성', ButtonStyle.Secondary),
  )];
}

function contentFor(session) {
  if (session.status === 'lobby') return '🎲 **러시안룰렛** 로비 — 참가 버튼을 누르세요! (' + session.players.length + '/6)';
  if (session.status === 'playing') {
    const cur = session.players[session.turnIdx];
    const remain = Math.max(1, session.chambers - session.pullIndex);
    return '🔫 <@' + cur.id + '> 님 차례! 방아쇠를 당기세요. (명중 확률 1/' + remain + ')';
  }
  const l = session.loser;
  if (!l) return '게임 종료.';
  if (session.outcome === 'timeout') return '💥 <@' + l.id + '> 님이 총에 맞았습니다 — **1분 타임아웃!**';
  if (session.outcome === 'newbie') return '💥 <@' + l.id + '> 님이 맞았지만 🐣 뉴비 보호로 타임아웃 면제!';
  return '💥 <@' + l.id + '> 님이 맞았지만… 타임아웃을 적용할 수 없었습니다 (서버장/권한).';
}

function fairnessText(s) {
  if (!s) return '🔒 만료된 게임입니다.';
  let t = '🔒 **공정성 (Provably Fair)**\n서버시드 해시: `' + s.seedHash + '`\n약실 ' + s.chambers + '개 · 실탄 1발';
  if (s.status === 'ended') {
    t += '\n\n공개 서버시드: `' + s.serverSeed + '`\n실탄 위치: **' + (s.bulletIndex + 1) + '번** 약실';
    t += '\n검증: `HMAC_SHA256(seed, "' + s.id + '") 앞 8자리 % ' + s.chambers + '`';
  } else {
    t += '\n(실탄 위치는 게임 종료 시 서버시드와 함께 공개됩니다)';
  }
  return t;
}

async function render(session, interaction) {
  const payload = { content: contentFor(session), files: [att(session)], components: componentsFor(session) };
  if (interaction) {
    try { await interaction.update(payload); session.msg = interaction.message; return; }
    catch (_) { /* fall through to msg.edit */ }
  }
  if (session.msg) { try { await session.msg.edit(payload); } catch (_) {} }
}

function cleanup(session) {
  clearTimeout(session.lobbyTimer);
  clearTimeout(session.turnTimer);
  channelGames.delete(session.channelId);
  // 공정성 조회를 위해 세션은 잠시 남겨두고 10분 뒤 제거
  setTimeout(() => sessions.delete(session.id), 10 * 60 * 1000).unref();
}

// ── 로비 생성 (커맨드 + 🔁새게임 버튼 공용) ──
async function createLobby(interaction) {
  const channelId = interaction.channelId;
  const guildId = interaction.guildId;
  if (!guildId) return interaction.reply({ content: '❌ 서버 채널에서만 플레이할 수 있습니다.', flags: 64 }).catch(() => {});
  if (channelGames.has(channelId)) return interaction.reply({ content: '❌ 이 채널에 이미 진행 중인 러시안룰렛이 있습니다.', flags: 64 }).catch(() => {});
  if (isNewbie(interaction.user.id)) return interaction.reply({ content: '🐣 뉴비 보호중에는 시작할 수 없습니다.', flags: 64 }).catch(() => {});

  const host = interaction.user;
  const id = genId();
  const seed = makeSeed();
  const session = {
    id, guildId, channelId,
    hostId: host.id,
    players: [{ id: host.id, name: displayName(interaction, host) }],
    status: 'lobby',
    chambers: CHAMBERS,
    bulletIndex: -1,
    pullIndex: 0,
    turnIdx: 0,
    serverSeed: seed,
    seedHash: hashSeed(seed),
    loser: null,
    outcome: null,
    lastPull: null,
    client: interaction.client,
    msg: null,
    lobbyTimer: null,
    turnTimer: null,
  };
  sessions.set(id, session);
  channelGames.set(channelId, id);

  await interaction.reply({ content: contentFor(session), files: [att(session)], components: componentsFor(session) });
  try { session.msg = await interaction.fetchReply(); } catch (_) {}
  session.lobbyTimer = setTimeout(() => expireLobby(id), LOBBY_MS);
}

async function expireLobby(id) {
  const session = sessions.get(id);
  if (!session || session.status !== 'lobby') return;
  session.status = 'ended';
  cleanup(session);
  const payload = { content: '⏰ 모집 시간이 초과되어 러시안룰렛이 취소되었습니다.', files: [att(session)], components: [] };
  if (session.msg) { try { await session.msg.edit(payload); } catch (_) {} }
}

async function startGame(session, interaction) {
  session.status = 'playing';
  session.bulletIndex = bulletFrom(session.serverSeed, session.id, session.chambers);
  session.pullIndex = 0;
  session.turnIdx = 0;
  session.lastPull = null;
  clearTimeout(session.lobbyTimer);
  await render(session, interaction);
  startTurnTimer(session);
}

function startTurnTimer(session) {
  clearTimeout(session.turnTimer);
  session.turnTimer = setTimeout(() => { autoPull(session.id); }, TURN_MS);
}

async function autoPull(id) {
  const session = sessions.get(id);
  if (!session || session.status !== 'playing') return;
  await doPull(session, null, true);
}

async function doPull(session, interaction, auto) {
  if (session.status !== 'playing') {
    if (interaction) interaction.reply({ content: '❌ 진행 중인 게임이 아닙니다.', flags: 64 }).catch(() => {});
    return;
  }
  clearTimeout(session.turnTimer);
  const cur = session.players[session.turnIdx];
  const hit = (session.pullIndex === session.bulletIndex);
  session.pullIndex++;
  session.lastPull = { by: cur, auto: !!auto, hit };

  if (hit) { return endGame(session, cur, interaction); }

  // 생존 → 다음 차례
  session.turnIdx = (session.turnIdx + 1) % session.players.length;
  await render(session, interaction);
  startTurnTimer(session);
}

async function endGame(session, loser, interaction) {
  session.status = 'ended';
  session.loser = loser;
  clearTimeout(session.turnTimer);

  let outcome = 'timeout';
  try {
    const guild = session.client.guilds.cache.get(session.guildId) || await session.client.guilds.fetch(session.guildId);
    const member = await guild.members.fetch(loser.id);
    if (member.id === guild.ownerId) outcome = 'failed';           // 서버장은 타임아웃 불가
    else if (isNewbie(loser.id)) outcome = 'newbie';               // 뉴비 보호
    else { await member.timeout(TIMEOUT_MS, '러시안룰렛 패배'); outcome = 'timeout'; }
  } catch (e) {
    outcome = 'failed';                                            // 봇 역할순서/권한 부족 등 → 생존 처리
    session.timeoutErr = e.message;
  }
  session.outcome = outcome;
  cleanup(session);
  await render(session, interaction);
}

// ── 버튼 디스패치 (index.js: customId.startsWith('rr_')) ──
async function handleButton(interaction) {
  const customId = interaction.customId;
  const sep = customId.indexOf('|');
  const action = sep >= 0 ? customId.slice(0, sep) : customId;
  const gid = sep >= 0 ? customId.slice(sep + 1) : null;

  if (action === 'rr_new') return createLobby(interaction);
  if (action === 'rr_fair') return interaction.reply({ content: fairnessText(sessions.get(gid)), flags: 64 }).catch(() => {});

  const session = sessions.get(gid);
  if (!session || session.status === 'ended') {
    return interaction.reply({ content: '❌ 만료되었거나 이미 끝난 게임입니다.', flags: 64 }).catch(() => {});
  }
  const uid = interaction.user.id;

  if (action === 'rr_join') {
    if (session.status !== 'lobby') return interaction.reply({ content: '❌ 이미 시작되었습니다.', flags: 64 }).catch(() => {});
    if (session.players.some(p => p.id === uid)) return interaction.reply({ content: '이미 참가했습니다.', flags: 64 }).catch(() => {});
    if (session.players.length >= 6) return interaction.reply({ content: '❌ 정원(6명)이 찼습니다.', flags: 64 }).catch(() => {});
    if (isNewbie(uid)) return interaction.reply({ content: '🐣 뉴비 보호중에는 참가할 수 없습니다.', flags: 64 }).catch(() => {});
    session.players.push({ id: uid, name: displayName(interaction, interaction.user) });
    if (session.players.length >= 6) return startGame(session, interaction);
    return render(session, interaction);
  }

  if (action === 'rr_start') {
    if (uid !== session.hostId) return interaction.reply({ content: '❌ 방장만 시작할 수 있습니다.', flags: 64 }).catch(() => {});
    if (session.status !== 'lobby') return interaction.reply({ content: '❌ 이미 시작되었습니다.', flags: 64 }).catch(() => {});
    if (session.players.length < 2) return interaction.reply({ content: '❌ 최소 2명이 모여야 시작할 수 있습니다.', flags: 64 }).catch(() => {});
    return startGame(session, interaction);
  }

  if (action === 'rr_cancel') {
    if (uid !== session.hostId) return interaction.reply({ content: '❌ 방장만 취소할 수 있습니다.', flags: 64 }).catch(() => {});
    if (session.status !== 'lobby') return interaction.reply({ content: '❌ 이미 시작되어 취소할 수 없습니다.', flags: 64 }).catch(() => {});
    session.status = 'ended';
    cleanup(session);
    return interaction.update({ content: '🚫 방장이 러시안룰렛을 취소했습니다.', files: [att(session)], components: [] }).catch(() => {});
  }

  if (action === 'rr_pull') {
    if (session.status !== 'playing') return interaction.reply({ content: '❌ 아직 시작 전입니다.', flags: 64 }).catch(() => {});
    const cur = session.players[session.turnIdx];
    if (uid !== cur.id) return interaction.reply({ content: '❌ 지금은 당신 차례가 아닙니다.', flags: 64 }).catch(() => {});
    return doPull(session, interaction, false);
  }
}

module.exports = { createLobby, handleButton };
