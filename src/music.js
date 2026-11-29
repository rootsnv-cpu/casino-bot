'use strict';

// 🎵 음악 플레이어 — 길드별(bot_settings.music_channel) 전용 채널에 곡명/URL 입력 → yt-dlp 스트림 재생.
//  재생엔진: yt-dlp(쿠키+Deno서명+bgutil pot) → @discordjs/voice. Lavalink 대체(데이터센터 IP 유튜브 우회).
//  crazy-panel/sticky 스타일 멀티테넌트. 채널 하단 고정 임베드 패널 + 버튼 컨트롤. 유저 입력 메시지는 삭제.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const {
  joinVoiceChannel, createAudioPlayer, createAudioResource,
  AudioPlayerStatus, VoiceConnectionStatus, StreamType, entersState,
} = require('@discordjs/voice');
const { spawn } = require('child_process');
const { loadImage } = require('@napi-rs/canvas');
const { queries, runWithGuild, listGuildDbIds } = require('./database');
const { drawMusicCard } = require('./music-canvas');

const CHANNEL_KEY = 'music_channel';
const MSG_KEY     = 'music_panel_message_id';
const EMBED_COLOR = 0x1db954;
const YTDLP       = '/usr/local/bin/yt-dlp';
const COOKIES     = '/opt/casino-bot/yt-cookies.txt';
// 선택: 유튜브 IP 봇게이트 우회용 프록시. global_settings 'music_proxy'에 URL 넣으면 전 yt-dlp 호출에 --proxy 적용.
//  예: http://user:pass@host:port  또는  socks5://host:port
let _proxyArgs = [];
function loadProxy() {
  try { const r = queries.getGlobalSetting && queries.getGlobalSetting.get('music_proxy'); _proxyArgs = (r && r.value) ? ['--proxy', r.value] : []; }
  catch (_) { _proxyArgs = []; }
  if (_proxyArgs.length) console.log('[Music] 프록시 적용:', _proxyArgs[1].replace(/\/\/[^@]*@/, '//***@'));
}
const DEFAULT_VOL = 60;
const MAX_VOL     = 150;
const LEAVE_MS    = 300000; // 큐 비면 5분 후 자동 퇴장

let _client = null;
const _guilds = new Map(); // guildId -> state

// ─── 설정/유틸 ───
function musicChannelId(gid) {
  return runWithGuild(gid, () => { const r = queries.getSetting.get(CHANNEL_KEY); return r && r.value ? r.value : null; });
}
function clip(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function escapeMd(s) { return String(s == null ? '' : s).replace(/([\[\]])/g, '\\$1'); }
function fmtDur(ms) {
  if (!ms || ms < 0) return '0:00';
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h > 0 ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(ss).padStart(2, '0');
}
function progressBar(pos, dur, len = 18) {
  if (!dur) return '';
  const idx = Math.round(Math.min(1, Math.max(0, pos / dur)) * (len - 1));
  let bar = ''; for (let i = 0; i < len; i++) bar += i === idx ? '🔘' : '▬';
  return bar;
}
const REPEAT_LABEL = { off: '끄기', track: '한 곡', queue: '전체' };

async function notify(channel, content) {
  try { const m = await channel.send({ content }); setTimeout(() => m.delete().catch(() => {}), 5000); } catch (_) {}
  return true;
}

// ─── 길드 상태 ───
function getState(guildId) {
  let s = _guilds.get(guildId);
  if (!s) {
    s = {
      connection: null, player: null, queue: [], current: null,
      volume: DEFAULT_VOL, loop: 'off', paused: false,
      voiceChannelId: null, textChannelId: null, proc: null, resource: null,
      leaveTimer: null, progressTimer: null, thumbImg: null, panelMsg: null, destroyed: false,
      connectPromise: null,
    };
    _guilds.set(guildId, s);
  }
  return s;
}

function setup(client) { _client = client; loadProxy(); console.log('[Music] yt-dlp 음성 엔진 준비'); }
// 봇 재시작 시: 저장된 음악채널 패널들을 '대기 중'으로 리셋 (재시작으로 멈춘 재생중 카드 정리)
async function ready(client) {
  if (client) _client = client;
  let n = 0;
  for (const gid of listGuildDbIds()) {
    try { if (musicChannelId(gid)) { await setIdle(gid); n++; } } catch (_) {}
  }
  if (n) console.log('[Music] 재시작 패널 복구:', n, '개 길드');
}
// 썸네일 URL → Image (캔버스용)
async function loadThumb(url) {
  if (!url) return null;
  try {
    const fetch = require('node-fetch');
    const res = await fetch(url, { timeout: 6000 });
    if (!res || !res.ok) return null;
    const buf = await res.buffer();
    return await loadImage(buf);
  } catch (_) { return null; }
}

// ─── yt-dlp 검색 (곡명 → ytsearch1 / URL은 그대로) ───
function ytdlpJson(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(YTDLP, [..._proxyArgs, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => out += d);
    p.stderr.on('data', d => err += d);
    p.on('error', reject);
    p.on('close', code => { if (code === 0 && out.trim()) resolve(out); else reject(new Error((err.slice(-300) || 'exit ' + code))); });
  });
}
async function search(query) {
  const isUrl = /^https?:\/\//i.test(query);
  const target = isUrl ? query : 'ytsearch1:' + query;
  const raw = await ytdlpJson(['--cookies', COOKIES, '--no-playlist', '--flat-playlist', '--dump-single-json', '--skip-download', '--no-warnings', target]);
  const j = JSON.parse(raw);
  const e = (j.entries && j.entries.length) ? j.entries[0] : j;
  if (!e || !e.id) return null;
  const thumb = (e.thumbnails && e.thumbnails.length) ? e.thumbnails[e.thumbnails.length - 1].url
    : (e.thumbnail || 'https://i.ytimg.com/vi/' + e.id + '/mqdefault.jpg');
  return {
    id: e.id,
    title: e.title || '제목 없음',
    url: e.webpage_url || e.url || ('https://www.youtube.com/watch?v=' + e.id),
    duration: (e.duration || 0) * 1000,
    thumbnail: thumb,
    author: e.uploader || e.channel || '',
    requester: null,
  };
}

