'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db } = require('../database');
const weapon = require('../economy/weapon');

const ITEMS = {
  weapon:  { label: '🗡️ 무기', order: 'weapon_level DESC, weapon_dur DESC', lvCol: 'weapon_level', line: r => `[Lv.${r.weapon_level}] ${weapon.weaponName(r.weapon_level)} (내구 ${r.weapon_dur}/${r.weapon_maxdur})` },
  macaron: { label: '🧁 마카롱', order: 'macaron_lv DESC, macaron_exp DESC', lvCol: 'macaron_lv', line: r => `Lv.${r.macaron_lv} (${r.macaron_exp.toLocaleString()} exp)` },
  alba:    { label: '💼 알바',   order: 'alba_lv DESC, alba_exp DESC',       lvCol: 'alba_lv',    line: r => `Lv.${r.alba_lv} (${r.alba_exp.toLocaleString()} exp)` },
  dig:     { label: '⛏️ 땅파기', order: 'dig_lv DESC, dig_exp DESC',          lvCol: 'dig_lv',     line: r => `Lv.${r.dig_lv} (${r.dig_exp.toLocaleString()} exp)` },
};

module.exports = {
  _data: new SlashCommandBuilder() // 통합 /순위 로 이전 — 로더가 등록 건너뜀(execute만 위임용 보존)
    .setName('육성순위')
    .setDescription('무기/마카롱/알바/땅파기 레벨 순위')
    .addStringOption(o => o.setName('항목').setDescription('순위 항목').setRequired(true)
      .addChoices(
        { name: '무기', value: 'weapon' }, { name: '마카롱', value: 'macaron' },
        { name: '알바', value: 'alba' }, { name: '땅파기', value: 'dig' },
      )),

  async execute(interaction) {
    const item = ITEMS[interaction.options.getString('항목')];
    const rows = db.prepare(
      `SELECT p.*, u.username FROM eco_profile p LEFT JOIN users u ON u.discord_id = p.discord_id ORDER BY ${item.order} LIMIT 10`
    ).all();

    const medal = ['🥇', '🥈', '🥉'];
    const lines = rows.length
      ? rows.map((r, i) => `${medal[i] || `**${i + 1}.**`} ${r.username ? r.username : `<@${r.discord_id}>`} — ${item.line(r)}`).join('\n')
      : '_아직 아무도 없어요_';

    // 내 순위
    const me = db.prepare('SELECT * FROM eco_profile WHERE discord_id=?').get(interaction.user.id);
    let myLine = '';
    if (me) {
      const col = item.lvCol;
      const better = db.prepare(`SELECT COUNT(*) c FROM eco_profile WHERE ${col} > ?`).get(me[col]).c;
      myLine = `\n\n📍 내 순위: **${better + 1}위** — ${item.line(me)}`;
    }

    const embed = new EmbedBuilder().setColor(0x6366f1)
      .setTitle(`${item.label} 육성 순위`)
      .setDescription(lines + myLine);
    return interaction.reply({ embeds: [embed] });
  },
};
