'use strict';

// ─────────────────────────────────────────────────────────────
//  티켓 시스템 코어 — 패널/열기/폼/클레임/닫기/트랜스크립트/피드백
//  영속 customId(ticket_*/tk_*/mp_*/tkfb_*) → 재시작해도 버튼 동작.
//  길드별 DB(ticket-db). 한국어 존댓말 톤.
// ─────────────────────────────────────────────────────────────

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  PermissionFlagsBits, ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder,
} = require('discord.js');
const { getGuildBundle } = require('./database');
const { tq } = require('./ticket-db');
const transcript = require('./ticket-transcript');

const PERM = PermissionFlagsBits;
const STYLE = { 1: ButtonStyle.Primary, 2: ButtonStyle.Secondary, 3: ButtonStyle.Success, 4: ButtonStyle.Danger };
function bundle(guildId) { return getGuildBundle(guildId); }
function csv(s) { return String(s || '').split(',').map(x => x.trim()).filter(Boolean); }
function color(c) { try { return c || '#5865F2'; } catch { return '#5865F2'; } }
function kstTime(ms) { const d = new Date(ms + 9 * 3600000); const p = n => n < 10 ? '0' + n : '' + n; return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; }
// 운영시간 판정: hours_json 비어있으면 null(제한없음), 해당 요일 미설정이면 false(닫힘), 범위내면 true
const _DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function inOperatingHours(hoursJson) {
  let h; try { h = JSON.parse(hoursJson || '{}'); } catch { return null; }
  if (!h || !Object.keys(h).length) return null;
  const now = new Date(Date.now() + 9 * 3600000); // KST
  const day = _DOW[now.getUTCDay()]; const hr = now.getUTCHours();
  const win = h[day];
  if (!win) return false;
  return hr >= win[0] && hr < win[1];
}

// 플레이스홀더 치환
function fill(tmpl, ctx) {
  return String(tmpl || '')
    .replace(/{유저}/g, ctx.userMention || '').replace(/{유저명}/g, ctx.userName || '')
    .replace(/{티켓번호}/g, ctx.ticketNo != null ? ctx.ticketNo : '').replace(/{패널}/g, ctx.panelName || '')
    .replace(/{서버}/g, ctx.guildName || '').replace(/{열린시각}/g, ctx.openedAt || '')
    .replace(/{클레임한사람}/g, ctx.claimer || '').replace(/{평균별점}/g, ctx.avgStars || '').replace(/{별점수}/g, ctx.starCount || '');
}

// 스태프(상담원/관리자) 판정: 관리자 권한 || 패널 지원역할 보유 || ticket_staff 등록 역할/유저
function isStaff(member, panel, q) {
  if (!member) return false;
  if (member.permissions?.has(PERM.Administrator)) return true;
  if (member.permissions?.has(PERM.ManageGuild)) return true;
  const supportRoles = panel ? csv(panel.support_roles) : [];
  if (supportRoles.some(r => member.roles.cache.has(r))) return true;
  try {
    for (const s of q.listStaff.all()) {
      if (s.is_role) { if (member.roles.cache.has(s.target_id)) return true; }
      else if (s.target_id === member.id) return true;
    }
  } catch (_) {}
  return false;
}
function isBlacklisted(member, q) {
  try {
    const direct = q.getBlacklist.get(member.id);
    if (direct) return true;
    for (const b of q.listBlacklist.all()) if (b.is_role && member.roles.cache.has(b.target_id)) return true;
  } catch (_) {}
  return false;
}

// ── 패널 임베드 + 버튼 ──
function panelEmbed(panel) {
  const e = new EmbedBuilder().setTitle(panel.embed_title || '문의하기').setDescription(panel.embed_desc || '아래 버튼을 눌러주세요.').setColor(color(panel.embed_color));
  if (panel.thumb_url) try { e.setThumbnail(panel.thumb_url); } catch (_) {}
  if (panel.image_url) try { e.setImage(panel.image_url); } catch (_) {}
  return e;
}
function panelButton(panel) {
  const b = new ButtonBuilder().setCustomId('ticket_open_' + panel.id).setLabel(panel.btn_label || '티켓 열기').setStyle(STYLE[panel.btn_style] || ButtonStyle.Primary);
  if (panel.btn_emoji) { try { b.setEmoji(panel.btn_emoji); } catch (_) {} }
  return new ActionRowBuilder().addComponents(b);
}

