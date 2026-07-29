'use strict';

const {
  SlashCommandBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const { db, queries } = require('../database');
const { bankSettle } = require('../bank');
const {
  makeDeck, handValue, isBlackjack, isBust, dealerPlay, resolveGame,
} = require('../blackjack');
const { drawBlackjackCanvas } = require('../blackjack-canvas');
const fairness = require('../fairness');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('\uBE14\uB799\uC7AD')
    .setDescription('\uB518\uB7EC\uC640 1:1 \uBE14\uB799\uC7AD \uAC8C\uC784')
    .addIntegerOption(o => o
      .setName('\uAE08\uC561')
      .setDescription('\uBCA0\uD305 \uAE08\uC561 (P)')
      .setRequired(true)
      .setMinValue(10)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });
    const bet       = interaction.options.getInteger('\uAE08\uC561');

    const user = queries.getUser.get(discordId);
    if (!user) return interaction.editReply('\u274C \uACC4\uC815\uC774 \uC5C6\uC2B5\uB2C8\uB2E4. `/register`\uB85C \uBA3C\uC800 \uAC00\uC785\uD558\uC138\uC694.');

    const existing = queries.getBJGame.get(discordId);
    if (existing) return interaction.editReply('\u274C \uC774\uBBF8 \uC9C4\uD589 \uC911\uC778 \uBE14\uB799\uC7AD \uAC8C\uC784\uC774 \uC788\uC2B5\uB2C8\uB2E4. \uBA3C\uC800 \uB05D\uB0B4\uAC70\uB098 `/\uBE14\uB799\uC7AD\uC885\uB8CC`\uB97C \uC0AC\uC6A9\uD558\uC138\uC694.');

    if (user.balance < bet) return interaction.editReply('\u274C \uC794\uC561 \uBD80\uC871. \uD604\uC7AC \uC794\uC561: ' + user.balance.toLocaleString() + 'P');

    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(bet, discordId, bet);

    // 이 게임의 덱 셔플 = 1 nonce (이후 히트/딜러는 셔플된 덱에서 순서대로 → 게임 전체 재현 가능)
    const fair       = fairness.draw(discordId);
    const fairLine   = fairness.footer(fair);
    const deck       = makeDeck(fair.rng);
    const playerHand = [deck.pop(), deck.pop()];
    const dealerHand = [deck.pop(), deck.pop()];

    // 블랙잭 즉시 체크
    if (isBlackjack(playerHand)) {
      const { result, payout, text } = resolveGame(playerHand, dealerHand, bet);
      const payBj = require('../bank').applyPayoutBonus(db, discordId, payout, bet); // 칭호 게임 배당 보너스
      if (payBj > 0) {
        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payBj, discordId);
      }
      const u = queries.getUser.get(discordId);
      const netChange = payBj > 0 ? payBj - bet : -bet;
      bankSettle(db, queries, netChange, '블랙잭 정산'); // push는 net=0 no-op
      queries.logTransaction.run(user.id, 'blackjack_' + result, netChange, u.balance, text, null);
      queries.logGameStat.run(discordId, 'blackjack', result, bet, payBj);

      const finalUser = queries.getUser.get(discordId);
      const buf = drawBlackjackCanvas({ pink: discordId==='1412364934347624491', bgId: discordId,
        phase: 'result',
        playerHand,
        dealerHand,
        playerScore: handValue(playerHand),
        dealerScore: handValue(dealerHand),
        bet,
        balance: finalUser.balance,
        result,
        resultText: text,
      });
      const gLabel = payBj > bet ? require('../bank').titleGameLabel(db, discordId) : '';
      return interaction.editReply({ content: gLabel ? fairLine + '\n' + gLabel : fairLine, files: [new AttachmentBuilder(buf, { name: 'blackjack.png' })], embeds: [] });
    }

    // 게임 저장
    const info = db.prepare(
      'INSERT INTO blackjack_games (discord_id, channel_id, bet, player_hand, dealer_hand, deck, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(discordId, interaction.channelId, bet, JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing');

    const gameId  = info.lastInsertRowid;
    const balance = user.balance - bet;

    const buf  = drawBlackjackCanvas({ pink: discordId==='1412364934347624491', bgId: discordId,
      phase: 'playing',
      playerHand,
      dealerHand,
      playerScore: handValue(playerHand),
      dealerScore: handValue(dealerHand),
      bet,
      balance,
    });

    // 초기 버튼: 잔액이 있으면 스플릿 가능 여부 체크
    const canDouble = balance >= bet;
    const canSplit  = canSplitHand(playerHand) && balance >= bet;
    const rows = buildBJButtons(gameId, canDouble, canSplit);

    const msg  = await interaction.editReply({ content: fairLine, files: [new AttachmentBuilder(buf, { name: 'blackjack.png' })], embeds: [], components: rows });
    db.prepare('UPDATE blackjack_games SET message_id = ? WHERE id = ?').run(msg.id, gameId);
  },
};

// 두 장이 같은 숫자(J/Q/K는 동일 취급)인지 체크
function canSplitHand(hand) {
  if (hand.length !== 2) return false;
  const r1 = hand[0].slice(0, -1);
  const r2 = hand[1].slice(0, -1);
  const tenFamily = ['10', 'J', 'Q', 'K'];
  if (tenFamily.includes(r1) && tenFamily.includes(r2)) return true;
  return r1 === r2;
}

// 일반 게임 버튼 (히트/스탠드/더블/스플릿)
function buildBJButtons(gameId, canDouble, canSplit) {
  const btns = [
    new ButtonBuilder().setCustomId('bj_hit|' + gameId).setLabel('Hit +1').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('bj_stand|' + gameId).setLabel('Stand \uBA48\uCDA4').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('bj_double|' + gameId).setLabel('Double 2\uBC30').setStyle(ButtonStyle.Danger).setDisabled(!canDouble),
    new ButtonBuilder().setCustomId('bj_split|' + gameId).setLabel('Split \uC2A4\uD50C\uB9BF').setStyle(ButtonStyle.Success).setDisabled(!canSplit),
    new ButtonBuilder().setCustomId('fair_what').setLabel('\uD83D\uDD12 \uC774\uAC74 \uBB54\uAC00\uC694?').setStyle(ButtonStyle.Secondary),
  ];
  return [new ActionRowBuilder().addComponents(...btns)];
}

// 스플릿 진행 중 버튼 (히트/스탠드만)
function buildSplitButtons(gameId) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('bj_hit|' + gameId).setLabel('Hit +1').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('bj_stand|' + gameId).setLabel('Stand \uBA48\uCDA4').setStyle(ButtonStyle.Secondary),
  )];
}

module.exports.canSplitHand    = canSplitHand;
module.exports.buildBJButtons  = buildBJButtons;
module.exports.buildSplitButtons = buildSplitButtons;
