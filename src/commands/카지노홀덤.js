'use strict';

const {
  SlashCommandBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const { db, queries } = require('../database');
const holdem = require('../casino-holdem');
const { drawHoldemCanvas } = require('../holdem-canvas');
const fairness = require('../fairness');

const MIN_ANTE = 100;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('카지노홀덤')
    .setDescription("딜러와 1:1 카지노 홀덤 (Ante/Call/Fold + AA 보너스)")
    .addIntegerOption(o => o
      .setName('금액')
      .setDescription('Ante 베팅 금액 (P) · Call 시 Ante×2 추가 → 잔액은 Ante×3 이상 필요')
      .setRequired(true)
      .setMinValue(MIN_ANTE))
    .addIntegerOption(o => o
      .setName('보너스')
      .setDescription('AA 보너스 사이드벳 (P, 선택) · 페어AA 이상이면 별도 배당')
      .setRequired(false)
      .setMinValue(10)),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) {
      return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.' });
    }

    const ante = interaction.options.getInteger('금액');
    const aa   = interaction.options.getInteger('보너스') || 0;

    const user = queries.getUser.get(discordId);
    if (!user) return interaction.editReply('❌ 계정이 없습니다. `/register`로 먼저 가입하세요.');

    const existing = queries.getHoldemGame.get(discordId);
    if (existing) return interaction.editReply('❌ 이미 진행 중인 홀덤 게임이 있습니다. 먼저 끝내주세요.');

    // 선 계산: 카지노홀덤은 Call(=Ante×2)까지 가야 완주. 처음 베팅 때
    //  완주 총액(Ante + Call 2×Ante + AA = Ante×3 + AA)이 있는지 먼저 확인한다.
    //  → 콜 자금이 없어 좋은 패(에어라인 등)를 강제 폴드하는 상황을 원천 차단.
    const callReserve = ante * 2;             // Call 시 추가될 베팅
    const needTotal   = ante + callReserve + aa; // 완주에 필요한 총액
    if (user.balance < needTotal) {
      const maxAnte = Math.floor((user.balance - aa) / 3);
      return interaction.editReply(
        '❌ 포인트 부족 — 카지노홀덤은 **Call(Ante×2)**까지 고려해 **Ante×3**가 필요해요.\n' +
        '· Ante ' + ante.toLocaleString() + 'P → 완주에 **' + needTotal.toLocaleString() + 'P** 필요' + (aa > 0 ? ' (AA ' + aa.toLocaleString() + 'P 포함)' : '') + '\n' +
        '· 현재 잔액 **' + user.balance.toLocaleString() + 'P**\n' +
        '· 지금 잔액으론 ' + (maxAnte >= MIN_ANTE ? '최대 Ante **' + maxAnte.toLocaleString() + 'P**' : '베팅 가능한 Ante가 없어요 (최소 ' + MIN_ANTE.toLocaleString() + 'P 필요)')
      );
    }

    // Ante(+AA)만 선 차감 (Call 몫은 완주 자금 확인됨 → Call 버튼에서 차감)
    const total = ante + aa;

    // Ante(+AA) 차감
    const upd = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(total, discordId, total);
    if (upd.changes === 0) return interaction.editReply('❌ 잔액 부족 (동시 처리 중).');

    // Provably Fair — 1 nonce = 이 판의 덱 셔플
    const fair     = fairness.draw(discordId);
    const fairLine = fairness.footer(fair);
    const deck     = holdem.makeDeck(fair.rng);
    const { playerHole, dealerHole, community } = holdem.deal(deck);

    const info = db.prepare(
      'INSERT INTO casino_holdem_games (discord_id, channel_id, ante, aa, player_hand, dealer_hand, community, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(discordId, interaction.channelId, ante, aa,
      JSON.stringify(playerHole), JSON.stringify(dealerHole), JSON.stringify(community), 'await_call');
    const gameId = info.lastInsertRowid;

    const balance = user.balance - total;
    const buf = drawHoldemCanvas({ pink: discordId==='1412364934347624491', bgId: discordId,
      phase: 'flop', playerHole, dealerHole, community,
      ante, call: 0, aa, balance,
    });

    const rows = buildHoldemButtons(gameId);
    const msg = await interaction.editReply({
      content: '💰 Call(Ante×2 = ' + callReserve.toLocaleString() + 'P) 자금 확보됨 — 콜/폴드 자유롭게 선택하세요.\n' + fairLine,
      files: [new AttachmentBuilder(buf, { name: 'holdem.png' })],
      embeds: [], components: rows,
    });
    db.prepare('UPDATE casino_holdem_games SET message_id = ? WHERE id = ?').run(msg.id, gameId);
  },
};

function buildHoldemButtons(gameId) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('holdem_call|' + gameId).setLabel('Call (Ante ×2)').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('holdem_fold|' + gameId).setLabel('Fold (폴드)').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('fair_what').setLabel('🔒 이건 뭔가요?').setStyle(ButtonStyle.Secondary),
  )];
}

module.exports.buildHoldemButtons = buildHoldemButtons;