// 패널 게시(없으면 생성, 있으면 수정 재전송)
async function postPanel(client, guildId, panelId, targetChannel) {
  const q = tq(bundle(guildId).db);
  const panel = q.getPanel.get(panelId);
  if (!panel) return null;
  const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return null;
  let channel = targetChannel;
  if (!channel && panel.post_channel_id) channel = guild.channels.cache.get(panel.post_channel_id) || await guild.channels.fetch(panel.post_channel_id).catch(() => null);
  if (!channel) return null;
  const payload = { embeds: [panelEmbed(panel)], components: [panelButton(panel)] };
  // 기존 메시지 수정 시도
  if (panel.message_id && channel.id === panel.post_channel_id) {
    const old = await channel.messages.fetch(panel.message_id).catch(() => null);
    if (old) { await old.edit(payload).catch(() => {}); return old; }
  }
  const msg = await channel.send(payload);
  q.setPanelMsg.run(channel.id, msg.id, panelId);
  return msg;
}

// ── 멀티패널 게시 ──
//  items: [{panel_id, label, emoji, desc}] (label/emoji/desc는 패널값 덮어쓰기 가능)
async function postMultipanel(client, guildId, multiId, targetChannel) {
  const { StringSelectMenuBuilder } = require('discord.js');
  const { db } = bundle(guildId); const q = tq(db);
  const mp = q.getMulti.get(multiId);
  if (!mp) return null;
  const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return null;
  let channel = targetChannel;
  if (!channel && mp.post_channel_id) channel = guild.channels.cache.get(mp.post_channel_id) || await guild.channels.fetch(mp.post_channel_id).catch(() => null);
  if (!channel) return null;
  let items = []; try { items = JSON.parse(mp.items_json || '[]'); } catch (_) {}
  const emb = new EmbedBuilder().setTitle(mp.embed_title || '문의 센터').setDescription(mp.embed_desc || '원하는 항목을 선택해주세요.').setColor(color(mp.embed_color));
  const components = [];
  if (mp.style === 'dropdown') {
    const menu = new StringSelectMenuBuilder().setCustomId('mp_select_' + multiId).setPlaceholder('문의 유형 선택');
    for (const it of items.slice(0, 25)) {
      const panel = q.getPanel.get(it.panel_id); if (!panel) continue;
      const opt = { label: (it.label || panel.name || ('패널 ' + it.panel_id)).slice(0, 100), value: String(it.panel_id) };
      if (it.desc) opt.description = String(it.desc).slice(0, 100);
      if (it.emoji) opt.emoji = it.emoji;
      menu.addOptions(opt);
    }
    components.push(new ActionRowBuilder().addComponents(menu));
  } else {
    let row = new ActionRowBuilder();
    let n = 0;
    for (const it of items.slice(0, 25)) {
      const panel = q.getPanel.get(it.panel_id); if (!panel) continue;
      const b = new ButtonBuilder().setCustomId('mp_open_' + it.panel_id).setLabel((it.label || panel.name || ('패널 ' + it.panel_id)).slice(0, 80)).setStyle(STYLE[panel.btn_style] || ButtonStyle.Primary);
      if (it.emoji) { try { b.setEmoji(it.emoji); } catch (_) {} }
      row.addComponents(b); n++;
      if (n % 5 === 0) { components.push(row); row = new ActionRowBuilder(); }
    }
    if (row.components.length) components.push(row);
  }
  const payload = { embeds: [emb], components };
  if (mp.message_id && channel.id === mp.post_channel_id) {
    const old = await channel.messages.fetch(mp.message_id).catch(() => null);
    if (old) { await old.edit(payload).catch(() => {}); return old; }
  }
  const msg = await channel.send(payload);
  q.setMultiMsg.run(channel.id, msg.id, multiId);
  return msg;
}

