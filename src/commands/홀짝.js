'use strict';

const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
} = require('discord.js');
const { db, queries } = require('../database');
const { chargeGameTax, bankSettle } = require('../bank');
const fairness = require('../fairness');

// 승리 배당 1.95x (스텝마다 복리 누적) — 세전 RTP 97.5%, 순익 5% 세금
const PAYOUT_X   = 1.95;
const MAX_PAYOUT = 5000000; // 판돈 상한 (도달 시 자동 캐시아웃)
const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

function roll(rng) { return 1 + Math.floor((rng || Math.random)() * 6); }

// 선택 버튼 행 — pot=현재 판돈(위험액), step=단계, orig=최초 베팅, withCash=캐시아웃 버튼 표시
function choiceRow(uid, pot, step, orig, withCash) {
  const comps = [
    new ButtonBuilder().setCustomId(`oe_h|${uid}|${pot}|${step}|${orig}`).setLabel('🔴 홀').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`oe_e|${uid}|${pot}|${step}|${orig}`).setLabel('🔵 짝').setStyle(ButtonStyle.Primary),
  ];
  if (withCash) comps.push(new ButtonBuilder().setCustomId(`oe_cash|${uid}|${pot}|${step}|${orig}`).setLabel(`💰 캐시아웃 ${pot.toLocaleString()}P`).setStyle(ButtonStyle.Success));
  comps.push(new ButtonBuilder().setCustomId('fair_what').setLabel('🔒 이건 뭔가요?').setStyle(ButtonStyle.Secondary));
  return new ActionRowBuilder().addComponents(comps);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('홀짝')
    .setDescription('주사위 홀/짝 사다리! 맞히면 판돈 ×1.95 누적, 캐시아웃으로 챙기고 지면 다 잃어요')
    .addIntegerOption(o =>
      o.setName('금액').setDescription('베팅 금액 (P)').setRequired(true).setMinValue(10)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const userId = interaction.user.id;
    if (require('../freeze').isFrozen(userId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.' });
    const bet = interaction.options.getInteger('금액');

    const user = queries.getUser.get(userId);
    if (!user) return interaction.editReply({ content: '❌ 계정이 없습니다. `/register`로 가입하세요.' });
    if (user.balance < bet) return interaction.editReply({ content: `❌ 잔액 부족. 필요: ${bet.toLocaleString()}P | 현재: ${user.balance.toLocaleString()}P` });

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🎲 홀짝 사다리')
      .setDescription(`주사위 두 개 합의 **홀/짝**을 맞히면 판돈이 **×${PAYOUT_X}**로 불어나요!\n계속 도전하거나 **💰 캐시아웃**으로 챙기세요. 틀리면 판돈은 사라져요.\n\n버튼을 눌러 시작!`)
      .addFields(
        { name: '베팅', value: `${bet.toLocaleString()}P`, inline: true },
        { name: '잔액', value: `${user.balance.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: `스텝당 ×${PAYOUT_X} 복리 · 순익 5% 세금` })
      .setTimestamp();

    // 스텝1: pot=bet(아직 미차감), 캐시아웃 없음
    await interaction.editReply({ embeds: [embed], components: [choiceRow(userId, bet, 1, bet, false)] });
  },

  // index.js 라우팅: oe_h / oe_e / oe_cash |uid|pot|step|orig
  async handleButton(interaction, customId) {
    const [tag, ownerId, potStr, stepStr, origStr] = customId.split('|');
    if (interaction.user.id !== ownerId) {
      return interaction.reply({ content: '❌ 본인 게임 버튼만 누를 수 있습니다. `/홀짝`으로 직접 시작하세요!', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferUpdate(); } catch { return; }

    const userId = ownerId;
    const pot  = parseInt(potStr, 10);
    const step = parseInt(stepStr, 10);
    const orig = parseInt(origStr, 10);
    if (![pot, step, orig].every(Number.isFinite) || pot <= 0 || orig <= 0) return;

    if (require('../freeze').isFrozen(userId)) {
      return interaction.followUp({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 }).catch(() => {});
    }

    // ── 💰 캐시아웃: 판돈을 잔액에 지급하고 종료 ──
    if (tag === 'oe_cash') {
      const winPot = require('../bank').applyPayoutBonus(db, userId, pot, orig); // 칭호 게임 배당 보너스
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(winPot, userId);
      const u = queries.getUser.get(userId);
      queries.logTransaction.run(u.id, 'oddeven_win', winPot, u.balance, `홀짝 캐시아웃 (x${(winPot / orig).toFixed(2)})`, null);
      if (winPot > orig) chargeGameTax(db, queries, userId, winPot - orig);
      bankSettle(db, queries, winPot - orig, '홀짝 승리 정산');
      queries.logGameStat.run(userId, 'oddeven', 'win', orig, winPot);
      const gLabel = require('../bank').titleGameLabel(db, userId);
      const embed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle('💰 캐시아웃!')
        .setDescription(`**${winPot.toLocaleString()}P** 획득! (베팅 ${orig.toLocaleString()}P → **x${(winPot / orig).toFixed(2)}**)`)
        .addFields(
          { name: '순익', value: `+${(winPot - orig).toLocaleString()}P`, inline: true },
          { name: '잔액', value: `${u.balance.toLocaleString()}P`, inline: true },
        )
        .setFooter({ text: (gLabel ? gLabel + '\n' : '') + '깔끔하게 챙겼어요! `/홀짝`으로 또 도전' })
        .setTimestamp();
      return interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
    }

    const pick   = tag === 'oe_h' ? 'odd' : 'even';
    const pickKo = pick === 'odd' ? '🔴 홀' : '🔵 짝';

    // ── 스텝1: 최초 베팅 차감 (판돈이 처음으로 잔액에서 나감) ──
    if (step === 1) {
      const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(orig, userId, orig);
      if (r.changes === 0) {
        const u = queries.getUser.get(userId);
        return interaction.followUp({ content: `❌ 잔액 부족. 필요: ${orig.toLocaleString()}P | 현재: ${(u ? u.balance : 0).toLocaleString()}P`, flags: 64 }).catch(() => {});
      }
      const u = queries.getUser.get(userId);
      queries.logTransaction.run(u.id, 'oddeven_bet', -orig, u.balance, '홀짝 베팅', null);
    }

    // ── 주사위 굴림 ──
    const fair  = fairness.draw(userId);
    const d1 = roll(fair.rng), d2 = roll(fair.rng);
    const sum = d1 + d2;
    const isOdd = sum % 2 === 1;
    const win = (pick === 'odd') === isOdd;

    if (!win) {
      // 패배: 베팅 전액 운영기금 회수 (완전 총량중립)
      bankSettle(db, queries, -orig, '홀짝 패배 정산');
      queries.logGameStat.run(userId, 'oddeven', 'lose', orig, 0);
      const u = queries.getUser.get(userId);
      const embed = new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle('🎲 홀짝 — 💥 실패')
        .setDescription(`# ${DICE[d1]} ${DICE[d2]}\n**합 ${sum} → ${isOdd ? '🔴 홀' : '🔵 짝'}**\n\n아쉽게 판돈 **${pot.toLocaleString()}P** 가 사라졌어요...`)
        .addFields(
          { name: '선택', value: pickKo, inline: true },
          { name: '도달 스텝', value: `${step}단계`, inline: true },
          { name: '잔액', value: `${u.balance.toLocaleString()}P`, inline: true },
        )
        .setFooter({ text: `배당 x${PAYOUT_X} · /홀짝 으로 재도전\n${fairness.footer(fair)}` })
        .setTimestamp();
      return interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
    }

    // 승리: 판돈 ×1.95 누적 (아직 미지급 — 위험 상태)
    let newPot = Math.floor(pot * PAYOUT_X);
    const u = queries.getUser.get(userId);

    // 상한 도달 → 자동 캐시아웃
    if (newPot >= MAX_PAYOUT) {
      newPot = MAX_PAYOUT;
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(newPot, userId);
      const u2 = queries.getUser.get(userId);
      queries.logTransaction.run(u2.id, 'oddeven_win', newPot, u2.balance, `홀짝 상한 자동캐시아웃`, null);
      if (newPot > orig) chargeGameTax(db, queries, userId, newPot - orig);
      bankSettle(db, queries, newPot - orig, '홀짝 상한 승리 정산');
      queries.logGameStat.run(userId, 'oddeven', 'win', orig, newPot);
      const embed = new EmbedBuilder()
        .setColor(0xfacc15)
        .setTitle('🎲 홀짝 — 🏆 상한 도달!')
        .setDescription(`# ${DICE[d1]} ${DICE[d2]}\n**합 ${sum} → ${isOdd ? '🔴 홀' : '🔵 짝'}**\n\n최대 판돈 **${newPot.toLocaleString()}P** 도달 → 자동 캐시아웃! 💰`)
        .addFields(
          { name: '베팅', value: `${orig.toLocaleString()}P`, inline: true },
          { name: '획득', value: `${newPot.toLocaleString()}P`, inline: true },
          { name: '잔액', value: `${u2.balance.toLocaleString()}P`, inline: true },
        )
        .setFooter({ text: fairness.footer(fair) })
        .setTimestamp();
      return interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
    }

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle(`🎲 홀짝 — ✅ 성공! (${step}단계)`)
      .setDescription(`# ${DICE[d1]} ${DICE[d2]}\n**합 ${sum} → ${isOdd ? '🔴 홀' : '🔵 짝'}**\n\n판돈이 **${pot.toLocaleString()}P → ${newPot.toLocaleString()}P** (x${(newPot / orig).toFixed(2)})!\n계속 도전할까요, 아니면 **💰 캐시아웃** 하실래요?`)
      .addFields(
        { name: '선택', value: pickKo, inline: true },
        { name: '현재 판돈', value: `${newPot.toLocaleString()}P`, inline: true },
        { name: '잔액', value: `${u.balance.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: `다음 성공 시 ${Math.floor(newPot * PAYOUT_X).toLocaleString()}P · 실패 시 판돈 소멸\n${fairness.footer(fair)}` })
      .setTimestamp();

    // 다음 스텝 버튼 + 캐시아웃
    await interaction.editReply({ embeds: [embed], components: [choiceRow(userId, newPot, step + 1, orig, true)] }).catch(() => {});
  },

  PAYOUT_X,
};
