'use strict';
// 최근 24h 슬롯 상위 배수/실현 RTP 조회 (읽기 전용)
const { db, runWithGuild, listGuildDbIds } = require('../src/database');

for (const gid of listGuildDbIds()) {
  runWithGuild(gid, () => {
    const rows = db.prepare(`
      SELECT discord_id, amount, payout, created_at,
             CASE WHEN amount > 0 THEN ROUND(CAST(payout AS REAL)/amount, 1) ELSE 0 END AS mult
        FROM game_stats
       WHERE game_type = 'slot' AND created_at > unixepoch() - 86400
       ORDER BY mult DESC LIMIT 12`).all();
    if (!rows.length) return;
    console.log('=== 길드 ' + gid + ' — 최근 24h 슬롯 상위 배수 ===');
    for (const r of rows) {
      console.log(`  x${r.mult}  베팅 ${r.amount.toLocaleString()}P → ${r.payout.toLocaleString()}P  (${new Date(r.created_at * 1000).toISOString().slice(5, 16)}Z, ${r.discord_id})`);
    }
    const agg = db.prepare(`
      SELECT COUNT(*) n, SUM(amount) bet, SUM(payout) pay
        FROM game_stats WHERE game_type = 'slot' AND created_at > unixepoch() - 86400`).get();
    console.log(`  합계: ${agg.n}유닛 · 총베팅 ${(agg.bet || 0).toLocaleString()}P · 총지급 ${(agg.pay || 0).toLocaleString()}P · 실현 RTP ${agg.bet ? (agg.pay / agg.bet * 100).toFixed(1) + '%' : '-'}`);
  });
}