// ─── 🍪 쿠키 유효성 테스트 (yt-dlp --simulate, 실제 로그인 상태 확인) ───
function checkCookies() {
  return new Promise((resolve) => {
    const p = spawn(YTDLP, [
      ..._proxyArgs, '--cookies', COOKIES, '-f', 'bestaudio', '--simulate', '--no-warnings',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => err += d);
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} resolve({ ok: false, reason: '응답 시간 초과' }); }, 30000);
    p.on('error', e => { clearTimeout(timer); resolve({ ok: false, reason: e.message }); });
    p.on('close', code => {
      clearTimeout(timer);
      if (code === 0) return resolve({ ok: true });
      const low = err.toLowerCase();
      let reason;
      if (/no longer valid|rotated/.test(low)) reason = '쿠키 만료됨 (브라우저 로테이션) — 재발급 필요';
      else if (/sign in|login_required|not a bot/.test(low)) reason = '로그인 필요 (쿠키 만료/무효) — 재발급 필요';
      else if (/cookies/.test(low)) reason = '쿠키 파일 문제';
      else reason = (err.split('\n').filter(Boolean).pop() || 'exit ' + code).slice(0, 180);
      resolve({ ok: false, reason });
    });
  });
}

// ─── 음성 연결 (길드별 1회, 이벤트 바인딩) ───
async function ensureConnection(state, guildId, voiceChannel) {
  try { require('./voice-camp').suspend(guildId); } catch (_) {} // 음악이 음성연결 점유 → 알박기 양보(길드당 1채널)
  // 1) 이미 같은 채널에 Ready면 그대로 재사용
  if (state.connection && state.voiceChannelId === voiceChannel.id && state.player
      && state.connection.state.status === VoiceConnectionStatus.Ready) return true;
  // 2) 같은 채널로 연결 시도가 이미 진행 중이면 새로 만들지 말고 그 결과를 기다림 (동시 곡 입력 race 방지)
  if (state.connectPromise && state.voiceChannelId === voiceChannel.id) {
    try { return await state.connectPromise; } catch (_) { /* 실패 시 아래에서 재시도 */ }
  }
  // 3) 같은 채널에 연결이 살아있지만 아직 Ready 전이면 파괴하지 말고 Ready 될 때까지 대기
  if (state.connection && state.voiceChannelId === voiceChannel.id
      && state.connection.state.status !== VoiceConnectionStatus.Destroyed) {
    try { await entersState(state.connection, VoiceConnectionStatus.Ready, 20000); return true; }
    catch (_) { /* 대기 실패 → 아래에서 새로 연결 */ }
  }
  // 4) 실제 새 연결 — connectPromise로 감싸 동시 호출을 하나로 수렴
  state.connectPromise = (async () => {
    try { if (state.connection) state.connection.destroy(); } catch (_) {}
    const connection = joinVoiceChannel({
      channelId: voiceChannel.id, guildId,
      adapterCreator: voiceChannel.guild.voiceAdapterCreator, selfDeaf: true,
    });
    const player = createAudioPlayer();
    connection.subscribe(player);
    connection.on('stateChange', (o, n) => { if (o.status !== n.status) console.log('[Music] 음성 상태:', o.status, '->', n.status); });
    player.on(AudioPlayerStatus.Idle, () => {
      if (state.destroyed) return;
      if (state.paused) return; // 일시정지는 Idle 아님(안전장치)
      playNext(state, guildId);
    });
    player.on('error', e => {
      console.error('[Music] player 오류:', e.message);
      if (!state.destroyed) { state.current = null; playNext(state, guildId); }
    });
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5000),
        ]);
      } catch (_) { destroy(state, guildId); }
    });
    state.connection = connection;
    state.player = player;
    state.voiceChannelId = voiceChannel.id;
    // 실제 UDP/암호화 핸드셰이크가 끝나 Ready 될 때까지 대기 (안 되면 소리 안 나감)
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20000);
      console.log('[Music] 음성 연결 Ready ✓', guildId);
      return true;
    } catch (e) {
      console.error('[Music] 음성 연결 실패 (Ready 타임아웃):', e.message);
      try { connection.destroy(); } catch (_) {}
      state.connection = null; state.player = null; state.voiceChannelId = null;
      return false;
    }
  })();
  try { return await state.connectPromise; }
  finally { state.connectPromise = null; }
}

