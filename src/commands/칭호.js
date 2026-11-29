'use strict';

// 통합 칭호 커맨드 — 칭호설정/칭호강화/칭호리롤을 서브커맨드로 묶음.
// 로직은 각 모듈 execute에 위임(버튼 핸들러는 index.js가 title-ops로 라우팅 — 영향 없음).
const { SlashCommandBuilder } = require('discord.js');
const setCmd     = require('./칭호설정');
const enhanceCmd = require('./칭호강화');
const rerollCmd  = require('./칭호리롤');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('칭호')
    .setDescription('커스텀 칭호 설정 / 강화 / 리롤 (통합복권 칭호권 보유자)')
    .addSubcommand(s => s.setName('설정').setDescription('칭호권으로 나만의 칭호를 설정합니다 (딱 1회)')
      .addStringOption(o => o.setName('칭호').setDescription('원하는 칭호 (1~12자, 설정 후 변경 불가)').setRequired(true).setMaxLength(12)))
    .addSubcommand(s => s.setName('강화').setDescription('커스텀 칭호에 새 효과를 확률로 추가'))
    .addSubcommand(s => s.setName('리롤').setDescription('커스텀 칭호의 배지·효과를 새로 굴림')),

  async execute(interaction, ...rest) {
    switch (interaction.options.getSubcommand()) {
      case '설정': return setCmd.execute(interaction, ...rest);
      case '강화': return enhanceCmd.execute(interaction, ...rest);
      case '리롤': return rerollCmd.execute(interaction, ...rest);
    }
  },
};
