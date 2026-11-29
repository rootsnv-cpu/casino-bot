'use strict';

// ─────────────────────────────────────────────────────────────
//  육성 해금 게이팅: 마카롱 → 알바 → 땅파기
//  general.unlock.enabled=false면 전부 허용(단계별 독립). P3에서 켠다.
// ─────────────────────────────────────────────────────────────

const config = require('./config');
const cd = require('./cooldown');

function dailyDone(discordId, track) {
  let lim = 0;
  try { lim = config.load(track).daily_limit || 0; } catch (_) { return true; }
  if (!lim) return true;
  const d = cd.getDaily(discordId);
  return (d[`${track}_cnt`] || 0) >= lim;
}

// 반환: { ok:true } 또는 { ok:false, need:'마카롱' }
function canUse(track, discordId) {
  let g;
  try { g = config.load('general').unlock; } catch (_) { return { ok: true }; }
  if (!g || !g.enabled) return { ok: true };
  if (track === 'macaron') return { ok: true };
  if (track === 'alba') {
    if (g.require_macaron_daily_done && !dailyDone(discordId, 'macaron')) return { ok: false, need: '마카롱' };
    return { ok: true };
  }
  if (track === 'dig') {
    if (g.require_macaron_daily_done && !dailyDone(discordId, 'macaron')) return { ok: false, need: '마카롱' };
    if (g.require_alba_daily_done && !dailyDone(discordId, 'alba')) return { ok: false, need: '알바' };
    return { ok: true };
  }
  return { ok: true };
}

module.exports = { canUse, dailyDone };
