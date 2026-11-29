'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { queries } = require('../database');
const q = require('../quarantine');

// ── 격리 기본 멘트 도배 ────────────────────────────────────────
// 격리 시 격리방에 쏟아지는 기본 멘트. 수정은 이 상수만 바꾸면 됨.
const TAUNT_LINE = '틈이 있어야 못이 박힌다 생각해? 못을 박으면 틈이 생겨 여긴 못 박는 곳이야 죄를 얼마든지 만들어 낼 수 있다 이말이야';
const FLOOD_COUNT = 15;        // 도배 횟수
const FLOOD_DELAY_MS = 450;    // 메시지 간격 — Discord 채널 레이트리밋(5건/5초) 회피용

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 격리방에 기본 멘트를 도배로 쏟아붓는다.
// 첫 줄만 유저 멘션(핑 1회) + 사유, 나머지는 핑 없이 텍스트만 쫙.
async function floodTaunt(ch, memberId, reason) {
  for (let i = 0; i < FLOOD_COUNT; i++) {
    const first = i === 0;
    const content = first
      ? `<@${memberId}> 님, 격리되었습니다. **사유:** ${reason}\n${TAUNT_LINE}`
      : TAUNT_LINE;
    await ch.send({
      content,
      allowedMentions: first ? { users: [memberId] } : { parse: [] },
    }).catch(() => {});
    if (i < FLOOD_COUNT - 1) await sleep(FLOOD_DELAY_MS);
  }
}

