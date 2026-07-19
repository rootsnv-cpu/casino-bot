'use strict';

// ─────────────────────────────────────────────────────────────
//  라이센스 게이트 미들웨어 (interactionCreate에서 호출)
//  모드 (bot_settings.license_gate_enabled):
//    '0'    → 게이트 미동작, 전체 통과 (기본)
//    'warn' → 판정만 하고 차단 안 함, 로그만 (안전 검증용)
//    '1'    → 실제 차단 (fail-closed, 결정 4)
//  캐시: allowed 결과만 짧게 캐시(만료시각 지나면 무효) → 차단은 항상 즉시 반영
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder } = require('discord.js');
const license = require('./license');
const { queries } = require('./database');

const OWNER_ID = '1476855845454217399';
const CACHE_TTL_MS = 30000;
const cache = new Map(); // guild_id → { ev, until }

function getMode() {
  try {
    const r = queries.getGlobalSetting.get('license_gate_enabled');
    return (r && r.value != null) ? String(r.value) : '0';
  } catch (_) { return '0'; }
}

function cachedEval(guildId) {
  const now = Date.now();
  const c = cache.get(guildId);
  if (c && c.until > now) {
    // 만료시각이 지났으면 캐시 무효화하고 재평가
    if (!c.ev.expiresAt || c.ev.expiresAt * 1000 > now) return c.ev;
  }
  const ev = license.evaluate(guildId);
  if (ev.allowed) cache.set(guildId, { ev, until: now + CACHE_TTL_MS });
  else cache.delete(guildId);
  return ev;
}

function buildBlockEmbed(ev) {
  let title; let desc; const color = 0xe74c3c;
  switch (ev.reason) {
    case 'expired':
      title = '⛔ 라이센스 기간 만료';
      desc = '이 서버의 라이센스 기간이 만료되었습니다.\n`/라이센스 등록 <코드>` 로 갱신하면 다시 사용할 수 있습니다.';
      break;
    case 'unbound':
      title = '⚠️ 라이센스 미등록';
      desc = '이 서버에 등록된 라이센스가 없습니다.\n서버 관리자가 `/라이센스 등록 <코드>` 로 등록해주세요.';
      break;
    case 'disabled':
      title = '🔴 라이센스 비활성';
      desc = '이 서버의 라이센스가 비활성화되었습니다.\n관리자에게 문의하세요.';
      break;
    default:
      title = '⛔ 사용 불가';
      desc = '라이센스 상태를 확인할 수 없어 기능이 제한됩니다.\n잠시 후 다시 시도하거나 관리자에게 문의하세요.';
  }
  return new EmbedBuilder().setTitle(title).setColor(color).setDescription(desc);
}

// 슬래시 커맨드 실행 전 호출. { allowed:true } 또는 { allowed:false, embed }
function check(interaction, cmd) {
  const mode = getMode();
  if (mode === '0') return { allowed: true };

  // 게이트 예외: 라이센스 시스템 명령 / 봇 소유자 (만료여도 갱신 가능해야 함)
  if (cmd && cmd.licenseExempt) return { allowed: true };
  const name = interaction.commandName;
  if (name === '라이센스' || name === '라이센스관리') return { allowed: true };
  if ((interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981')) return { allowed: true };

  let ev;
  try {
    ev = cachedEval(interaction.guildId);
  } catch (e) {
    console.error('[License] 검증 예외 → fail-closed:', e.message);
    ev = { allowed: false, reason: 'error' };
  }

  if (ev.allowed) return { allowed: true };

  if (mode === 'warn') {
    console.warn(`[License][WARN] would BLOCK '${name}' guild=${interaction.guildId} reason=${ev.reason}`);
    return { allowed: true };
  }
  return { allowed: false, embed: buildBlockEmbed(ev) };
}

function invalidate(guildId) { cache.delete(guildId); }

module.exports = { check, invalidate, getMode };
