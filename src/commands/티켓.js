'use strict';

const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { getGuildBundle } = require('../database');
const { tq } = require('../ticket-db');
const tickets = require('../tickets');

function Q(i) { return tq(getGuildBundle(i.guildId).db); }
function ticketHere(i, q) { return q.getTicketByChannel.get(i.channelId); }

module.exports = {
  data: new SlashCommandBuilder()
    .setName('티켓')
    .setDescription('티켓 열기/닫기 및 관리')
    .addSubcommand(s => s.setName('열기').setDescription('명령어로 티켓 열기')
      .addIntegerOption(o => o.setName('패널').setDescription('열 패널').setRequired(true).setAutocomplete(true)))
    .addSubcommand(s => s.setName('닫기').setDescription('이 티켓을 닫기')
      .addStringOption(o => o.setName('사유').setDescription('닫기 사유').setRequired(false).setAutocomplete(true)))
    .addSubcommand(s => s.setName('클레임').setDescription('이 티켓을 내가 담당'))
    .addSubcommand(s => s.setName('클레임해제').setDescription('담당 해제'))
    .addSubcommand(s => s.setName('넘기기').setDescription('다른 상담원에게 담당 이관')
      .addUserOption(o => o.setName('상담원').setDescription('이관할 상담원').setRequired(true)))
    .addSubcommand(s => s.setName('추가').setDescription('이 티켓에 유저/역할 추가')
      .addMentionableOption(o => o.setName('대상').setDescription('추가할 유저 또는 역할').setRequired(true)))
    .addSubcommand(s => s.setName('제외').setDescription('이 티켓에서 유저/역할 제외')
      .addMentionableOption(o => o.setName('대상').setDescription('제외할 유저 또는 역할').setRequired(true)))
    .addSubcommand(s => s.setName('이름변경').setDescription('이 티켓 채널 이름 변경')
      .addStringOption(o => o.setName('이름').setDescription('새 이름').setRequired(true)))
    .addSubcommand(s => s.setName('맨위로').setDescription('티켓 첫 메시지로 가는 링크'))
    .addSubcommand(s => s.setName('메모').setDescription('상담원 전용 비공개 스레드 생성'))
    .addSubcommand(s => s.setName('닫기요청').setDescription('작성자에게 닫기 동의를 요청(무응답 시 자동 닫기)')
      .addNumberOption(o => o.setName('자동닫힘시간').setDescription('이 시간(시간) 뒤 자동 닫힘(0=수동)').setRequired(false).setMinValue(0))
      .addStringOption(o => o.setName('사유').setDescription('사유').setRequired(false)))
    .addSubcommand(s => s.setName('패널변경').setDescription('이 티켓의 패널(카테고리·지원팀) 변경')
      .addIntegerOption(o => o.setName('패널').setDescription('바꿀 패널').setRequired(true).setAutocomplete(true))),

  async autocomplete(interaction) {
    const sub = interaction.options.getSubcommand();
    const q = Q(interaction);
    if (sub === '열기' || sub === '패널변경') {
      const panels = q.listPanels.all().filter(p => sub === '패널변경' || p.allow_cmd_open !== 0);
      return interaction.respond(panels.slice(0, 25).map(p => ({ name: `#${p.id} ${p.name || '패널'}`, value: p.id }))).catch(() => {});
    }
    if (sub === '닫기') {
      const t = ticketHere(interaction, q);
      const panel = t ? q.getPanel.get(t.panel_id) : null;
      const reasons = panel ? String(panel.close_reasons || '').split(',').map(x => x.trim()).filter(Boolean) : [];
      return interaction.respond(reasons.slice(0, 25).map(r => ({ name: r, value: r }))).catch(() => {});
    }
    return interaction.respond([]).catch(() => {});
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const q = Q(interaction);

    if (sub === '열기') {
      const panelId = interaction.options.getInteger('패널');
      const panel = q.getPanel.get(panelId);
      if (!panel) return interaction.reply({ content: '❌ 그 패널이 없어요.', flags: 64 });
      if (panel.allow_cmd_open === 0) return interaction.reply({ content: '❌ 이 패널은 명령어로 열 수 없어요. 패널 버튼을 눌러주세요.', flags: 64 });
      return tickets.openTicket(interaction, panelId);
    }

    // 이하 티켓 채널 내에서만
    const t = ticketHere(interaction, q);
    if (!t) return interaction.reply({ content: '❌ 이 명령어는 티켓 채널에서만 쓸 수 있어요.', flags: 64 });
    const panel = q.getPanel.get(t.panel_id) || {};
    const staff = tickets.isStaff(interaction.member, panel, q);

    if (sub === '닫기') {
      const reason = interaction.options.getString('사유') || null;
      if (!(staff || (t.opener_id === interaction.user.id && panel.allow_user_close))) return interaction.reply({ content: '❌ 닫을 권한이 없어요.', flags: 64 });
      return tickets.doClose(interaction, t.id, reason);
    }

    if (sub === '클레임' || sub === '클레임해제') {
      if (!staff) return interaction.reply({ content: '❌ 상담원만 가능해요.', flags: 64 });
      if (sub === '클레임') { if (t.claimed_by && t.claimed_by !== interaction.user.id) return interaction.reply({ content: `이미 <@${t.claimed_by}> 담당 중이에요.`, flags: 64 }); q.setClaim.run(interaction.user.id, t.id); return interaction.reply(`🙋 <@${interaction.user.id}> 님이 담당해요.`); }
      q.setClaim.run(null, t.id); return interaction.reply('클레임을 해제했어요.');
    }

    if (sub === '넘기기') {
      if (!staff) return interaction.reply({ content: '❌ 상담원만 가능해요.', flags: 64 });
      const target = interaction.options.getUser('상담원');
      const tm = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!tm || !tickets.isStaff(tm, panel, q)) return interaction.reply({ content: '❌ 상대가 상담원이 아니에요.', flags: 64 });
      q.setClaim.run(target.id, t.id);
      return interaction.reply(`🔁 담당을 <@${target.id}> 님에게 넘겼어요.`);
    }

    if (sub === '추가' || sub === '제외') {
      if (!staff) return interaction.reply({ content: '❌ 상담원만 가능해요.', flags: 64 });
      const m = interaction.options.getMentionable('대상');
      const id = m.id; const isRole = !m.user;
      try {
        if (sub === '추가') { await interaction.channel.permissionOverwrites.edit(id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }); q.addPart.run(t.id, id, isRole ? 1 : 0); }
        else { await interaction.channel.permissionOverwrites.delete(id).catch(() => {}); q.delPart.run(t.id, id); }
      } catch (e) { return interaction.reply({ content: '❌ 권한 변경 실패: ' + e.message, flags: 64 }); }
      return interaction.reply(`✅ ${isRole ? `<@&${id}>` : `<@${id}>`} 을(를) 티켓에서 ${sub === '추가' ? '추가' : '제외'}했어요.`);
    }

    if (sub === '이름변경') {
      if (!staff) return interaction.reply({ content: '❌ 상담원만 가능해요.', flags: 64 });
      const name = interaction.options.getString('이름').slice(0, 90);
      try { await interaction.channel.setName(name); } catch (e) { return interaction.reply({ content: '❌ 이름 변경 실패: ' + e.message, flags: 64 }); }
      return interaction.reply(`✅ 채널 이름을 **${name}** 로 바꿨어요.`);
    }

    if (sub === '맨위로') {
      const link = `https://discord.com/channels/${interaction.guildId}/${interaction.channelId}/0`;
      const first = `https://discord.com/channels/${interaction.guildId}/${interaction.channelId}`;
      const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('첫 메시지로').setStyle(ButtonStyle.Link).setURL(first));
      return interaction.reply({ content: '⬆️ 티켓 맨 위로 이동', components: [row], flags: 64 });
    }

    if (sub === '메모') {
      if (!staff) return interaction.reply({ content: '❌ 상담원만 가능해요.', flags: 64 });
      try {
        const thread = await interaction.channel.threads.create({ name: `메모-${t.ticket_no}`, type: ChannelType.PrivateThread, invitable: false });
        await thread.send('🗒️ 상담원 전용 메모 스레드예요. 여기 내용은 유저에게 보이지 않아요.');
        return interaction.reply({ content: `✅ 비공개 메모 스레드를 만들었어요 → <#${thread.id}>`, flags: 64 });
      } catch (e) { return interaction.reply({ content: '❌ 스레드 생성 실패(서버가 비공개 스레드를 지원해야 해요): ' + e.message, flags: 64 }); }
    }

    if (sub === '닫기요청') {
      if (!staff) return interaction.reply({ content: '❌ 상담원만 가능해요.', flags: 64 });
      const hours = interaction.options.getNumber('자동닫힘시간') || 0;
      const reason = interaction.options.getString('사유') || '';
      return tickets.requestClose(interaction, hours, reason);
    }

    if (sub === '패널변경') {
      if (!staff) return interaction.reply({ content: '❌ 상담원만 가능해요.', flags: 64 });
      const newId = interaction.options.getInteger('패널');
      const np = q.getPanel.get(newId);
      if (!np) return interaction.reply({ content: '❌ 그 패널이 없어요.', flags: 64 });
      await interaction.deferReply();
      const ch = interaction.channel;
      try {
        if (np.category_id) await ch.setParent(np.category_id, { lockPermissions: false }).catch(() => {});
        // 새 패널 지원팀 보기/쓰기 권한 부여
        for (const rid of String(np.support_roles || '').split(',').map(x => x.trim()).filter(Boolean)) {
          if (interaction.guild.roles.cache.get(rid)) await ch.permissionOverwrites.edit(rid, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }).catch(() => {});
        }
      } catch (e) { return interaction.editReply('❌ 채널 이동/권한 변경 실패: ' + e.message); }
      q.setPanelOf.run(newId, t.id);
      // 클레임한 사람이 새 패널 상담원이 아니면 클레임 해제
      let unclaimed = '';
      if (t.claimed_by) {
        const cm = await interaction.guild.members.fetch(t.claimed_by).catch(() => null);
        if (!cm || !tickets.isStaff(cm, np, q)) { q.setClaim.run(null, t.id); unclaimed = ' (담당자가 새 패널 권한이 없어 클레임 해제됨)'; }
      }
      return interaction.editReply(`✅ 패널을 **${np.name || newId}** 로 변경했어요.${unclaimed}`);
    }
  },
};
