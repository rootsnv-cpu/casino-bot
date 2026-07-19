'use strict';

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const license = require('../license');

const OWNER_ID = '1476855845454217399';

// unix초 → KST 표기
function fmtKST(sec) {
  if (!sec) return '-';
  const k = new Date(sec * 1000 + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())} KST`;
}
function daysLeft(sec) {
  if (!sec) return '-';
  return Math.ceil((sec - Math.floor(Date.now() / 1000)) / 86400);
}
const STATUS_KO = { active: '🟢 활성', disabled: '🔴 비활성', expired: '⚫ 만료' };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('라이센스관리')
    .setDescription('라이센스 생성/연장/관리 (봇 소유자 전용)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('생성').setDescription('새 라이센스 코드 발급')
      .addIntegerOption((o) => o.setName('개월수').setDescription('유효 개월 수 (기본 1)').setMinValue(1).setMaxValue(60))
      .addStringOption((o) => o.setName('메모').setDescription('고객/서버 메모'))
      .addIntegerOption((o) => o.setName('서버수').setDescription('동시 사용 가능 서버 수 (기본 1)').setMinValue(1).setMaxValue(50)))
    .addSubcommand((s) => s.setName('일괄생성').setDescription('라이센스 코드 여러 개 한번에 발급')
      .addIntegerOption((o) => o.setName('개수').setDescription('발급 개수 (1~50)').setRequired(true).setMinValue(1).setMaxValue(50))
      .addIntegerOption((o) => o.setName('개월수').setDescription('유효 개월 수 (기본 1)').setMinValue(1).setMaxValue(60))
      .addStringOption((o) => o.setName('메모').setDescription('공통 메모')))
    .addSubcommand((s) => s.setName('연장').setDescription('라이센스 만료일 연장')
      .addStringOption((o) => o.setName('코드').setDescription('라이센스 코드 또는 guild_id 또는 id').setRequired(true))
      .addIntegerOption((o) => o.setName('개월수').setDescription('연장 개월 수 (기본 1)').setMinValue(1).setMaxValue(60)))
    .addSubcommand((s) => s.setName('비활성').setDescription('라이센스 비활성화')
      .addStringOption((o) => o.setName('코드').setDescription('코드/guild_id/id').setRequired(true)))
    .addSubcommand((s) => s.setName('활성').setDescription('라이센스 다시 활성화')
      .addStringOption((o) => o.setName('코드').setDescription('코드/guild_id/id').setRequired(true)))
    .addSubcommand((s) => s.setName('바인딩초기화').setDescription('길드 바인딩 해제 (다른 서버에서 재사용 가능)')
      .addStringOption((o) => o.setName('코드').setDescription('코드/guild_id/id').setRequired(true)))
    .addSubcommand((s) => s.setName('조회').setDescription('라이센스 상태 조회')
      .addStringOption((o) => o.setName('코드').setDescription('코드/guild_id/id').setRequired(true)))
    .addSubcommand((s) => s.setName('만료임박').setDescription('곧 만료될 라이센스 목록')
      .addIntegerOption((o) => o.setName('일수').setDescription('며칠 이내 (기본 7)').setMinValue(1).setMaxValue(90)))
    .addSubcommand((s) => s.setName('메모').setDescription('고객/서버 메모 수정')
      .addStringOption((o) => o.setName('코드').setDescription('코드/guild_id/id').setRequired(true))
      .addStringOption((o) => o.setName('내용').setDescription('메모 내용').setRequired(true)))
    .addSubcommand((s) => s.setName('화이트리스트').setDescription('영구무료 서버 관리')
      .addStringOption((o) => o.setName('동작').setDescription('add/remove/list').setRequired(true)
        .addChoices({ name: '추가', value: 'add' }, { name: '제거', value: 'remove' }, { name: '목록', value: 'list' }))
      .addStringOption((o) => o.setName('서버').setDescription('guild_id (add/remove 시)'))
      .addStringOption((o) => o.setName('사유').setDescription('메모 (add 시)'))),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '🔒 봇 소유자 전용 명령입니다.', flags: 64 }).catch(() => {});
    }
    const sub = interaction.options.getSubcommand();
    const actor = interaction.user.id;

    try {
      if (sub === '생성') {
        const months = interaction.options.getInteger('개월수') || 1;
        const memo = interaction.options.getString('메모') || '';
        const maxGuilds = interaction.options.getInteger('서버수') || 1;
        const r = license.createLicense({ months, memo, maxGuilds, actorId: actor });
        const embed = new EmbedBuilder().setTitle('🎫 라이센스 발급 완료').setColor(0x2ecc71)
          .setDescription(`\`\`\`\n${r.key}\n\`\`\``)
          .addFields(
            { name: '유효기간', value: `${months}개월`, inline: true },
            { name: '동시 서버수', value: `${maxGuilds}`, inline: true },
            { name: 'ID', value: `${r.id}`, inline: true },
            { name: '메모', value: memo || '-', inline: false },
          )
          .setFooter({ text: '⚠️ 이 코드는 다시 표시되지 않습니다. 지금 복사해 두세요.' });
        return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
      }

      if (sub === '일괄생성') {
        const count = interaction.options.getInteger('개수');
        const months = interaction.options.getInteger('개월수') || 1;
        const memo = interaction.options.getString('메모') || '';
        const keys = [];
        for (let i = 0; i < count; i++) {
          const r = license.createLicense({ months, memo, actorId: actor });
          keys.push(`${r.id}\t${r.key}`);
        }
        const body = keys.join('\n');
        const embed = new EmbedBuilder().setTitle(`🎫 라이센스 ${count}개 발급 완료`).setColor(0x2ecc71)
          .setDescription(`유효기간 ${months}개월 / 메모: ${memo || '-'}\n\`\`\`\nID\tCODE\n${body}\n\`\`\``)
          .setFooter({ text: '⚠️ 코드는 다시 표시되지 않습니다.' });
        return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
      }

      if (sub === '연장') {
        const code = interaction.options.getString('코드');
        const months = interaction.options.getInteger('개월수') || 1;
        const r = license.extend(code, months, actor);
        if (!r.ok) return interaction.reply({ content: `❌ ${r.msg}`, flags: 64 }).catch(() => {});
        return interaction.reply({ content: `✅ 라이센스(ID ${r.licenseId}) ${months}개월 연장 → 만료 **${fmtKST(r.expiresAt)}** (D-${daysLeft(r.expiresAt)})`, flags: 64 }).catch(() => {});
      }

      if (sub === '비활성' || sub === '활성') {
        const code = interaction.options.getString('코드');
        const r = license.setStatus(code, sub === '비활성' ? 'disabled' : 'active', actor);
        if (!r.ok) return interaction.reply({ content: `❌ ${r.msg}`, flags: 64 }).catch(() => {});
        return interaction.reply({ content: `✅ 라이센스(ID ${r.licenseId}) 상태 → **${STATUS_KO[r.status] || r.status}**`, flags: 64 }).catch(() => {});
      }

      if (sub === '바인딩초기화') {
        const code = interaction.options.getString('코드');
        const r = license.resetGuild(code, actor);
        if (!r.ok) return interaction.reply({ content: `❌ ${r.msg}`, flags: 64 }).catch(() => {});
        return interaction.reply({ content: `✅ 라이센스(ID ${r.licenseId}) 바인딩 ${r.removed}개 해제됨${r.guilds.length ? `\n해제된 서버: ${r.guilds.join(', ')}` : ''}`, flags: 64 }).catch(() => {});
      }

      if (sub === '메모') {
        const code = interaction.options.getString('코드');
        const memo = interaction.options.getString('내용');
        const r = license.setMemo(code, memo, actor);
        if (!r.ok) return interaction.reply({ content: `❌ ${r.msg}`, flags: 64 }).catch(() => {});
        return interaction.reply({ content: `✅ 라이센스(ID ${r.licenseId}) 메모 수정됨`, flags: 64 }).catch(() => {});
      }

      if (sub === '조회') {
        const code = interaction.options.getString('코드');
        const lic = license.findLicense(code);
        if (!lic) return interaction.reply({ content: '❌ 해당 라이센스를 찾을 수 없습니다.', flags: 64 }).catch(() => {});
        const { queries } = require('../database');
        const binds = queries.getBindingsByLicense.all(lic.id);
        const bindText = binds.length
          ? binds.map((b) => `• ${b.guild_name || '(이름없음)'} \`${b.guild_id}\``).join('\n')
          : '(바인딩 없음)';
        const embed = new EmbedBuilder().setTitle(`🎫 라이센스 #${lic.id} (${lic.key_prefix}…)`).setColor(0x3498db)
          .addFields(
            { name: '상태', value: STATUS_KO[lic.status] || lic.status, inline: true },
            { name: '플랜', value: lic.plan, inline: true },
            { name: '동시 서버수', value: `${lic.max_guilds}`, inline: true },
            { name: '만료', value: `${fmtKST(lic.expires_at)} (D-${daysLeft(lic.expires_at)})`, inline: false },
            { name: '활성화일', value: fmtKST(lic.activated_at), inline: true },
            { name: '메모', value: lic.customer_memo || '-', inline: false },
            { name: `바인딩 (${binds.length}/${lic.max_guilds})`, value: bindText, inline: false },
          );
        return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
      }

      if (sub === '만료임박') {
        const days = interaction.options.getInteger('일수') || 7;
        const list = license.listExpiring(days);
        if (!list.length) return interaction.reply({ content: `✅ ${days}일 이내 만료 예정 라이센스가 없습니다.`, flags: 64 }).catch(() => {});
        const { queries } = require('../database');
        const lines = list.map((l) => {
          const binds = queries.getBindingsByLicense.all(l.id);
          const g = binds.length ? (binds[0].guild_name || binds[0].guild_id) : '(미바인딩)';
          return `• #${l.id} ${l.key_prefix}… | ${g} | D-${daysLeft(l.expires_at)} (${fmtKST(l.expires_at)})`;
        });
        const embed = new EmbedBuilder().setTitle(`⏰ ${days}일 이내 만료 (${list.length}건)`).setColor(0xf39c12)
          .setDescription(lines.join('\n').slice(0, 4000));
        return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
      }

      if (sub === '화이트리스트') {
        const act = interaction.options.getString('동작');
        const guildId = interaction.options.getString('서버');
        const reason = interaction.options.getString('사유') || '';
        if (act === 'list') {
          const { queries } = require('../database');
          const rows = queries.listWhitelist.all();
          const text = rows.length ? rows.map((r) => `• \`${r.guild_id}\` ${r.reason || ''}`).join('\n') : '(없음)';
          return interaction.reply({ content: `🟢 **영구무료 화이트리스트**\n${text}`, flags: 64 }).catch(() => {});
        }
        if (!guildId) return interaction.reply({ content: '❌ guild_id(서버) 옵션이 필요합니다.', flags: 64 }).catch(() => {});
        if (act === 'add') { license.addWhitelist(guildId, reason, actor); return interaction.reply({ content: `✅ \`${guildId}\` 화이트리스트 추가`, flags: 64 }).catch(() => {}); }
        if (act === 'remove') { license.removeWhitelist(guildId, actor); return interaction.reply({ content: `✅ \`${guildId}\` 화이트리스트 제거`, flags: 64 }).catch(() => {}); }
        return interaction.reply({ content: '❌ 동작은 add/remove/list 중 하나여야 합니다.', flags: 64 }).catch(() => {});
      }

      return interaction.reply({ content: '❌ 알 수 없는 서브명령', flags: 64 }).catch(() => {});
    } catch (e) {
      console.error('[라이센스관리] 오류:', e);
      const msg = { content: `❌ 처리 중 오류: ${e.message}`, flags: 64 };
      if (interaction.replied || interaction.deferred) return interaction.editReply(msg).catch(() => {});
      return interaction.reply(msg).catch(() => {});
    }
  },
};