// ── 티켓 열기 ──
async function openTicket(interaction, panelId) {
  const guildId = interaction.guildId;
  const { db } = bundle(guildId);
  const q = tq(db);
  const panel = q.getPanel.get(panelId);
  if (!panel) return interaction.reply({ content: '❌ 패널 설정을 찾을 수 없어요.', flags: 64 });
  const member = interaction.member;

  // 블랙리스트
  if (isBlacklisted(member, q)) return interaction.reply({ content: '🚫 티켓을 열 수 없도록 제한되어 있어요.', flags: 64 });
  const staff = isStaff(member, panel, q);

  // 운영시간(Asia/Seoul) — 설정돼 있고 시간 외면 비상담원 거부
  if (!staff && panel.hours_json) {
    const oh = inOperatingHours(panel.hours_json);
    if (oh === false) return interaction.reply({ content: '🕗 지금은 문의 운영시간이 아니에요. 운영시간에 다시 열어주세요.', flags: 64 });
  }

  // 서버 전체 / 패널별 동시 티켓 제한 (상담원 면제)
  if (!staff) {
    const serverMax = parseInt((q && bundle(guildId).queries.getSetting.get('ticket_server_max') || {}).value) || 10;
    if (q.openByUser.get(member.id).c >= serverMax) return interaction.reply({ content: `⚠️ 이미 열어둔 티켓이 너무 많아요 (최대 ${serverMax}개). 기존 티켓을 닫고 다시 시도해주세요.`, flags: 64 });
    const pmax = panel.max_per_user || 0;
    if (pmax > 0 && q.openByUserPanel.get(member.id, panelId).c >= pmax) return interaction.reply({ content: `⚠️ 이 문의 유형은 동시에 ${pmax}개까지만 열 수 있어요.`, flags: 64 });
    // 쿨타임
    if (panel.cooldown_sec > 0) {
      const last = q.lastOpenByUserPanel.get(member.id, panelId);
      if (last && (Date.now() / 1000 - last.opened_at) < panel.cooldown_sec) {
        const wait = Math.ceil(panel.cooldown_sec - (Date.now() / 1000 - last.opened_at));
        return interaction.reply({ content: `⏳ 잠시 후에 다시 열 수 있어요 (${wait}초 남음).`, flags: 64 });
      }
    }
  }

  // 폼이 연결돼 있으면 모달 먼저
  if (panel.form_id) {
    const form = q.getForm.get(panel.form_id);
    const questions = form ? q.listQuestions.all(panel.form_id) : [];
    if (questions.length) {
      const modal = new ModalBuilder().setCustomId('ticket_formmodal_' + panelId).setTitle((form.name || '문의 양식').slice(0, 45));
      questions.slice(0, 5).forEach((qq) => {
        const input = new TextInputBuilder().setCustomId('q_' + qq.idx).setLabel(qq.label.slice(0, 45))
          .setStyle(qq.style === 'para' ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(!!qq.required);
        if (qq.min_len) input.setMinLength(qq.min_len);
        if (qq.max_len) input.setMaxLength(qq.max_len);
        if (qq.placeholder) input.setPlaceholder(qq.placeholder.slice(0, 100));
        modal.addComponents(new ActionRowBuilder().addComponents(input));
      });
      return interaction.showModal(modal);
    }
  }

  await interaction.deferReply({ flags: 64 });
  const res = await createTicketChannel(interaction, panel, null);
  if (res.error) return interaction.editReply(res.error);
  return interaction.editReply(`✅ 티켓이 열렸어요! → <#${res.channel.id}>`);
}

// 카테고리 선택(꽉 차면 오버플로)
async function pickCategory(guild, panel) {
  let catId = panel.category_id;
  if (catId) {
    const cat = guild.channels.cache.get(catId);
    if (cat) {
      const count = guild.channels.cache.filter(c => c.parentId === catId).size;
      if (count >= 50 && panel.overflow_category) catId = panel.overflow_category;
    }
  }
  return catId || null;
}

function buildChannelName(panel, no, member) {
  const uname = (member.user.username || 'user').toLowerCase().replace(/[^a-z0-9가-힣._-]/g, '').slice(0, 20) || 'user';
  switch (panel.name_scheme) {
    case 'num':  return `티켓-${no}`;
    case 'user': return `티켓-${uname}`;
    case 'custom': return fill(panel.name_custom || '티켓-{티켓번호}', { ticketNo: no, userName: uname }).slice(0, 90) || `티켓-${no}`;
    case 'numuser':
    default: return `티켓-${no}-${uname}`;
  }
}

async function createTicketChannel(interaction, panel, formAnswers) {
  const guild = interaction.guild;
  const { db } = bundle(guild.id);
  const q = tq(db);
  const member = interaction.member;
  const no = q.nextTicketNo.get().n;
  const me = guild.members.me;

  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PERM.ViewChannel] },
    { id: member.id, allow: [PERM.ViewChannel, PERM.SendMessages, PERM.ReadMessageHistory, PERM.AttachFiles, PERM.EmbedLinks] },
  ];
  if (me) overwrites.push({ id: me.id, allow: [PERM.ViewChannel, PERM.SendMessages, PERM.ReadMessageHistory, PERM.ManageChannels, PERM.ManageMessages, PERM.EmbedLinks, PERM.AttachFiles] });
  for (const rid of csv(panel.support_roles)) if (guild.roles.cache.get(rid)) overwrites.push({ id: rid, allow: [PERM.ViewChannel, PERM.SendMessages, PERM.ReadMessageHistory, PERM.AttachFiles, PERM.EmbedLinks] });

  let channel;
  try {
    channel = await guild.channels.create({
      name: buildChannelName(panel, no, member),
      type: ChannelType.GuildText,
      parent: await pickCategory(guild, panel),
      permissionOverwrites: overwrites,
      topic: `티켓 #${no} · 연 사람: ${member.user.tag} (${member.id}) · 패널:${panel.name || panel.id}`,
    });
  } catch (e) {
    return { error: `❌ 티켓 채널 생성 실패: ${e.message} (봇에 채널 관리 권한과 카테고리 접근이 필요해요)` };
  }

  const info = q.insertTicket.run(no, panel.id, channel.id, member.id, formAnswers ? JSON.stringify(formAnswers) : null);
  const ticketId = info.lastInsertRowid;

  // 환영 임베드
  const ctx = { userMention: `<@${member.id}>`, userName: member.displayName, ticketNo: no, panelName: panel.name || '문의', guildName: guild.name, openedAt: kstTime(Date.now()) };
  const emb = new EmbedBuilder().setTitle(fill(panel.welcome_title, ctx) || '문의 접수').setDescription(fill(panel.welcome_desc, ctx)).setColor(color(panel.welcome_color));
  if (panel.welcome_footer) emb.setFooter({ text: fill(panel.welcome_footer, ctx) });
  if (panel.welcome_fields) { try { const fs = JSON.parse(panel.welcome_fields); if (Array.isArray(fs)) emb.addFields(fs.map(f => ({ name: fill(f.name, ctx), value: fill(f.value, ctx), inline: !!f.inline }))); } catch (_) {} }

  const btns = [
    new ButtonBuilder().setCustomId('ticket_close_' + ticketId).setLabel('닫기').setStyle(ButtonStyle.Danger).setEmoji('🔒'),
    new ButtonBuilder().setCustomId('ticket_reason_' + ticketId).setLabel('사유 쓰고 닫기').setStyle(ButtonStyle.Secondary),
  ];
  if (!panel.claim_hide) btns.push(new ButtonBuilder().setCustomId('ticket_claim_' + ticketId).setLabel('클레임').setStyle(ButtonStyle.Success).setEmoji('🙋'));
  const row = new ActionRowBuilder().addComponents(btns);

  await channel.send({ content: `<@${member.id}>`, embeds: [emb], components: [row] }).catch(() => {});

  // 폼 답변 임베드
  if (formAnswers && Object.keys(formAnswers).length) {
    const fe = new EmbedBuilder().setTitle('📝 제출한 내용').setColor(color(panel.welcome_color));
    fe.addFields(Object.entries(formAnswers).map(([k, v]) => ({ name: k.slice(0, 256), value: (v || '-').slice(0, 1024) })));
    await channel.send({ embeds: [fe] }).catch(() => {});
  }

  // 멘션(핑) — 설정 시 역할/유저 핑, mention_delete면 고스트핑
  const mentions = csv(panel.mention_ids);
  if (mentions.length) {
    const txt = mentions.map(id => guild.roles.cache.get(id) ? `<@&${id}>` : `<@${id}>`).join(' ');
    const m = await channel.send(txt).catch(() => null);
    if (m && panel.mention_delete) setTimeout(() => m.delete().catch(() => {}), 1500);
  }

  // 자동닫기 예약(열고 N시간 무응답) — P4 스케줄러가 처리
  scheduleAutoclose(db, q, ticketId, panel);

  return { channel, ticketId, no };
}

