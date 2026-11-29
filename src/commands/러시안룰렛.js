'use strict';

const { SlashCommandBuilder } = require('discord.js');
const rr = require('../russian-roulette');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('러시안룰렛')
    .setDescription('최대 6명 파티전 — 총알 맞은 사람 1분 타임아웃'),

  async execute(interaction) {
    return rr.createLobby(interaction);
  },
};
