'use strict';

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const giveaway = require('../giveaway');
const { queries } = require('../database');

const OWNER_ID = '1476855845454217399';

function canManage(interaction) {
  if ((interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981')) return true;
  return interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('경품')
    .setDescription('버튼 참가형 추첨(경품) 생성·관리 (관리자 전용)')
    .addSubcommand(s => s
      .setName('생성')
      .setDescription('새 경품 추첨을 시작합니다')
      .addStringOption(o => o.setName('상품').setDescription('상품 이름 (예: 현금 1만원)').setRequired(true))
      .addIntegerOption(o => o.setName('당첨인원').setDescription('당첨자 수').setRequired(true).setMinValue(1))
      .addStringOption(o => o.setName('기간').setDescription('진행 기간 (예: 30m, 2h, 3d, 1d12h / 숫자만이면 분)').setRequired(true))
      .addIntegerOption(o => o.setName('포인트상품').setDescription('당첨자에게 자동 지급할 P (비우면 텍스트 상품)').setMinValue(1))
      .addRoleOption(o => o.setName('참여역할').setDescription('이 역할 보유자만 참가 가능 (비우면 누구나)'))
      .addIntegerOption(o => o.setName('참여비').setDescription('참가 시 차감할 P (운영기금 적립, 기본 0)').setMinValue(0))
      .addAttachmentOption(o => o.setName('이미지').setDescription('상품 이미지'))
      .addChannelOption(o => o.setName('채널').setDescription('경품을 게시할 채널 (비우면 현재 채널)')))
    .addSubcommand(s => s
      .setName('종료')
      .setDescription('진행 중인 경품을 즉시 추첨 종료합니다')
      .addIntegerOption(o => o.setName('번호').setDescription('경품 번호 (#목록에서 확인)').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s
      .setName('취소')
      .setDescription('경품을 취소합니다 (참여비 전원 환불)')
      .addIntegerOption(o => o.setName('번호').setDescription('경품 번호').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s
      .setName('목록')
      .setDescription('진행 중인 경품 목록을 봅니다')),

  async execute(interaction) {
    if (!canManage(interaction)) {
      return interaction.reply({ content: '🔒 서버 관리자 전용 명령어입니다.', flags: 64 }).catch(() => {});
    }
    const sub = interaction.options.getSubcommand();

    // ── 생성 ──
    if (sub === '생성') {
      const prize       = interaction.options.getString('상품');
      const winners      = interaction.options.getInteger('당첨인원');
      const durStr       = interaction.options.getString('기간');
      const prizePoints  = interaction.options.getInteger('포인트상품') || 0;
      const role         = interaction.options.getRole('참여역할');
      const fee          = interaction.options.getInteger('참여비') || 0;
      const image        = interaction.options.getAttachment('이미지');
      const channel      = interaction.options.getChannel('채널') || interaction.channel;

      const durationSec = giveaway.parseDuration(durStr);
      if (!durationSec || durationSec < 10) {
        return interaction.reply({ content: '❌ 기간 형식이 잘못됐어요. 예: `30m`, `2h`, `3d`, `1d12h` (최소 10초)', flags: 64 }).catch(() => {});
      }
      if (durationSec > 90 * 86400) {
        return interaction.reply({ content: '❌ 최대 90일까지만 설정할 수 있어요.', flags: 64 }).catch(() => {});
      }
      if (image && !(image.contentType || '').startsWith('image/')) {
        return interaction.reply({ content: '❌ 이미지 파일만 첨부할 수 있어요.', flags: 64 }).catch(() => {});
      }

      try { await interaction.deferReply({ flags: 64 }); } catch { return; }

      let res;
      try {
        res = await giveaway.createGiveaway(interaction.client, {
          channel,
          host_id: interaction.user.id,
          prize_text: prize,
          prize_points: prizePoints,
          winners_count: winners,
          require_role_id: role ? role.id : null,
          entry_fee: fee,
          image_url: image ? image.url : null,
          duration_sec: durationSec,
        });
      } catch (e) {
        console.error('[경품] 생성 실패:', e);
        return interaction.editReply('❌ 경품 생성 중 오류가 발생했어요. (봇이 해당 채널에 메시지/임베드 권한이 있는지 확인해줘)').catch(() => {});
      }

      return interaction.editReply(
        `✅ 경품 **#${res.id}** 생성 완료! → ${channel}\n` +
        `🎀 ${prize} · 당첨 ${winners}명 · 기간 ${giveaway.fmtDuration(durationSec)}` +
        (prizePoints ? ` · 💰${prizePoints.toLocaleString()}P 지급` : '') +
        (role ? ` · 🎯${role} 전용` : '') +
        (fee ? ` · 💵참여비 ${fee.toLocaleString()}P` : ''),
      ).catch(() => {});
    }

    // ── 종료 (즉시 추첨) ──
    if (sub === '종료') {
      const id = interaction.options.getInteger('번호');
      const g = queries.gawGet.get(id);
      if (!g) return interaction.reply({ content: `❌ #${id} 경품을 찾을 수 없어요.`, flags: 64 }).catch(() => {});
      if (g.status !== 'active') return interaction.reply({ content: `❌ #${id} 는 이미 종료된 경품이에요.`, flags: 64 }).catch(() => {});
      try { await interaction.deferReply({ flags: 64 }); } catch { return; }
      const r = await giveaway.endGiveaway(interaction.client, id, 'draw');
      return interaction.editReply(`✅ #${id} 추첨 완료 — 당첨 ${r ? r.count : 0}명`).catch(() => {});
    }

    // ── 취소 ──
    if (sub === '취소') {
      const id = interaction.options.getInteger('번호');
      const g = queries.gawGet.get(id);
      if (!g) return interaction.reply({ content: `❌ #${id} 경품을 찾을 수 없어요.`, flags: 64 }).catch(() => {});
      if (g.status !== 'active') return interaction.reply({ content: `❌ #${id} 는 이미 종료된 경품이에요.`, flags: 64 }).catch(() => {});
      try { await interaction.deferReply({ flags: 64 }); } catch { return; }
      const r = await giveaway.endGiveaway(interaction.client, id, 'cancel');
      return interaction.editReply(`✅ #${id} 취소 완료${r && r.refunded ? ` — ${r.refunded}명 참여비 환불` : ''}`).catch(() => {});
    }

    // ── 목록 ──
    if (sub === '목록') {
      const list = queries.gawGetActive.all();
      if (!list.length) {
        return interaction.reply({ content: '진행 중인 경품이 없어요.', flags: 64 }).catch(() => {});
      }
      const lines = list.map(g => {
        const cnt = queries.gawCountEntries.get(g.id).cnt;
        return `**#${g.id}** 🎀 ${g.prize_text} · 참가 ${cnt}명 · 당첨 ${g.winners_count}명 · 종료 <t:${g.end_at}:R>`;
      });
      const embed = new EmbedBuilder()
        .setColor(0xeb459e)
        .setTitle('🎀 진행 중인 경품')
        .setDescription(lines.join('\n'))
        .setTimestamp();
      return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    }
  },
};