// ── 자동닫기 예약(열림/무응답/유휴) ──
function scheduleAutoclose(db, q, ticketId, panel) {
  try {
    q.delSchedForTicket.run(ticketId, 'autoclose');
    const hrs = panel.autoclose_noresp_hours || panel.autoclose_idle_hours || 0;
    if (hrs > 0) q.addSched.run(ticketId, 'autoclose', Math.floor(Date.now() / 1000) + hrs * 3600, JSON.stringify({ kind: panel.autoclose_noresp_hours ? 'noresp' : 'idle' }));
  } catch (_) {}
}

// ── 통합 인터랙션 라우터 ──
async function handleInteraction(interaction) {
  const id = interaction.customId || '';

  // 폼 모달 제출 → 티켓 생성
  if (interaction.isModalSubmit() && id.startsWith('ticket_formmodal_')) {
    const panelId = parseInt(id.slice('ticket_formmodal_'.length));
    const { db } = bundle(interaction.guildId); const q = tq(db);
    const panel = q.getPanel.get(panelId);
    if (!panel) return interaction.reply({ content: '❌ 패널을 찾을 수 없어요.', flags: 64 });
    const questions = q.listQuestions.all(panel.form_id);
    const answers = {};
    for (const qq of questions.slice(0, 5)) { try { answers[qq.label] = interaction.fields.getTextInputValue('q_' + qq.idx); } catch (_) {} }
    await interaction.deferReply({ flags: 64 });
    const res = await createTicketChannel(interaction, panel, answers);
    if (res.error) return interaction.editReply(res.error);
    return interaction.editReply(`✅ 티켓이 열렸어요! → <#${res.channel.id}>`);
  }

  // 닫기 사유 모달 제출
  if (interaction.isModalSubmit() && id.startsWith('ticket_reasonmodal_')) {
    const ticketId = parseInt(id.slice('ticket_reasonmodal_'.length));
    let reason = ''; try { reason = interaction.fields.getTextInputValue('reason'); } catch (_) {}
    return doClose(interaction, ticketId, reason || '사유 없음');
  }

  // 피드백 한줄 후기 모달
  if (interaction.isModalSubmit() && id.startsWith('ticket_fbcomment_')) {
    const fbId = parseInt(id.slice('ticket_fbcomment_'.length));
    let comment = ''; try { comment = interaction.fields.getTextInputValue('comment'); } catch (_) {}
    // 피드백은 열었던 길드 DB가 필요 — DM이라 guildId 없음. meta에 길드 저장 불가 → 생략 처리(스타만 저장됨)
    return interaction.reply({ content: '소중한 후기 고마워요! 💙', flags: 64 }).catch(() => {});
  }

  // 멀티패널 드롭다운 선택 → 해당 패널 열기
  if (interaction.isAnySelectMenu() && id.startsWith('mp_select_')) {
    const panelId = parseInt(interaction.values[0]);
    return openTicket(interaction, panelId);
  }

  if (!interaction.isButton()) return;

  // 티켓 열기(단일 패널 / 멀티패널 공통)
  if (id.startsWith('ticket_open_')) return openTicket(interaction, parseInt(id.slice('ticket_open_'.length)));
  if (id.startsWith('mp_open_'))     return openTicket(interaction, parseInt(id.slice('mp_open_'.length)));

  // 피드백 별점
  if (id.startsWith('tkfb_')) return handleFeedback(interaction);

  // 이하 티켓 채널 내 버튼
  const { db } = bundle(interaction.guildId); const q = tq(db);

  if (id.startsWith('ticket_close_'))   return closeFlow(interaction, parseInt(id.slice('ticket_close_'.length)), q);
  if (id.startsWith('ticket_reason_'))  return askReason(interaction, parseInt(id.slice('ticket_reason_'.length)), q);
  if (id.startsWith('ticket_closeconfirm_')) return doClose(interaction, parseInt(id.slice('ticket_closeconfirm_'.length)), null);
  if (id === 'ticket_closecancel')      return interaction.update({ content: '닫기를 취소했어요.', components: [] }).catch(() => {});
  if (id.startsWith('ticket_claim_'))   return claim(interaction, parseInt(id.slice('ticket_claim_'.length)), q, true);
  if (id.startsWith('ticket_unclaim_')) return claim(interaction, parseInt(id.slice('ticket_unclaim_'.length)), q, false);
  // 닫기요청 응답
  if (id.startsWith('ticket_creqyes_')) {
    const tid = parseInt(id.slice('ticket_creqyes_'.length));
    const t = q.getTicket.get(tid); const panel = t ? q.getPanel.get(t.panel_id) : null;
    if (!t || t.status !== 'open') return interaction.reply({ content: '이미 닫힌 티켓이에요.', flags: 64 });
    if (interaction.user.id !== t.opener_id && !isStaff(interaction.member, panel, q)) return interaction.reply({ content: '작성자 또는 상담원만 응답할 수 있어요.', flags: 64 });
    return doClose(interaction, tid, '닫기요청 동의');
  }
  if (id.startsWith('ticket_creqno_')) {
    const tid = parseInt(id.slice('ticket_creqno_'.length));
    const t = q.getTicket.get(tid);
    if (interaction.user.id !== (t && t.opener_id) && !isStaff(interaction.member, q.getPanel.get(t && t.panel_id), q)) return interaction.reply({ content: '작성자 또는 상담원만 응답할 수 있어요.', flags: 64 });
    try { q.delSchedForTicket.run(tid, 'closereq'); } catch (_) {}
    return interaction.update({ content: '🙅 닫기요청을 거절했어요. 티켓은 계속 열려 있어요.', components: [] }).catch(() => {});
  }
}

