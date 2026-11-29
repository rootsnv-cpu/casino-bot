'use strict';

const { ContextMenuCommandBuilder, ApplicationCommandType, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { getGuildBundle } = require('../database');
const { tq } = require('../ticket-db');
const tickets = require('../tickets');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new ContextMenuCommandBuilder().setName('이 메시지로 티켓 열기').setType(ApplicationCommandType.Message),

  async execute(interaction) {
    const { db } = getGuildBundle(interaction.guildId);
    const q = tq(db);
    const panel = q.listPanels.all()[0];
    if (!panel) return interaction.reply({ content: '❌ 먼저 `/티켓설정 자동설치`로 패널을 만들어주세요.', flags: 64 });

    // 권한: ticket_msgticket_perm (all/staff/admin, 기본 staff)
    const perm = (getGuildBundle(interaction.guildId).queries.getSetting.get('ticket_msgticket_perm') || {}).value || 'staff';
    const isAdmin = interaction.user.id === OWNER_ID || interaction.member?.permissions.has(PermissionFlagsBits.Administrator);
    const isStaff = tickets.isStaff(interaction.member, panel, q);
    if (perm === 'admin' && !isAdmin) return interaction.reply({ content: '❌ 관리자만 쓸 수 있어요.', flags: 64 });
    if (perm === 'staff' && !isStaff && !isAdmin) return interaction.reply({ content: '❌ 상담원만 쓸 수 있어요.', flags: 64 });

    const msg = interaction.targetMessage;
    await interaction.deferReply({ flags: 64 });
    const res = await tickets.createTicketChannel(interaction, panel, null);
    if (res.error) return interaction.editReply(res.error);

    // 인용 임베드
    const link = `https://discord.com/channels/${interaction.guildId}/${msg.channelId}/${msg.id}`;
    const quote = new EmbedBuilder().setColor(0xED4245).setTitle('🚩 신고/인용된 메시지')
      .setAuthor({ name: msg.author.tag, iconURL: msg.author.displayAvatarURL?.() })
      .setDescription((msg.content || '(내용 없음)').slice(0, 2000))
      .addFields({ name: '원본', value: `[메시지로 이동](${link}) · 작성자 <@${msg.author.id}>` })
      .setTimestamp(msg.createdTimestamp);
    await res.channel.send({ embeds: [quote] }).catch(() => {});

    // 원 작성자를 티켓에 추가(perms + 참여자)
    try { await res.channel.permissionOverwrites.edit(msg.author.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }); q.addPart.run(res.ticketId, msg.author.id, 0); } catch (_) {}

    return interaction.editReply(`✅ 이 메시지로 티켓 #${res.no} 을 열었어요 → <#${res.channel.id}>`);
  },
};
