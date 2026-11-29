'use strict';

// ─────────────────────────────────────────────────────────────
//  거래로그 retention (faucet 로그 롤오프)
//  chat_reward / voice_reward 는 적립 활동로그다. 소비자(난사 최근3h·
//  airdrop/redistribute 관리자지정 단기창·inactivity-decay MAX(created_at))
//  어느 것도 90일보다 오래된 faucet 행을 읽지 않는다 → 그 이상은 순수 사표.
//  N일(기본 90) 초과 faucet 행만 삭제해 transactions 무한증식을 끊는다.
//  · 경제 무영향: 잔액/XP/집계 전부 삽입시점에 반영됨. 삭제는 과거 '로그'만.
//  · 게임베팅/정산/admin/economy 등 비-faucet 타입은 전부 영구보존(감사·소각현황 all-time).
//  · decay 안전: 활성유저는 최근 faucet 행이 남아 MAX 그대로. 비활성유저는
//    행이 사라져도 COALESCE→users.created_at(과거)라 여전히 감쇠대상(결과 동일).
//  · 길드별 bot_settings, 재시작 안전(주기 스케줄러). 삭제 후 free page는
//    이후 faucet insert가 재사용하므로 상시 VACUUM 불필요(파일 안 커짐).
// ─────────────────────────────────────────────────────────────

const { getGuildBundle, listGuildDbIds, runWithGuild } = require('./database');

const FAUCET_TYPES = ['chat_reward', 'voice_reward'];

// 길드별 기본값(설정 없으면 사용)
const DEF = {
  enabled: '1',           // 기본 ON (비파괴적 청소 — 길드별로 끌 수 있음)
  days: '90',             // 이 일수 초과 faucet 로그 삭제
  interval_hours: '24',   // 정리 주기(시간)
};
function cfg(q, key) { try { const r = q.getSetting.get('retention_' + key); return r && r.value != null && r.value !== '' ? r.value : DEF[key]; } catch { return DEF[key]; } }

// 한 길드 1회 정리 (force=true면 enabled 무시하고 수동 실행)
function pruneGuild(guildId, force) {
  const { db, queries } = getGuildBundle(guildId);
  if (!force && cfg(queries, 'enabled') !== '1') return null;
  const days = parseFloat(cfg(queries, 'days')) || 90;
  const threshold = Math.floor(Date.now() / 1000) - Math.floor(days * 86400);
  // transactions 테이블이 없는 잔재 DB는 조용히 건너뜀.
  let del;
  try {
    del = db.prepare(
      "DELETE FROM transactions WHERE type IN ('chat_reward','voice_reward') AND created_at < ?"
    );
  } catch (_) { return null; }
  const info = db.transaction(() => del.run(threshold))();
  return { guildId, deleted: info.changes | 0, days };
}

function runAll() {
  let grand = 0;
  for (const gid of listGuildDbIds()) {
    try {
      const r = runWithGuild(gid, () => pruneGuild(gid));
      if (r && r.deleted > 0) {
        grand += r.deleted;
        console.log(`[Retention] ${gid}: faucet ${r.deleted.toLocaleString()}행 정리(>${r.days}일)`);
      }
    } catch (e) { console.error('[Retention]', gid, e.message); }
  }
  return grand;
}

const _lastGuildRun = new Map();
function startScheduler() {
  const tick = () => {
    const now = Date.now();
    for (const gid of listGuildDbIds()) {
      try {
        const { queries } = getGuildBundle(gid);
        if (runWithGuild(gid, () => cfg(queries, 'enabled')) !== '1') continue;
        const hours = runWithGuild(gid, () => parseFloat(cfg(queries, 'interval_hours'))) || 24;
        const last = _lastGuildRun.get(gid) || 0;
        if (now - last < hours * 3600000) continue;
        _lastGuildRun.set(gid, now);
        const r = runWithGuild(gid, () => pruneGuild(gid));
        if (r && r.deleted > 0) console.log(`[Retention] ${gid}: faucet ${r.deleted.toLocaleString()}행 정리(>${r.days}일)`);
      } catch (e) { console.error('[Retention] tick', gid, e.message); }
    }
  };
  setInterval(tick, 3600000).unref?.(); // 1시간마다 점검(길드별 주기 내부판정)
  setTimeout(tick, 120000).unref?.();     // 부팅 2분 후 1회
  console.log('[Retention] faucet 로그 retention 스케줄러 시작');
}

module.exports = { startScheduler, pruneGuild, runAll, DEF, FAUCET_TYPES };
