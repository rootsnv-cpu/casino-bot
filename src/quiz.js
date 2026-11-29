'use strict';

// ============================================================
//  🧠 퀴즈 — 채팅 선착순 정답 파티게임
//  /퀴즈 [문제수] → 5초 카운트다운 → 문제 N개 출제.
//  각 문제: 채팅으로 먼저 정답을 맞춘 1명이 +1점 (제한시간 내 1명만).
//  전 문제 종료 후 1·2·3등에게 포인트 지급(운영기금 차감 → 총량중립, 인플레 0).
//  상태는 전부 인메모리(채널당 1게임). 정답 수집은 index.js messageCreate 훅에서.
// ============================================================

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const { drawQuiz } = require('./quiz-canvas');
const { QUESTIONS } = require('./quiz-data');
const { db, queries, runWithGuild } = require('./database');
const { BANK_BOT_ID, spendBankFund } = require('./bank');

// ── 설정 (전부 상수 → 추후 길드별 config화 가능) ──
const DEFAULT_COUNT = 10;
const MIN_COUNT     = 5;
const MAX_COUNT     = 20;
const COUNTDOWN_MS  = 5_000;    // /퀴즈 → 첫 문제까지 대기
const ANSWER_MS     = 20_000;   // 문제당 제한시간
const REVEAL_MS     = 2_500;    // 정답 공개 후 다음 문제까지
const PRIZES        = [300, 150, 50]; // 1·2·3등 상금(P)
const OWNER_ID      = '1476855845454217399';

const sessions     = new Map(); // gameId → session
const channelGames = new Map(); // channelId → gameId

function genId() { return 'qz' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// ── 정답 정규화: 공백 전부 제거 + 소문자 + NFC ──
function normalize(s) {
  return String(s == null ? '' : s).normalize('NFC').toLowerCase().replace(/\s+/g, '').trim();
}

// ── 문제 셔플 (Fisher-Yates, 원본 불변) ──
function pickQuestions(n) {
  const pool = QUESTIONS.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.min(n, pool.length));
}

function displayName(member, user) {
  try { if (member && member.displayName) return member.displayName; } catch (_) {}
  return (user && user.username) || '플레이어';
}
function isFrozen(id) { try { return require('./freeze').isFrozen(id); } catch (_) { return false; } }

// ── 순위 산출: 점수 내림차순, 동점이면 먼저 그 점수에 도달한 순(lastScoreAt 오름차순) ──
function ranking(session) {
  return [...session.scores.values()]
    .filter(s => s.score > 0)
    .sort((a, b) => (b.score - a.score) || (a.lastScoreAt - b.lastScoreAt));
}

// ── 렌더 payload ──
async function att(session) {
  const q = session.questions[session.idx] || null;
  const rank = ranking(session).slice(0, 3).map(s => ({ name: s.name, score: s.score, avatarUrl: s.avatarUrl }));
  const buf = await drawQuiz({
    phase: session.status,
    count: session.questions.length,
    qNum: session.idx + 1,
    category: q ? q.cat : null,
    question: q ? q.q : null,
    answer: session.lastAnswer,
    winnerName: session.lastWinner,
    solved: session.lastSolved,
    leaders: rank,
    podium: session.status === 'ended' ? session.finalBoard : null,
  });
  return new AttachmentBuilder(buf, { name: 'quiz.png' });
}
function btn(id, label, style) { return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style); }

function componentsFor(session) {
  if (session.status === 'ended') {
    return [new ActionRowBuilder().addComponents(btn('quiz_new|' + session.id, '🔁 새 게임', ButtonStyle.Success))];
  }
  if (session.status === 'countdown' || session.status === 'asking') {
    return [new ActionRowBuilder().addComponents(btn('quiz_cancel|' + session.id, '🚫 종료', ButtonStyle.Secondary))];
  }
  return [];
}

