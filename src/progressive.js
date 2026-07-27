'use strict';

// ─────────────────────────────────────────────────────────────
//  프로그레시브 잭팟 (라운드제 · 베팅 기여도 랭킹 분배)
//  - 관리자가 라운드를 시작하면 정해진 기간 동안 운영.
//  - 유저가 베팅하면 게임별 적립률(가중치)만큼 상금 풀이 누적됨.
//      풀 = 시작상금(시드) + 관리자 수동조정 + Σ(게임별 베팅총액 × 게임별 적립률)
//  - 기간 종료 시 "베팅 누적액(턴오버)" 랭킹을 매겨 등수 분배표대로 풀을 나눠 지급.
//      · 등수 기준 = 순수 베팅액 (게임 가중치는 풀 적립에만 반영)
//      · 분배 구간(예: 1-3등 50%)은 그 구간 인원이 균등 분배
//      · 동점은 먼저 그 금액에 도달한 사람(MAX(created_at) 빠른 순) 우선
//  - 게임 로직은 건드리지 않고 기존 테이블만 사후 집계 (comp.js 방식):
//      · game_stats(game_type='blackjack'|'rps') / prag_bets(바카라) / transactions(로또)
//  - 봇 재시작 안전: 모든 상태를 bot_settings(prog_*)에 저장.
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder } = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('./database');
const { chargeGameTax } = require('./bank');
const { ANNOUNCE_CHANNEL_ID } = require('./attendance');
const brand = require('./brand');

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

// ── 설정 헬퍼 ──
function gv(key, def) {
  const r = queries.getSetting.get(key);
  return r && r.value != null ? r.value : def;
}
function sv(key, val) { queries.setSetting.run(key, String(val)); }
function gi(key, def) { const v = parseInt(gv(key, def)); return Number.isFinite(v) ? v : parseInt(def); }
function gf(key, def) { const v = parseFloat(gv(key, def)); return Number.isFinite(v) ? v : parseFloat(def); }

const DEFAULTS = {
  period_days: '7',
  seed: '1000',
  min_bet: '0',
  dist: '1:50,2:30,3:20',
  rate_blackjack: '1',
  rate_rps: '1',
  rate_baccarat: '1',
  rate_lotto: '1',
  rate_oddeven: '1',
  rate_highlow: '1',
  rate_slot: '1',
};

function isRunning() { return gv('prog_running', '0') === '1'; }
function now() { return Math.floor(Date.now() / 1000); }

function roundEnd() {
  const start = gi('prog_round_start', '0');
  const days  = gi('prog_period_days', DEFAULTS.period_days);
  if (!start || !days) return 0;
  return start + days * 86400;
}

function rate(game) { return gf('prog_rate_' + game, DEFAULTS['rate_' + game]) / 100; }

// ── 풀 누적분 (게임별 가중치 적용) ──
function poolContrib(since) {
  const one = (sql, p) => { try { return db.prepare(sql).get(p).s || 0; } catch { return 0; } };
  const bj    = one("SELECT COALESCE(SUM(amount),0) s FROM game_stats WHERE game_type='blackjack' AND created_at>=?", since);
  const rps   = one("SELECT COALESCE(SUM(amount),0) s FROM game_stats WHERE game_type='rps' AND created_at>=?", since);
  const bac   = one("SELECT COALESCE(SUM(amount),0) s FROM prag_bets WHERE created_at>=?", since);
  const lotto = one("SELECT COALESCE(SUM(-amount),0) s FROM transactions WHERE type='scratch_lose' AND description LIKE '로또 구매%' AND created_at>=?", since);
  const oe    = one("SELECT COALESCE(SUM(amount),0) s FROM game_stats WHERE game_type='oddeven' AND created_at>=?", since);
  const hl    = one("SELECT COALESCE(SUM(amount),0) s FROM game_stats WHERE game_type='highlow' AND created_at>=?", since);
  const slot  = one("SELECT COALESCE(SUM(amount),0) s FROM game_stats WHERE game_type='slot' AND created_at>=?", since);
  return Math.floor(bj * rate('blackjack') + rps * rate('rps') + bac * rate('baccarat') + lotto * rate('lotto') + oe * rate('oddeven') + hl * rate('highlow') + slot * rate('slot'));
}