// 닫기 권한 체크
function canClose(member, ticket, panel, q) {
  if (isStaff(member, panel, q)) return true;
  if (ticket.opener_id === member.id && panel && panel.allow_user_close) return true;
  return false;
}

async function closeFlow(interaction, ticketId, q) {
  const ticket = q.getTicket.get(ticketId);
  if (!ticket || ticket.status !== 'open') return interaction.reply({ content: '이미 닫힌 티켓이에요.', flags: 64 });
  const panel = q.getPanel.get(ticket.panel_id);
  if (!canClose(interaction.member, ticket, panel, q)) return interaction.reply({ content: '❌ 닫을 권한이 없어요.', flags: 64 });
  if (panel && panel.confirm_close) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_closeconfirm_' + ticketId).setLabel('닫기 확인').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('ticket_closecancel').setLabel('취소').setStyle(ButtonStyle.Secondary));
    return interaction.reply({ content: '정말 이 티켓을 닫을까요?', components: [row], flags: 64 });
  }
  return doClose(interaction, ticketId, null);
}

async function askReason(interaction, ticketId, q) {
  const ticket = q.getTicket.get(ticketId);
  if (!ticket || ticket.status !== 'open') return interaction.reply({ content: '이미 닫힌 티켓이에요.', flags: 64 });
  const panel = q.getPanel.get(ticket.panel_id);
  if (!canClose(interaction.member, ticket, panel, q)) return interaction.reply({ content: '❌ 닫을 권한이 없어요.', flags: 64 });
  const modal = new ModalBuilder().setCustomId('ticket_reasonmodal_' + ticketId).setTitle('닫기 사유');
  const input = new TextInputBuilder().setCustomId('reason').setLabel('사유를 적어주세요').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500);
  if (panel && panel.close_reasons) input.setPlaceholder(csv(panel.close_reasons).slice(0, 3).join(' / ').slice(0, 100));
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return interaction.showModal(modal);
}