function contentFor(session) {
  if (session.status === 'countdown') return '🧠 **퀴즈** — 잠시 후 첫 문제가 나갑니다! 정답은 **채팅으로** 입력하세요.';
  if (session.status === 'asking') return '🧠 **문제 ' + (session.idx + 1) + '/' + session.questions.length + '** — 정답을 채팅에 입력하세요! (제한 ' + Math.round(ANSWER_MS / 1000) + '초)';
  if (session.status === 'reveal') {
    if (session.lastSolved) return '✅ <@' + session.lastWinnerId + '> 정답! **' + session.lastAnswer + '** (+1점)';
    return '⌛ 시간 초과! 정답은 **' + session.lastAnswer + '** 였습니다.';
  }
  // ended
  const r = session.finalBoard || [];
  if (!r.length) return '🧠 퀴즈 종료 — 아무도 점수를 내지 못했어요. 😢';
  const medal = ['🥇', '🥈', '🥉'];
  const lines = r.map((e, i) => medal[i] + ' <@' + e.id + '> — ' + e.score + '점' + (e.prize > 0 ? ' (**+' + e.prize.toLocaleString() + 'P**)' : ''));
  return '🧠 **퀴즈 종료!** 최종 순위\n' + lines.join('\n');
}

async function render(session, interaction) {
  const payload = { content: contentFor(session), files: [await att(session)], components: componentsFor(session) };
  if (interaction) {
    try { await interaction.update(payload); session.msg = interaction.message; return; }
    catch (_) { /* fall through */ }
  }
  if (session.msg) { try { await session.msg.edit(payload); } catch (_) {} }
}

function cleanup(session) {
  clearTimeout(session.phaseTimer);
  channelGames.delete(session.channelId);
  setTimeout(() => sessions.delete(session.id), 5 * 60 * 1000).unref();
}

// ── 게임 생성 (커맨드 + 🔁새게임 버튼 공용) ──
async function createGame(interaction) {
  const channelId = interaction.channelId;
  const guildId = interaction.guildId;
  if (!guildId) return interaction.reply({ content: '❌ 서버 채널에서만 플레이할 수 있습니다.', flags: 64 }).catch(() => {});
  if (channelGames.has(channelId)) return interaction.reply({ content: '❌ 이 채널에 이미 진행 중인 퀴즈가 있습니다.', flags: 64 }).catch(() => {});

  let count = DEFAULT_COUNT;
  try { const opt = interaction.options && interaction.options.getInteger ? interaction.options.getInteger('문제수') : null; if (opt) count = opt; } catch (_) {}
  count = Math.max(MIN_COUNT, Math.min(MAX_COUNT, count));

  const id = genId();
  const session = {
    id, guildId, channelId,
    hostId: interaction.user.id,
    status: 'countdown',
    questions: pickQuestions(count),
    idx: 0,
    scores: new Map(),      // userId → { id, name, avatarUrl, score, lastScoreAt }
    lastAnswer: null,
    lastWinner: null,
    lastWinnerId: null,
    lastSolved: false,
    finalBoard: null,
    client: interaction.client,
    msg: null,
    phaseTimer: null,
  };
  sessions.set(id, session);
  channelGames.set(channelId, id);

  await interaction.reply({ content: contentFor(session), files: [await att(session)], components: componentsFor(session) });
  try { session.msg = await interaction.fetchReply(); } catch (_) {}

  session.phaseTimer = setTimeout(() => askQuestion(id), COUNTDOWN_MS);
}

// ── 문제 출제 ──
async function askQuestion(id) {
  const session = sessions.get(id);
  if (!session || (session.status !== 'countdown' && session.status !== 'reveal')) return;
  if (session.idx >= session.questions.length) return finishGame(id);

  session.status = 'asking';
  session.lastAnswer = null;
  session.lastWinner = null;
  session.lastWinnerId = null;
  session.lastSolved = false;
  await render(session, null);

  clearTimeout(session.phaseTimer);
  session.phaseTimer = setTimeout(() => timeoutQuestion(id), ANSWER_MS);
}

// ── 제한시간 초과(미응답) → 정답 공개 ──
async function timeoutQuestion(id) {
  const session = sessions.get(id);
  if (!session || session.status !== 'asking') return;
  const q = session.questions[session.idx];
  session.status = 'reveal';
  session.lastSolved = false;
  session.lastAnswer = q.a[0];
  await render(session, null);
  scheduleNext(session);
}

// ── 정답 공개 후 다음 문제 예약 ──
function scheduleNext(session) {
  clearTimeout(session.phaseTimer);
  session.phaseTimer = setTimeout(() => {
    session.idx++;
    askQuestion(session.id);
  }, REVEAL_MS);
}

