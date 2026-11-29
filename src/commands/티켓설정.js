'use strict';

const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { getGuildBundle } = require('../database');
const { tq, updatePanelField } = require('../ticket-db');
const tickets = require('../tickets');

const OWNER_ID = '1476855845454217399';
function isAdmin(i) { return i.user.id === OWNER_ID || (i.member && i.member.permissions.has(PermissionFlagsBits.Administrator)); }
function Q(i) { return tq(getGuildBundle(i.guildId).db); }

module.exports = {
  data: new SlashCommandBuilder()
    .setName('티켓설정')
    .setDescription('[관리자] 티켓 시스템 설정')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('자동설치').setDescription('상담원 역할·티켓 카테고리·기록 채널·기본 패널을 자동 생성'))
    .addSubcommand(s => s.setName('패널만들기').setDescription('새 티켓 패널 생성 후 이 채널에 게시')
      .addStringOption(o => o.setName('이름').setDescription('패널 이름(예: 문의/신고/결제)').setRequired(true))
      .addRoleOption(o => o.setName('상담원역할').setDescription('이 패널 담당 지원팀 역할').setRequired(false))
      .addChannelOption(o => o.setName('카테고리').setDescription('티켓 채널이 생길 카테고리').addChannelTypes(ChannelType.GuildCategory).setRequired(false))
      .addChannelOption(o => o.setName('기록채널').setDescription('트랜스크립트가 저장될 채널').addChannelTypes(ChannelType.GuildText).setRequired(false))
      .addChannelOption(o => o.setName('게시채널').setDescription('패널을 띄울 채널(미입력 시 현재 채널)').addChannelTypes(ChannelType.GuildText).setRequired(false)))
    .addSubcommand(s => s.setName('패널수정').setDescription('패널 항목 수정')
      .addIntegerOption(o => o.setName('패널id').setDescription('패널 ID(목록에서 확인)').setRequired(true))
      .addStringOption(o => o.setName('항목').setDescription('수정할 항목').setRequired(true).addChoices(
        { name: '제목', value: 'embed_title' }, { name: '내용', value: 'embed_desc' }, { name: '색상(#hex)', value: 'embed_color' },
        { name: '버튼문구', value: 'btn_label' }, { name: '버튼색(1~4)', value: 'btn_style' }, { name: '버튼이모지', value: 'btn_emoji' },
        { name: '썸네일URL', value: 'thumb_url' }, { name: '이미지URL', value: 'image_url' },
        { name: '환영제목', value: 'welcome_title' }, { name: '환영내용', value: 'welcome_desc' },
        { name: '채널이름규칙(num/user/numuser)', value: 'name_scheme' }, { name: '쿨타임(초)', value: 'cooldown_sec' },
        { name: '인당최대티켓(0~10)', value: 'max_per_user' }, { name: '유저닫기허용(1/0)', value: 'allow_user_close' },
        { name: '닫기확인(1/0)', value: 'confirm_close' }, { name: '닫기사유목록(csv)', value: 'close_reasons' },
        { name: '피드백별점(1/0)', value: 'feedback' }, { name: '멘션대상(csv)', value: 'mention_ids' }, { name: '멘션삭제(1/0)', value: 'mention_delete' },
        { name: '상담원역할(csv)', value: 'support_roles' }, { name: '카테고리ID', value: 'category_id' }, { name: '기록채널ID', value: 'transcript_channel' },
        { name: '폼ID(0=없음)', value: 'form_id' }, { name: '자동닫기-무응답시간', value: 'autoclose_noresp_hours' }, { name: '자동닫기-유휴시간', value: 'autoclose_idle_hours' },
      )) // 나가면닫기/명령어열기허용 등 나머지 필드는 exe·관리자패널에서 제어(슬래시 choices 25개 제한)
      .addStringOption(o => o.setName('값').setDescription('설정할 값').setRequired(true)))
    .addSubcommand(s => s.setName('패널목록').setDescription('패널 목록 보기'))
    .addSubcommand(s => s.setName('패널재전송').setDescription('패널 메시지를 다시(또는 수정) 게시')
      .addIntegerOption(o => o.setName('패널id').setDescription('패널 ID').setRequired(true))
      .addChannelOption(o => o.setName('채널').setDescription('게시할 채널(미입력 시 기존/현재)').addChannelTypes(ChannelType.GuildText).setRequired(false)))
    .addSubcommand(s => s.setName('패널삭제').setDescription('패널 삭제')
      .addIntegerOption(o => o.setName('패널id').setDescription('패널 ID').setRequired(true)))
    .addSubcommand(s => s.setName('패널복제').setDescription('패널 복제')
      .addIntegerOption(o => o.setName('패널id').setDescription('복제할 패널 ID').setRequired(true)))
    // ── 폼 ──
    .addSubcommand(s => s.setName('폼만들기').setDescription('문의 양식(폼) 생성')
      .addStringOption(o => o.setName('이름').setDescription('폼 이름').setRequired(true)))
    .addSubcommand(s => s.setName('폼질문추가').setDescription('폼에 질문 추가(최대 5개)')
      .addIntegerOption(o => o.setName('폼id').setDescription('폼 ID').setRequired(true))
      .addStringOption(o => o.setName('질문').setDescription('질문 라벨').setRequired(true))
      .addBooleanOption(o => o.setName('긴답').setDescription('긴 답변(여러 줄)').setRequired(false))
      .addBooleanOption(o => o.setName('필수').setDescription('필수 여부(기본 예)').setRequired(false))
      .addIntegerOption(o => o.setName('최소길이').setDescription('최소 글자').setRequired(false))
      .addIntegerOption(o => o.setName('최대길이').setDescription('최대 글자').setRequired(false))
      .addStringOption(o => o.setName('안내문').setDescription('placeholder').setRequired(false)))
    .addSubcommand(s => s.setName('폼목록').setDescription('폼/질문 목록'))
    .addSubcommand(s => s.setName('폼삭제').setDescription('폼 삭제')
      .addIntegerOption(o => o.setName('폼id').setDescription('폼 ID').setRequired(true)))
    // ── 직원/권한 ──
    .addSubcommand(s => s.setName('상담원추가').setDescription('상담원 역할 등록')
      .addRoleOption(o => o.setName('역할').setDescription('상담원 역할').setRequired(true)))
    .addSubcommand(s => s.setName('상담원제거').setDescription('상담원 역할 해제')
      .addRoleOption(o => o.setName('역할').setDescription('상담원 역할').setRequired(true)))
    .addSubcommand(s => s.setName('관리자추가').setDescription('티켓 관리자(유저/역할) 등록')
      .addMentionableOption(o => o.setName('대상').setDescription('유저 또는 역할').setRequired(true)))
    .addSubcommand(s => s.setName('관리자제거').setDescription('티켓 관리자 해제')
      .addMentionableOption(o => o.setName('대상').setDescription('유저 또는 역할').setRequired(true)))
    .addSubcommand(s => s.setName('지원팀만들기').setDescription('지원팀(이름+역할) 등록')
      .addStringOption(o => o.setName('이름').setDescription('팀 이름').setRequired(true))
      .addRoleOption(o => o.setName('역할').setDescription('팀 역할').setRequired(true)))
    .addSubcommand(s => s.setName('직원목록').setDescription('등록된 관리자/상담원/팀 목록'))
    .addSubcommand(s => s.setName('블랙리스트').setDescription('티켓 열기 차단 토글(유저/역할)')
      .addMentionableOption(o => o.setName('대상').setDescription('차단/해제할 유저 또는 역할').setRequired(true)))
    .addSubcommand(s => s.setName('자동닫기제외').setDescription('현재 티켓을 자동 닫기에서 제외/복원'))
    .addSubcommand(s => s.setName('멀티패널만들기').setDescription('여러 패널을 임베드 하나에 버튼/드롭다운으로 묶어 게시')
      .addStringOption(o => o.setName('이름').setDescription('멀티패널 이름').setRequired(true))
      .addStringOption(o => o.setName('패널들').setDescription('묶을 패널 ID들(쉼표로, 예: 1,2,3)').setRequired(true))
      .addStringOption(o => o.setName('스타일').setDescription('표시 방식').setRequired(false).addChoices({ name: '버튼', value: 'buttons' }, { name: '드롭다운', value: 'dropdown' }))
      .addChannelOption(o => o.setName('게시채널').setDescription('게시할 채널(미입력 시 현재)').addChannelTypes(ChannelType.GuildText).setRequired(false)))
    .addSubcommand(s => s.setName('운영시간').setDescription('패널 운영시간 설정(이 시간 외 버튼 비활성, Asia/Seoul)')
      .addIntegerOption(o => o.setName('패널id').setDescription('패널 ID').setRequired(true))
      .addStringOption(o => o.setName('요일').setDescription('요일').setRequired(true).addChoices(
        { name: '월', value: 'mon' }, { name: '화', value: 'tue' }, { name: '수', value: 'wed' }, { name: '목', value: 'thu' },
        { name: '금', value: 'fri' }, { name: '토', value: 'sat' }, { name: '일', value: 'sun' }, { name: '전체해제', value: 'clear' }))
      .addIntegerOption(o => o.setName('시작시').setDescription('시작 시각(0~23)').setRequired(false).setMinValue(0).setMaxValue(23))
      .addIntegerOption(o => o.setName('종료시').setDescription('종료 시각(1~24)').setRequired(false).setMinValue(1).setMaxValue(24))),

  async execute(interaction) {
    if (!isAdmin(interaction)) return interaction.reply({ content: '❌ 관리자만 쓸 수 있어요.', flags: 64 });
    const sub = interaction.options.getSubcommand();
    const q = Q(interaction);
    const guild = interaction.guild;

    if (sub === '자동설치') {
      await interaction.deferReply({ flags: 64 });
      try {
        let support = guild.roles.cache.find(r => r.name === '상담원') || await guild.roles.create({ name: '상담원', color: 0x5865F2, reason: '티켓 상담원' });
        let cat = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name === '🎫 티켓') || await guild.channels.create({ name: '🎫 티켓', type: ChannelType.GuildCategory });
        let tch = guild.channels.cache.find(c => c.name === '티켓-기록') || await guild.channels.create({
          name: '티켓-기록', type: ChannelType.GuildText, parent: cat.id,
          permissionOverwrites: [
            { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
            { id: support.id, allow: [PermissionFlagsBits.ViewChannel] },
          ],
        });
        const info = q.insertPanel.run('문의', interaction.channel.id, cat.id, support.id, tch.id);
        const panelId = info.lastInsertRowid;
        await tickets.postPanel(interaction.client, guild.id, panelId, interaction.channel);
        return interaction.editReply(`✅ 자동설치 완료!\n• 상담원 역할: <@&${support.id}>\n• 카테고리: ${cat.name}\n• 기록 채널: <#${tch.id}>\n• 기본 패널(#${panelId})을 이 채널에 게시했어요. \`/티켓설정 패널수정\`으로 문구를 다듬을 수 있어요.`);
      } catch (e) {
        return interaction.editReply(`❌ 자동설치 실패: ${e.message}\n봇에 **역할 관리 / 채널 관리** 권한이 있는지 확인해주세요.`);
      }
    }

    if (sub === '패널만들기') {
      await interaction.deferReply({ flags: 64 });
      const name = interaction.options.getString('이름');
      const support = interaction.options.getRole('상담원역할');
      const cat = interaction.options.getChannel('카테고리');
      const tch = interaction.options.getChannel('기록채널');
      const post = interaction.options.getChannel('게시채널') || interaction.channel;
      const info = q.insertPanel.run(name, post.id, cat ? cat.id : null, support ? support.id : '', tch ? tch.id : null);
      const panelId = info.lastInsertRowid;
      await tickets.postPanel(interaction.client, guild.id, panelId, post);
      return interaction.editReply(`✅ 패널 **${name}** (#${panelId}) 을 <#${post.id}> 에 게시했어요. 세부 문구는 \`/티켓설정 패널수정 패널id:${panelId}\` 로 바꿔요.`);
    }

    if (sub === '패널수정') {
      const panelId = interaction.options.getInteger('패널id');
      const field = interaction.options.getString('항목');
      let val = interaction.options.getString('값').trim();
      const panel = q.getPanel.get(panelId);
      if (!panel) return interaction.reply({ content: '❌ 그 ID의 패널이 없어요. `/티켓설정 패널목록` 확인.', flags: 64 });
      const intFields = ['btn_style', 'cooldown_sec', 'max_per_user', 'allow_user_close', 'confirm_close', 'feedback', 'mention_delete', 'form_id', 'autoclose_noresp_hours', 'autoclose_idle_hours', 'autoclose_leave', 'allow_cmd_open'];
      let stored = val;
      if (intFields.includes(field)) stored = parseInt(val) || 0;
      try { updatePanelField(getGuildBundle(interaction.guildId).db, panelId, field, stored); }
      catch (e) { return interaction.reply({ content: '❌ ' + e.message, flags: 64 }); }
      await tickets.postPanel(interaction.client, guild.id, panelId).catch(() => {});
      return interaction.reply({ content: `✅ 패널 #${panelId} \`${field}\` → \`${stored}\` 수정 (게시된 패널도 갱신)`, flags: 64 });
    }

    if (sub === '패널목록') {
      const rows = q.listPanels.all();
      if (!rows.length) return interaction.reply({ content: '패널이 없어요. `/티켓설정 자동설치` 또는 `패널만들기`로 시작하세요.', flags: 64 });
      const lines = rows.map(p => `• **#${p.id}** ${p.name || '(이름없음)'} — 게시 ${p.post_channel_id ? `<#${p.post_channel_id}>` : '없음'} · 카테고리 ${p.category_id ? `<#${p.category_id}>` : '없음'} · 상담원 ${csvTag(p.support_roles)}`);
      return interaction.reply({ content: `🎫 **티켓 패널 목록**\n${lines.join('\n')}`, flags: 64 });
    }

    if (sub === '패널재전송') {
      await interaction.deferReply({ flags: 64 });
      const panelId = interaction.options.getInteger('패널id');
      const ch = interaction.options.getChannel('채널');
      const msg = await tickets.postPanel(interaction.client, guild.id, panelId, ch || null);
      return interaction.editReply(msg ? `✅ 패널 #${panelId} 을 다시 게시했어요.` : '❌ 패널을 찾지 못했거나 게시 채널이 없어요.');
    }

    if (sub === '패널삭제') {
      const panelId = interaction.options.getInteger('패널id');
      q.deletePanel.run(panelId);
      return interaction.reply({ content: `✅ 패널 #${panelId} 을 삭제했어요. (이미 게시된 메시지는 수동으로 지워주세요)`, flags: 64 });
    }

    if (sub === '패널복제') {
      const panelId = interaction.options.getInteger('패널id');
      const p = q.getPanel.get(panelId);
      if (!p) return interaction.reply({ content: '❌ 원본 패널이 없어요.', flags: 64 });
      const info = q.insertPanel.run((p.name || '패널') + ' 복제', null, p.category_id, p.support_roles, p.transcript_channel);
      const newId = info.lastInsertRowid;
      // 주요 문구 복사
      for (const f of ['embed_title', 'embed_desc', 'embed_color', 'btn_label', 'btn_style', 'btn_emoji', 'welcome_title', 'welcome_desc', 'name_scheme', 'max_per_user', 'confirm_close', 'feedback']) {
        try { updatePanelField(getGuildBundle(interaction.guildId).db, newId, f, p[f]); } catch (_) {}
      }
      return interaction.reply({ content: `✅ 패널 #${panelId} → #${newId} 로 복제했어요. \`패널재전송 패널id:${newId}\` 로 게시하세요.`, flags: 64 });
    }

    // ── 폼 ──
    if (sub === '폼만들기') {
      const name = interaction.options.getString('이름');
      const info = q.insertForm.run(name);
      return interaction.reply({ content: `✅ 폼 **${name}** (#${info.lastInsertRowid}) 생성. \`폼질문추가 폼id:${info.lastInsertRowid}\` 로 질문을 넣고, \`패널수정 항목:폼ID(0=없음)\` 으로 패널에 연결하세요.`, flags: 64 });
    }
    if (sub === '폼질문추가') {
      const fid = interaction.options.getInteger('폼id');
      if (!q.getForm.get(fid)) return interaction.reply({ content: '❌ 그 폼이 없어요.', flags: 64 });
      const cur = q.listQuestions.all(fid);
      if (cur.length >= 5) return interaction.reply({ content: '❌ 질문은 최대 5개예요.', flags: 64 });
      q.addQuestion.run(fid, cur.length, interaction.options.getString('질문').slice(0, 45),
        interaction.options.getBoolean('긴답') ? 'para' : 'short',
        interaction.options.getBoolean('필수') === false ? 0 : 1,
        interaction.options.getInteger('최소길이') || 0, interaction.options.getInteger('최대길이') || 0,
        (interaction.options.getString('안내문') || '').slice(0, 100));
      return interaction.reply({ content: `✅ 폼 #${fid} 에 질문 추가 (${cur.length + 1}/5)`, flags: 64 });
    }
    if (sub === '폼목록') {
      const forms = q.listForms.all();
      if (!forms.length) return interaction.reply({ content: '폼이 없어요.', flags: 64 });
      const lines = forms.map(fm => { const qs = q.listQuestions.all(fm.id); return `• **#${fm.id}** ${fm.name} — 질문 ${qs.length}개${qs.length ? '\n' + qs.map(x => `   ${x.idx + 1}. ${x.label} (${x.style === 'para' ? '긴답' : '짧은답'}${x.required ? '·필수' : ''})`).join('\n') : ''}`; });
      return interaction.reply({ content: `📝 **폼 목록**\n${lines.join('\n')}`, flags: 64 });
    }
    if (sub === '폼삭제') {
      const fid = interaction.options.getInteger('폼id');
      q.delQuestions.run(fid); q.deleteForm.run(fid);
      return interaction.reply({ content: `✅ 폼 #${fid} 삭제.`, flags: 64 });
    }

    // ── 직원/권한 ──
    if (sub === '상담원추가') { const r = interaction.options.getRole('역할'); q.addStaff.run('support', r.id, 1, ''); return interaction.reply({ content: `✅ 상담원 역할 <@&${r.id}> 등록.`, flags: 64 }); }
    if (sub === '상담원제거') { const r = interaction.options.getRole('역할'); q.delStaff.run('support', r.id); return interaction.reply({ content: `✅ 상담원 역할 <@&${r.id}> 해제.`, flags: 64 }); }
    if (sub === '관리자추가') { const m = interaction.options.getMentionable('대상'); q.addStaff.run('admin', m.id, m.user ? 0 : 1, ''); return interaction.reply({ content: `✅ 티켓 관리자 ${m.user ? `<@${m.id}>` : `<@&${m.id}>`} 등록.`, flags: 64 }); }
    if (sub === '관리자제거') { const m = interaction.options.getMentionable('대상'); q.delStaff.run('admin', m.id); return interaction.reply({ content: `✅ 티켓 관리자 해제.`, flags: 64 }); }
    if (sub === '지원팀만들기') { const r = interaction.options.getRole('역할'); q.addStaff.run('support', r.id, 1, interaction.options.getString('이름')); return interaction.reply({ content: `✅ 지원팀 **${interaction.options.getString('이름')}** (<@&${r.id}>) 등록.`, flags: 64 }); }
    if (sub === '직원목록') {
      const all = q.listStaff.all();
      if (!all.length) return interaction.reply({ content: '등록된 직원이 없어요.', flags: 64 });
      const fmt = (s) => (s.is_role ? `<@&${s.target_id}>` : `<@${s.target_id}>`) + (s.team_name ? ` [${s.team_name}]` : '');
      const admins = all.filter(s => s.kind === 'admin').map(fmt);
      const sup = all.filter(s => s.kind === 'support').map(fmt);
      return interaction.reply({ content: `👥 **티켓 직원**\n관리자: ${admins.join(', ') || '없음'}\n상담원: ${sup.join(', ') || '없음'}`, flags: 64 });
    }
    if (sub === '블랙리스트') {
      const m = interaction.options.getMentionable('대상');
      if (q.getBlacklist.get(m.id)) { q.delBlacklist.run(m.id); return interaction.reply({ content: `✅ ${m.user ? `<@${m.id}>` : `<@&${m.id}>`} 블랙리스트 해제.`, flags: 64 }); }
      q.addBlacklist.run(m.id, m.user ? 0 : 1); return interaction.reply({ content: `🚫 ${m.user ? `<@${m.id}>` : `<@&${m.id}>`} 티켓 열기 차단.`, flags: 64 });
    }
    if (sub === '자동닫기제외') {
      const t = q.getTicketByChannel.get(interaction.channelId);
      if (!t) return interaction.reply({ content: '❌ 티켓 채널에서만 쓸 수 있어요.', flags: 64 });
      const next = t.no_autoclose ? 0 : 1;
      q.setNoAutoclose.run(next, t.id);
      return interaction.reply({ content: next ? '✅ 이 티켓을 자동 닫기에서 제외했어요.' : '✅ 이 티켓의 자동 닫기 제외를 풀었어요.', flags: 64 });
    }
    if (sub === '멀티패널만들기') {
      await interaction.deferReply({ flags: 64 });
      const name = interaction.options.getString('이름');
      const ids = interaction.options.getString('패널들').split(',').map(x => parseInt(x.trim())).filter(n => n && q.getPanel.get(n));
      if (!ids.length) return interaction.editReply('❌ 유효한 패널 ID가 없어요. `/티켓설정 패널목록` 확인.');
      const style = interaction.options.getString('스타일') || 'buttons';
      const post = interaction.options.getChannel('게시채널') || interaction.channel;
      const items = ids.map(id => ({ panel_id: id }));
      const info = q.insertMulti.run(name, post.id, JSON.stringify(items), style);
      await tickets.postMultipanel(interaction.client, guild.id, info.lastInsertRowid, post);
      return interaction.editReply(`✅ 멀티패널 **${name}** (#${info.lastInsertRowid}, 패널 ${ids.join(',')}) 을 <#${post.id}> 에 ${style === 'dropdown' ? '드롭다운' : '버튼'}으로 게시했어요.`);
    }

    if (sub === '운영시간') {
      const panelId = interaction.options.getInteger('패널id');
      const panel = q.getPanel.get(panelId);
      if (!panel) return interaction.reply({ content: '❌ 그 패널이 없어요.', flags: 64 });
      const day = interaction.options.getString('요일');
      let hours = {}; try { hours = JSON.parse(panel.hours_json || '{}'); } catch (_) {}
      if (day === 'clear') { hours = {}; }
      else {
        const s = interaction.options.getInteger('시작시'), e = interaction.options.getInteger('종료시');
        if (s == null || e == null) return interaction.reply({ content: '❌ 시작시·종료시를 모두 입력하세요(해당 요일 제거하려면 시작=종료).', flags: 64 });
        if (s === e) delete hours[day]; else hours[day] = [s, e];
      }
      updatePanelField(getGuildBundle(interaction.guildId).db, panelId, 'hours_json', JSON.stringify(hours));
      const kd = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };
      const summary = Object.keys(hours).length ? Object.entries(hours).map(([d, v]) => `${kd[d]} ${v[0]}시~${v[1]}시`).join(', ') : '상시(제한 없음)';
      return interaction.reply({ content: `✅ 패널 #${panelId} 운영시간: ${summary}`, flags: 64 });
    }
  },
};

function csvTag(s) { const a = String(s || '').split(',').map(x => x.trim()).filter(Boolean); return a.length ? a.map(r => `<@&${r}>`).join(' ') : '없음'; }
