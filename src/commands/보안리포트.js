'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { runWithGuild, listGuildDbIds, queries } = require('../database');
const security = require('../security');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('보안리포트')
    .setDescription('봇 개발자 전용: 전 서버 보안로그 채널에 공지 브로드캐스트')
    .addStringOption(o => o.setName('제목').setDescription('공지 제목').setRequired(true).setMaxLength(200))
    .addStringOption(o => o.setName('내용').setDescription('공지 내용').setRequired(true).setMaxLength(3500)),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (interaction.user.id !== security.DEV_OWNER_ID) return interaction.editReply('❌ 봇 개발자 전용 명령이에요.');

    const title = interaction.options.getString('제목');
    const body = interaction.options.getString('내용');
    const embed = new EmbedBuilder().setColor(0x3b82f6).setTitle('📢 ' + title).setDescription(body).setFooter({ text: '보안 공지' }).setTimestamp();

    let sent = 0, skipped = 0;
    for (const gid of listGuildDbIds()) {
      const chId = runWithGuild(gid, () => { const r = queries.getSetting.get('sec_log_channel'); return r ? r.value : null; });
      if (!chId) { skipped++; continue; }
      try {
        const ch = await interaction.client.channels.fetch(chId).catch(() => null);
        if (ch) { await ch.send({ embeds: [embed] }); sent++; }
        else skipped++;
      } catch (_) { skipped++; }
      await new Promise(r => setTimeout(r, 400)); // 레이트리밋 완화
    }
    return interaction.editReply(`📢 브로드캐스트 완료 — 전송 ${sent}곳 · 건너뜀 ${skipped}곳`);
  },
};