// ── 채팅 정답 수집 (index.js messageCreate → quiz.onMessage(msg)) ──
function onMessage(msg) {
  try {
    if (!msg || !msg.guild || msg.author.bot) return;
    const id = channelGames.get(msg.channelId);
    if (!id) return;
    const session = sessions.get(id);
    if (!session || session.status !== 'asking') return;

    const q = session.questions[session.idx];
    if (!q) return;
    const guess = normalize(msg.content);
    if (!guess) return;
    if (!q.a.some(a => normalize(a) === guess)) return; // 오답 → 무시

    // 통묶(freeze) 유저는 점수 적립 제외 (조용히 무시)
    if (isFrozen(msg.author.id)) return;

    // ── 선착순 정답 처리 (동기 구간에서 즉시 락) ──
    session.status = 'reveal';
    clearTimeout(session.phaseTimer);

    const uid = msg.author.id;
    const name = displayName(msg.member, msg.author);
    let entry = session.scores.get(uid);
    if (!entry) {
      let avatarUrl = null;
      try { avatarUrl = msg.author.displayAvatarURL({ extension: 'png', size: 128 }); } catch (_) {}
      entry = { id: uid, name, avatarUrl, score: 0, lastScoreAt: 0 };
      session.scores.set(uid, entry);
    }
    entry.name = name;
    entry.score += 1;
    entry.lastScoreAt = Date.now();

    session.lastSolved = true;
    session.lastAnswer = q.a[0];
    session.lastWinner = name;
    session.lastWinnerId = uid;

    render(session, null).catch(() => {});
    scheduleNext(session);
  } catch (e) { /* 수집 실패는 게임을 깨지 않는다 */ }
}

// ── 종료 + 상금 지급 ──
async function finishGame(id) {
  const session = sessions.get(id);
  if (!session) return;
  session.status = 'ended';
  clearTimeout(session.phaseTimer);

  const top = ranking(session).slice(0, 3);
  const board = top.map((e, i) => ({ id: e.id, name: e.name, avatarUrl: e.avatarUrl, score: e.score, prize: 0 }));

  // 상금은 운영기금(BANK_BOT)에서 차감 → 당첨자 지급 (총량중립). 기금 부족분은 fail-closed.
  try {
    runWithGuild(session.guildId, () => {
      for (let i = 0; i < board.length; i++) {
        const amt = PRIZES[i] || 0;
        if (amt <= 0) continue;
        const bank = queries.getUser.get(BANK_BOT_ID);
        if (!bank || bank.balance < amt) continue; // 기금 부족 → 지급 스킵
        const ok = db.transaction(() => {
          let u = queries.getUser.get(board[i].id);
          if (!u) { queries.createUser.run(board[i].id, board[i].name || board[i].id); u = queries.getUser.get(board[i].id); }
          if (!spendBankFund(db, queries, amt, '퀴즈 ' + (i + 1) + '등 상금', 'quiz_prize_out')) return false;
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amt, board[i].id);
          const nb = queries.getUser.get(board[i].id);
          queries.logTransaction.run(u.id, 'quiz_prize', amt, nb.balance, '퀴즈 ' + (i + 1) + '등 상금', null);
          return true;
        })();
        if (ok) board[i].prize = amt;
      }
    });
  } catch (e) { console.error('[Quiz] 상금 지급 오류:', e.message); }

  session.finalBoard = board;
  cleanup(session);
  await render(session, null);
}

// ── 버튼 디스패치 (index.js: customId.startsWith('quiz_')) ──
async function handleButton(interaction) {
  const customId = interaction.customId;
  const sep = customId.indexOf('|');
  const action = sep >= 0 ? customId.slice(0, sep) : customId;
  const gid = sep >= 0 ? customId.slice(sep + 1) : null;

  if (action === 'quiz_new') return createGame(interaction);

  const session = sessions.get(gid);
  if (!session || session.status === 'ended') {
    return interaction.reply({ content: '❌ 만료되었거나 이미 끝난 게임입니다.', flags: 64 }).catch(() => {});
  }

  if (action === 'quiz_cancel') {
    const isOwner = interaction.user.id === OWNER_ID || interaction.user.id === session.hostId;
    let isAdmin = false;
    try { isAdmin = interaction.memberPermissions && interaction.memberPermissions.has('ManageGuild'); } catch (_) {}
    if (!isOwner && !isAdmin) return interaction.reply({ content: '❌ 방장 또는 관리자만 종료할 수 있습니다.', flags: 64 }).catch(() => {});
    session.status = 'ended';
    session.finalBoard = [];
    cleanup(session);
    return interaction.update({ content: '🚫 퀴즈가 종료되었습니다.', files: [await att(session)], components: [] }).catch(() => {});
  }
}

module.exports = { createGame, handleButton, onMessage };
