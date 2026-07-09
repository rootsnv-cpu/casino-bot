'use strict';

// ─────────────────────────────────────────────────────────────
//  버튼 참가형 추첨 (Giveaway)
//  - /경품 생성 → 임베드 + [참가]/[참가리스트] 버튼 메시지 발행
//  - 유저가 [참가] 클릭 → (역할 조건 체크) → (참여비 차감 → 봇 운영기금 적립) → 참가
//      · 이미 참가 상태에서 다시 누르면 참가 취소 + 참여비 환불 (토글)
//  - 종료시각 도달 시 스케줄러가 자동 추첨:
//      · prize_points > 0 이면 당첨자에게 P 자동 지급, 아니면 텍스트 상품(발표만)
//  - 참여비는 봇 계정(BOT_FUND_ID)에 적립 (운영기금). 추첨 완료분은 환불 X.
//  - 봇 재시작 안전: 모든 상태는 길드별 DB(giveaways/giveaway_entries)에 저장.
//    스케줄러가 매 주기 전체 길드를 순회하며 마감분을 처리.
// ─────────────────────────────────────────────────────────────

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds } = require('./database');

// 참여비 적립 대상 — 봇 운영기금 계정
const BOT_FUND_ID = '1504131193157849118';

const now = () => Math.floor(Date.now() / 1000);

// ── 기간 파서: "30s" "10m" "2h" "3d" "1d12h" "90" (숫자만이면 분) → 초 ──
function parseDuration(str) {
  const s = String(str || '').trim().toLowerCase();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return parseInt(s) * 60; // 숫자만이면 분 단위
  const re = /(\d+)\s*([smhd])/g;
  let total = 0, m, matched = false;
  const unit = { s: 1, m: 60, h: 3600, d: 86400 };
  while ((m = re.exec(s)) !== null) { total += parseInt(m[1]) * unit[m[2]]; matched = true; }
  return matched ? total : 0;
}

function fmtDuration(sec) {
  if (sec <= 0) return '0초';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const parts = [];
  if (d) parts.push(`${d}일`);
  if (h) parts.push(`${h}시간`);
  if (m) parts.push(`${m}분`);
  if (!parts.length) parts.push(`${sec}초`);
  return parts.join(' ');
}

// ── 잔액 이동 헬퍼 (유저 계정 자동 생성) ──
function ensureUser(discordId, username) {
  let u = queries.getUser.get(discordId);
  if (!u) {
    queries.createUser.run(discordId, username || discordId);
    u = queries.getUser.get(discordId);
  }
  return u;
}

// 참여비 차감 → 봇 기금 적립 (트랜잭션)
function chargeFee(discordId, username, fee) {
  if (fee <= 0) return true;
  const payer = ensureUser(discordId, username);
  if (!payer || payer.balance < fee) return false;
  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(fee, discordId);
    const nb = queries.getUser.get(discordId).balance;
    queries.logTransaction.run(payer.id, 'giveaway_fee', -fee, nb, '경품 참여비', null);
    const fund = ensureUser(BOT_FUND_ID, '운영기금');
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(fee, BOT_FUND_ID);
    const fb = queries.getUser.get(BOT_FUND_ID).balance;
    queries.logTransaction.run(fund.id, 'giveaway_fund', fee, fb, '경품 참여비 적립', null);
  });
  tx();
  return true;
}

// 참여비 환불 (봇 기금에서 회수 → 유저 반환)
function refundFee(discordId, fee) {
  if (fee <= 0) return;
  const tx = db.transaction(() => {
    const fund = ensureUser(BOT_FUND_ID, '운영기금');
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(fee, BOT_FUND_ID);
    const fb = queries.getUser.get(BOT_FUND_ID).balance;
    queries.logTransaction.run(fund.id, 'giveaway_refund_fund', -fee, fb, '경품 참여비 환불(기금)', null);
    const user = ensureUser(discordId, discordId);
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(fee, discordId);
    const nb = queries.getUser.get(discordId).balance;
    queries.logTransaction.run(user.id, 'giveaway_refund', fee, nb, '경품 참여비 환불', null);
  });
  tx();
}

