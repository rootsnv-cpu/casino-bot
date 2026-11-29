'use strict';

// ─────────────────────────────────────────────────────────────
//  음성 알박기 — 지정 음성채널에 봇을 상주시킨다.
//  · /보이스입장 채널  → 해당 채널 접속 + 길드별 설정(voice_camp_channel) 저장
//  · /보이스퇴장        → 접속 종료 + 설정 해제
//  · 끊김/강퇴/재시작 자동 복귀(설정이 남아 있는 동안만).
//  마이크·헤드셋 끈 상태(selfMute/selfDeaf)로 조용히 상주.
// ─────────────────────────────────────────────────────────────

const { joinVoiceChannel, VoiceConnectionStatus, entersState, getVoiceConnection } = require('@discordjs/voice');
const { getGuildBundle, listGuildDbIds, runWithGuild } = require('./database');

const KEY = 'voice_camp_channel';
let _client = null;
const _camps = new Map();      // guildId → { channelId, connection, leaving }
const _suspended = new Set();  // 음악 등 다른 기능이 음성연결 점유 중인 길드 (알박기 일시 양보)

function attach(client) { _client = client; }

// 음악이 같은 길드 음성연결을 점유할 때 알박기를 잠시 비켜준다(봇은 길드당 1채널만 가능).
function suspend(guildId) {
  _suspended.add(guildId);
  const camp = _camps.get(guildId);
  if (camp) { camp.leaving = true; try { camp.connection.destroy(); } catch (_) {} _camps.delete(guildId); }
}
// 음악 종료 → 저장된 알박기 채널이 있으면 복귀.
function resume(guildId) {
  _suspended.delete(guildId);
  const cid = _getChannel(guildId);
  if (cid) setTimeout(() => _connect(guildId, cid), 1500);
}
function _setChannel(gid, cid) { runWithGuild(gid, () => { try { getGuildBundle(gid).queries.setSetting.run(KEY, cid || ''); } catch (_) {} }); }
function _getChannel(gid) { return runWithGuild(gid, () => { try { const r = getGuildBundle(gid).queries.getSetting.get(KEY); return r && r.value ? r.value : null; } catch { return null; } }); }
function isCamping(gid) { return _camps.has(gid); }

// 설정이 아직 이 채널을 가리키는가(leave 후 뒤늦은 재시도 방지)
function _wanted(gid, cid) { return _getChannel(gid) === cid; }

async function _connect(gid, cid) {
  if (!_client) return false;
  if (_suspended.has(gid)) return false; // 음악 등이 점유 중 → 복귀 보류
  if (!_wanted(gid, cid)) return false; // 그새 퇴장/변경됨
  let guild = _client.guilds.cache.get(gid) || await _client.guilds.fetch(gid).catch(() => null);
  if (!guild) { setTimeout(() => _connect(gid, cid), 15000); return false; }
  let vc = guild.channels.cache.get(cid) || await guild.channels.fetch(cid).catch(() => null);
  if (!vc || !vc.isVoiceBased()) { console.warn('[VoiceCamp] 음성채널 아님/없음:', cid); return false; }

  let connection;
  try {
    connection = joinVoiceChannel({ channelId: cid, guildId: gid, adapterCreator: guild.voiceAdapterCreator, selfMute: true, selfDeaf: true });
  } catch (e) { console.error('[VoiceCamp] 접속 실패:', e.message, '→ 10초 후 재시도'); setTimeout(() => _connect(gid, cid), 10000); return false; }

  const camp = { channelId: cid, connection, leaving: false };
  _camps.set(gid, camp);

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    if (camp.leaving) return;
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5000),
      ]);
    } catch {
      try { connection.destroy(); } catch (_) {}
      _camps.delete(gid);
      if (!camp.leaving && _wanted(gid, cid)) setTimeout(() => _connect(gid, cid), 5000); // 강퇴/끊김 → 자동 복귀
    }
  });
  connection.on(VoiceConnectionStatus.Ready, () => console.log('[VoiceCamp] 상주 시작:', guild.name, '/', vc.name));
  connection.on('error', (e) => console.error('[VoiceCamp] 오류:', e && e.message));
  return true;
}

// 입장(알박기 시작)
async function join(guild, channelId) {
  const prev = _camps.get(guild.id);
  if (prev) { prev.leaving = true; try { prev.connection.destroy(); } catch (_) {} _camps.delete(guild.id); }
  _setChannel(guild.id, channelId);
  return _connect(guild.id, channelId);
}

// 퇴장
function leave(guildId) {
  const camp = _camps.get(guildId);
  if (camp) { camp.leaving = true; try { camp.connection.destroy(); } catch (_) {} _camps.delete(guildId); }
  else { const c = getVoiceConnection(guildId); if (c) { try { c.destroy(); } catch (_) {} } }
  _setChannel(guildId, '');
  return true;
}

// 부팅 시 저장된 알박기 채널로 복귀
function restoreAll(client) {
  attach(client);
  let n = 0;
  for (const gid of listGuildDbIds()) {
    const cid = _getChannel(gid);
    if (cid) { _connect(gid, cid); n++; }
  }
  if (n) console.log('[VoiceCamp] 알박기 복귀 대상', n, '길드');
}

module.exports = { attach, join, leave, restoreAll, isCamping, suspend, resume, _getChannel };
