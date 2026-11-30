'use strict';

// 통합 순위 커맨드 — 리더보드/랭킹/등수/육성순위를 서브커맨드로 묶음(글로벌 커맨드 수 절감).
// 실제 로직은 각 모듈의 execute에 그대로 위임한다(옵션은 서브커맨드 하위에 동일 선언).
const { SlashCommandBuilder } = require('discord.js');
const leaderboard = require('./리더보드');
const progRank    = require('./등수');
const ecoRank     = require('./육성순위');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('순위')
    .setDescription('포인트·잭팟·육성 등 각종 순위')
    .addSubcommand(s => s.setName('포인트').setDescription('포인트 TOP 10 리더보드 (레벨=포인트)'))
    .addSubcommand(s => s.setName('잭팟').setDescription('프로그레시브 잭팟 순위 · 상금 풀 · 내 예상 수령액'))
    .addSubcommand(s => s.setName('육성').setDescription('무기/마카롱/알바/땅파기 레벨 순위')
      .addStringOption(o => o.setName('항목').setDescription('순위 항목').setRequired(true)
        .addChoices(
          { name: '무기', value: 'weapon' }, { name: '마카롱', value: 'macaron' },
          { name: '알바', value: 'alba' }, { name: '땅파기', value: 'dig' },
        ))),

  async execute(interaction, ...rest) {
    switch (interaction.options.getSubcommand()) {
      case '포인트': return leaderboard.execute(interaction, ...rest);
      case '잭팟':   return progRank.execute(interaction, ...rest);
      case '육성':   return ecoRank.execute(interaction, ...rest);
    }
  },
};