// ── 임베드 ──
function buildEmbed(g) {
  const closed  = g.status !== 'active';
  const entries = queries.gawCountEntries.get(g.id).cnt;
  const winners = (() => { try { return JSON.parse(g.winner_ids || '[]'); } catch { return []; } })();

  const cond = g.require_role_id
    ? `<@&${g.require_role_id}> 보유자만`
    : '없음';
  const feeText = g.entry_fee > 0 ? `\n💵 참여비: **${g.entry_fee.toLocaleString()} P**` : '';
  const prizeLine = g.prize_points > 0
    ? `\n🎁 당첨 시 **${g.prize_points.toLocaleString()} P** 자동 지급`
    : '';

  const statusText = g.status === 'cancelled'
    ? '❌ 취소됨'
    : closed ? '🏁 종료됨' : '🟢 진행 중';

  const e = new EmbedBuilder()
    .setColor(g.status === 'cancelled' ? 0x6b7280 : closed ? 0x9ca3af : 0xeb459e)
    .setTitle(`🎀 추첨 — ${g.prize_text}`)
    .setDescription(
      `🙋 호스트: <@${g.host_id}>${prizeLine}${feeText}\n` +
      `⏰ 종료: ${closed ? '~~' : ''}<t:${g.end_at}:R>${closed ? '~~' : ''} (<t:${g.end_at}:f>)`
    )
    .addFields(
      { name: '👥 참가 인원', value: `**${entries}명**`, inline: true },
      { name: '🏆 당첨 인원', value: `**${g.winners_count}명**`, inline: true },
      { name: '📋 참가 조건', value: cond, inline: true },
      { name: '📌 상태', value: statusText, inline: true },
    );

  if (g.image_url) e.setImage(g.image_url);

  if (closed && g.status === 'ended') {
    const wt = winners.length
      ? winners.map(id => `<@${id}>`).join(', ')
      : '참가자가 없어 당첨자 없음 😢';
    e.addFields({ name: '🎉 당첨자', value: wt, inline: false });
  }

  e.setFooter({ text: closed ? `경품 #${g.id} · 종료됨` : `경품 #${g.id} · 참가 버튼을 눌러 참여하세요` })
   .setTimestamp(new Date(g.end_at * 1000));
  return e;
}

function buildButtons(g) {
  const closed = g.status !== 'active';
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`gaw_join|${g.id}`)
      .setLabel(closed ? '종료됨' : '참가')
      .setEmoji('🎉')
      .setStyle(ButtonStyle.Success)
      .setDisabled(closed),
    new ButtonBuilder()
      .setCustomId(`gaw_list|${g.id}`)
      .setLabel('참가리스트')
      .setStyle(ButtonStyle.Secondary),
  );
}

// ── 메시지 갱신 (디바운스: 경품별 3초당 1회) ──
const _updTimers = new Map(); // giveawayId → timeout
function scheduleUpdate(client, giveawayId, guildId) {
  if (_updTimers.has(giveawayId)) return; // 이미 예약됨
  const t = setTimeout(() => {
    _updTimers.delete(giveawayId);
    runWithGuild(guildId, async () => {
      const g = queries.gawGet.get(giveawayId);
      if (g) await updateMessage(client, g).catch(() => {});
    });
  }, 3000);
  _updTimers.set(giveawayId, t);
}

async function updateMessage(client, g) {
  if (!g.message_id) return;
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  if (!ch) return;
  const msg = await ch.messages.fetch(g.message_id).catch(() => null);
  if (!msg) return;
  await msg.edit({ embeds: [buildEmbed(g)], components: [buildButtons(g)] }).catch(() => {});
}

// ── 생성 ──
// opts: { channel, host_id, prize_text, prize_points, winners_count, require_role_id, entry_fee, image_url, duration_sec }
async function createGiveaway(client, opts) {
  const endAt = now() + opts.duration_sec;
  const info = queries.gawCreate.run(
    opts.channel.id, opts.host_id, opts.prize_text, opts.prize_points || 0,
    opts.winners_count, opts.require_role_id || null, opts.entry_fee || 0,
    opts.image_url || null, endAt,
  );
  const id = info.lastInsertRowid;
  const g = queries.gawGet.get(id);

  const msg = await opts.channel.send({
    embeds: [buildEmbed(g)],
    components: [buildButtons(g)],
  });
  queries.gawSetMessage.run(msg.id, id);
  return { id, message: msg, end_at: endAt };
}