function getPool() {
  const since   = gi('prog_round_start', '0');
  const seed    = gi('prog_seed', DEFAULTS.seed);
  const adjust  = gi('prog_adjust', '0');
  const contrib = since ? poolContrib(since) : 0;
  return Math.max(0, seed + adjust + contrib);
}

// ── 랭킹 (라운드 누적 베팅액 순, 동점은 먼저 도달한 순) ──
function ranking(since, minBet) {
  if (!since) return [];
  try {
    const rows = db.prepare(`
      SELECT did, SUM(t) AS turnover, MAX(last_at) AS last_at FROM (
          SELECT discord_id AS did, amount AS t, created_at AS last_at FROM game_stats WHERE created_at >= @since
          UNION ALL
          SELECT discord_id AS did, amount AS t, created_at AS last_at FROM prag_bets  WHERE created_at >= @since
          UNION ALL
          SELECT u.discord_id AS did, -tr.amount AS t, tr.created_at AS last_at
            FROM transactions tr JOIN users u ON u.id = tr.user_id
           WHERE tr.type = 'scratch_lose' AND tr.description LIKE '로또 구매%' AND tr.created_at >= @since
      ) GROUP BY did HAVING turnover >= @minBet AND turnover > 0
      ORDER BY turnover DESC, last_at ASC
    `).all({ since, minBet: minBet || 0 });
    // 칭호 프로그레시브 가중(prog_weight_mult) — turnover 가중 후 재정렬
    const TB = require('./title-badge');
    for (const r of rows) { let w = 1; try { w = TB.effval(db, r.did, 'prog_weight_mult') || 1; } catch (_) {} if (w !== 1) r.turnover = Math.floor(r.turnover * w); }
    rows.sort((a, b) => b.turnover - a.turnover || a.last_at - b.last_at);
    return rows;
  } catch (e) {
    console.error('[Prog] 랭킹 집계 실패:', e.message);
    return [];
  }
}

// ── 분배식 파서: "1-3:50,4-5:25,6-10:25" ──
function parseDist(str) {
  const brackets = [];
  for (const part of String(str || '').split(',')) {
    const p = part.trim();
    if (!p) continue;
    const ci = p.indexOf(':');
    if (ci < 0) return null;
    const rangeS = p.slice(0, ci).trim();
    const pct    = parseFloat(p.slice(ci + 1).trim());
    if (!Number.isFinite(pct) || pct < 0) return null;
    let from, to;
    if (rangeS.includes('-')) {
      const [a, b] = rangeS.split('-');
      from = parseInt(a); to = parseInt(b);
    } else {
      from = to = parseInt(rangeS);
    }
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to < from) return null;
    brackets.push({ from, to, pct });
  }
  return brackets.length ? brackets : null;
}
function distSum(brackets) { return brackets.reduce((a, b) => a + b.pct, 0); }

// ── 등수별 지급액 계산 ──
function computePayouts(rank, pool, brackets) {
  const out = [];
  if (!brackets) return out;
  for (const b of brackets) {
    const members = rank.slice(b.from - 1, b.to); // from~to (1-indexed)
    if (!members.length) continue;
    const bracketAmt = Math.floor(pool * b.pct / 100);
    const each = Math.floor(bracketAmt / members.length);
    if (each <= 0) continue;
    members.forEach((m, i) => out.push({
      did: m.did, rankPos: b.from + i, turnover: m.turnover, payout: each,
    }));
  }
  return out;
}

// ── 라운드 시작 ──
function startRound() {
  sv('prog_running', '1');
  sv('prog_round_start', now());
  sv('prog_adjust', '0');
  return gi('prog_round_no', '1');
}

