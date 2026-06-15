'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { queries } = require('../database');

const OWNER_ID = '1476855845454217399';
function isAdmin(i) { return i.user.id === OWNER_ID || i.member?.permissions.has('Administrator'); }

module.exports = {
  data: new SlashCommandBuilder()
    .setName('부스트비활')
    .setDescription('특정 유저의 적립률 부스트를 비활성화(무효) (관리자 전용)')
    .addUserOption(o => o.setName('유저').setDescription('부스트를 무효화할 유저').setRequired(true)),

  async execute(interaction) {
    if (!isAdmin(interaction)) {
      return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    }
    const target = interaction.options.getUser('유저');
    const now = Math.floor(Date.now() / 1000);
    const b = queries.getBoost.get(target.id);
    if (!b || b.expires_at <= now) {
      return interaction.reply({ content: `❌ <@${target.id}> 님은 활성 부스트가 없습니다.`, flags: 64 }).catch(() => {});
    }
    queries.deleteBoost.run(target.id);
    return interaction.reply({
      content: `✅ <@${target.id}> 님의 부스트를 비활성화했습니다. (${b.multiplier}배 무효 처리)`,
      allowedMentions: { users: [] },
      flags: 64,
    }).catch(() => {});
  },
};
