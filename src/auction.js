'use strict';

// ─────────────────────────────────────────────────────────────
//  경매 (Auction) — 관리진이 열고, 멤버가 포인트로 입찰
//  - /경매 생성 → 임베드 + [입찰]/[최소입찰]/[즉시낙찰?]/[입찰내역] 버튼 발행
//  - 멤버가 [입찰] → 모달로 금액 입력 (또는 [최소입찰]로 다음 최소액 원클릭)
//  - escrow(예치) 방식, 총량 중립:
//      · 입찰 성립 시 입찰액을 입찰자 → 운영기금(BOT_FUND)으로 예치
//      · 역전되면 직전 최고입찰자에게 예치금 즉시 환불
//      · 낙찰(마감/즉시낙찰) 시 최종 예치금은 운영기금에 잔류 = 싱크
//      · 취소 시 현재 최고입찰자에게 예치금 환불
//    => 어느 시점이든 운영기금에는 정확히 top_bid 만큼만 예치되어 있음.
//  - 상품은 커스텀 텍스트. 낙찰품 전달은 호스트(관리자)가 수동 공지/지급.
//  - 봇 재시작 안전: 상태 전부 길드별 DB(auctions/auction_bids). 스케줄러가 마감분 자동 낙찰.
//  - anti-snipe: 마감 직전 입찰이 들어오면 end_at 을 연장해 막판 스나이핑 방지(선택).
// ─────────────────────────────────────────────────────────────

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds } = require('./database');
// 기간 파서·운영기금 계정은 giveaway 모듈 것과 동일 규격 — 재사용(중복 제거)
const { parseDuration, fmtDuration, BOT_FUND_ID } = require('./giveaway');

const now = () => Math.floor(Date.now() / 1000);
const P = (n) => Number(n || 0).toLocaleString();

// ── 유저 계정 보장 ──
function ensureUser(discordId, username) {
  let u = queries.getUser.get(discordId);
  if (!u) {
    queries.createUser.run(discordId, username || discordId);
    u = queries.getUser.get(discordId);
  }
  return u;
}

// 다음 최소 입찰액 = 입찰 이력 있으면 (최고가+단위), 없으면 시작가
function nextMinBid(a) {
  return a.top_bid > 0 ? a.top_bid + a.min_increment : a.start_price;
}

// ─────────────────────────────────────────────────────────────
//  입찰 (검증 + escrow 이동을 단일 동기 트랜잭션으로 원자 처리)
//  better-sqlite3 는 동기 → 트랜잭션 내부에서 다른 입찰과 인터리브되지 않음(원자성 보장).
//  reason: closed|ended|low|self|funds|ok
// ─────────────────────────────────────────────────────────────
function placeBid(id, bidderId, username, rawAmount) {
  const bidder = ensureUser(bidderId, username);
  const result = { ok: false };

  const tx = db.transaction(() => {
    const a = queries.aucGet.get(id);
    if (!a || a.status !== 'active') { result.reason = 'closed'; return; }
    if (now() >= a.end_at)           { result.reason = 'ended'; return; }

    const minNext = nextMinBid(a);
    // 즉시낙찰가가 있으면 그 이상 입력은 즉시낙찰가로 상한(초과지불 방지)
    let amount = rawAmount;
    if (a.buyout_price && amount > a.buyout_price) amount = a.buyout_price;

    if (amount < minNext)              { result.reason = 'low'; result.minNext = minNext; return; }
    if (a.top_bidder_id === bidderId)  { result.reason = 'self'; result.top = a.top_bid; return; }

    const cur = queries.getUser.get(bidderId);
    if (!cur || cur.balance < amount)  { result.reason = 'funds'; result.need = amount; result.have = cur ? cur.balance : 0; return; }

    // 1) 입찰자 차감 → 운영기금 예치
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(amount, bidderId);
    const nb = queries.getUser.get(bidderId).balance;
    queries.logTransaction.run(bidder.id, 'auction_bid', -amount, nb, `경매 #${id} 입찰`, null);
    const fund = ensureUser(BOT_FUND_ID, '운영기금');
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, BOT_FUND_ID);
    const fb = queries.getUser.get(BOT_FUND_ID).balance;
    queries.logTransaction.run(fund.id, 'auction_escrow', amount, fb, `경매 #${id} 입찰 예치`, null);

    // 2) 직전 최고입찰자 예치금 환불(기금 → 직전 입찰자)
    if (a.top_bidder_id && a.top_bid > 0) {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(a.top_bid, BOT_FUND_ID);
      const fb2 = queries.getUser.get(BOT_FUND_ID).balance;
      queries.logTransaction.run(fund.id, 'auction_escrow_release', -a.top_bid, fb2, `경매 #${id} 역전 예치회수`, null);
      const prev = ensureUser(a.top_bidder_id, a.top_bidder_id);
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(a.top_bid, a.top_bidder_id);
      const pb = queries.getUser.get(a.top_bidder_id).balance;
      queries.logTransaction.run(prev.id, 'auction_refund', a.top_bid, pb, `경매 #${id} 입찰 환불(역전)`, null);
    }

    // 3) 최고가 갱신 + 입찰 기록
    queries.aucSetTop.run(bidderId, amount, id);
    queries.aucAddBid.run(id, bidderId, amount);

    result.ok = true;
    result.amount = amount;
    result.prevBidder = a.top_bidder_id;
    result.prevBid = a.top_bid;
    result.isBuyout = !!(a.buyout_price && amount >= a.buyout_price);

    // 4) anti-snipe: 마감 직전(연장창 이내) 정상 입찰이면 마감 연장 (즉시낙찰은 제외)
    if (a.anti_snipe_sec > 0 && !result.isBuyout && (a.end_at - now()) < a.anti_snipe_sec) {
      const newEnd = now() + a.anti_snipe_sec;
      queries.aucExtend.run(newEnd, id);
      result.extendedTo = newEnd;
    }
  });
  tx();

  result.auction = queries.aucGet.get(id);
  return result;
}

