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
}

async function handleStickyMessage(msg) {
  if (!msg.guildId) return;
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

module.exports = { initSticky, handleStickyMessage, setChannel };