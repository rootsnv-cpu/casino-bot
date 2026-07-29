'use strict';

const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, AttachmentBuilder,
} = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds } = require('../database');
const { chargeGameTax, bankSettle } = require('../bank');
const { drawHighlowCanvas } = require('../highlow-canvas');
const fairness = require('../fairness');

// 스텝당 세전 RTP 96% (하우스엣지 4%) — 배당 = 0.96 ÷ 승리확률, 타이(동일 숫자)는 패배
const STEP_RTP  = 0.96;
const MAX_MULT   = 30000;       // 총배당 캡 (도달 시 자동 캐시아웃)
const MAX_PAYOUT = 5000000;   // 최대 지급액 500만P (도달 시 자동 캐시아웃, 스텝 수 제한 없음)
const IDLE_SEC  = 60;  // 무응답 자동 캐시아웃 (steps=0이면 환불)

const RANK_STR = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const SUITS = ['S', 'H', 'D', 'C'];

function drawNext(rng) {
  const r = rng || Math.random;
  const rank = 2 + Math.floor(r() * 13); // 2~14 (A 높음), 복원 추출
  return { rank, code: (RANK_STR[rank] || String(rank)) + SUITS[Math.floor(r() * 4)] };
}
// 다음 카드 뽑기 = 1 nonce 소비 (선택 전에 시드가 정해짐 → commit-reveal)
function drawFair(uid) { return drawNext(fairness.draw(uid).rng); }
// 다음 카드 시드 예고 (유저가 hi/lo 선택하기 전 커밋)
function nextFairLine(uid) {
  const f = fairness.info(uid);
  return `🔒 Provably Fair · 다음 카드 서버해시 ${f.serverSeedHash.slice(0, 16)}… · 클라 ${f.clientSeed} · #${f.nonce}`;
}
// 에볼루션 First Person HiLo 룰: 기본 '같거나 높음'/'같거나 낮음' (같은 숫자 = 플레이어 승)
// 예외 — 2: '초과'와 '같음', A: '미만'과 '같음' ('같음'은 hl_tie 버튼이 그 자리를 대체)
function pHigh(rank) { return rank === 14 ? 0 : rank === 2 ? 12 / 13 : (15 - rank) / 13; }
function pLow(rank)  { return rank === 2 ? 0 : rank === 14 ? 12 / 13 : (rank - 1) / 13; }
function stepMult(p) { return p > 0 ? Math.round((STEP_RTP / p) * 100) / 100 : 0; }
function payoutOf(st) { return Math.min(Math.floor(st.bet * st.mult), MAX_PAYOUT); }

function buttonsFor(userId, st) {
  const mh = stepMult(pHigh(st.rank));
  const ml = stepMult(pLow(st.rank));
  const mt = stepMult(1 / 13); // 같음 x12.48 — 2/A에서 막힌 방향 대신 등장
  const tieBtn = () => new ButtonBuilder().setCustomId(`hl_tie|${userId}`)
    .setLabel(`🎯 같음 x${mt.toFixed(2)}`).setStyle(ButtonStyle.Primary);
  const highLabel = st.rank === 2 ? `⬆️ 하이(초과) x${mh.toFixed(2)}` : `⬆️ 같거나 하이 x${mh.toFixed(2)}`;
  const lowLabel  = st.rank === 14 ? `⬇️ 로우(미만) x${ml.toFixed(2)}` : `⬇️ 같거나 로우 x${ml.toFixed(2)}`;
  return new ActionRowBuilder().addComponents(
    mh > 0
      ? new ButtonBuilder().setCustomId(`hl_high|${userId}`)
          .setLabel(highLabel).setStyle(ButtonStyle.Success)
      : tieBtn(),
    ml > 0
      ? new ButtonBuilder().setCustomId(`hl_low|${userId}`)
          .setLabel(lowLabel).setStyle(ButtonStyle.Danger)
      : tieBtn(),
    new ButtonBuilder().setCustomId(`hl_cash|${userId}`)
      .setLabel(`💰 캐시아웃 ${payoutOf(st).toLocaleString()}P`)
      .setStyle(ButtonStyle.Secondary).setDisabled(st.steps < 1),
    new ButtonBuilder().setCustomId('fair_what').setLabel('🔒 이건 뭔가요?').setStyle(ButtonStyle.Secondary),
  );
}