async function claim(interaction, ticketId, q, on) {
  const ticket = q.getTicket.get(ticketId);
  if (!ticket || ticket.status !== 'open') return interaction.reply({ content: '이미 닫힌 티켓이에요.', flags: 64 });
  const panel = q.getPanel.get(ticket.panel_id);
  if (!isStaff(interaction.member, panel, q)) return interaction.reply({ content: '❌ 상담원만 클레임할 수 있어요.', flags: 64 });
  if (on) {
    if (ticket.claimed_by && ticket.claimed_by !== interaction.user.id) return interaction.reply({ content: `이미 <@${ticket.claimed_by}> 님이 담당 중이에요.`, flags: 64 });
    q.setClaim.run(interaction.user.id, ticketId);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_close_' + ticketId).setLabel('닫기').setStyle(ButtonStyle.Danger).setEmoji('🔒'),
      new ButtonBuilder().setCustomId('ticket_reason_' + ticketId).setLabel('사유 쓰고 닫기').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('ticket_unclaim_' + ticketId).setLabel('클레임 해제').setStyle(ButtonStyle.Secondary));
    await interaction.reply({ content: `🙋 <@${interaction.user.id}> 님이 이 티켓을 담당해요.` }).catch(() => {});
    try { await interaction.message.edit({ components: [row] }); } catch (_) {}
  } else {
    q.setClaim.run(null, ticketId);
    await interaction.reply({ content: '클레임을 해제했어요.' }).catch(() => {});
  }
}

// ── 실제 닫기 ──
async function doClose(interaction, ticketId, reason) {
  const guildId = interaction.guildId;
  const { db } = bundle(guildId); const q = tq(db);
  const ticket = q.getTicket.get(ticketId);
  if (!ticket || ticket.status !== 'open') { try { await interaction.reply({ content: '이미 닫힌 티켓이에요.', flags: 64 }); } catch (_) {} return; }
  const panel = q.getPanel.get(ticket.panel_id) || {};
  const guild = interaction.guild;
  const channel = guild.channels.cache.get(ticket.channel_id) || await guild.channels.fetch(ticket.channel_id).catch(() => null);

  try { if (interaction.isButton()) await interaction.update({ content: '🔒 티켓을 닫는 중이에요...', components: [] }).catch(() => {}); else await interaction.reply({ content: '🔒 티켓을 닫는 중이에요...', flags: 64 }); } catch (_) {}

  const opener = await guild.members.fetch(ticket.opener_id).catch(() => null);
  const meta = {
    ticketNo: ticket.ticket_no, panelName: panel.name || '문의',
    opener: opener ? `${opener.user.tag} (${ticket.opener_id})` : ticket.opener_id,
    closer: `${interaction.user.tag} (${interaction.user.id})`,
    claimer: ticket.claimed_by ? `<@${ticket.claimed_by}>` : '없음',
    openedAt: kstTime(ticket.opened_at * 1000), closedAt: kstTime(Date.now()), reason: reason || ticket.close_reason || '없음',
  };

  // 트랜스크립트 생성 + 전송
  let file = null, count = 0;
  if (channel && panel.save_transcript !== 0) {
    try { const t = await transcript.generate(channel, meta); file = new AttachmentBuilder(t.buffer, { name: t.filename }); count = t.count; } catch (e) { console.error('[Ticket] 트랜스크립트:', e.message); }
  }
  const summary = new EmbedBuilder().setTitle(`🎫 티켓 #${ticket.ticket_no} 종료`).setColor(0x57F287)
    .addFields(
      { name: '패널', value: String(meta.panelName), inline: true },
      { name: '연 사람', value: `<@${ticket.opener_id}>`, inline: true },
      { name: '닫은 사람', value: `<@${interaction.user.id}>`, inline: true },
      { name: '담당', value: meta.claimer, inline: true },
      { name: '메시지 수', value: String(count), inline: true },
      { name: '사유', value: String(meta.reason).slice(0, 1024), inline: false },
    ).setFooter({ text: `열림 ${meta.openedAt} · 닫힘 ${meta.closedAt}` });

  const tchId = panel.transcript_channel;
  if (tchId) {
    const tch = guild.channels.cache.get(tchId) || await guild.channels.fetch(tchId).catch(() => null);
    if (tch && tch.isTextBased()) await tch.send({ embeds: [summary], files: file ? [file] : [] }).catch(() => {});
  }
  // 유저 DM 트랜스크립트(막혀 있으면 조용히 넘어감)
  if (opener) { try { await opener.send({ embeds: [summary], files: file ? [new AttachmentBuilder((await transcript.generate(channel, meta)).buffer, { name: `ticket-${ticket.ticket_no}.html` })] : [] }); } catch (_) {} }

  q.setStatusClosed.run(interaction.user.id, reason || null, ticketId);
  try { q.delSchedForTicket.run(ticketId, 'autoclose'); q.delSchedForTicket.run(ticketId, 'closereq'); } catch (_) {}

  // 피드백 DM(별점) — 패널 설정 시
  if (panel.feedback && opener) {
    const row = new ActionRowBuilder().addComponents([1, 2, 3, 4, 5].map(n =>
      new ButtonBuilder().setCustomId(`tkfb_${guildId}_${ticketId}_${n}`).setLabel('⭐'.repeat(n)).setStyle(ButtonStyle.Secondary)));
    opener.send({ content: `방금 닫힌 **티켓 #${ticket.ticket_no}** 어떠셨나요? 별점을 남겨주세요.`, components: [row] }).catch(() => {});
  }

  if (channel) setTimeout(() => channel.delete('티켓 종료').catch(() => {}), 4000);
}

