'use strict';

const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const brand = require('../brand');

const OWNER_ID = '1476855845454217399';

function isServerAdmin(interaction) {
  if ((interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981')) return true;
  if (interaction.guild && interaction.guild.ownerId === interaction.user.id) return true;
  return !!interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('브랜딩')
    .setDescription('이 서버에서 봇 표시 이름/로고/소개 설정 (서버 관리자)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('설정').setDescription('봇 닉네임/로고/소개 설정')
      .addStringOption((o) => o.setName('이름').setDescription('봇 표시 이름 (이 서버 닉네임 + 임베드 이름)'))
      .addStringOption((o) => o.setName('로고').setDescription('임베드에 표시할 로고 이미지 URL (https://...)'))
      .addStringOption((o) => o.setName('소개').setDescription('서버 소개문 (상태/안내에 표시)')))
    .addSubcommand((s) => s.setName('보기').setDescription('현재 브랜딩 설정 확인'))
    .addSubcommand((s) => s.setName('초기화').setDescription('브랜딩 설정 초기화 + 닉네임 복구')),

  async execute(interaction) {
    if (!interaction.guildId) {
      return interaction.reply({ content: '❌ 서버 안에서만 사용할 수 있습니다.', flags: 64 }).catch(() => {});
    }
    if (!isServerAdmin(interaction)) {
      return interaction.reply({ content: '🔒 서버 관리자만 브랜딩을 설정할 수 있습니다.', flags: 64 }).catch(() => {});
    }
    const sub = interaction.options.getSubcommand();

    if (sub === '설정') {
      const name = interaction.options.getString('이름');
      const logo = interaction.options.getString('로고');
      const desc = interaction.options.getString('소개');
      if (name == null && logo == null && desc == null) {
        return interaction.reply({ content: '❌ 이름/로고/소개 중 최소 하나는 입력하세요.', flags: 64 }).catch(() => {});
      }
      if (logo && !/^https?:\/\//.test(logo)) {
        return interaction.reply({ content: '❌ 로고는 `https://`로 시작하는 이미지 URL이어야 합니다.', flags: 64 }).catch(() => {});
      }
      brand.setBrand({ name, logo, desc });

      // 봇 닉네임 적용 (권한 없으면 무시)
      let nickMsg = '';
      if (name) {
        const me = interaction.guild.members.me;
        const ok = await me?.setNickname(name).then(() => true).catch(() => false);
        nickMsg = ok ? '\n✅ 봇 닉네임 변경됨' : '\n⚠️ 닉네임 변경 실패 (봇에 「닉네임 변경」 권한 필요)';
      }

      const b = brand.getBrand();
      const embed = new EmbedBuilder().setTitle('🎨 브랜딩 설정 완료').setColor(0x8b5cf6)
        .setDescription('이 서버에서 봇이 이 브랜드로 표시됩니다.' + nickMsg)
        .addFields(
          { name: '이름', value: b.name || '(미설정)', inline: true },
          { name: '소개', value: b.desc || '(미설정)', inline: false },
        );
      if (b.logo) embed.setThumbnail(b.logo);
      brand.applyBrand(embed);
      return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    }

    if (sub === '보기') {
      const b = brand.getBrand();
      const embed = new EmbedBuilder().setTitle('🎨 현재 브랜딩').setColor(0x8b5cf6)
        .addFields(
          { name: '이름', value: b.name || '(미설정)', inline: true },
          { name: '로고', value: b.logo || '(미설정)', inline: false },
          { name: '소개', value: b.desc || '(미설정)', inline: false },
        );
      if (b.logo) embed.setThumbnail(b.logo);
      brand.applyBrand(embed);
      return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    }

    if (sub === '초기화') {
      brand.clearBrand();
      await interaction.guild.members.me?.setNickname(null).catch(() => {});
      return interaction.reply({ content: '✅ 브랜딩 초기화 완료 (봇 닉네임도 기본으로 복구).', flags: 64 }).catch(() => {});
    }

    return interaction.reply({ content: '❌ 알 수 없는 서브명령', flags: 64 }).catch(() => {});
  },
};
