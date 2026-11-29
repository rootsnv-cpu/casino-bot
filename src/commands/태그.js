'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { getGuildBundle } = require('../database');
const { tq } = require('../ticket-db');

function Q(i) { return tq(getGuildBundle(i.guildId).db); }
function fill(s, i) { return String(s || '').replace(/{유저}/g, `<@${i.user.id}>`).replace(/{유저명}/g, i.member?.displayName || i.user.username).replace(/{서버}/g, i.guild?.name || ''); }

module.exports = {
  data: new SlashCommandBuilder()
    .setName('태그')
    .setDescription('저장된 답변(매크로)을 보냅니다')
    .addStringOption(o => o.setName('이름').setDescription('태그 이름').setRequired(true).setAutocomplete(true))
    .addUserOption(o => o.setName('멘션').setDescription('답변과 함께 멘션할 유저').setRequired(false)),

  async autocomplete(interaction) {
    const q = Q(interaction);
    const cur = (interaction.options.getFocused() || '').toLowerCase();
    const names = q.listTags.all().map(r => r.name).filter(n => n.toLowerCase().includes(cur)).slice(0, 25);
    return interaction.respond(names.map(n => ({ name: n, value: n }))).catch(() => {});
  },

  async execute(interaction) {
    const q = Q(interaction);
    const tag = q.getTag.get(interaction.options.getString('이름'));
    if (!tag) return interaction.reply({ content: '❌ 그런 태그가 없어요.', flags: 64 });
    const mention = interaction.options.getUser('멘션');
    const prefix = mention ? `<@${mention.id}> ` : '';
    if (tag.embed_json) {
      try {
        const e = JSON.parse(tag.embed_json);
        if (e.description) e.description = fill(e.description, interaction);
        if (e.title) e.title = fill(e.title, interaction);
        return interaction.reply({ content: prefix || undefined, embeds: [e] });
      } catch (_) {}
    }
    return interaction.reply({ content: prefix + fill(tag.content, interaction) });
  },
};