// ─── 스트림 시작 (yt-dlp spawn → @discordjs/voice) ───
function startStream(state, guildId, track) {
  if (state.proc) { try { state.proc.kill('SIGKILL'); } catch (_) {} state.proc = null; }
  // 이전 오디오 리소스(ffmpeg 변환 스트림) 정리 — 곡 교체 시 ffmpeg 프로세스 누수 차단
  if (state.resource && state.resource.playStream) { try { state.resource.playStream.destroy(); } catch (_) {} }
  state.resource = null;
  const proc = spawn(YTDLP, [
    ..._proxyArgs, '--cookies', COOKIES, '-f', 'bestaudio[ext=webm]/bestaudio/best',
    '-o', '-', '--no-playlist', '--quiet', '--no-warnings', track.url,
  ], { stdio: ['ignore', 'pipe', 'ignore'] });
  state.proc = proc;
  proc.on('error', e => console.error('[Music] yt-dlp spawn 오류:', e.message));
  const resource = createAudioResource(proc.stdout, { inputType: StreamType.Arbitrary, inlineVolume: true });
  if (resource.volume) resource.volume.setVolume(state.volume / 100);
  state.resource = resource;
  state.paused = false;
  state.player.play(resource);
  startProgressTimer(state, guildId);
  // 앨범아트 비동기 로드 후 패널 갱신 (곡이 바뀌었으면 무시)
  state.thumbImg = null;
  loadThumb(track.thumbnail).then(img => { if (!state.destroyed && state.current === track) { state.thumbImg = img; updatePanel(guildId).catch(() => {}); } }).catch(() => {});
  updatePanel(guildId);
}

// ─── 재생 중 진행바 주기 갱신 (10초 간격, rate limit 안전) ───
function startProgressTimer(state, guildId) {
  clearInterval(state.progressTimer);
  state.progressTimer = setInterval(() => {
    if (state.destroyed || !state.current || state.paused) return;
    updatePanel(guildId).catch(() => {});
  }, 10000);
}

// ─── 다음 곡 ───
function playNext(state, guildId) {
  if (state.destroyed) return;
  if (state.proc) { try { state.proc.kill('SIGKILL'); } catch (_) {} state.proc = null; }
  if (state.loop === 'track' && state.current) { startStream(state, guildId, state.current); return; }
  if (state.loop === 'queue' && state.current) state.queue.push(state.current);
  state.current = state.queue.shift() || null;
  if (!state.current) { clearInterval(state.progressTimer); updatePanel(guildId); scheduleLeave(state, guildId); return; }
  startStream(state, guildId, state.current);
}

function scheduleLeave(state, guildId) {
  clearTimeout(state.leaveTimer);
  state.leaveTimer = setTimeout(() => { if (!state.current) destroy(state, guildId); }, LEAVE_MS);
}
function destroy(state, guildId) {
  state.destroyed = true;
  clearTimeout(state.leaveTimer);
  clearInterval(state.progressTimer);
  if (state.proc) { try { state.proc.kill('SIGKILL'); } catch (_) {} }
  if (state.resource && state.resource.playStream) { try { state.resource.playStream.destroy(); } catch (_) {} }
  if (state.connection) { try { state.connection.destroy(); } catch (_) {} }
  _guilds.delete(guildId);
  try { require('./voice-camp').resume(guildId); } catch (_) {} // 음악 종료 → 알박기 복귀
  setIdle(guildId).catch(() => {});
}