// ── 버튼 처리 (인터랙션 핸들러에서 enterGuild 적용된 상태로 호출됨) ──
async function handleButton(interaction) {
  const [action, idStr] = interaction.customId.split('|');
  const id = parseInt(idStr);
  const guildId = interaction.guildId;
  const g = queries.gawGet.get(id);
  if (!g) {
    return interaction.reply({ content: '❌ 존재하지 않는 경품이에요.', flags: 64 }).catch(() => {});
  }

  // ── 참가리스트 ──
  if (action === 'gaw_list') {
    const entries = queries.gawListEntries.all(id);
    if (!entries.length) {
      return interaction.reply({ content: '아직 참가자가 없어요. 🥲', flags: 64 }).catch(() => {});
    }
    // 길이 제한 안전하게 잘라서 표시
    const lines = entries.map((e, i) => `${i + 1}. <@${e.discord_id}>`);
    let out = []; let len = 0, shown = 0;
    for (const l of lines) {
      if (len + l.length + 1 > 1800) break;
      out.push(l); len += l.length + 1; shown++;
    }
    let body = out.join('\n');
    if (shown < lines.length) body += `\n…외 ${lines.length - shown}명`;
    return interaction.reply({
      content: `📋 **참가자 ${entries.length}명**\n${body}`,
      flags: 64,
      allowedMentions: { parse: [] },
    }).catch(() => {});
  }

  // ── 참가 / 취소 토글 ──
  if (action === 'gaw_join') {
    if (g.status !== 'active') {
      return interaction.reply({ content: '❌ 이미 종료된 경품이에요.', flags: 64 }).catch(() => {});
    }
    if (now() >= g.end_at) {
      return interaction.reply({ content: '❌ 마감 시간이 지났어요. 곧 추첨됩니다!', flags: 64 }).catch(() => {});
    }

    const existing = queries.gawGetEntry.get(id, interaction.user.id);

    // 이미 참가 → 취소 + 환불
    if (existing) {
      queries.gawRemoveEntry.run(id, interaction.user.id);
      if (existing.fee_paid > 0) refundFee(interaction.user.id, existing.fee_paid);
      scheduleUpdate(interaction.client, id, guildId);
      const refundMsg = existing.fee_paid > 0
        ? ` 참여비 **${existing.fee_paid.toLocaleString()} P**를 환불했어요.`
        : '';
      return interaction.reply({ content: `🚪 참가를 취소했어요.${refundMsg}`, flags: 64 }).catch(() => {});
    }

    // 역할 조건 체크
    if (g.require_role_id) {
      const hasRole = interaction.member?.roles?.cache?.has(g.require_role_id);
      if (!hasRole) {
        return interaction.reply({
          content: `❌ 이 경품은 <@&${g.require_role_id}> 보유자만 참가할 수 있어요.`,
          flags: 64, allowedMentions: { parse: [] },
        }).catch(() => {});
      }
    }

    // 참여비 차감 (봇 기금 적립)
    if (g.entry_fee > 0) {
      const ok = chargeFee(interaction.user.id, interaction.user.username, g.entry_fee);
      if (!ok) {
        return interaction.reply({
          content: `❌ 참여비 **${g.entry_fee.toLocaleString()} P**가 부족해요.`,
          flags: 64,
        }).catch(() => {});
      }
    }

    queries.gawAddEntry.run(id, interaction.user.id, g.entry_fee || 0);
    scheduleUpdate(interaction.client, id, guildId);
    const feeMsg = g.entry_fee > 0 ? ` (참여비 **${g.entry_fee.toLocaleString()} P** 지불)` : '';
    return interaction.reply({ content: `🎉 참가 완료!${feeMsg} 행운을 빌어요!`, flags: 64 }).catch(() => {});
  }
}

// ── 추첨 (Fisher–Yates) ──
function pickWinners(ids, n) {
  const a = ids.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, Math.min(n, a.length));
}

