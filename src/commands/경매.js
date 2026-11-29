'use strict';

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const auction = require('../auction');
const { queries } = require('../database');

const OWNER_ID    = '1476855845454217399';
const CO_OWNER_ID = '1513191828629884981';

// 관리진 판정 — 오너/공동오너 또는 서버 관리자 권한 보유자
function canManage(interaction) {
  if (interaction.user.id === OWNER_ID || interaction.user.id === CO_OWNER_ID) return true;
  return !!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('경매')
    .setDescription('포인트 입찰 경매 생성·관리 (관리진 전용 / 멤버가 입찰)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s
      .setName('생성')
      .setDescription('새 경매를 시작합니다 (커스텀 상품)')
      .addStringOption(o => o.setName('상품').setDescription('낙찰 상품 이름 (예: 스팀 기프트카드 1만원)').setRequired(true).setMaxLength(200))
      .addStringOption(o => o.setName('기간').setDescription('진행 기간 (예: 30m, 2h, 3d, 1d12h / 숫자만이면 분)').setRequired(true))
      .addIntegerOption(o => o.setName('시작가').setDescription('최초 최소 입찰액 P (기본 0)').setMinValue(0))
      .addIntegerOption(o => o.setName('입찰단위').setDescription('최소 입찰 인상 단위 P (기본 1)').setMinValue(1))
      .addStringOption(o => o.setName('설명').setDescription('상품 설명 (선택)').setMaxLength(500))
      .addIntegerOption(o => o.setName('즉시낙찰가').setDescription('이 금액 입찰 시 즉시 낙찰 (선택)').setMinValue(1))
      .addIntegerOption(o => o.setName('마감연장').setDescription('마감 직전 입찰 시 연장할 초 (스나이프 방지, 기본 0=off)').setMinValue(0))
      .addAttachmentOption(o => o.setName('이미지').setDescription('상품 이미지 (선택)'))
      .addChannelOption(o => o.setName('채널').setDescription('경매를 게시할 채널 (비우면 현재 채널)')))
    .addSubcommand(s => s
      .setName('종료')
      .setDescription('진행 중인 경매를 즉시 낙찰 종료합니다')
      .addIntegerOption(o => o.setName('번호').setDescription('경매 번호 (/경매 목록에서 확인)').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s
      .setName('취소')
      .setDescription('경매를 취소합니다 (현재 최고입찰자 환불)')
      .addIntegerOption(o => o.setName('번호').setDescription('경매 번호').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s
      .setName('목록')
      .setDescription('진행 중인 경매 목록을 봅니다')),

  async execute(interaction) {
    if (!canManage(interaction)) {
      return interaction.reply({ content: '🔒 서버 관리진 전용 명령어입니다.', flags: 64 }).catch(() => {});
    }
    const sub = interaction.options.getSubcommand();

    // ── 생성 ──
    if (sub === '생성') {
      const item        = interaction.options.getString('상품');
      const durStr      = interaction.options.getString('기간');
      const startPrice  = interaction.options.getInteger('시작가') || 0;
      const increment   = interaction.options.getInteger('입찰단위') || 1;
      const desc        = interaction.options.getString('설명') || null;
      const buyout      = interaction.options.getInteger('즉시낙찰가') || null;
      const antiSnipe   = interaction.options.getInteger('마감연장') || 0;
      const image       = interaction.options.getAttachment('이미지');
      const channel     = interaction.options.getChannel('채널') || interaction.channel;

      const durationSec = auction.parseDuration(durStr);
      if (!durationSec || durationSec < 30) {
        return interaction.reply({ content: '❌ 기간 형식이 잘못됐어요. 예: `30m`, `2h`, `3d`, `1d12h` (최소 30초)', flags: 64 }).catch(() => {});
      }
      if (durationSec > 90 * 86400) {
        return interaction.reply({ content: '❌ 최대 90일까지만 설정할 수 있어요.', flags: 64 }).catch(() => {});
      }
      if (buyout !== null && buyout <= startPrice) {
        return interaction.reply({ content: '❌ 즉시낙찰가는 시작가보다 커야 해요.', flags: 64 }).catch(() => {});
      }
      if (antiSnipe && (antiSnipe < 10 || antiSnipe > 3600)) {
        return interaction.reply({ content: '❌ 마감연장(스나이프 방지)은 10~3600초 사이로 설정해줘.', flags: 64 }).catch(() => {});
      }
      if (image && !(image.contentType || '').startsWith('image/')) {
        return interaction.reply({ content: '❌ 이미지 파일만 첨부할 수 있어요.', flags: 64 }).catch(() => {});
      }

      try { await interaction.deferReply({ flags: 64 }); } catch { return; }

      let res;
      try {
        res = await auction.createAuction(interaction.client, {
          channel,
          host_id: interaction.user.id,
          item_text: item,
          desc_text: desc,
          start_price: startPrice,
          min_increment: increment,
          buyout_price: buyout,
          anti_snipe_sec: antiSnipe,
          image_url: image ? image.url : null,
          duration_sec: durationSec,
        });
      } catch (e) {
        console.error('[경매] 생성 실패:', e);
        return interaction.editReply('❌ 경매 생성 중 오류가 발생했어요. (봇이 해당 채널에 메시지/임베드 권한이 있는지 확인해줘)').catch(() => {});
      }

      return interaction.editReply(
        `✅ 경매 **#${res.id}** 생성 완료! → ${channel}\n` +
        `🔨 ${item} · 시작가 ${startPrice.toLocaleString()}P · 단위 ${increment.toLocaleString()}P · 기간 ${auction.fmtDuration(durationSec)}` +
        (buyout ? ` · ⚡즉시낙찰 ${buyout.toLocaleString()}P` : '') +
        (antiSnipe ? ` · ⏳연장 ${antiSnipe}s` : ''),
      ).catch(() => {});
    }

    // ── 종료 (즉시 낙찰) ──
    if (sub === '종료') {
      const id = interaction.options.getInteger('번호');
      const a = queries.aucGet.get(id);
      if (!a) return interaction.reply({ content: `❌ #${id} 경매를 찾을 수 없어요.`, flags: 64 }).catch(() => {});
      if (a.status !== 'active') return interaction.reply({ content: `❌ #${id} 는 이미 종료된 경매예요.`, flags: 64 }).catch(() => {});
      try { await interaction.deferReply({ flags: 64 }); } catch { return; }
      const r = await auction.endAuction(interaction.client, id, 'draw');
      return interaction.editReply(
        r && r.winner
          ? `✅ #${id} 낙찰 완료 — <@${r.winner}> / ${r.amount.toLocaleString()}P`
          : `✅ #${id} 종료 — 유찰(입찰자 없음)`,
      ).catch(() => {});
    }

    // ── 취소 ──
    if (sub === '취소') {
      const id = interaction.options.getInteger('번호');
      const a = queries.aucGet.get(id);
      if (!a) return interaction.reply({ content: `❌ #${id} 경매를 찾을 수 없어요.`, flags: 64 }).catch(() => {});
      if (a.status !== 'active') return interaction.reply({ content: `❌ #${id} 는 이미 종료된 경매예요.`, flags: 64 }).catch(() => {});
      try { await interaction.deferReply({ flags: 64 }); } catch { return; }
      const r = await auction.endAuction(interaction.client, id, 'cancel');
      return interaction.editReply(
        `✅ #${id} 취소 완료${r && r.refunded ? ` — 최고입찰자에게 ${r.refunded.toLocaleString()}P 환불` : ''}`,
      ).catch(() => {});
    }

    // ── 목록 ──
    if (sub === '목록') {
      const list = queries.aucGetActive.all();
      if (!list.length) {
        return interaction.reply({ content: '진행 중인 경매가 없어요.', flags: 64 }).catch(() => {});
      }
      const lines = list.map(a => {
        const cur = a.top_bid > 0 ? `현재 ${a.top_bid.toLocaleString()}P` : `시작가 ${a.start_price.toLocaleString()}P`;
        return `**#${a.id}** 🔨 ${a.item_text} · ${cur} · 입찰 ${a.bid_count}회 · 마감 <t:${a.end_at}:R>`;
      });
      const embed = new EmbedBuilder()
        .setColor(0x2FBF84)
        .setTitle('🔨 진행 중인 경매')
        .setDescription(lines.join('\n'))
        .setTimestamp();
      return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    }
  },
};