// ── 피드백 ──
async function handleFeedback(interaction) {
  // customId: tkfb_<guildId>_<ticketId>_<n>
  const parts = interaction.customId.split('_');
  const guildId = parts[1], ticketId = parseInt(parts[2]), stars = parseInt(parts[3]);
  try {
    const { db } = bundle(guildId); const q = tq(db);
    q.addFeedback.run(ticketId, interaction.user.id, stars, null);
  } catch (_) {}
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket_fbcomment_' + ticketId).setLabel('한줄 후기 남기기').setStyle(ButtonStyle.Primary));
  return interaction.update({ content: `${'⭐'.repeat(stars)} 평가 고마워요!`, components: [row] }).catch(() => {});
}

// ── 티켓 채널 메시지 추적(첫 응답/마지막 활동) ──
function onMessage(msg) {
  if (!msg.guild || msg.author.bot) return;
  try {
    const { db } = bundle(msg.guild.id); const q = tq(db);
    const ticket = q.getTicketByChannel.get(msg.channel.id);
    if (!ticket || ticket.status !== 'open') return;
    const now = Math.floor(Date.now() / 1000);
    if (msg.author.id === ticket.opener_id) q.touchUserMsg.run(now, now, ticket.id);
    else { q.touchMsg.run(now, ticket.id); q.setFirstResp.run(now, ticket.id); } // 상담원 첫 응답
  } catch (_) {}
}

// ── 시스템 닫기(인터랙션 없이) — 자동닫기/닫기요청 타임아웃 공용 ──
async function systemClose(client, guildId, ticketId, reason, closerId) {
  const { db } = bundle(guildId); const q = tq(db);
  const ticket = q.getTicket.get(ticketId);
  if (!ticket || ticket.status !== 'open') return;
  const panel = q.getPanel.get(ticket.panel_id) || {};
  const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return;
  const channel = guild.channels.cache.get(ticket.channel_id) || await guild.channels.fetch(ticket.channel_id).catch(() => null);
  const opener = await guild.members.fetch(ticket.opener_id).catch(() => null);
  const meta = {
    ticketNo: ticket.ticket_no, panelName: panel.name || '문의',
    opener: opener ? `${opener.user.tag} (${ticket.opener_id})` : ticket.opener_id,
    closer: closerId ? `<@${closerId}>` : '자동(시스템)',
    claimer: ticket.claimed_by ? `<@${ticket.claimed_by}>` : '없음',
    openedAt: kstTime(ticket.opened_at * 1000), closedAt: kstTime(Date.now()), reason: reason || '없음',
  };
  let file = null, count = 0;
  if (channel && panel.save_transcript !== 0) {
    try { const t = await transcript.generate(channel, meta); file = new AttachmentBuilder(t.buffer, { name: t.filename }); count = t.count; } catch (_) {}
  }
  const summary = new EmbedBuilder().setTitle(`🎫 티켓 #${ticket.ticket_no} 종료(자동)`).setColor(0xFEE75C)
    .addFields(
      { name: '패널', value: String(meta.panelName), inline: true },
      { name: '연 사람', value: `<@${ticket.opener_id}>`, inline: true },
      { name: '사유', value: String(reason || '자동 닫기').slice(0, 1024), inline: false },
    ).setFooter({ text: `열림 ${meta.openedAt} · 닫힘 ${meta.closedAt} · 메시지 ${count}개` });
  if (panel.transcript_channel) {
    const tch = guild.channels.cache.get(panel.transcript_channel) || await guild.channels.fetch(panel.transcript_channel).catch(() => null);
    if (tch && tch.isTextBased()) await tch.send({ embeds: [summary], files: file ? [file] : [] }).catch(() => {});
  }
  if (opener && channel) { try { const t2 = await transcript.generate(channel, meta); await opener.send({ embeds: [summary], files: [new AttachmentBuilder(t2.buffer, { name: `ticket-${ticket.ticket_no}.html` })] }); } catch (_) {} }
  q.setStatusClosed.run(closerId || null, reason || null, ticketId);
  try { q.delSchedForTicket.run(ticketId, 'autoclose'); q.delSchedForTicket.run(ticketId, 'closereq'); } catch (_) {}
  if (channel) setTimeout(() => channel.delete('티켓 자동 종료').catch(() => {}), 3000);
}

