'use strict';

// 경제 초기화 공통 로직.
//  - 운영기금(BANK_BOT) 계정은 잔액/신용 초기화에서 항상 제외 → 운영기금 유지
//  - full=true면 인벤/칭호/도전과제/전적/출석/역할복권까지 전부 초기화(+실제 디스코드 역할 회수)
const { BANK_BOT_ID } = require('./bank');

async function resetEconomy(db, queries, opts = {}) {
  const keep   = parseInt(opts.keep) || 0;
  const full   = !!opts.full;
  const client = opts.client || null;
  const by     = opts.by || 'system';

  const count = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() || {}).cnt || 0;
  // 역할 실제 회수용으로 트랜잭션 전에 목록 확보(삭제 후엔 못 읽음)
  let grants = [];
  if (full) { try { grants = db.prepare('SELECT discord_id, role_id, guild_id FROM role_grants').all(); } catch (_) {} }

  let loanCount = 0;
  const wiped = { inventory: 0, titles: 0, challenge: 0, stats: 0, attend: 0, roles: 0 };
  db.transaction(() => {
    db.prepare('UPDATE users SET balance = ? WHERE discord_id != ?').run(keep, BANK_BOT_ID);         // 운영기금 유지
    loanCount = db.prepare("UPDATE loans SET status='cancelled', updated_at=unixepoch() WHERE status IN ('pending','active','overdue')").run().changes;
    db.prepare('UPDATE users SET credit_score = 500 WHERE discord_id != ?').run(BANK_BOT_ID);
    db.prepare('DELETE FROM credit_log').run();
    if (full) {
      wiped.inventory = db.prepare('DELETE FROM user_inventory').run().changes;
      wiped.titles    = db.prepare('DELETE FROM custom_title_grants').run().changes;
      wiped.challenge = db.prepare('DELETE FROM challenge_claims').run().changes;
      wiped.stats     = db.prepare('DELETE FROM game_stats').run().changes;
      wiped.attend    = db.prepare('DELETE FROM attendance').run().changes;
      wiped.roles     = db.prepare('DELETE FROM role_grants').run().changes;
      // 도전과제 진행도 기준시각 = 지금 → 초기화 이후 활동만 집계 (누적 업적 0부터, transactions 미삭제로도 OK)
      db.prepare("INSERT OR REPLACE INTO bot_settings (key, value) VALUES ('challenge_reset_at', ?)").run(String(Math.floor(Date.now() / 1000)));
    }
    queries.createReset.run(full ? 'full' : 'manual', keep, null, by);
  })();

  // 실제 디스코드 역할 회수 (트랜잭션 밖, best-effort — 실패해도 DB는 이미 정리됨)
  let rolesRemoved = 0;
  if (full && client && grants.length) {
    for (const g of grants) {
      try {
        const guild = client.guilds.cache.get(g.guild_id);
        if (!guild) continue;
        const member = await guild.members.fetch(g.discord_id).catch(() => null);
        if (member && member.roles.cache.has(g.role_id)) {
          await member.roles.remove(g.role_id, '경제 전체초기화').catch(() => {});
          rolesRemoved++;
        }
      } catch (_) {}
    }
  }

  return { count, keep, full, loanCount, wiped, rolesRemoved, grantsCleared: grants.length };
}

module.exports = { resetEconomy };