// ── 임베드 ──
function buildEmbed(a) {
  const closed = a.status !== 'active';
  const bidders = queries.aucCountBidders.get(a.id).cnt;
  const minNext = nextMinBid(a);

  const statusText = a.status === 'cancelled'
    ? '❌ 취소됨'
    : closed ? '🏁 낙찰 종료' : '🟢 입찰 진행 중';

  const curLine = a.top_bid > 0
    ? `💰 현재가 **${P(a.top_bid)} P** · 최고입찰 <@${a.top_bidder_id}>`
    : `💰 시작가 **${P(a.start_price)} P** · 아직 입찰 없음`;

  const e = new EmbedBuilder()
    .setColor(a.status === 'cancelled' ? 0x6b7280 : closed ? 0xD8C79B : 0x2FBF84)
    .setTitle(`🔨 경매 — ${a.item_text}`)
    .setDescription(
      (a.desc_text ? `${a.desc_text}\n\n` : '') +
      `🙋 주최: <@${a.host_id}>\n` +
      `${curLine}\n` +
      (closed ? '' : `📈 다음 최소 입찰 **${P(minNext)} P** (단위 ${P(a.min_increment)} P)\n`) +
      (a.buyout_price ? `⚡ 즉시낙찰가 **${P(a.buyout_price)} P**\n` : '') +
      `⏰ 마감: ${closed ? '~~' : ''}<t:${a.end_at}:R>${closed ? '~~' : ''} (<t:${a.end_at}:f>)`
    )
    .addFields(
      { name: '👥 입찰 참여', value: `**${bidders}명**`, inline: true },
      { name: '🔁 총 입찰수', value: `**${a.bid_count}회**`, inline: true },
      { name: '📌 상태', value: statusText, inline: true },
    );

  if (a.image_url) e.setImage(a.image_url);

  if (closed && a.status === 'ended') {
    e.addFields({
      name: '🎉 낙찰',
      value: a.top_bidder_id
        ? `<@${a.top_bidder_id}> 님 **${P(a.top_bid)} P** 낙찰!\n🎁 상품 수령은 주최 <@${a.host_id}> 에게 문의하세요.`
        : '입찰자가 없어 유찰되었습니다. 😢',
      inline: false,
    });
  }

  e.setFooter({ text: closed ? `경매 #${a.id} · 종료됨` : `경매 #${a.id} · 입찰 버튼으로 참여하세요` })
   .setTimestamp(new Date(a.end_at * 1000));
  return e;
}

