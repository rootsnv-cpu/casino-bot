// ───────────────────────────────────────────────────────────────
// 도박 쿨타임 (game-cooldown)
//   목적: 유저가 '새 게임 시작'을 짧은 시간에 남발하는 것 방지 (1분에 한 번 등).
//   범위: 새 게임 시작 1회만 판정. 진행 중 액션(히트/스탠드/하이로우 계속 등)은 호출하지 않음.
//   저장: 메모리 Map (길드+유저). 60초 창이라 재시작 시 초기화돼도 무해 → DB 불필요.
//   설정(길드별 bot_settings, enterGuild 로 컨텍스트 세팅된 상태에서 조회):
//     game_cooldown_enabled : '1' 이면 ON, 그 외/없음 = OFF (길드 opt-in, 기본 꺼짐)
//     game_cooldown_sec     : 쿨타임 초. 없으면 60. 0 이하면 무제한 허용.
// ───────────────────────────────────────────────────────────────
const { queries } = require('./database');

// 오너·공동오너는 쿨 면제 (테스트/운영 편의)
const EXEMPT = new Set(['1476855845454217399', '1513191828629884981']);

// key: `${guildId}:${discordId}` → 마지막 '게임 시작' 시각(ms)
const lastStart = new Map();

function enabled() {
  try {
    const r = queries.getSetting.get('game_cooldown_enabled');
    return !!r && r.value === '1';          // 기본 OFF (설정 없으면 꺼짐)
  } catch { return false; }
}

function cooldownSec() {
  try {
    const r = queries.getSetting.get('game_cooldown_sec');
    return r ? (parseInt(r.value) || 60) : 60;
  } catch { return 60; }
}

// 게임 시작 허용 여부 판정.
//   허용 시 타임스탬프를 갱신(= 이번 시작 소모)하고 { ok:true } 반환.
//   거부 시 갱신하지 않고 { ok:false, remainMs } 반환.
function check(guildId, discordId) {
  if (!guildId || !discordId) return { ok: true };
  if (EXEMPT.has(discordId)) return { ok: true };
  if (!enabled()) return { ok: true };

  const cdMs = cooldownSec() * 1000;
  if (cdMs <= 0) return { ok: true };

  const key  = `${guildId}:${discordId}`;
  const now  = Date.now();
  const prev = lastStart.get(key) || 0;
  const remain = prev + cdMs - now;
  if (remain > 0) return { ok: false, remainMs: remain };

  lastStart.set(key, now);
  return { ok: true };
}

module.exports = { check };