function canMod(interaction) {
  if (interaction.member && interaction.member.permissions && interaction.member.permissions.has('Administrator')) return true;
  const mr = queries.getSetting.get('quarantine_mod_role');
  return !!(mr && mr.value && interaction.member && interaction.member.roles && interaction.member.roles.cache.has(mr.value));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('격리')
    .setDescription('사용자 격리 (격리방 외 전 채널 차단)')
    .addSubcommand(s => s.setName('추가').setDescription('사용자를 격리합니다')
      .addUserOption(o => o.setName('유저').setDescription('격리할 사용자').setRequired(true))
      .addStringOption(o => o.setName('사유').setDescription('격리 사유').setMaxLength(500).setRequired(false)))
    .addSubcommand(s => s.setName('해제').setDescription('격리를 해제합니다')
      .addUserOption(o => o.setName('유저').setDescription('해제할 사용자').setRequired(true)))
    .addSubcommand(s => s.setName('목록').setDescription('현재 격리된 사용자 목록'))
    .addSubcommand(s => s.setName('설정').setDescription('격리 관리 역할 지정 (관리자 전용)')
      .addRoleOption(o => o.setName('관리역할').setDescription('격리 명령을 쓸 수 있는 역할').setRequired(true)))
    .addSubcommand(s => s.setName('재구성').setDescription('격리 차단을 전 채널에 재적용 (신규채널 반영, 관리자 전용)')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만 사용할 수 있어요.');

    if (sub === '설정' || sub === '재구성') {
      if (!interaction.member.permissions.has('Administrator')) return interaction.editReply('❌ 관리자만 사용할 수 있어요.');
      if (sub === '설정') {
        const role = interaction.options.getRole('관리역할');
        queries.setSetting.run('quarantine_mod_role', role.id);
        return interaction.editReply(`✅ 격리 관리 역할을 <@&${role.id}> 로 지정했어요.\n이 역할 보유자(또는 서버 관리자)가 /격리 를 쓸 수 있어요. 격리방이 이미 있으면 \`/격리 재구성\` 으로 이 역할에도 열람권을 적용하세요.`);
      }
      const me = interaction.guild.members.me;
      if (!me.permissions.has('ManageRoles') || !me.permissions.has('ManageChannels')) return interaction.editReply('❌ 봇에 **역할 관리 + 채널 관리** 권한이 필요해요.');
      const r = await q.provision(interaction.guild);
      return interaction.editReply(`🔧 재구성 완료 · 차단 적용 ${r.done}개${r.failed ? ` · 실패 ${r.failed}개(봇 권한/위계 확인)` : ''}\n격리방: <#${r.ch.id}>`);
    }

    if (!canMod(interaction)) return interaction.editReply('❌ 권한이 없어요. (서버 관리자 또는 지정된 격리 관리 역할 필요)\n관리자는 `/격리 설정` 으로 관리 역할을 먼저 지정하세요.');

    const me = interaction.guild.members.me;
    if (!me.permissions.has('ManageRoles') || !me.permissions.has('ManageChannels')) {
      return interaction.editReply('❌ 봇에 **역할 관리 + 채널 관리** 권한이 필요하고, 봇 역할을 역할 리스트 상단에 둬야 해요.');
    }

    if (sub === '추가') {
      const user = interaction.options.getUser('유저');
      const reason = (interaction.options.getString('사유') || '사유 미기재').slice(0, 500);
      const member = await interaction.guild.members.fetch(user.id).catch(() => null);
      if (!member) return interaction.editReply('❌ 그 사용자를 찾을 수 없어요.');
      if (member.id === interaction.guild.ownerId) return interaction.editReply('❌ 서버 소유자는 격리할 수 없어요.');
      if (member.id === interaction.user.id) return interaction.editReply('❌ 자기 자신은 격리할 수 없어요.');
      if (member.roles.highest.position >= me.roles.highest.position) return interaction.editReply('❌ 그 사용자의 역할이 봇보다 높아 격리할 수 없어요. (봇 역할을 더 위로)');
      let res;
      try { res = await q.quarantineUser(member, interaction.user.id, reason); }
      catch (e) { return interaction.editReply('❌ 격리 실패: ' + (e.message || e.code)); }
      const warn = res.unremovable.length ? `\n⚠️ 못 벗긴 역할(격리 누수 가능): ${res.unremovable.join(', ')}` : '';
      const chId = q.channelId();
      const embed = new EmbedBuilder().setColor(0xef4444).setTitle('🔒 격리 완료')
        .setDescription(`<@${member.id}> 격리됨\n· 사유: ${reason}\n· 벗긴 역할 ${res.backup.length}개 (해제 시 자동 복원)\n· 격리방: ${chId ? `<#${chId}>` : '(생성됨)'}${warn}`).setTimestamp();
      // 격리방에 기본 멘트 도배 — 응답을 막지 않도록 await 없이 fire-and-forget.
      try { const ch = chId && interaction.guild.channels.cache.get(chId); if (ch) floodTaunt(ch, member.id, reason); } catch (_) {}
      return interaction.editReply({ embeds: [embed] });
    }

    if (sub === '해제') {
      const user = interaction.options.getUser('유저');
      const member = await interaction.guild.members.fetch(user.id).catch(() => null);
      if (!member) return interaction.editReply('❌ 그 사용자를 찾을 수 없어요.');
      let res;
      try { res = await q.release(member); }
      catch (e) { return interaction.editReply('❌ 해제 실패: ' + (e.message || e.code)); }
      if (!res.hadRecord) return interaction.editReply('ℹ️ 격리 기록이 없어요. (격리 역할만 제거 시도했어요)');
      const embed = new EmbedBuilder().setColor(0x22c55e).setTitle('🔓 격리 해제')
        .setDescription(`<@${member.id}> 격리 해제됨\n· 복원 역할 ${res.restored.length}개`).setTimestamp();
      return interaction.editReply({ embeds: [embed] });
    }

    if (sub === '목록') {
      const rows = q.list();
      if (!rows.length) return interaction.editReply('📭 현재 격리된 사용자가 없어요.');
      const lines = rows.map(r => `• <@${r.discord_id}> — ${r.reason || '사유없음'} (by <@${r.mod_id}>, <t:${r.created_at}:R>)`);
      const embed = new EmbedBuilder().setColor(0xf59e0b).setTitle(`🔒 격리 목록 (${rows.length})`).setDescription(lines.join('\n').slice(0, 4000)).setTimestamp();
      return interaction.editReply({ embeds: [embed] });
    }
  },
};
