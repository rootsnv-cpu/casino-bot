'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { getGuildBundle } = require('../database');
const { tq } = require('../ticket-db');
const tickets = require('../tickets');

const OWNER_ID = '1476855845454217399';
function Q(i) { return tq(getGuildBundle(i.guildId).db); }
function allowed(i, q) { return i.user.id === OWNER_ID || i.member?.permissions.has(PermissionFlagsBits.Administrator) || tickets.isStaff(i.member, null, q); }
const NAME_RE = /^[가-힣a-zA-Z0-9_-]{1,16}$/;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('태그관리')
    .setDescription('[상담원] 자주 쓰는 답변(태그) 관리')
    .addSubcommand(s => s.setName('추가').setDescription('태그 추가/수정')
      .addStringOption(o => o.setName('이름').setDescription('1~16자 한글·영문·숫자·-·_').setRequired(true))
      .addStringOption(o => o.setName('내용').setDescription('답변 내용({유저}/{서버} 지원)').setRequired(true))
      .addBooleanOption(o => o.setName('임베드').setDescription('임베드로 보낼지').setRequired(false)))
    .addSubcommand(s => s.setName('삭제').setDescription('태그 삭제')
      .addStringOption(o => o.setName('이름').setDescription('태그 이름').setRequired(true).setAutocomplete(true)))
    .addSubcommand(s => s.setName('목록').setDescription('태그 목록')),

  async autocomplete(interaction) {
    const q = Q(interaction);
    return interaction.respond(q.listTags.all().slice(0, 25).map(r => ({ name: r.name, value: r.name }))).catch(() => {});
  },

  async execute(interaction) {
    const q = Q(interaction);
    if (!allowed(interaction, q)) return interaction.reply({ content: '❌ 상담원/관리자만 쓸 수 있어요.', flags: 64 });
    const sub = interaction.options.getSubcommand();

    if (sub === '추가') {
      const name = interaction.options.getString('이름');
      if (!NAME_RE.test(name)) return interaction.reply({ content: '❌ 이름은 1~16자, 한글·영문·숫자·-·_만 가능해요.', flags: 64 });
      const content = interaction.options.getString('내용');
      const asEmbed = interaction.options.getBoolean('임베드');
      q.addTag.run(name, content, asEmbed ? JSON.stringify({ description: content, color: 0x5865F2 }) : '');
      return interaction.reply({ content: `✅ 태그 **${name}** 저장. \`/태그 이름:${name}\` 로 사용.`, flags: 64 });
    }
    if (sub === '삭제') {
      const name = interaction.options.getString('이름');
      q.delTag.run(name);
      return interaction.reply({ content: `✅ 태그 **${name}** 삭제.`, flags: 64 });
    }
    if (sub === '목록') {
      const names = q.listTags.all().map(r => r.name);
      return interaction.reply({ content: names.length ? `🏷️ **태그 목록**\n${names.map(n => '`' + n + '`').join(', ')}` : '태그가 없어요.', flags: 64 });
    }
  },
};
