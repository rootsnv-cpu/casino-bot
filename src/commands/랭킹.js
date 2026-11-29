'use strict';

const { SlashCommandBuilder, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { queries } = require('../database');
const level = require('../level');
const { drawXpBoard } = require('../level-canvas');
const { BANK_BOT_ID } = require('../bank');

const PER = 10;
const TITLES = { lifetime: '🏆 전체 레벨 랭킹', weekly: '📅 주간 XP 랭킹', monthly: '🗓️ 월간 XP 랭킹', voice: '🔊 음성 랭킹' };

function fetchPage(type, page) {
  const off = page * PER;
  // hasNext 판정 위해 PER+1 조회
  let rows;
  if (type === 'weekly')      rows = queries.rankWeekly.all(level.weekKey(Date.now()), PER + 1, off);
  else if (type === 'monthly') rows = queries.rankMonthly.all(level.monthKey(Date.now()), PER + 1, off);
  else if (type === 'voice')   rows = queries.rankVoice.all(PER + 1, off);
  else                         rows = queries.rankLifetime.all(PER + 1, off);
  const hasNext = rows.length > PER;
  return { rows: rows.slice(0, PER), hasNext };
}

async function resolveName(guild, discordId, fallback) {
  if (discordId === BANK_BOT_ID) return '운영기금';
  if (guild) {
    try { const m = guild.members.cache.get(discordId) || await guild.members.fetch(discordId); if (m && m.displayName) return m.displayName; } catch (_) {}
  }
  return fallback;
}

async function render(interaction, type, page) {
  const { rows, hasNext } = fetchPage(type, page);
  const entries = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const name = await resolveName(interaction.guild, r.discord_id, r.username);
    let valueLabel;
    if (type === 'voice') valueLabel = `${(r.voice_minutes || 0).toLocaleString()}분`;
    else if (type === 'weekly')  valueLabel = `${(r.weekly_xp || 0).toLocaleString()} XP`;
    else if (type === 'monthly') valueLabel = `${(r.monthly_xp || 0).toLocaleString()} XP`;
    else valueLabel = `Lv.${level.levelOfXp(queries, r.lifetime_xp)} · ${(r.lifetime_xp || 0).toLocaleString()}XP`;
    entries.push({ rank: page * PER + i + 1, name, valueLabel });
  }
  const buf = await drawXpBoard({
    title: TITLES[type], entries, page: page + 1, totalPages: hasNext ? page + 2 : page + 1,
    bgId: interaction.user.id, isOwner: interaction.user.id === '1476855845454217399',
  });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('rank_prev').setLabel('◀ 이전').setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
    new ButtonBuilder().setCustomId('rank_next').setLabel('다음 ▶').setStyle(ButtonStyle.Secondary).setDisabled(!hasNext),
  );
  return { files: [new AttachmentBuilder(buf, { name: 'rank.png' })], components: [row] };
}

module.exports = {
  _data: new SlashCommandBuilder() // 통합 /순위 로 이전 — 로더가 등록 건너뜀(execute만 위임용 보존)
    .setName('랭킹')
    .setDescription('활동 경험치 랭킹을 봐요')
    .addStringOption(o => o
      .setName('종류')
      .setDescription('랭킹 종류 (기본: 전체)')
      .setRequired(false)
      .addChoices(
        { name: '전체', value: 'lifetime' },
        { name: '주간', value: 'weekly' },
        { name: '월간', value: 'monthly' },
        { name: '음성', value: 'voice' },
      )),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }
    const type = interaction.options.getString('종류') || 'lifetime';
    let page = 0;

    try {
      await interaction.editReply(await render(interaction, type, page));
    } catch (e) {
      console.error('[랭킹] 렌더 실패:', e.message);
      return interaction.editReply('❌ 랭킹을 불러오지 못했어요.');
    }

    // 페이징 collector (본인만, 120초)
    const msg = await interaction.fetchReply();
    const col = msg.createMessageComponentCollector({ time: 120000 });
    col.on('collect', async (btn) => {
      if (btn.user.id !== interaction.user.id) { try { await btn.reply({ content: '본인만 넘길 수 있어요.', ephemeral: true }); } catch {} return; }
      if (btn.customId === 'rank_prev') page = Math.max(0, page - 1);
      else if (btn.customId === 'rank_next') page += 1;
      try { await btn.update(await render(interaction, type, page)); } catch (e) { console.error('[랭킹] 페이지 실패:', e.message); }
    });
    col.on('end', async () => { try { await interaction.editReply({ components: [] }); } catch {} });
  },
};