function renderFiles(st, opts) {
  const buf = drawHighlowCanvas({ pink: (st && st.discord_id)==='1412364934347624491', bgId: (st && st.discord_id) || null,
    history: JSON.parse(st.history || '[]'),
    current: st.card,
    mult: st.mult,
    bet: st.bet,
    payout: payoutOf(st),
    steps: st.steps,
    bust: !!(opts && opts.bust),
  });
  return [new AttachmentBuilder(buf, { name: 'highlow.png' })];
}

function playEmbed(st, balance) {
  return new EmbedBuilder()
    .setColor(0x3b82f6)
    .setTitle('🃏 하이로우')
    .setDescription(`다음 카드가 **같거나 높을지 / 같거나 낮을지** 맞히세요! (같은 숫자도 승리 🎉)\n맞히면 배당 누적, 틀리면 전액 손실.\n**2·A**에서는 초과/미만 + **🎯 같음**(x12.48) 중 선택!\n언제든 💰 캐시아웃으로 챙길 수 있어요. (${IDLE_SEC}초 방치 시 자동 캐시아웃)`)
    .addFields(
      { name: '베팅', value: `${st.bet.toLocaleString()}P`, inline: true },
      { name: '누적 배당', value: `x${st.mult.toFixed(2)}`, inline: true },
      { name: '캐시아웃 시', value: `${payoutOf(st).toLocaleString()}P`, inline: true },
      { name: '스텝', value: `${st.steps}`, inline: true },
      { name: '잔액', value: `${balance.toLocaleString()}P`, inline: true },
    )
    .setImage('attachment://highlow.png')
    .setFooter({ text: `스텝당 배당 = 0.96 ÷ 확률 · 최대 x${MAX_MULT.toLocaleString()} / 지급 상한 ${MAX_PAYOUT.toLocaleString()}P · 순익 5% 세금\n${nextFairLine(st.discord_id)}` })
    .setTimestamp();
}

// 승리 정산 (캐시아웃/캡 도달/자동). st.mult 기준 지급 + 세금 + 로그 + 상태 삭제
function settleWin(st, descSuffix) {
  let payout = payoutOf(st);
  payout = require('../bank').applyPayoutBonus(db, st.discord_id, payout, st.bet); // 칭호 게임 배당 보너스
  db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payout, st.discord_id);
  const user = queries.getUser.get(st.discord_id);
  if (user) queries.logTransaction.run(user.id, 'highlow_win', payout, user.balance, `하이로우 캐시아웃 x${st.mult.toFixed(2)}${descSuffix || ''}`, null);
  chargeGameTax(db, queries, st.discord_id, payout - st.bet);
  bankSettle(db, queries, payout - st.bet, '하이로우 승리 정산');
  queries.logGameStat.run(st.discord_id, 'highlow', 'win', st.bet, payout);
  queries.deleteHighlow.run(st.discord_id);
  return payout;
}

