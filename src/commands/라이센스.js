'use strict';

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const license = require('../license');
const brand = require('../brand');

const OWNER_ID = '1476855845454217399';

// 이 명령은 라이센스가 없거나 만료돼도 항상 실행 가능해야 함 (게이트 예외 표식)
const licenseExempt = true;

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
function isServerAdmin(interaction) {
  if ((interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981')) return true;
  if (interaction.guild && interaction.guild.ownerId === interaction.user.id) return true;
  return !!interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
}

module.exports = {
  licenseExempt,
  data: new SlashCommandBuilder()
    .setName('라이센스')
    .setDescription('서버 라이센스 등록 및 상태 확인')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('등록').setDescription('라이센스 코드를 이 서버에 등록/갱신')
      .addStringOption((o) => o.setName('코드').setDescription('발급받은 라이센스 코드').setRequired(true)))
    .addSubcommand((s) => s.setName('상태').setDescription('이 서버의 라이센스 상태 확인')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (!interaction.guildId) {
      return interaction.reply({ content: '❌ 서버 안에서만 사용할 수 있습니다.', flags: 64 }).catch(() => {});
    }

    if (sub === '등록') {
      if (!isServerAdmin(interaction)) {
        return interaction.reply({ content: '🔒 서버 관리자만 라이센스를 등록할 수 있습니다.', flags: 64 }).catch(() => {});
      }
      const code = interaction.options.getString('코드');
      const r = license.activate(interaction.guildId, interaction.guild?.name || '', interaction.user.id, code);
      if (!r.ok) return interaction.reply({ content: `❌ ${r.msg}`, flags: 64 }).catch(() => {});
      const embed = new EmbedBuilder().setTitle('✅ 라이센스 등록 완료').setColor(0x2ecc71)
        .setDescription('이 서버에서 모든 기능을 사용할 수 있습니다.')
        .addFields(
          { name: '만료일', value: `${fmtKST(r.expiresAt)}`, inline: true },
          { name: '남은 기간', value: `D-${daysLeft(r.expiresAt)}`, inline: true },
        );
      brand.applyBrand(embed);
      return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    }

    // 상태
    const ev = license.evaluate(interaction.guildId);
    let title; let color; let desc;
    if (ev.reason === 'whitelist') { title = '🟢 영구 무료 서버'; color = 0x2ecc71; desc = '라이센스 없이 모든 기능을 사용할 수 있습니다.'; }
    else if (ev.reason === 'active') { title = '🟢 라이센스 활성'; color = 0x2ecc71; desc = `만료 **${fmtKST(ev.expiresAt)}** (D-${daysLeft(ev.expiresAt)})`; }
    else if (ev.reason === 'expired') { title = '⛔ 라이센스 만료'; color = 0xe74c3c; desc = `만료일: ${fmtKST(ev.expiresAt)}\n\`/라이센스 등록 <코드>\` 로 갱신하세요.`; }
    else if (ev.reason === 'disabled') { title = '🔴 라이센스 비활성'; color = 0xe74c3c; desc = '관리자에게 문의하세요.'; }
    else if (ev.reason === 'unbound') { title = '⚠️ 라이센스 미등록'; color = 0xf39c12; desc = '`/라이센스 등록 <코드>` 로 라이센스를 등록하세요.'; }
    else { title = '❓ 알 수 없음'; color = 0x95a5a6; desc = '`/라이센스 등록 <코드>` 로 등록하세요.'; }
    const embed = new EmbedBuilder().setTitle(title).setColor(color).setDescription(desc);
    brand.applyBrand(embed);
    return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
  },
};