// ── 라운드 정산 (지급 + 이력 + 정지) ──
function settleRound() {
  const since    = gi('prog_round_start', '0');
  const minBet   = gi('prog_min_bet', DEFAULTS.min_bet);
  const pool     = getPool();
  const rank     = ranking(since, minBet);
  const brackets = parseDist(gv('prog_dist', DEFAULTS.dist));
  const payouts  = computePayouts(rank, pool, brackets);
  const roundNo  = gi('prog_round_no', '1');

  let totalPaid = 0;
  const pay = db.transaction(() => {
    for (const p of payouts) {
      const u = queries.getUser.get(p.did);
      if (!u) continue;
      db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(p.payout, u.id);
      const nb = u.balance + p.payout;
      queries.logTransaction.run(u.id, 'prog_payout', p.payout, nb, `프로그레시브 #${roundNo} ${p.rankPos}등`, null);
      totalPaid += p.payout;
    }
  });
  pay();

  for (const p of payouts) {
    if (p.payout > 0) chargeGameTax(db, queries, p.did, p.payout);
  }

  // 셀프 대출 자동 상환 (당첨금의 설정 비율)
  const loanRepays = require('./bank-loan').autoRepayMany(
    payouts.map(p => ({ id: p.did, amount: p.payout })), '프로그레시브 잭팟');

  try {
    queries.logProgHistory.run(
      roundNo, since, now(), pool, totalPaid,
      JSON.stringify(payouts.map(p => ({ did: p.did, pos: p.rankPos, turnover: p.turnover, pay: p.payout })))
    );
  } catch (e) { console.error('[Prog] 이력 저장 실패:', e.message); }

  // 정산 후 정지 — 관리자가 인플레 조절 후 다음 라운드 수동 시작
  sv('prog_running', '0');
  sv('prog_round_no', roundNo + 1);

  return { roundNo, pool, totalPaid, payouts, rank, count: payouts.length, loanRepays };
}

// ── 글자수 컷 (comp.js와 동일) ──
function buildList(lines) {
  const out = []; let len = 0, shown = 0;
  for (const l of lines) {
    if (len + l.length + 1 > 3800) break;
    out.push(l); len += l.length + 1; shown++;
  }
  let s = out.join('\n');
  if (shown < lines.length) s += `\n…외 ${lines.length - shown}명`;
  return s;
}

function fmtRemain(sec) {
  if (sec <= 0) return '종료 시각 지남';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${d}일 ${h}시간 ${m}분`;
}

// ── 관리자 현황 임베드 ──
function statusEmbed() {
  const running = isRunning();
  const pool    = getPool();
  const end     = roundEnd();
  const remain  = end ? end - now() : 0;
  return new EmbedBuilder()
    .setColor(running ? 0xf59e0b : 0x6b7280)
    .setTitle('🎰 프로그레시브 잭팟 — 관리 패널')
    .setDescription(running ? '🟢 **라운드 진행 중**' : '🔴 **정지됨** — ▶️ 시작을 눌러 라운드를 개시하세요.')
    .addFields(
      { name: '💰 현재 상금 풀', value: `**${pool.toLocaleString()}P**`, inline: true },
      { name: '⏳ 남은 기간',   value: running ? fmtRemain(remain) : '-', inline: true },
      { name: '🔁 라운드',      value: `#${gi('prog_round_no', '1')}`, inline: true },
      { name: '🌱 시작 상금(시드)', value: `${gi('prog_seed', DEFAULTS.seed).toLocaleString()}P`, inline: true },
      { name: '⚖️ 수동 조정',   value: `${gi('prog_adjust', '0').toLocaleString()}P`, inline: true },
      { name: '📅 기간',        value: `${gi('prog_period_days', DEFAULTS.period_days)}일`, inline: true },
      { name: '📊 게임별 적립률', value: `블랙잭 ${gv('prog_rate_blackjack', DEFAULTS.rate_blackjack)}% · 가위바위보 ${gv('prog_rate_rps', DEFAULTS.rate_rps)}% · 바카라 ${gv('prog_rate_baccarat', DEFAULTS.rate_baccarat)}% · 로또 ${gv('prog_rate_lotto', DEFAULTS.rate_lotto)}% · 홀짝 ${gv('prog_rate_oddeven', DEFAULTS.rate_oddeven)}% · 하이로우 ${gv('prog_rate_highlow', DEFAULTS.rate_highlow)}% · 슬롯 ${gv('prog_rate_slot', DEFAULTS.rate_slot)}%`, inline: false },
      { name: '🏆 등수 분배',   value: `\`${gv('prog_dist', DEFAULTS.dist)}\``, inline: true },
      { name: '🎯 최소 베팅(랭크 자격)', value: `${gi('prog_min_bet', DEFAULTS.min_bet).toLocaleString()}P`, inline: true },
    )
    .setFooter({ text: '등수=라운드 누적 베팅액 순 · 게임별 적립률로 풀이 쌓입니다' })
    .setTimestamp();
}