// steps=0 게임 환불 (게임 성립 전) — 턴오버 미집계
function settleRefund(st, descSuffix) {
  db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(st.bet, st.discord_id);
  const user = queries.getUser.get(st.discord_id);
  if (user) queries.logTransaction.run(user.id, 'highlow_refund', st.bet, user.balance, `하이로우 환불${descSuffix || ''}`, null);
  queries.deleteHighlow.run(st.discord_id);
  return st.bet;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('하이로우')
    .setDescription('다음 카드가 같거나 높을지/낮을지! 같은 숫자도 승리, 캐시아웃 타이밍이 생명')
    .addIntegerOption(o =>
      o.setName('금액').setDescription('베팅 금액 (P)').setRequired(true).setMinValue(10).setMaxValue(10000)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const userId = interaction.user.id;
    if (require('../freeze').isFrozen(userId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.' });
    const bet = interaction.options.getInteger('금액');

    let user = queries.getUser.get(userId);
    if (!user) return interaction.editReply({ content: '❌ 계정이 없습니다. `/register`로 가입하세요.' });

    // 잔존 게임 자동 정산 (재시작/방치 대비 안전망 — 스위퍼가 놓친 경우)
    let rescueNote = '';
    const prev = queries.getHighlow.get(userId);
    if (prev) {
      const got = prev.steps >= 1 ? settleWin(prev, ' (자동 정산)') : settleRefund(prev, ' (자동 정산)');
      rescueNote = `\n♻️ 이전 게임 자동 정산: **+${got.toLocaleString()}P**`;
      user = queries.getUser.get(userId);
    }

    if (user.balance < bet) return interaction.editReply({ content: `❌ 잔액 부족. 필요: ${bet.toLocaleString()}P | 현재: ${user.balance.toLocaleString()}P${rescueNote}` });

    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(bet, userId, bet);
    user = queries.getUser.get(userId);
    queries.logTransaction.run(user.id, 'highlow_bet', -bet, user.balance, '하이로우 베팅', null);

    const first = drawFair(userId);
    queries.setHighlow.run(userId, bet, first.code, first.rank, 1, 0, '[]', interaction.channelId, null);
    const st = queries.getHighlow.get(userId);

    const embed = playEmbed(st, user.balance);
    if (rescueNote) embed.setDescription(embed.data.description + rescueNote);
    await interaction.editReply({ embeds: [embed], components: [buttonsFor(userId, st)], files: renderFiles(st) });

    const msg = await interaction.fetchReply().catch(() => null);
    if (msg) queries.touchHighlowMsg.run(interaction.channelId, msg.id, userId);
  },

  // index.js 버튼 라우팅: hl_high|<uid> / hl_low|<uid> / hl_cash|<uid>
  async handleButton(interaction, customId) {
    const [tag, ownerId] = customId.split('|');
    if (interaction.user.id !== ownerId) {
      return interaction.reply({ content: '❌ 본인 게임만 조작할 수 있습니다. `/하이로우`로 직접 시작하세요!', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferUpdate(); } catch { return; }

    const st = queries.getHighlow.get(ownerId);
    if (!st) {
      await interaction.editReply({ components: [] }).catch(() => {});
      return interaction.followUp({ content: '⏰ 진행 중인 게임이 없습니다 (정산/만료됨). `/하이로우`로 새로 시작!', flags: 64 }).catch(() => {});
    }

    // 💰 캐시아웃
    if (tag === 'hl_cash') {
      if (st.steps < 1) return interaction.followUp({ content: '⚠️ 최소 한 번은 맞혀야 캐시아웃할 수 있습니다.', flags: 64 }).catch(() => {});
      const payout = settleWin(st, '');
      const user = queries.getUser.get(ownerId);
      const gLabel = require('../bank').titleGameLabel(db, ownerId);
      const embed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle('🃏 하이로우 — 💰 캐시아웃!')
        .setDescription(`**x${st.mult.toFixed(2)}** 배당으로 탈출 성공!`)
        .addFields(
          { name: '베팅', value: `${st.bet.toLocaleString()}P`, inline: true },
          { name: '상금', value: `${payout.toLocaleString()}P`, inline: true },
          { name: '순익', value: `+${(payout - st.bet).toLocaleString()}P`, inline: true },
          { name: '스텝', value: `${st.steps}단계`, inline: true },
          { name: '잔액', value: `${(user ? user.balance : 0).toLocaleString()}P`, inline: true },
        )
        .setImage('attachment://highlow.png')
        .setFooter({ text: (gLabel ? gLabel + '\n' : '') + '순익 5% 세금 적용 · /하이로우 로 새 게임' })
        .setTimestamp();
      return interaction.editReply({ embeds: [embed], components: [], files: renderFiles(st) }).catch(() => {});
    }

    // ⬆️⬇️🎯 하이/로우/타이 선택
    const goHigh = tag === 'hl_high';
    const goTie  = tag === 'hl_tie';
    // 타이는 한쪽이 막힌 극단 카드(2/A)에서만 선택 가능
    if (goTie && st.rank !== 2 && st.rank !== 14) {
      return interaction.followUp({ content: '⚠️ 타이는 2 또는 A에서만 선택할 수 있습니다.', flags: 64 }).catch(() => {});
    }
    const p = goTie ? (1 / 13) : goHigh ? pHigh(st.rank) : pLow(st.rank);
    if (p <= 0) return interaction.followUp({ content: '⚠️ 불가능한 선택입니다.', flags: 64 }).catch(() => {});

    const sm = stepMult(p);
    const next = drawFair(ownerId);
    // 에볼루션 룰: 기본 '같거나' 포함, 2의 하이는 초과·A의 로우는 미만만 인정
    const win = goTie ? next.rank === st.rank
      : goHigh ? (st.rank === 2 ? next.rank > st.rank : next.rank >= st.rank)
      : (st.rank === 14 ? next.rank < st.rank : next.rank <= st.rank);

    const history = JSON.parse(st.history || '[]');
    history.push({ c: st.card, p: goTie ? 'T' : goHigh ? 'H' : 'L', m: sm, r: win ? 'w' : 'l' });
    const histJson = JSON.stringify(history);

    // ❌ 실패 (타이 포함)
    if (!win) {
      queries.deleteHighlow.run(ownerId);
      bankSettle(db, queries, -st.bet, '하이로우 패배 정산');
      queries.logGameStat.run(ownerId, 'highlow', 'lose', st.bet, 0);
      const bustSt = { ...st, card: next.code, rank: next.rank, history: histJson };
      const user = queries.getUser.get(ownerId);
      const tie = next.rank === st.rank;
      const embed = new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle('🃏 하이로우 — 💥 BUST!')
        .setDescription(goTie
          ? `🎯 같음 도전 → **다른 숫자**가 나왔습니다!`
          : tie ? '**같은 숫자!** 2/A에서는 초과·미만만 인정됩니다...' : `${goHigh ? '⬆️ 하이' : '⬇️ 로우'} 선택 → 틀렸습니다!`)
        .addFields(
          { name: '손실', value: `-${st.bet.toLocaleString()}P`, inline: true },
          { name: '날린 배당', value: `x${st.mult.toFixed(2)} (${payoutOf(st).toLocaleString()}P)`, inline: true },
          { name: '잔액', value: `${(user ? user.balance : 0).toLocaleString()}P`, inline: true },
        )
        .setImage('attachment://highlow.png')
        .setFooter({ text: '/하이로우 로 재도전!' })
        .setTimestamp();
      return interaction.editReply({ embeds: [embed], components: [], files: renderFiles(bustSt, { bust: true }) }).catch(() => {});
    }

    // ✅ 성공 — 배당 누적
    const newMult = Math.round(st.mult * sm * 100) / 100;
    const steps = st.steps + 1;

    // 한도 도달 → 자동 캐시아웃 (배당 x3만 또는 지급액 5억, 스텝 수 제한 없음)
    const cappedMult = Math.min(newMult, MAX_MULT);
    if (newMult >= MAX_MULT || Math.floor(st.bet * cappedMult) >= MAX_PAYOUT) {
      const capped = { ...st, mult: cappedMult, steps, card: next.code, rank: next.rank, history: histJson };
      // settleWin은 DB의 mult를 안 읽고 전달 객체 기준으로 정산하므로 캡 반영됨 (payoutOf가 지급 상한도 클램프)
      const payout = settleWin(capped, ' (한도 도달)');
      const user = queries.getUser.get(ownerId);
      const embed = new EmbedBuilder()
        .setColor(0xfbbf24)
        .setTitle(`🃏 하이로우 — 🏆 ${newMult >= MAX_MULT ? `최대 배당 x${MAX_MULT.toLocaleString()} 달성!` : `지급 상한 ${MAX_PAYOUT.toLocaleString()}P 도달!`}`)
        .setDescription('한계 도달! 자동 캐시아웃 됐습니다. 미쳤다...')
        .addFields(
          { name: '베팅', value: `${capped.bet.toLocaleString()}P`, inline: true },
          { name: '최종 배당', value: `x${capped.mult.toFixed(2)}`, inline: true },
          { name: '상금', value: `${payout.toLocaleString()}P`, inline: true },
          { name: '잔액', value: `${(user ? user.balance : 0).toLocaleString()}P`, inline: true },
        )
        .setImage('attachment://highlow.png')
        .setFooter({ text: '순익 5% 세금 적용 · /하이로우 로 새 게임' })
        .setTimestamp();
      return interaction.editReply({ embeds: [embed], components: [], files: renderFiles(capped) }).catch(() => {});
    }

    queries.updateHighlow.run(next.code, next.rank, newMult, steps, histJson, ownerId);
    const newSt = queries.getHighlow.get(ownerId);
    const user = queries.getUser.get(ownerId);
    await interaction.editReply({
      embeds: [playEmbed(newSt, user ? user.balance : 0)],
      components: [buttonsFor(ownerId, newSt)],
      files: renderFiles(newSt),
    }).catch(() => {});
  },

  // 방치 게임 스위퍼 — 30초 주기, IDLE_SEC 초과 시 자동 정산 (전 길드 순회)
  startSweeper(client) {
    setInterval(async () => {
      for (const gid of listGuildDbIds()) {
        await runWithGuild(gid, async () => {
          try {
            const stale = queries.getStaleHighlow.all(Math.floor(Date.now() / 1000) - IDLE_SEC);
            for (const st of stale) {
              const won = st.steps >= 1;
              const got = won ? settleWin(st, ' (방치 자동)') : settleRefund(st, ' (방치 자동)');
              console.log(`[HighLow] 방치 자동 정산: ${st.discord_id} +${got.toLocaleString()}P (${won ? `x${st.mult}` : '환불'}, ${gid})`);
              if (st.channel_id && st.message_id) {
                const ch = await client.channels.fetch(st.channel_id).catch(() => null);
                const m = ch ? await ch.messages.fetch(st.message_id).catch(() => null) : null;
                if (m) {
                  const embed = new EmbedBuilder()
                    .setColor(0x94a3b8)
                    .setTitle('🃏 하이로우 — ⏰ 자동 정산')
                    .setDescription(`${IDLE_SEC}초 무응답으로 자동 ${won ? '캐시아웃' : '환불'} 처리됐습니다.`)
                    .addFields({ name: won ? '상금' : '환불', value: won ? `+${got.toLocaleString()}P (x${st.mult.toFixed(2)})` : `+${got.toLocaleString()}P`, inline: true })
                    .setTimestamp();
                  await m.edit({ embeds: [embed], components: [], files: [] }).catch(() => {});
                }
              }
            }
          } catch (e) { console.error('[HighLow] 스위퍼 오류:', e.message); }
        });
      }
    }, 30000);
    console.log('[HighLow] 방치 게임 스위퍼 시작 (30초 주기, 무응답 ' + IDLE_SEC + '초)');
  },

  stepMult, pHigh, pLow, STEP_RTP, MAX_MULT, MAX_PAYOUT,
};