// ─── 패널 UI ───
function buildButtons(idle) {
  const b = (id, label, style, dis) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(!!dis);
  return [
    new ActionRowBuilder().addComponents(
      b('music_pause', '⏯️ 재생/일시정지', ButtonStyle.Primary, idle),
      b('music_skip', '⏭️ 스킵', ButtonStyle.Secondary, idle),
      b('music_stop', '⏹️ 정지', ButtonStyle.Danger, idle),
    ),
    new ActionRowBuilder().addComponents(
      b('music_shuffle', '🔀 셔플', ButtonStyle.Secondary, idle),
      b('music_loop', '🔁 반복', ButtonStyle.Secondary, idle),
      b('music_queue', '📋 대기열', ButtonStyle.Secondary, idle),
    ),
    new ActionRowBuilder().addComponents(
      b('music_voldown', '🔉 -10', ButtonStyle.Secondary, idle),
      b('music_volup', '🔊 +10', ButtonStyle.Secondary, idle),
    ),
  ];
}
function buildPanel(guildId) {
  const state = _guilds.get(guildId);
  const cur = state ? state.current : null;
  if (!cur) {
    const buf = drawMusicCard({ idle: true });
    return { content: null, embeds: [], files: [new AttachmentBuilder(buf, { name: 'music.png' })], components: buildButtons(true), attachments: [] };
  }
  const buf = drawMusicCard({
    title: cur.title, author: cur.author, thumbImg: state.thumbImg,
    posMs: state.resource ? state.resource.playbackDuration : 0, durMs: cur.duration,
    volume: state.volume, loop: state.loop, paused: state.paused,
    queue: state.queue, requester: cur.requester && cur.requester.username, idle: false,
  });
  return { content: null, embeds: [], files: [new AttachmentBuilder(buf, { name: 'music.png' })], components: buildButtons(false), attachments: [] };
}
async function _renderTo(guildId, channelId) {
  const ch = await _client.channels.fetch(channelId).catch(() => null);
  if (!ch) return null;
  const payload = buildPanel(guildId);
  const state = _guilds.get(guildId);
  if (state && state.panelMsg) { try { await state.panelMsg.edit(payload); return state.panelMsg; } catch (_) { if (state) state.panelMsg = null; } }
  const savedId = runWithGuild(guildId, () => { const r = queries.getSetting.get(MSG_KEY); return r && r.value ? r.value : null; });
  if (savedId) {
    const old = await ch.messages.fetch(savedId).catch(() => null);
    if (old) { try { await old.edit(payload); if (state) state.panelMsg = old; return old; } catch (_) {} }
  }
  const sent = await ch.send(payload);
  if (state) state.panelMsg = sent;
  runWithGuild(guildId, () => queries.setSetting.run(MSG_KEY, sent.id));
  return sent;
}
async function updatePanel(guildId) {
  const chId = musicChannelId(guildId);
  if (chId) await _renderTo(guildId, chId).catch(() => {});
}
async function setIdle(guildId) { await updatePanel(guildId); }

// ─── 음악 채널 곡 입력 처리 ───
async function handleMessage(msg) {
  try {
    if (!msg.guild || (msg.author && msg.author.bot)) return false;
    const chId = musicChannelId(msg.guild.id);
    if (!chId || msg.channelId !== chId) return false;
    const query = (msg.content || '').trim();
    msg.delete().catch(() => {});
    if (!query) return true;

    const vc = msg.member && msg.member.voice ? msg.member.voice.channel : null;
    if (!vc) return notify(msg.channel, '❌ 먼저 음성 채널에 입장한 뒤 곡을 입력해 주세요!');
    const perms = vc.permissionsFor(msg.guild.members.me);
    if (!perms || !perms.has('Connect') || !perms.has('Speak')) return notify(msg.channel, '❌ 그 음성 채널에 접속/발언 권한이 없어요.');

    const state = getState(msg.guild.id);
    if (state.destroyed) { _guilds.delete(msg.guild.id); }
    const s = getState(msg.guild.id);
    s.textChannelId = chId;
    if (s.current && s.voiceChannelId && s.voiceChannelId !== vc.id) {
      return notify(msg.channel, '❌ 이미 다른 음성 채널에서 재생 중이에요.');
    }

    let track;
    try { track = await search(query); }
    catch (e) { console.error('[Music] 검색 오류:', e.message); return notify(msg.channel, '❌ 검색에 실패했어요. 잠시 후 다시 시도해 주세요.'); }
    if (!track) return notify(msg.channel, '❌ 검색 결과가 없어요: `' + clip(query, 60) + '`');
    track.requester = { username: (msg.member && msg.member.displayName) || msg.author.username };

    const connected = await ensureConnection(s, msg.guild.id, vc);
    if (!connected) return notify(msg.channel, '❌ 음성 채널 연결에 실패했어요 (음성 서버 응답 없음). 잠시 후 다시 시도해 주세요.');
    clearTimeout(s.leaveTimer);
    s.queue.push(track);
    if (!s.current) playNext(s, msg.guild.id);
    else { notify(msg.channel, '📥 대기열 추가: **' + clip(track.title, 50) + '**'); updatePanel(msg.guild.id); }
    return true;
  } catch (e) {
    console.error('[Music] handleMessage 오류:', e.message);
    return true;
  }
}

