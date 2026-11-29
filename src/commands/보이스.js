'use strict';

const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const voiceCamp = require('../voice-camp');

const OWNER_ID = '1476855845454217399';
function isAdmin(i) { return i.user.id === OWNER_ID || (i.member && i.member.permissions.has(PermissionFlagsBits.Administrator)); }

module.exports = {
  data: new SlashCommandBuilder()
    .setName('보이스')
    .setDescription('봇 음성채널 상주(알박기) 제어')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('입장').setDescription('봇을 음성채널에 상주시킵니다')
      .addChannelOption(o => o.setName('채널').setDescription('상주할 음성채널').setRequired(true)
        .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)))
    .addSubcommand(s => s.setName('퇴장').setDescription('봇을 음성채널에서 내보냅니다')),

  async execute(interaction) {
    if (!isAdmin(interaction)) return interaction.reply({ content: '❌ 관리자만 쓸 수 있어요.', flags: 64 });
    if (!interaction.guild) return interaction.reply({ content: '❌ 서버에서만.', flags: 64 });
    const sub = interaction.options.getSubcommand();

    if (sub === '입장') {
      const ch = interaction.options.getChannel('채널');
      if (!ch || !ch.isVoiceBased()) return interaction.reply({ content: '❌ 음성채널을 선택해주세요.', flags: 64 });
      const me = interaction.guild.members.me;
      const perms = ch.permissionsFor(me);
      if (!perms || !perms.has(PermissionFlagsBits.Connect) || !perms.has(PermissionFlagsBits.ViewChannel)) {
        return interaction.reply({ content: `❌ 봇이 <#${ch.id}> 에 접속할 권한이 없어요(채널 보기/연결 권한 필요).`, flags: 64 });
      }
      await interaction.deferReply({ flags: 64 });
      const ok = await voiceCamp.join(interaction.guild, ch.id).catch(() => false);
      return interaction.editReply(ok
        ? `🔊 <#${ch.id}> 에 상주를 시작했어요. 끊기거나 강퇴돼도 자동 복귀하고, 봇 재시작 후에도 다시 들어가요. 나가려면 \`/보이스 퇴장\`.`
        : '⚠️ 접속을 시도했어요. 잠시 뒤에도 안 들어가 있으면 권한/채널을 확인해주세요.');
    }

    // 퇴장
    const was = voiceCamp.isCamping(interaction.guild.id) || voiceCamp._getChannel(interaction.guild.id);
    voiceCamp.leave(interaction.guild.id);
    return interaction.reply({ content: was ? '👋 음성채널에서 나왔어요. 자동 복귀도 해제했어요.' : 'ℹ️ 상주 중인 음성채널이 없었어요.', flags: 64 });
  },
};
