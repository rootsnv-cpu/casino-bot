'use strict';
// 유틸 버튼(가입/잔액/최근배팅) — index.js에서 추출
const { queries } = require('../database');
module.exports.handle = async (interaction, ctx) => {
  const customId = interaction.customId;
        const user = queries.getUser.get(interaction.user.id);
        if (!user) {
          // 계정 없으면 자동 생성
          queries.createUser.run(interaction.user.id, interaction.user.username);
          await interaction.reply({
            content: `✅ **${interaction.user.username}** 계정이 자동 생성되었습니다!\n초기 잔액: **0 P**\n관리자에게 포인트 충전을 요청하세요.`,
            flags: 64,
          }).catch(() => {});
          return;
        }

        // 잔액 + 최근 배팅 5건
        const BET_KO    = { player: '플레이어', banker: '뱅커', tie: '타이', player_pair: 'P페어', banker_pair: 'B페어' };
        const RES_EMOJI = { win: '🏆', lose: '💸', push: '↩️', pending: '⏳' };
        const bets = queries.getUserHistory.all(interaction.user.id, 5);

        let content = `🧑 **${user.username}**\n💰 잔액: **${user.balance.toLocaleString()} P**`;

        if (bets.length > 0) {
          const WINNER_KO = { player: '🔵P WIN', banker: '🔴B WIN', tie: '🟢TIE' };
          const lines = bets.map(b => {
            const emoji = RES_EMOJI[b.result] || '❓';
            const roundResult = b.round_winner ? ` [${WINNER_KO[b.round_winner] || b.round_winner}]` : '';
            let suffix = '';
            if (b.result === 'win')  suffix = ` → 수익 +${(b.payout - b.amount).toLocaleString()}P`;
            if (b.result === 'push') suffix = ` → 원금 반환`;
            if (b.result === 'lose') suffix = ` → 손실 -${b.amount.toLocaleString()}P`;
            return `${emoji} ${BET_KO[b.bet_type] || b.bet_type} ${b.amount.toLocaleString()}P${roundResult}${suffix}`;
          });
          content += `\n\n📋 **최근 배팅 내역**\n${lines.join('\n')}`;
        } else {
          content += '\n\n📭 배팅 내역이 없습니다.';
        }

        await interaction.reply({ content, flags: 64 }).catch(() => {});
        return;
};
