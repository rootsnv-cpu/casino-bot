'use strict';

// ─────────────────────────────────────────────────────────────
//  롤링 콤프 (턴오버 리베이트)
//  - 매일 정해진 KST 시각에, 지난 24시간 "베팅 총액(턴오버)"의 N%를
//    이긴/진 것과 무관하게 자동 지급하고 결과를 임베드로 공지.
//  - 게임 로직을 건드리지 않고 기존 테이블만 읽어 턴오버 산출:
//      · game_stats.amount   → 블랙잭 / 가위바위보 베팅액
//      · prag_bets.amount    → 바카라 베팅액
//      · transactions(scratch_lose, '로또 구매') → 스크래치 구매액
//  - 봇 재시작 안전: comp_last_batch(KST 날짜)로 하루 1회만 실행.
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder } = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('./database');
const { ANNOUNCE_CHANNEL_ID } = require('./attendance');
const brand = require('./brand');

const WINDOW_SEC = 86400; // 24h

// 길드별 공지 채널 결정 (설정 → 운영길드 기존채널 → systemChannel)
async function resolveChannel(client, guildId, settingKey, legacyDefault) {
  const r = queries.getSetting.get(settingKey);
  const chId = (r && r.value) ? r.value : (guildId === LEGACY_GUILD ? legacyDefault : '');
  let ch = chId ? await client.channels.fetch(chId).catch(() => null) : null;
  if (!ch && guildId) {
    const g = await client.guilds.fetch(guildId).catch(() => null);
    if (g) {
      ch = g.systemChannel && g.systemChannel.permissionsFor(g.members.me)?.has('SendMessages')
        ? g.systemChannel
        : g.channels.cache.find((c) => c.type === 0 && c.permissionsFor(g.members.me)?.has('SendMessages'));
    }
  }
  return ch || null;
}

function gv(key, def) {
  const r = queries.getSetting.get(key);
  return r && r.value != null ? r.value : def;
}

function kstParts() {
  const k = new Date(Date.now() + 9 * 3600 * 1000);
  const y = k.getUTCFullYear();
  const m = String(k.getUTCMonth() + 1).padStart(2, '0');
  const d = String(k.getUTCDate()).padStart(2, '0');
  return { date: `${y}-${m}-${d}`, mins: k.getUTCHours() * 60 + k.getUTCMinutes() };
}

function buildList(lines) {
  const out = [];
  let len = 0, shown = 0;
  for (const l of lines) {
    if (len + l.length + 1 > 3800) break;
    out.push(l); len += l.length + 1; shown++;
  }
  let s = out.join('\n');
  if (shown < lines.length) s += `\n…외 ${lines.length - shown}명`;
  return s;
}

// discord_id별 24h 턴오버 합산 (3소스 UNION)
function computeTurnover(since) {
  return db.prepare(
    `SELECT did, SUM(t) AS turnover FROM (
        SELECT discord_id AS did, amount AS t FROM game_stats WHERE game_type NOT IN ('slot','casino_holdem') AND created_at >= @since
        UNION ALL
        SELECT discord_id AS did, amount AS t FROM prag_bets  WHERE created_at >= @since
        UNION ALL
        SELECT u.discord_id AS did, -tr.amount AS t
          FROM transactions tr JOIN users u ON u.id = tr.user_id
         WHERE tr.type = 'scratch_lose' AND tr.description LIKE '로또 구매%' AND tr.created_at >= @since
     ) GROUP BY did HAVING turnover > 0`
  ).all({ since });
}

// ── 일괄 지급 본체 ──
function runDailyComp() {
  const now   = Math.floor(Date.now() / 1000);
  const since = now - WINDOW_SEC;
  const rate  = (parseFloat(gv('comp_rate', '0.5')) || 0.5) / 100;
  const minPay = parseInt(gv('comp_min', '1')) || 1;

  const rows = computeTurnover(since);
  const recipients = [];
  let total = 0, totalTurnover = 0, skipped = 0;

  const pay = db.transaction((list) => {
    for (const r of list) {
      let cMult = 1; try { cMult = require('./title-badge').effval(db, r.did, 'comp_mult') || 1; } catch (_) {}
      const comp = Math.floor(r.turnover * rate * cMult);
      if (comp < minPay) continue;
      const u = queries.getUser.get(r.did);
      if (!u) continue;
      if (!require('./bank').spendBankFund(db, queries, comp, `롤링콤프 (${r.did})`, 'bank_comp_out')) { skipped++; continue; }
      db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(comp, u.id);
      const newBal = u.balance + comp;
      queries.logTransaction.run(u.id, 'comp_receive', comp, newBal, `롤링 콤프 ${rate * 100}%`, null);
      recipients.push({ did: r.did, turnover: r.turnover, comp, balance: newBal });
      total += comp;
      totalTurnover += r.turnover;
    }
  });
  pay(rows);

  // 셀프 대출 자동 상환 (콤프 수령액의 설정 비율)
  const loanRepays = require('./bank-loan').autoRepayMany(
    recipients.map(r => ({ id: r.did, amount: r.comp })), '롤링 콤프');

  return { count: recipients.length, total, totalTurnover, recipients, rate, loanRepays, skipped };
}

