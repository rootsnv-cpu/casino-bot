'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const music = require('../music');

const OWNER_IDS = ['1476855845454217399', '1513191828629884981'];

module.exports = {
  _data: new SlashCommandBuilder() // 통합 /음악 쿠키 로 이전 — 로더가 등록 건너뜀(execute만 위임용 보존)
    .setName('쿠키상태')
    .setDescription('🍪 유튜브 음악봇 쿠키 유효성 확인 (오너 전용)'),
  async execute(interaction) {
    if (!OWNER_IDS.includes(interaction.user.id)) {
      return interaction.reply({ content: '❌ 오너 전용 명령이에요.', flags: 64 }).catch(() => {});
    }
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    const r = await music.checkCookies();
    const embed = new EmbedBuilder()
      .setColor(r.ok ? 0x22c55e : 0xef4444)
      .setTitle(r.ok ? '🍪 쿠키 정상 ✅' : '🍪 쿠키 문제 ❌')
      .setDescription(
        r.ok
          ? '유튜브 로그인 쿠키가 **유효**합니다.\n음악봇 정상 작동 중이에요.'
          : '쿠키에 문제가 있어요:\n**' + r.reason + '**\n\n▶️ 시크릿창(또는 전용 프로필)에서 유튜브 로그인 직후 쿠키를 새로 export해서 서버의 `yt-cookies.txt`를 덮어쓰면 복구됩니다.',
      )
      .setFooter({ text: '실시간 yt-dlp 검사 결과' })
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] }).catch(() => {});
  },
};