// ── 유저 /등수 임베드 ──
function userRankEmbed(discordId) {
  const e = new EmbedBuilder().setColor(0xf59e0b).setTitle('🏆 프로그레시브 잭팟 — 등수');
  if (!isRunning()) {
    return e.setColor(0x6b7280).setDescription('지금은 진행 중인 프로그레시브 라운드가 없어요. 다음 라운드를 기다려줘! 🙏');
  }
  const since    = gi('prog_round_start', '0');
  const minBet   = gi('prog_min_bet', DEFAULTS.min_bet);
  const pool     = getPool();
  const rank     = ranking(since, minBet);
  const brackets = parseDist(gv('prog_dist', DEFAULTS.dist));
  const payouts  = computePayouts(rank, pool, brackets);
  const payMap   = new Map(payouts.map(p => [p.did, p]));
  const end      = roundEnd();
  const remain   = end ? end - now() : 0;

  const TOPN  = 10;
  const medal = i => ['🥇', '🥈', '🥉'][i] || `\`${String(i + 1).padStart(2, ' ')}등\``;
  const lines = rank.slice(0, TOPN).map((r, i) => {
    const p  = payMap.get(r.did);
    const me = r.did === discordId ? ' ◀️ **나**' : '';
    return `${medal(i)} <@${r.did}> — 베팅 ${r.turnover.toLocaleString()}P${p ? ` → 🎁 **${p.payout.toLocaleString()}P**` : ''}${me}`;
  });

  const myIdx = rank.findIndex(r => r.did === discordId);
  let myText;
  if (myIdx === -1) {
    myText = `아직 순위권 밖이야! (이번 라운드 베팅 기록이 없거나 최소 베팅 ${minBet.toLocaleString()}P 미만)\n베팅하면 바로 랭킹에 올라가 💪`;
  } else {
    const myP = payMap.get(discordId);
    const need = myIdx > 0 ? (rank[myIdx - 1].turnover - rank[myIdx].turnover + 1) : 0;
    myText = `현재 **${myIdx + 1}등** · 누적 베팅 **${rank[myIdx].turnover.toLocaleString()}P**\n`
      + (myP ? `🎁 지금 정산되면 예상 수령 **${myP.payout.toLocaleString()}P**` : '🎁 아직 분배 구간 밖 (상위로 올라가야 수령 가능)')
      + (myIdx > 0 ? `\n⬆️ ${myIdx}등까지 **${need.toLocaleString()}P** 더 베팅하면 역전!` : '\n👑 현재 당당히 1등!');
  }

  return e.setDescription(
    `💰 현재 상금 풀: **${pool.toLocaleString()}P**\n⏳ 남은 기간: **${fmtRemain(remain)}**\n\n`
    + `**📍 내 현황**\n${myText}\n\n`
    + `**🏅 랭킹 TOP ${TOPN}**\n${lines.length ? buildList(lines) : '(아직 베팅한 사람이 없어요 — 1등은 너야!)'}`
  ).setFooter({ text: '등수=라운드 누적 베팅액 순 · 게임별 적립률로 풀이 쌓여요' }).setTimestamp();
}

