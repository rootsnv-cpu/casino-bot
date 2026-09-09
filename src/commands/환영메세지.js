'use strict';

const {
  SlashCommandBuilder, EmbedBuilder, ChannelType, PermissionFlagsBits,
} = require('discord.js');
const { queries } = require('../database');

const DEFAULT_TEMPLATE = '👋 {유저} 님, {서버}에 오신 걸 환영합니다! 😊';

function gs(key) {
  const r = queries.getSetting.get(key);
  return r && r.value != null ? r.value : null;
}

// {유저}=멘션, {서버}=서버명, 문자열 "\n"=줄바꿈 (슬래시 옵션은 실제 줄바꿈 입력 불가라 지원)
function renderTemplate(tpl, member) {
  return tpl
    .replaceAll('\\n', '\n')
    .replaceAll('{유저}', `<@${member.id}>`)
    .replaceAll('{서버}', member.guild ? member.guild.name : '');
}

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('환영메세지')
    .setDescription('신규 입장 환영 메시지 설정 (관리자 전용)')
    .addSubcommand(s => s.setName('활성화').setDescription('환영 메시지 켜기')
      .addChannelOption(o => o.setName('채널').setDescription('환영 메시지를 보낼 채널').addChannelTypes(ChannelType.GuildText).setRequired(true))
      .addStringOption(o => o.setName('문구').setDescription('커스텀 문구 — {유저}=멘션 {서버}=서버명 \\n=줄바꿈 (생략 시 기존/기본 문구)').setRequired(false))
      .addRoleOption(o => o.setName('역할').setDescription('지정 시 이 역할을 받는 순간 인사 (보안문자 인증 후 등) / 생략 시 서버 입장 즉시').setRequired(false)))
    .addSubcommand(s => s.setName('비활성화').setDescription('환영 메시지 끄기'))
    .addSubcommand(s => s.setName('미리보기').setDescription('현재 설정으로 환영 메시지 미리보기')),

  async execute(interaction) {
    // 봇 소유자 또는 서버 Administrator만 (표시 제한은 걸지 않음 — 소유자 계정이 관리자 역할 없이도 접근 가능해야 함)
    const isAdmin = interaction.memberPermissions && interaction.memberPermissions.has(PermissionFlagsBits.Administrator);
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981') && !isAdmin) {
      return interaction.reply({ content: '❌ 관리자 또는 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }
    const sub = interaction.options.getSubcommand();

    if (sub === '활성화') {
      const ch   = interaction.options.getChannel('채널');
      const tpl  = interaction.options.getString('문구');
      const role = interaction.options.getRole('역할');
      queries.setSetting.run('welcome_enabled', '1');
      queries.setSetting.run('welcome_channel', ch.id);
      queries.setSetting.run('welcome_role', role ? role.id : ''); // 빈 값 = 입장 즉시 모드
      if (tpl) queries.setSetting.run('welcome_message', tpl);
      const used = tpl || gs('welcome_message') || DEFAULT_TEMPLATE;

      const embed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle('👋 환영 메시지 활성화')
        .addFields(
          { name: '전송 채널', value: `<#${ch.id}>`, inline: true },
          { name: '인사 시점', value: role ? `<@&${role.id}> 역할 획득 시` : '서버 입장 즉시', inline: true },
          { name: '문구', value: used.length > 1000 ? used.slice(0, 1000) + '…' : used, inline: false },
        )
        .setFooter({ text: '{유저}=멘션 · {서버}=서버명 · \\n=줄바꿈 · /환영메세지 미리보기 로 확인' })
        .setTimestamp();
      return interaction.reply({ embeds: [embed], flags: 64 });
    }

    if (sub === '비활성화') {
      queries.setSetting.run('welcome_enabled', '0');
      return interaction.reply({ content: '🔕 환영 메시지를 **비활성화**했습니다.', flags: 64 });
    }

    if (sub === '미리보기') {
      const enabled = gs('welcome_enabled') === '1';
      const chId    = gs('welcome_channel');
      const roleId  = gs('welcome_role');
      const tpl     = gs('welcome_message') || DEFAULT_TEMPLATE;
      const preview = renderTemplate(tpl, interaction.member);
      return interaction.reply({
        content: `**상태**: ${enabled ? '✅ 활성화' : '🔕 비활성화'} | **채널**: ${chId ? `<#${chId}>` : '미설정'} | **시점**: ${roleId ? `<@&${roleId}> 획득 시` : '입장 즉시'}\n\n──── 미리보기 ────\n${preview}`,
        flags: 64,
        allowedMentions: { parse: [] },
      });
    }
  },

  // 환영 발송 공통부
  sendWelcome(member) {
    try {
      if (gs('welcome_enabled') !== '1') return;
      const chId = gs('welcome_channel');
      if (!chId) return;
      const ch = member.guild.channels.cache.get(chId);
      if (!ch) { console.log('[Welcome] 채널 없음, 발송 스킵:', chId); return; }
      // 중복 환영 방지: 이미 환영한 유저(재입장/역할 재획득)는 스킵. INSERT OR IGNORE 원자적 클레임
      try {
        const claim = queries.markWelcomed.run(member.id);
        if (!claim.changes) { console.log('[Welcome] 이미 환영함, 스킵:', member.user.username); return; }
      } catch (_) {}
      const text = renderTemplate(gs('welcome_message') || DEFAULT_TEMPLATE, member);
      ch.send({ content: text, allowedMentions: { parse: [], users: [member.id] } }).catch(() => {});
      console.log(`[Welcome] 환영 메시지 발송: ${member.user.username}`);
    } catch (e) {
      console.error('[Welcome] 발송 실패:', e.message);
    }
  },

  // guildMemberAdd 훅 — 역할 트리거 미설정(입장 즉시 모드)일 때만 발송
  onMemberAdd(member) {
    const roleId = gs('welcome_role');
    if (roleId) return; // 역할 트리거 모드 → guildMemberUpdate에서 처리
    this.sendWelcome(member);
  },

  // guildMemberUpdate 훅 — 지정 역할을 새로 받는 순간 발송 (보안문자 인증 통과 등)
  onMemberUpdate(oldMember, newMember) {
    try {
      const roleId = gs('welcome_role');
      if (!roleId) return;
      const hadBefore = oldMember.roles && oldMember.roles.cache ? oldMember.roles.cache.has(roleId) : false;
      const hasNow    = newMember.roles && newMember.roles.cache ? newMember.roles.cache.has(roleId) : false;
      if (!hadBefore && hasNow) this.sendWelcome(newMember);
    } catch (e) {
      console.error('[Welcome] 역할 트리거 오류:', e.message);
    }
  },

  renderTemplate,
  DEFAULT_TEMPLATE,
};