// ── 스케줄러: 닫기요청 타임아웃 + 자동닫기(무응답/유휴) ──
function startScheduler(client) {
  const { listGuildDbIds, runWithGuild } = require('./database');
  const tick = async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const gid of listGuildDbIds()) {
      try {
        const { db } = bundle(gid); const q = tq(db);
        // 예약(닫기요청) 만료
        const due = q.dueSched.all(now);
        for (const s of due) {
          q.delSched.run(s.id);
          let meta = {}; try { meta = JSON.parse(s.meta || '{}'); } catch (_) {}
          await systemClose(client, gid, s.ticket_id, meta.reason || '요청 후 응답 없음 — 자동 닫기', null);
        }
        // 자동닫기 동적 스캔
        for (const t of q.listOpen.all()) {
          if (t.no_autoclose) continue; // /티켓설정 자동닫기제외
          const panel = q.getPanel.get(t.panel_id); if (!panel) continue;
          if (panel.autoclose_noresp_hours > 0 && !t.first_response_at && (now - t.opened_at) > panel.autoclose_noresp_hours * 3600) { await systemClose(client, gid, t.id, `${panel.autoclose_noresp_hours}시간 무응답 자동 닫기`, null); continue; }
          if (panel.autoclose_idle_hours > 0 && t.last_msg_at && (now - t.last_msg_at) > panel.autoclose_idle_hours * 3600) { await systemClose(client, gid, t.id, `${panel.autoclose_idle_hours}시간 활동 없음 자동 닫기`, null); }
        }
      } catch (e) { console.error('[Ticket] 스케줄러', gid, e.message); }
    }
  };
  setInterval(tick, 60000).unref?.();
  console.log('[Ticket] 자동닫기/닫기요청 스케줄러 시작');
}

// 서버 이탈 → autoclose_leave 패널 티켓 자동 닫기
async function onMemberRemove(member) {
  try {
    const { db } = bundle(member.guild.id); const q = tq(db);
    for (const t of q.listOpen.all()) {
      if (t.opener_id !== member.id) continue;
      const panel = q.getPanel.get(t.panel_id);
      if (panel && panel.autoclose_leave) await systemClose(member.client, member.guild.id, t.id, '티켓 작성자가 서버를 나감 — 자동 닫기', null);
    }
  } catch (_) {}
}

// 닫기요청 생성(커맨드에서 호출)
async function requestClose(interaction, hours, reason) {
  const { db } = bundle(interaction.guildId); const q = tq(db);
  const t = q.getTicketByChannel.get(interaction.channelId);
  if (!t || t.status !== 'open') return interaction.reply({ content: '❌ 티켓 채널에서만 쓸 수 있어요.', flags: 64 });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket_creqyes_' + t.id).setLabel('닫기 동의').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('ticket_creqno_' + t.id).setLabel('거절').setStyle(ButtonStyle.Secondary));
  if (hours > 0) q.addSched.run(t.id, 'closereq', Math.floor(Date.now() / 1000) + Math.floor(hours * 3600), JSON.stringify({ reason: reason || '닫기요청 자동 승인' }));
  return interaction.reply({ content: `<@${t.opener_id}> 상담원이 이 티켓을 닫으려고 해요.${reason ? `\n사유: ${reason}` : ''}${hours > 0 ? `\n${hours}시간 동안 응답이 없으면 자동으로 닫혀요.` : ''}`, components: [row] });
}

module.exports = {
  postPanel, openTicket, handleInteraction, doClose, systemClose, onMessage, onMemberRemove,
  isStaff, panelEmbed, panelButton, createTicketChannel, scheduleAutoclose, startScheduler, requestClose,
  postMultipanel, inOperatingHours,
};