function buildButtons(a) {
  const closed = a.status !== 'active';
  const minNext = nextMinBid(a);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`auction_bid|${a.id}`)
      .setLabel(closed ? '종료됨' : '입찰')
      .setEmoji('🔨')
      .setStyle(ButtonStyle.Success)
      .setDisabled(closed),
    new ButtonBuilder()
      .setCustomId(`auction_min|${a.id}`)
      .setLabel(closed ? '—' : `최소입찰 (${P(minNext)}P)`)
      .setEmoji('📈')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(closed),
  );
  if (a.buyout_price && !closed) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`auction_buyout|${a.id}`)
        .setLabel(`즉시낙찰 (${P(a.buyout_price)}P)`)
        .setEmoji('⚡')
        .setStyle(ButtonStyle.Danger),
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId(`auction_info|${a.id}`)
      .setLabel('입찰내역')
      .setStyle(ButtonStyle.Secondary),
  );
  return row;
}

// ── 메시지 갱신 (디바운스: 경매별 3초당 1회) ──
const _updTimers = new Map();
function scheduleUpdate(client, id, guildId) {
  if (_updTimers.has(id)) return;
  const t = setTimeout(() => {
    _updTimers.delete(id);
    runWithGuild(guildId, async () => {
      const a = queries.aucGet.get(id);
      if (a) await updateMessage(client, a).catch(() => {});
    });
  }, 3000);
  _updTimers.set(id, t);
}

async function updateMessage(client, a) {
  if (!a.message_id) return;
  const ch = await client.channels.fetch(a.channel_id).catch(() => null);
  if (!ch) return;
  const msg = await ch.messages.fetch(a.message_id).catch(() => null);
  if (!msg) return;
  await msg.edit({ embeds: [buildEmbed(a)], components: [buildButtons(a)] }).catch(() => {});
}

// ── 생성 ──
// opts: { channel, host_id, item_text, desc_text, start_price, min_increment,
//         buyout_price, anti_snipe_sec, image_url, duration_sec }
async function createAuction(client, opts) {
  const endAt = now() + opts.duration_sec;
  const info = queries.aucCreate.run(
    opts.channel.id, opts.host_id, opts.item_text, opts.desc_text || null,
    opts.start_price || 0, opts.min_increment || 1,
    opts.buyout_price || null, opts.anti_snipe_sec || 0,
    opts.image_url || null, endAt,
  );
  const id = info.lastInsertRowid;
  const a = queries.aucGet.get(id);
  const msg = await opts.channel.send({ embeds: [buildEmbed(a)], components: [buildButtons(a)] });
  queries.aucSetMessage.run(msg.id, id);
  return { id, message: msg, end_at: endAt };
}

