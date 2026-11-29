'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const security = require('../security');

// 로그 종류 → bot_settings 키 / 라벨
const LOG_KEY   = { punish: 'sec_log_channel', chat: 'log_chat_channel', user: 'log_user_channel', role: 'log_role_channel', voice: 'log_voice_channel' };
const LOG_LABEL = { punish: '처벌로그', chat: '채팅로그', user: '유저로그', role: '역할로그', voice: '음성로그' };

function gate(interaction) {
  return security.isOwnerOrCo(interaction.guild, interaction.user.id) || interaction.member.permissions.has('Administrator');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('설정')
    .setDescription('보안 설정 (소유주/공동소유주 전용)')
    .addSubcommand(s => s.setName('자동검열').setDescription('자동검열 항목 on/off')
      .addStringOption(o => o.setName('항목').setDescription('검열 항목').setRequired(true)
        .addChoices(
          { name: '타서버 초대링크', value: 'invite' },
          { name: '도배/스팸', value: 'spam' },
          { name: '전체멘션 시도', value: 'mention' },
          { name: '욕설', value: 'profanity' },
          { name: '피싱/해킹', value: 'phishing' },
        ))
      .addBooleanOption(o => o.setName('사용여부').setDescription('켜기=true').setRequired(true)))
    .addSubcommand(s => s.setName('테러방지').setDescription('테러방지 항목 on/off')
      .addStringOption(o => o.setName('항목').setDescription('항목').setRequired(true)
        .addChoices(
          { name: '전체', value: 'enabled' },
          { name: '채널 삭제 감지', value: 'channel_delete' },
          { name: '역할 삭제 감지', value: 'role_delete' },
          { name: '채널 생성 감지', value: 'channel_create' },
          { name: '대량 차단 감지', value: 'ban' },
          { name: '대량 추방 감지', value: 'kick' },
          { name: '웹훅 생성 감지', value: 'webhook' },
          { name: '의심봇 감지', value: 'suspicious_bot' },
        ))
      .addBooleanOption(o => o.setName('사용여부').setDescription('켜기=true').setRequired(true)))
    .addSubcommand(s => s.setName('타임아웃시간').setDescription('자동검열 적발 시 타임아웃(분)')
      .addIntegerOption(o => o.setName('분').setDescription('기본 10분').setRequired(true).setMinValue(1).setMaxValue(40320)))
    .addSubcommand(s => s.setName('로그채널').setDescription('로그 종류별 전송 채널 지정')
      .addStringOption(o => o.setName('종류').setDescription('로그 종류').setRequired(true)
        .addChoices(
          { name: '처벌로그 (모더/자동검열/테러방지)', value: 'punish' },
          { name: '채팅로그 (삭제/수정)', value: 'chat' },
          { name: '유저로그 (입퇴장/닉변)', value: 'user' },
          { name: '역할로그 (역할 부여/회수)', value: 'role' },
          { name: '음성로그 (통화방 입/퇴장)', value: 'voice' },
        ))
      .addChannelOption(o => o.setName('채널').setDescription('로그를 보낼 텍스트 채널').setRequired(true)))
    .addSubcommand(s => s.setName('상태').setDescription('현재 보안 설정 보기')),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만.');
    if (!gate(interaction)) return interaction.editReply('❌ 소유주·공동소유주만 사용할 수 있어요.');
    const sub = interaction.options.getSubcommand();

    if (sub === '자동검열') {
      const item = interaction.options.getString('항목');
      const on = interaction.options.getBoolean('사용여부');
      security.sv(security.AUTOMOD_KEYS[item], on ? '1' : '0');
      return interaction.editReply(`✅ 자동검열 **${item}** → ${on ? '켜짐 ✅' : '꺼짐 ❌'}`);
    }
    if (sub === '테러방지') {
      const item = interaction.options.getString('항목');
      const on = interaction.options.getBoolean('사용여부');
      const key = item === 'enabled' ? 'an_enabled' : (item === 'suspicious_bot' ? 'an_suspicious_bot' : 'an_' + item);
      security.sv(key, on ? '1' : '0');
      return interaction.editReply(`✅ 테러방지 **${item}** → ${on ? '켜짐 ✅' : '꺼짐 ❌'}`);
    }
    if (sub === '타임아웃시간') {
      const min = interaction.options.getInteger('분');
      security.sv('am_timeout_ms', String(min * 60000));
      return interaction.editReply(`✅ 자동검열 타임아웃을 **${min}분**으로 설정.`);
    }
    if (sub === '로그채널') {
      const kind = interaction.options.getString('종류');
      const ch = interaction.options.getChannel('채널');
      if (!ch || !ch.isTextBased || !ch.isTextBased()) return interaction.editReply('❌ 텍스트 채널을 지정해줘.');
      security.sv(LOG_KEY[kind], ch.id);
      return interaction.editReply(`✅ ${LOG_LABEL[kind]} → <#${ch.id}> 로 설정했어요.${kind === 'punish' ? '\n(처벌로그는 `/시작하기` 완료된 길드에서만 쌓여요.)' : ''}`);
    }

    // 상태
    const amOn = k => security.automodOn(k) ? '✅' : '❌';
    const anOn = k => security.antinukeActionOn(k) ? '✅' : '❌';
    const logCh = k => { const v = security.gv(LOG_KEY[k]); return v ? `<#${v}>` : '없음'; };
    const e = new EmbedBuilder().setColor(0x2fbf84).setTitle('🛡️ 보안 설정 현황')
      .setDescription(
        `**초기설정**: ${security.isSetup() ? '완료 ✅' : '미완료 ❌ (`/시작하기` 먼저)'}\n\n` +
        `**로그 라우팅**\n· 처벌 ${logCh('punish')} · 채팅 ${logCh('chat')} · 유저 ${logCh('user')} · 역할 ${logCh('role')} · 음성 ${logCh('voice')}\n\n` +
        `**자동검열** (타임아웃 ${Math.round(security.automodTimeoutMs() / 60000)}분)\n` +
        `· 초대링크 ${amOn('invite')} · 도배 ${amOn('spam')} · 전체멘션 ${amOn('mention')} · 욕설 ${amOn('profanity')} · 피싱 ${amOn('phishing')}\n\n` +
        `**테러방지**: 전체 ${security.antinukeOn() ? '✅' : '❌'} (임계 ${security.antinukeThreshold()}회/${Math.round(security.antinukeWindowMs() / 1000)}초)\n` +
        `· 채널삭제 ${anOn('channel_delete')} · 역할삭제 ${anOn('role_delete')} · 채널생성 ${anOn('channel_create')} · 차단 ${anOn('ban')} · 추방 ${anOn('kick')} · 웹훅 ${anOn('webhook')} · 의심봇 ${security.suspiciousBotOn() ? '✅' : '❌'}`)
      .setTimestamp();
    return interaction.editReply({ embeds: [e] });
  },
};
