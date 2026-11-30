'use strict';

const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { queries } = require('../database');
const level = require('../level');
const { drawRankCard } = require('../level-canvas');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('레벨')
    .setDescription('내 레벨(포인트 기반)을 확인해요')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('확인할 유저 (미입력 시 본인)')
      .setRequired(false)),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }

    // 레벨 기능 비활성 길드 안내
    const en = queries.getSetting.get('level_enabled');
    if (en && en.value === '0') return interaction.editReply('ℹ️ 이 서버는 레벨 기능이 꺼져 있어요.');

    const target = interaction.options.getUser('유저') || interaction.user;
    const member = interaction.options.getMember('유저') || interaction.member;
    const nick = (member && member.displayName) || target.username;

    const prog = level.getProgress(queries, target.id);
    if (!prog) return interaction.editReply(`❌ **${nick}** 님의 활동 기록이 아직 없어요.`);

    const avatarUrl = (member && member.displayAvatarURL)
      ? member.displayAvatarURL({ extension: 'png', size: 128 })
      : target.displayAvatarURL({ extension: 'png', size: 128 });

    let titles = [];
    try { titles = require('../challenge').getTitles(target.id); } catch (_) {}

    try {
      const buf = await drawRankCard({
        discord_id: target.id, username: nick, avatarUrl, titles,
        level: prog.level, into: prog.into, need: prog.need, lifetimeXp: prog.lifetimeXp, balance: prog.balance, rank: prog.rank,
        isOwner: target.id === OWNER_ID, isAdmin: !!(member?.permissions?.has?.('Administrator')),
      });
      return interaction.editReply({ files: [new AttachmentBuilder(buf, { name: 'rank.png' })] });
    } catch (e) {
      console.error('[레벨] 캔버스 실패:', e.message);
      return interaction.editReply(`🏅 **${nick}** · Lv.${prog.level} · ${prog.into.toLocaleString()}/${prog.need.toLocaleString()} P · 서버 ${prog.rank > 0 ? prog.rank + '위' : '순위 밖'}`);
    }
  },
};