// ── 버튼 처리 (enterGuild 적용된 흐름에서 호출됨) ──
async function handleButton(interaction) {
  const [action, idStr] = interaction.customId.split('|');
  const id = parseInt(idStr);
  const guildId = interaction.guildId;
  const a = queries.aucGet.get(id);
  if (!a) {
    return interaction.reply({ content: '❌ 존재하지 않는 경매예요.', flags: 64 }).catch(() => {});
  }

  // ── 입찰내역 ──
  if (action === 'auction_info') {
    const bids = queries.aucListBids.all(id, 15);
    if (!bids.length) {
      return interaction.reply({ content: '아직 입찰이 없어요. 🥲', flags: 64 }).catch(() => {});
    }
    const lines = bids.map(b => `• <@${b.discord_id}> — **${P(b.amount)} P** · <t:${b.created_at}:R>`);
    return interaction.reply({
      content: `📜 **경매 #${id} 최근 입찰 (${bids.length})**\n${lines.join('\n')}`,
      flags: 64,
      allowedMentions: { parse: [] },
    }).catch(() => {});
  }

  // ── 입찰 모달 ──
  if (action === 'auction_bid') {
    if (a.status !== 'active') return interaction.reply({ content: '❌ 이미 종료된 경매예요.', flags: 64 }).catch(() => {});
    if (now() >= a.end_at)     return interaction.reply({ content: '❌ 마감 시간이 지났어요. 곧 낙찰됩니다!', flags: 64 }).catch(() => {});
    const minNext = nextMinBid(a);
    const modal = new ModalBuilder()
      .setCustomId(`auction_bidmodal|${id}`)
      .setTitle(`경매 #${id} 입찰`);
    const input = new TextInputBuilder()
      .setCustomId('amount')
      .setLabel(`입찰 금액 (최소 ${P(minNext)} P)`)
      .setStyle(TextInputStyle.Short)
      .setPlaceholder(String(minNext))
      .setRequired(true)
      .setMaxLength(15);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return interaction.showModal(modal).catch(() => {});
  }

  // ── 최소입찰 원클릭 ──
  if (action === 'auction_min') {
    const minNext = nextMinBid(a);
    const r = placeBid(id, interaction.user.id, interaction.user.username, minNext);
    return replyBidResult(interaction, r, guildId, id);
  }

  // ── 즉시낙찰 ──
  if (action === 'auction_buyout') {
    if (!a.buyout_price) return interaction.reply({ content: '❌ 이 경매는 즉시낙찰이 없어요.', flags: 64 }).catch(() => {});
    const r = placeBid(id, interaction.user.id, interaction.user.username, a.buyout_price);
    if (r.ok) {
      // 즉시낙찰 성립 → 바로 종료 처리
      await endAuction(interaction.client, id, 'draw').catch(() => {});
      return interaction.reply({
        content: `⚡ **${P(r.amount)} P** 로 즉시낙찰! 축하합니다 🎉`,
        flags: 64,
      }).catch(() => {});
    }
    return replyBidResult(interaction, r, guildId, id);
  }
}

// ── 모달 제출(입찰 금액) ──
async function handleModal(interaction) {
  const [, idStr] = interaction.customId.split('|');
  const id = parseInt(idStr);
  const raw = (interaction.fields.getTextInputValue('amount') || '').replace(/[,\s]/g, '');
  const amount = parseInt(raw, 10);
  if (!Number.isFinite(amount) || amount <= 0) {
    return interaction.reply({ content: '❌ 숫자 금액을 올바르게 입력해줘. 예: `50000`', flags: 64 }).catch(() => {});
  }
  const r = placeBid(id, interaction.user.id, interaction.user.username, amount);
  // 즉시낙찰가 도달 시 종료 처리
  if (r.ok && r.isBuyout) {
    await endAuction(interaction.client, id, 'draw').catch(() => {});
    return interaction.reply({ content: `⚡ **${P(r.amount)} P** 로 즉시낙찰! 축하합니다 🎉`, flags: 64 }).catch(() => {});
  }
  return replyBidResult(interaction, r, interaction.guildId, id);
}

// ── 입찰 결과 공통 응답 ──
function replyBidResult(interaction, r, guildId, id) {
  if (r.ok) {
    scheduleUpdate(interaction.client, id, guildId);
    let msg = `✅ **${P(r.amount)} P** 입찰 완료!`;
    if (r.prevBidder && r.prevBidder !== interaction.user.id) msg += ` 직전 최고입찰자는 환불됐어요.`;
    if (r.extendedTo) msg += `\n⏳ 마감 직전 입찰이라 종료가 <t:${r.extendedTo}:R> 로 연장됐어요.`;
    return interaction.reply({ content: msg, flags: 64 }).catch(() => {});
  }
  const map = {
    closed: '❌ 이미 종료된 경매예요.',
    ended:  '❌ 마감 시간이 지났어요. 곧 낙찰됩니다!',
    self:   `🙂 이미 당신이 최고입찰자예요 (현재 **${P(r.top)} P**).`,
    low:    `❌ 입찰액이 너무 낮아요. 최소 **${P(r.minNext)} P** 이상 입력해줘.`,
    funds:  `❌ 포인트가 부족해요. 필요 **${P(r.need)} P** / 보유 **${P(r.have)} P**`,
  };
  return interaction.reply({ content: map[r.reason] || '❌ 입찰에 실패했어요.', flags: 64 }).catch(() => {});
}