// ── 결과 임베드 공지 ──
async function announce(client, summary, guildId) {
  try {
    const ch = await resolveChannel(client, guildId, 'comp_channel', ANNOUNCE_CHANNEL_ID);
    if (!ch) { console.error('[Comp] 공지 채널 없음:', guildId); return; }

    const ranked = [...summary.recipients].sort((a, b) => b.comp - a.comp);
    const lines  = ranked.map((r, i) =>
      `\`${String(i + 1).padStart(2, ' ')}\` <@${r.did}>  롤링 ${r.turnover.toLocaleString()}P → **+${r.comp.toLocaleString()}P**`);

    const ratePct = +(summary.rate * 100).toFixed(2);
    const desc = summary.count === 0
      ? '지난 24시간 베팅 기록이 있는 유저가 없어 지급 대상이 없어요.'
      : `지난 24시간 **베팅 총액(롤링)의 ${ratePct}%**를 콤프로 돌려드렸어요! 💎\n이기든 지든 베팅한 만큼 적립돼요.\n\n${buildList(lines)}`;

    const embed = new EmbedBuilder()
      .setColor(0x3b82f6)
      .setTitle('💎 일일 롤링 콤프 지급')
      .setDescription(desc + (summary.skipped > 0 ? '  💸 운영기금이 부족해 ' + summary.skipped + '명은 지급되지 못했어요. 게임·활동으로 채워주세요!' : ''))
      .addFields(
        { name: '대상 인원', value: `${summary.count}명`, inline: true },
        { name: '총 롤링액', value: `${summary.totalTurnover.toLocaleString()}P`, inline: true },
        { name: '총 콤프', value: `${summary.total.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: `매일 자동 지급 · 콤프율 ${ratePct}%` })
      .setTimestamp();
    const repayField = require('./bank-loan').autoRepaySummaryField(summary.loanRepays);
    if (repayField) embed.addFields(repayField);
    brand.applyBrand(embed);

    await ch.send({ embeds: [embed] }).catch((e) => console.error('[Comp] 전송 실패:', e.message));
  } catch (e) {
    console.error('[Comp] 공지 실패:', e.message);
  }
}

// ── 스케줄러 (1분 주기, 분 단위 시각) ──
function startScheduler(client) {
  const tickGuild = async (guildId) => {
    try {
      if (gv('comp_enabled', '1') === '0') return;
      const runMins = parseInt(gv('comp_hour', '10')) * 60 + parseInt(gv('comp_minute', '30'));
      if (!Number.isFinite(runMins)) return;
      const { date, mins } = kstParts();
      if (mins < runMins) return;
      if (gv('comp_last_batch', '') === date) return;

      const summary = runDailyComp();
      queries.setSetting.run('comp_last_batch', date);
      console.log(`[Comp] ${guildId} 자동 지급 — ${summary.count}명 / ${summary.total.toLocaleString()}P (롤링 ${summary.totalTurnover.toLocaleString()}P, KST ${date})`);
      if (summary.count > 0) await announce(client, summary, guildId);
    } catch (e) {
      console.error(`[Comp] ${guildId} 스케줄러 오류:`, e.message);
    }
  };
  const tickAll = async () => {
    for (const gid of listGuildDbIds()) {
      await runWithGuild(gid, () => tickGuild(gid));
    }
  };
  setInterval(tickAll, 60000);
  tickAll();
  console.log('[Comp] 롤링 콤프 스케줄러 시작 (길드별 순회)');
}

module.exports = { computeTurnover, runDailyComp, startScheduler };