// ── 종료: 추첨 또는 취소 (길드 컨텍스트 안에서 호출) ──
// mode: 'draw' | 'cancel'
async function endGiveaway(client, id, mode) {
  const g = queries.gawGet.get(id);
  if (!g || g.status !== 'active') return null;

  // 취소 → 전원 참여비 환불
  if (mode === 'cancel') {
    const entries = queries.gawListEntries.all(id);
    for (const e of entries) {
      if (e.fee_paid > 0) refundFee(e.discord_id, e.fee_paid);
    }
    queries.gawSetStatus.run('cancelled', id);
    const g2 = queries.gawGet.get(id);
    await updateMessage(client, g2).catch(() => {});
    const ch = await client.channels.fetch(g.channel_id).catch(() => null);
    if (ch) {
      await ch.send({
        content: `🚫 **${g.prize_text}** 경품이 취소되었습니다.${entries.length ? ' 참여비는 전원 환불되었어요.' : ''}`,
        reply: g.message_id ? { messageReference: g.message_id, failIfNotExists: false } : undefined,
        allowedMentions: { parse: [] },
      }).catch(() => {});
    }
    return { cancelled: true, refunded: entries.length };
  }

  // 추첨
  const entries = queries.gawListEntries.all(id).map(e => e.discord_id);
  const winners = pickWinners(entries, g.winners_count);

  // 포인트 상품이면 당첨자에게 자동 지급
  let loanRepays = [];
  if (g.prize_points > 0 && winners.length) {
    const pay = db.transaction(() => {
      for (const wid of winners) {
        const u = ensureUser(wid, wid);
        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(g.prize_points, wid);
        const nb = queries.getUser.get(wid).balance;
        queries.logTransaction.run(u.id, 'giveaway_prize', g.prize_points, nb, `경품 당첨 (${g.prize_text})`, null);
      }
    });
    pay();

    // 셀프 대출 자동 상환 (상금의 설정 비율)
    loanRepays = require('./bank-loan').autoRepayMany(
      winners.map(wid => ({ id: wid, amount: g.prize_points })), '경품 당첨');
  }

  queries.gawSetResult.run(JSON.stringify(winners), id);
  const g2 = queries.gawGet.get(id);
  await updateMessage(client, g2).catch(() => {});

  // 결과 발표
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  if (ch) {
    let content;
    if (!winners.length) {
      content = `🎀 **${g.prize_text}** 추첨 종료!\n참가자가 없어 당첨자가 없어요. 😢`;
    } else {
      const mentions = winners.map(w => `<@${w}>`).join(' ');
      const prizeMsg = g.prize_points > 0
        ? ` (**${g.prize_points.toLocaleString()} P** 지급 완료!)`
        : '';
      content = `🎉 **${g.prize_text}** 당첨 발표!\n축하합니다 ${mentions}${prizeMsg}\n🎁 상품 수령은 호스트 <@${g.host_id}> 에게 문의하세요!`;
      if (loanRepays.length > 0) {
        const repayLines = loanRepays.map(r =>
          `<@${r.id}> **-${r.paid.toLocaleString()}P**` + (r.done ? ' → 🎉 완납!' : ` (잔여 ${r.owedAfter.toLocaleString()}P)`));
        content += `\n💳 대출 자동상환: ${repayLines.join(' · ')}`;
      }
    }
    await ch.send({
      content,
      reply: g.message_id ? { messageReference: g.message_id, failIfNotExists: false } : undefined,
      allowedMentions: { users: winners },
    }).catch(() => {});
  }
  return { winners, count: winners.length };
}

// ── 스케줄러 (30초 주기, 마감분 자동 추첨, 전 길드 순회) ──
function startScheduler(client) {
  const tickGuild = async (guildId) => {
    try {
      const due = queries.gawGetDue.all(now());
      for (const g of due) {
        const r = await endGiveaway(client, g.id, 'draw');
        if (r) console.log(`[Giveaway] ${guildId} #${g.id} "${g.prize_text}" 자동 추첨 — 당첨 ${r.count}명`);
      }
    } catch (e) {
      console.error(`[Giveaway] ${guildId} 스케줄러 오류:`, e.message);
    }
  };
  const tickAll = async () => {
    for (const gid of listGuildDbIds()) {
      await runWithGuild(gid, () => tickGuild(gid));
    }
  };
  setInterval(tickAll, 30000);
  tickAll();
  console.log('[Giveaway] 경품 스케줄러 시작 (길드별 순회)');
}

module.exports = {
  startScheduler, handleButton, createGiveaway, endGiveaway,
  parseDuration, fmtDuration, buildEmbed, buildButtons, BOT_FUND_ID,
};
