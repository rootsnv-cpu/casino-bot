'use strict';

const { EmbedBuilder } = require('discord.js');

const BET_TYPE_KO = {
  player:      '플레이어',
  banker:      '뱅커',
  tie:         '타이',
  player_pair: 'P 페어',
  banker_pair: 'B 페어',
};

const WINNER_KO = {
  player: '🔵 플레이어 승',
  banker: '🔴 뱅커 승',
  tie:    '🟢 타이',
};

const WINNER_COLOR = {
  player: 0x3b82f6,
  banker: 0xef4444,
  tie:    0x22c55e,
};

class Notifier {
  constructor(client, channelId) {
    this.client    = client;
    this.channelId = channelId;
    this._channel  = null;
  }

  async _getChannel() {
    if (this._channel) return this._channel;
    if (!this.channelId) return null;
    try {
      this._channel = await this.client.channels.fetch(this.channelId);
      return this._channel;
    } catch (e) {
      console.error('[Notifier] 채널 조회 실패:', e.message);
      return null;
    }
  }

  // ─── 배팅 오픈 알림 ───
  async onBettingOpen(data) {
    const ch = await this._getChannel();
    if (!ch) return;

    const embed = new EmbedBuilder()
      .setColor(0x6366f1)
      .setTitle('🎰 배팅 오픈!')
      .setDescription(`**${data.gameName}**\n라운드 \`${data.roundId}\``)
      .addFields(
        { name: '딜러',        value: data.dealer  || '정보 없음',     inline: true },
        { name: '플레이어 수', value: String(data.players || 0),        inline: true },
        { name: '⏱ 배팅 시간', value: `${data.timeMs / 1000}초`,       inline: true },
      )
      .setFooter({ text: '/bet 커맨드로 배팅하세요!' })
      .setTimestamp();

    await ch.send({ embeds: [embed] }).catch(() => {});
  }

  // ─── 게임 결과 알림 ───
  async onGameResult(data) {
    const ch = await this._getChannel();
    if (!ch) return;

    const color      = WINNER_COLOR[data.winner] || 0x94a3b8;
    const winnerText = WINNER_KO[data.winner]    || data.winner;

    const fields = [];
    if (data.scores) {
      fields.push({
        name:   '스코어',
        value:  `플레이어 **${data.scores.player ?? '?'}** vs 뱅커 **${data.scores.banker ?? '?'}**`,
        inline: false,
      });
    }
    const pairs = [];
    if (data.playerPair) pairs.push('🃏 P 페어');
    if (data.bankerPair) pairs.push('🃏 B 페어');
    if (pairs.length)    fields.push({ name: '페어', value: pairs.join(', '), inline: false });

    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(`결과: ${winnerText}`)
      .setDescription(`**${data.gameName}** | 라운드 \`${data.roundId}\``)
      .addFields(...fields)
      .setTimestamp();

    await ch.send({ embeds: [embed] }).catch(() => {});
  }

  // ─── 개인 배팅 결과 DM ───
  async onBetResult(data, client) {
    try {
      const user = await client.users.fetch(data.discordId);
      if (!user) return;

      const resultEmoji = data.result === 'win' ? '🏆' : data.result === 'push' ? '↩️' : '💸';
      const resultText  = data.result === 'win' ? '승리' : data.result === 'push' ? '반환 (타이)' : '패배';
      const color       = data.result === 'win' ? 0x22c55e : data.result === 'push' ? 0x94a3b8 : 0xef4444;

      const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(`${resultEmoji} 배팅 결과`)
        .addFields(
          { name: '배팅',   value: `${BET_TYPE_KO[data.betType] || data.betType} — ${data.amount.toLocaleString()}P`, inline: true },
          { name: '결과',   value: resultText,                   inline: true },
          { name: '지급',   value: `${data.payout.toLocaleString()}P`, inline: true },
        )
        .setFooter({ text: `라운드 ${data.roundId}` })
        .setTimestamp();

      if (data.balance !== null)
        embed.addFields({ name: '현재 잔액', value: `${data.balance.toLocaleString()}P`, inline: false });

      await user.send({ embeds: [embed] }).catch(() => {});
    } catch (e) {}
  }
}

module.exports = { Notifier };