// ─── 버튼 컨트롤 ───
async function handleButton(interaction) {
  const id = interaction.customId;
  const state = _guilds.get(interaction.guildId);
  if (!state || !state.current) {
    return interaction.reply({ content: '⏹️ 재생 중인 곡이 없어요.', flags: 64 }).catch(() => {});
  }
  const vc = interaction.member && interaction.member.voice ? interaction.member.voice.channel : null;
  if (!vc || vc.id !== state.voiceChannelId) {
    return interaction.reply({ content: '❌ 봇과 같은 음성 채널에서만 조작할 수 있어요.', flags: 64 }).catch(() => {});
  }
  try {
    switch (id) {
      case 'music_pause':
        if (state.paused) { state.player.unpause(); state.paused = false; }
        else { state.player.pause(); state.paused = true; }
        break;
      case 'music_skip':
        playNext(state, interaction.guildId);
        break;
      case 'music_stop':
        destroy(state, interaction.guildId);
        await interaction.deferUpdate().catch(() => {});
        return;
      case 'music_shuffle':
        for (let i = state.queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [state.queue[i], state.queue[j]] = [state.queue[j], state.queue[i]]; }
        break;
      case 'music_loop':
        state.loop = state.loop === 'off' ? 'track' : state.loop === 'track' ? 'queue' : 'off';
        break;
      case 'music_voldown':
        state.volume = Math.max(0, state.volume - 10);
        if (state.resource && state.resource.volume) state.resource.volume.setVolume(state.volume / 100);
        break;
      case 'music_volup':
        state.volume = Math.min(MAX_VOL, state.volume + 10);
        if (state.resource && state.resource.volume) state.resource.volume.setVolume(state.volume / 100);
        break;
      case 'music_queue': {
        const q = state.queue || [];
        let txt = '**▶️ 현재 재생:** ' + clip(state.current.title, 60) + '\n\n';
        txt += q.length ? q.slice(0, 15).map((t, i) => (i + 1) + '. ' + clip(t.title, 50) + ' `' + fmtDur(t.duration) + '`').join('\n') : '_대기열이 비어 있어요._';
        if (q.length > 15) txt += '\n… 외 ' + (q.length - 15) + '곡';
        return interaction.reply({ content: txt.slice(0, 1900), flags: 64 }).catch(() => {});
      }
      default:
        return interaction.deferUpdate().catch(() => {});
    }
    await interaction.deferUpdate().catch(() => {});
    await updatePanel(interaction.guildId);
  } catch (e) {
    console.error('[Music] handleButton 오류:', e.message);
    if (!interaction.replied && !interaction.deferred) interaction.reply({ content: '❌ 처리 중 오류가 발생했어요.', flags: 64 }).catch(() => {});
  }
}

// ─── 패널 설치 ───
async function setChannel(guildId, channelId) {
  runWithGuild(guildId, () => queries.setSetting.run(CHANNEL_KEY, String(channelId)));
  const state = _guilds.get(guildId);
  if (state) state.panelMsg = null;
  const sent = await _renderTo(guildId, channelId);
  return sent ? sent.id : null;
}

// /ㅂㅂ: 봇을 음성 채널에서 내보내기
function leaveGuild(guildId) {
  const state = _guilds.get(guildId);
  if (!state || !state.connection) return false;
  destroy(state, guildId);
  return true;
}

module.exports = { setup, ready, handleMessage, handleButton, setChannel, musicChannelId, leaveGuild, checkCookies };
