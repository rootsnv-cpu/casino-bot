'use strict';

const {
  SlashCommandBuilder, EmbedBuilder, ChannelType, PermissionFlagsBits,
  ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder,
} = require('discord.js');
const { queries } = require('../database');
const sticky = require('../sticky');

const OWNER_ID    = '1476855845454217399';
const CO_OWNER_ID = '1513191828629884981';

function isAdmin(interaction) {
  if (interaction.user.id === OWNER_ID || interaction.user.id === CO_OWNER_ID) return true;
  return interaction.memberPermissions && interaction.memberPermissions.has(PermissionFlagsBits.Administrator);
}

// 슬래시 옵션으로는 실제 줄바꿈 입력이 불가하므로 "\n" 리터럴만 치환 (모달은 진짜 줄바꿈 입력됨)
function unescapeNl(s) { return (s || '').replaceAll('\\n', '\n'); }

module.exports = {
  data: new SlashCommandBuilder()
    .setName('스티키')
    .setDescription('채널 하단에 고정되는 스티키 메시지 설정/해제 (관리자 전용)')
    .addSubcommand(s => s.setName('설정').setDescription('채널에 스티키 메시지를 설정 (문구는 팝업에 입력)')
      .addChannelOption(o => o.setName('채널').setDescription('스티키를 띄울 채널').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
      .addBooleanOption(o => o.setName('임베드').setDescription('예 = 임베드 카드로 표시 / 아니오(기본) = 일반 텍스트').setRequired(false))
      .addIntegerOption(o => o.setName('주기').setDescription('이 개수만큼 채팅이 쌓이면 하단으로 다시 내림 (기본 3, 1~50)').setMinValue(1).setMaxValue(50).setRequired(false)))
    .addSubcommand(s => s.setName('해제').setDescription('채널의 스티키 메시지를 제거')
      .addChannelOption(o => o.setName('채널').setDescription('스티키를 제거할 채널').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
    .addSubcommand(s => s.setName('목록').setDescription('이 서버에 설정된 스티키 채널 전체 보기')),

  async execute(interaction) {
    if (!isAdmin(interaction)) {
      return interaction.reply({ content: '❌ 관리자 또는 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }
    const sub = interaction.options.getSubcommand();

    // ── 설정: 옵션은 슬래시, 본문은 모달(여러 줄) ──
    if (sub === '설정') {
      const ch        = interaction.options.getChannel('채널');
      const asEmbed   = interaction.options.getBoolean('임베드') ? 1 : 0;
      const threshold = interaction.options.getInteger('주기') || 3;

      // 기존 스티키가 있으면 모달에 현재 문구를 미리 채움(수정 편의)
      const existing = queries.getStickyBoard.get(ch.id);

      const input = new TextInputBuilder()
        .setCustomId('content')
        .setLabel('스티키 문구 (여러 줄 가능)')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('이 채널 하단에 항상 고정될 안내문을 입력하세요.')
        .setMaxLength(1800)
        .setRequired(true);
      if (existing && existing.content) input.setValue(existing.content.slice(0, 1800));

      const modal = new ModalBuilder()
        .setCustomId(`sticky_set|${ch.id}|${asEmbed}|${threshold}`)
        .setTitle('📌 스티키 설정')
        .addComponents(new ActionRowBuilder().addComponents(input));

      return interaction.showModal(modal).catch(() => {});
    }

    // ── 해제 ──
    if (sub === '해제') {
      const ch = interaction.options.getChannel('채널');
      await interaction.deferReply({ flags: 64 }).catch(() => {});
      const existed = queries.getStickyBoard.get(ch.id);
      if (!existed) return interaction.editReply('❌ 해당 채널엔 설정된 스티키가 없습니다.');
      await sticky.removeBoard(interaction.guildId, ch.id);
      return interaction.editReply(`✅ <#${ch.id}> 스티키를 제거했습니다.`);
    }

    // ── 목록 ──
    if (sub === '목록') {
      await interaction.deferReply({ flags: 64 }).catch(() => {});
      const rows = sticky.listBoards(interaction.guildId);
      if (!rows.length) return interaction.editReply('📭 이 서버에 설정된 스티키가 없습니다. `/스티키 설정`으로 추가하세요.');
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('📌 스티키 목록')
        .setDescription(rows.map(r => {
          const preview = (r.content || '').replace(/\n+/g, ' ').slice(0, 60);
          return `<#${r.channel_id}> · ${r.as_embed ? '임베드' : '텍스트'} · ${r.threshold}개마다\n> ${preview}${(r.content || '').length > 60 ? '…' : ''}`;
        }).join('\n\n'))
        .setFooter({ text: `총 ${rows.length}개` });
      return interaction.editReply({ embeds: [embed] });
    }
  },

  // index.js 모달 라우팅에서 호출: customId = sticky_set|<channelId>|<asEmbed>|<threshold>
  async handleModal(interaction) {
    if (!isAdmin(interaction)) {
      return interaction.reply({ content: '❌ 권한이 없습니다.', flags: 64 }).catch(() => {});
    }
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    const [, channelId, asEmbedStr, thrStr] = interaction.customId.split('|');
    const asEmbed   = asEmbedStr === '1' ? 1 : 0;
    const threshold = Math.min(50, Math.max(1, parseInt(thrStr, 10) || 3));
    const content   = unescapeNl(interaction.fields.getTextInputValue('content')).trim();
    if (!content) return interaction.editReply('❌ 문구가 비어 있습니다.');

    try {
      await sticky.setBoard(interaction.guildId, channelId, content, {
        asEmbed, threshold, createdBy: interaction.user.id,
      });
    } catch (e) {
      return interaction.editReply('❌ 설정 실패: ' + e.message);
    }

    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle('📌 스티키 설정 완료')
      .addFields(
        { name: '채널',   value: `<#${channelId}>`, inline: true },
        { name: '표시',   value: asEmbed ? '임베드 카드' : '일반 텍스트', inline: true },
        { name: '갱신주기', value: `채팅 ${threshold}개마다`, inline: true },
        { name: '문구',   value: content.length > 1000 ? content.slice(0, 1000) + '…' : content, inline: false },
      )
      .setFooter({ text: '채널 하단에 게시했습니다. 채팅이 쌓이면 자동으로 다시 내려갑니다.' });
    return interaction.editReply({ embeds: [embed] });
  },
};