// ── 종료: 낙찰 또는 취소 (길드 컨텍스트 안에서 호출) ──
// mode: 'draw'(낙찰) | 'cancel'(취소·현 최고입찰자 환불)
async function endAuction(client, id, mode) {
  const a = queries.aucGet.get(id);
  if (!a || a.status !== 'active') return null;

  if (mode === 'cancel') {
    // 현재 최고입찰자 예치금 환불
    if (a.top_bidder_id && a.top_bid > 0) {
      const tx = db.transaction(() => {
        const fund = ensureUser(BOT_FUND_ID, '운영기금');
        db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(a.top_bid, BOT_FUND_ID);
        const fb = queries.getUser.get(BOT_FUND_ID).balance;
        queries.logTransaction.run(fund.id, 'auction_cancel_release', -a.top_bid, fb, `경매 #${id} 취소 예치회수`, null);
        const b = ensureUser(a.top_bidder_id, a.top_bidder_id);
        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(a.top_bid, a.top_bidder_id);
        const bb = queries.getUser.get(a.top_bidder_id).balance;
        queries.logTransaction.run(b.id, 'auction_cancel_refund', a.top_bid, bb, `경매 #${id} 취소 환불`, null);
      });
      tx();
    }
    queries.aucSetStatus.run('cancelled', id);
    const a2 = queries.aucGet.get(id);
    await updateMessage(client, a2).catch(() => {});
    const ch = await client.channels.fetch(a.channel_id).catch(() => null);
    if (ch) {
      await ch.send({
        content: `🚫 **${a.item_text}** 경매가 취소되었습니다.` +
          (a.top_bidder_id ? ` 현재 최고입찰자 <@${a.top_bidder_id}> 님께 **${P(a.top_bid)} P** 환불했어요.` : ''),
        reply: a.message_id ? { messageReference: a.message_id, failIfNotExists: false } : undefined,
        allowedMentions: { users: a.top_bidder_id ? [a.top_bidder_id] : [] },
      }).catch(() => {});
    }
    return { cancelled: true, refunded: a.top_bidder_id ? a.top_bid : 0 };
  }

  // 낙찰 — 최종 예치금(top_bid)은 운영기금에 잔류(싱크). 추가 이동 없음.
  queries.aucSetStatus.run('ended', id);
  const a2 = queries.aucGet.get(id);
  await updateMessage(client, a2).catch(() => {});

  const ch = await client.channels.fetch(a.channel_id).catch(() => null);
  if (ch) {
    const content = a.top_bidder_id
      ? `🔨 **${a.item_text}** 낙찰!\n🎉 <@${a.top_bidder_id}> 님 **${P(a.top_bid)} P** 낙찰 축하합니다!\n🎁 상품 수령은 주최 <@${a.host_id}> 에게 문의하세요.`
      : `🔨 **${a.item_text}** 경매 종료 — 입찰자가 없어 유찰되었습니다. 😢`;
    await ch.send({
      content,
      reply: a.message_id ? { messageReference: a.message_id, failIfNotExists: false } : undefined,
      allowedMentions: { users: a.top_bidder_id ? [a.top_bidder_id] : [] },
    }).catch(() => {});
  }
  return { winner: a.top_bidder_id, amount: a.top_bid };
}

// ── 스케줄러 (30초 주기, 마감분 자동 낙찰, 전 길드 순회) ──
function startScheduler(client) {
  const tickGuild = async (guildId) => {
    try {
      const due = queries.aucGetDue.all(now());
      for (const a of due) {
        const r = await endAuction(client, a.id, 'draw');
        if (r) console.log(`[Auction] ${guildId} #${a.id} "${a.item_text}" 자동 낙찰 — ${r.winner ? `${r.winner} / ${r.amount}P` : '유찰'}`);
      }
    } catch (e) {
      console.error(`[Auction] ${guildId} 스케줄러 오류:`, e.message);
    }
  };
  const tickAll = async () => {
    for (const gid of listGuildDbIds()) {
      await runWithGuild(gid, () => tickGuild(gid));
    }
  };
  setInterval(tickAll, 30000);
  tickAll();
  console.log('[Auction] 경매 스케줄러 시작 (길드별 순회)');
}

module.exports = {
  startScheduler, handleButton, handleModal, createAuction, endAuction, placeBid,
  buildEmbed, buildButtons, nextMinBid,
  parseDuration, fmtDuration, // 커맨드/admin-api에서 기간 파싱에 사용 (giveaway 규격 재노출)
};