// ── /등수 캔버스용 raw 데이터 ──
function rankData(discordId) {
  if (!isRunning()) return { running: false };
  const since    = gi('prog_round_start', '0');
  const minBet   = gi('prog_min_bet', DEFAULTS.min_bet);
  const pool     = getPool();
  const rank     = ranking(since, minBet);
  const brackets = parseDist(gv('prog_dist', DEFAULTS.dist));
  const payouts  = computePayouts(rank, pool, brackets);
  const payMap   = new Map(payouts.map(p => [p.did, p]));
  const end      = roundEnd();
  const remainSec = end ? Math.max(0, end - now()) : 0;
  const TOPN = 10;
  const top = rank.slice(0, TOPN).map((r, i) => ({
    did: r.did, pos: i + 1, turnover: r.turnover, payout: (payMap.get(r.did) || {}).payout || 0,
  }));
  const myIdx = rank.findIndex(r => r.did === discordId);
  let me = null;
  if (myIdx >= 0) {
    const myP = payMap.get(discordId);
    me = {
      rank: myIdx + 1, turnover: rank[myIdx].turnover,
      payout: myP ? myP.payout : 0, inRange: !!myP,
      need: myIdx > 0 ? (rank[myIdx - 1].turnover - rank[myIdx].turnover + 1) : 0,
    };
  }
  return { running: true, pool, remainSec, minBet, top, me };
}

// ── 정산 결과 공지 ──
async function announce(client, s, guildId) {
  try {
    const ch = await resolveChannel(client, guildId, 'prog_channel', ANNOUNCE_CHANNEL_ID);
    if (!ch) { console.error('[Prog] 공지 채널 없음:', guildId); return; }
    const medal = pos => ['🥇', '🥈', '🥉'][pos - 1] || `\`${pos}등\``;
    const lines = s.payouts.map(p => `${medal(p.rankPos)} <@${p.did}> — 베팅 ${p.turnover.toLocaleString()}P → 🎁 **+${p.payout.toLocaleString()}P**`);
    const desc = s.count === 0
      ? '이번 라운드는 베팅 참여자가 없어 당첨자가 없어요. 😢'
      : `이번 라운드 상금 풀 **${s.pool.toLocaleString()}P**를 베팅 랭킹에 따라 분배했어요! 💸\n\n${buildList(lines)}`;
    const progTax = Math.floor(s.totalPaid * 0.05);
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle(`🎰 프로그레시브 잭팟 #${s.roundNo} 정산!`)
      .setDescription(desc)
      .addFields(
        { name: '💰 총 상금 풀', value: `${s.pool.toLocaleString()}P`, inline: true },
        { name: '🎁 총 지급',   value: `${s.totalPaid.toLocaleString()}P`, inline: true },
        { name: '🏆 당첨 인원', value: `${s.count}명`, inline: true },
      )
      .setFooter({ text: `다음 라운드는 관리자가 시작합니다 | 💼 5% (${progTax.toLocaleString()}P)는 서버 운영기금에 적립됩니다` })
      .setTimestamp();
    const progRepayField = require('./bank-loan').autoRepaySummaryField(s.loanRepays);
    if (progRepayField) embed.addFields(progRepayField);
    brand.applyBrand(embed);
    await ch.send({ embeds: [embed] }).catch(e => console.error('[Prog] 전송 실패:', e.message));
  } catch (e) {
    console.error('[Prog] 공지 실패:', e.message);
  }
}

