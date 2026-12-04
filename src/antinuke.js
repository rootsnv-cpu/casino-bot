'use strict';

// 테러방지(안티누크): 감사로그 기반 대량 파괴행동 감지 + 의심봇 감지.
// 셋업 완료 + an_enabled 길드에서만 작동. 소유주/공동소유주/화이트리스트 제외.
// 대응: 격리(역할 백업+회수) + 로그 + 소유자 DM. (false positive 최소화 위해 임계값 config)

const { AuditLogEvent, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { enterGuild } = require('./database');
const security = require('./security');

const WATCH = {
  [AuditLogEvent.ChannelDelete]: { key: 'channel_delete', label: '채널 삭제' },
  [AuditLogEvent.ChannelCreate]: { key: 'channel_create', label: '채널 생성' },
  [AuditLogEvent.RoleDelete]:    { key: 'role_delete',    label: '역할 삭제' },
  [AuditLogEvent.RoleCreate]:    { key: 'role_create',    label: '역할 생성' },
  [AuditLogEvent.MemberBanAdd]:  { key: 'ban',            label: '대량 차단' },
  [AuditLogEvent.MemberKick]:    { key: 'kick',           label: '대량 추방' },
  [AuditLogEvent.WebhookCreate]: { key: 'webhook',        label: '웹훅 생성' },
};
const windows = new Map(); // guild:exec -> [ts]
const botSeen = new Map(); // guild:botId -> ts  의심봇 감지 더블파이어(게이트웨이 리줌) 방지

function register(client) {
  client.on('guildAuditLogEntryCreate', async (entry, guild) => {
    try {
      if (!guild) return;
      enterGuild(guild.id);
      if (!security.isSetup() || !security.antinukeOn()) return;
      const w = WATCH[entry.action];
      if (!w || !security.antinukeActionOn(w.key)) return;
      const execId = entry.executorId;
      if (!execId || execId === client.user.id) return;
      const member = await guild.members.fetch(execId).catch(() => null);
      if (security.isAntinukeExempt(guild, execId, member)) return;
      const key = guild.id + ':' + execId;
      const now = Date.now();
      const arr = (windows.get(key) || []).filter(t => now - t < security.antinukeWindowMs());
      arr.push(now); windows.set(key, arr);
      if (arr.length < security.antinukeThreshold()) return;
      windows.set(key, []);
      await respond(guild, execId, member, w.label, client);
    } catch (e) { console.error('[Antinuke] audit:', e.message); }
  });

  client.on('guildMemberAdd', async member => {
    try {
      if (!member.user || !member.user.bot) return;
      enterGuild(member.guild.id);
      if (!security.isSetup() || !security.suspiciousBotOn()) return;
      // 입장 더블파이어 방지 — 안 막으면 의심봇 로그+오너DM이 두 번 간다
      const _bk = member.guild.id + ':' + member.id, _bnow = Date.now();
      if (botSeen.get(_bk) > _bnow - 15000) return;
      botSeen.set(_bk, _bnow);
      if (botSeen.size > 200) for (const [k, t] of botSeen) if (t <= _bnow - 15000) botSeen.delete(k);
      const p = member.permissions;
      const dangerous = p.has(PermissionFlagsBits.Administrator) || p.has(PermissionFlagsBits.BanMembers) ||
        p.has(PermissionFlagsBits.ManageGuild) || p.has(PermissionFlagsBits.ManageRoles) || p.has(PermissionFlagsBits.ManageChannels);
      if (!dangerous) return;
      const e = new EmbedBuilder().setColor(0xf59e0b).setTitle('🤖 의심스러운 봇 감지')
        .setDescription(`<@${member.id}> (${member.user.tag}) 봇이 **위험 권한**을 갖고 입장했어요.\n운영진 검토를 권장합니다. (자동 처벌 안 함)`).setTimestamp();
      await security.sendLog(member.guild, { embeds: [e] });
      const owner = await member.guild.fetchOwner().catch(() => null);
      if (owner) owner.send({ embeds: [e] }).catch(() => {});
    } catch (e) { console.error('[Antinuke] bot:', e.message); }
  });

  console.log('[Antinuke] 감사로그 감시 등록 완료');
}

async function respond(guild, execId, member, label, client) {
  try {
    let stripped = 0;
    if (member) {
      try { const r = await require('./quarantine').quarantineUser(member, client.user.id, `테러방지 자동대응: ${label} 연속 감지`); stripped = r.backup.length; } catch (_) {}
    }
    const e = new EmbedBuilder().setColor(0xb91c1c).setTitle('🚨 테러방지 발동')
      .setDescription(`<@${execId}> 가 단시간 **${label}** 등 대량 파괴 행동을 반복해 **격리**했어요.\n· 회수·백업된 역할 ${stripped}개 (해제 시 복원)\n· 운영진 즉시 확인 요망`).setTimestamp();
    await security.sendLog(guild, { embeds: [e] });
    const owner = await guild.fetchOwner().catch(() => null);
    if (owner) owner.send({ embeds: [e] }).catch(() => {});
  } catch (err) { console.error('[Antinuke] respond:', err.message); }
}

module.exports = { register };
