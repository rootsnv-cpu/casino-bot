'use strict';

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { getGuildBundle } = require('../database');
const { tq } = require('../ticket-db');

function Q(i) { return tq(getGuildBundle(i.guildId).db); }
function dur(sec) {
  if (sec == null || isNaN(sec)) return '-';
  sec = Math.round(sec);
  if (sec < 60) return `${sec}초`;
  if (sec < 3600) return `${Math.round(sec / 60)}분`;
  if (sec < 86400) return `${(sec / 3600).toFixed(1)}시간`;
  return `${(sec / 86400).toFixed(1)}일`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('티켓통계')
    .setDescription('티켓 통계 조회')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(s => s.setName('서버').setDescription('서버 전체 티켓 통계'))
    .addSubcommand(s => s.setName('상담원').setDescription('상담원 개인 통계')
      .addUserOption(o => o.setName('유저').setDescription('상담원(미입력 시 본인)').setRequired(false))),

  async execute(interaction) {
    const q = Q(interaction);
    const sub = interaction.options.getSubcommand();

    if (sub === '서버') {
      const all = q.countAll.get().c, open = q.countOpen.get().c;
      const fr = q.avgFirstResp.get().a, hd = q.avgHandle.get().a;
      const st = q.avgStars.get();
      const emb = new EmbedBuilder().setTitle('🎫 서버 티켓 통계').setColor(0x5865F2).addFields(
        { name: '전체 티켓', value: String(all), inline: true },
        { name: '열린 티켓', value: String(open), inline: true },
        { name: '닫힌 티켓', value: String(all - open), inline: true },
        { name: '평균 첫 응답', value: dur(fr), inline: true },
        { name: '평균 처리 시간', value: dur(hd), inline: true },
        { name: '평균 별점', value: st.c ? `⭐ ${Number(st.a).toFixed(2)} (${st.c}건)` : '없음', inline: true },
      );
      return interaction.reply({ embeds: [emb] });
    }

    if (sub === '상담원') {
      const user = interaction.options.getUser('유저') || interaction.user;
      const handled = q.staffHandled.get(user.id).c;
      const claims = q.staffClaims.get(user.id).c;
      const resp = q.staffAvgResp.get(user.id).a;
      const st = q.avgStarsByStaff.get(user.id);
      const emb = new EmbedBuilder().setTitle(`🙋 상담원 통계 — ${user.username}`).setColor(0x57F287).addFields(
        { name: '처리(닫음)', value: String(handled), inline: true },
        { name: '클레임 수', value: String(claims), inline: true },
        { name: '평균 응답', value: dur(resp), inline: true },
        { name: '평균 별점', value: st.c ? `⭐ ${Number(st.a).toFixed(2)} (${st.c}건)` : '없음', inline: true },
      );
      return interaction.reply({ embeds: [emb] });
    }
  },
};