// ── 라운드 시작 공지 ──
async function announceStart(client, guildId) {
  try {
    const ch = await resolveChannel(client, guildId, 'prog_channel', ANNOUNCE_CHANNEL_ID);
    if (!ch) { console.error('[Prog] 시작 공지 채널 없음:', guildId); return; }
    const roundNo = gi('prog_round_no', '1');
    const pool    = getPool();
    const end     = roundEnd();
    const dist    = gv('prog_dist', DEFAULTS.dist);
    const minBet  = gi('prog_min_bet', DEFAULTS.min_bet);
    const rates =
        `🃏 블랙잭 **${gv('prog_rate_blackjack', DEFAULTS.rate_blackjack)}%**\n`
      + `✌️ 가위바위보 **${gv('prog_rate_rps', DEFAULTS.rate_rps)}%**\n`
      + `🎴 바카라 **${gv('prog_rate_baccarat', DEFAULTS.rate_baccarat)}%**\n`
      + `🎟️ 로또 **${gv('prog_rate_lotto', DEFAULTS.rate_lotto)}%**\n`
      + `🎲 홀짝 **${gv('prog_rate_oddeven', DEFAULTS.rate_oddeven)}%**\n`
      + `🪜 하이로우 **${gv('prog_rate_highlow', DEFAULTS.rate_highlow)}%**`;
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle(`🎰 프로그레시브 잭팟 #${roundNo} 시작!`)
      .setDescription(
          `새 라운드가 시작됐어요! 🎉\n`
        + `게임을 즐길 때마다 베팅 금액의 일부가 아래 비율로 **상금 풀**에 차곡차곡 쌓입니다.\n`
        + `기간이 끝나면 **누적 베팅액(턴오버) 랭킹**대로 상금 풀을 나눠 지급해요.\n\n`
        + `💪 **모두 건승하세요!**`
      )
      .addFields(
        { name: '💰 시작 상금 풀', value: `**${pool.toLocaleString()}P**`, inline: true },
        { name: '📅 기간', value: `${gi('prog_period_days', DEFAULTS.period_days)}일`, inline: true },
        { name: '⏳ 종료 예정', value: end ? `<t:${end}:R>` : '-', inline: true },
        { name: '📊 게임별 상금 풀 기여율', value: rates, inline: false },
        { name: '🏆 등수 분배', value: `\`${dist}\``, inline: true },
        { name: '🎯 최소 베팅(랭크 자격)', value: `${minBet.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: '등수 = 라운드 누적 베팅액 순 · /등수 로 실시간 순위 확인 · 슬롯 포함' })
      .setTimestamp();
    brand.applyBrand(embed);
    await ch.send({ embeds: [embed] }).catch(e => console.error('[Prog] 시작 공지 전송 실패:', e.message));
  } catch (e) {
    console.error('[Prog] 시작 공지 실패:', e.message);
  }
}

// ── 스케줄러 (1분 주기, 기간 종료 시 자동 정산) ──
function startScheduler(client) {
  const tickGuild = async (guildId) => {
    try {
      if (!isRunning()) return;
      const end = roundEnd();
      if (!end || now() < end) return;
      const summary = settleRound();
      console.log(`[Prog] ${guildId} 라운드 #${summary.roundNo} 자동 정산 — ${summary.count}명 / ${summary.totalPaid.toLocaleString()}P (풀 ${summary.pool.toLocaleString()}P)`);
      await announce(client, summary, guildId);
    } catch (e) {
      console.error(`[Prog] ${guildId} 스케줄러 오류:`, e.message);
    }
  };
  const tickAll = async () => {
    for (const gid of listGuildDbIds()) {
      await runWithGuild(gid, () => tickGuild(gid));
    }
  };
  setInterval(tickAll, 60000);
  tickAll();
  console.log('[Prog] 프로그레시브 스케줄러 시작 (길드별 순회)');
}

module.exports = {
  startScheduler, startRound, settleRound, announce, announceStart,
  getPool, ranking, parseDist, distSum, computePayouts,
  statusEmbed, userRankEmbed, rankData, isRunning, gv, sv, gi,
};
