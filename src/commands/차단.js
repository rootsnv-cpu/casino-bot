'use strict';

const { SlashCommandBuilder } = require('discord.js');
const mod = require('../mod');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('차단')
    .setDescription('유저를 서버에서 차단(밴)')
    .addUserOption(o => o.setName('유저').setDescription('대상').setRequired(true))
    .addStringOption(o => o.setName('사유').setDescription('사유').setMaxLength(500).setRequired(false)),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply('❌ 서버에서만.');
    const user = interaction.options.getUser('유저');
    const reason = interaction.options.getString('사유') || '';

    // 차단되면 서버에서 나가져 DM이 안 닿을 수 있으니, 밴 실행 전에 사유 DM을 먼저 보낸다(best-effort).
    const APPEAL_IDS = ['1476855845454217399', '1445999121600217321'];
    let dmSent = false;
    try {
      const dm = [
        `🚫 **${interaction.guild.name}** 서버에서 차단되었습니다.`,
        '',
        `사유: ${reason || '별도 사유 없음'}`,
        '',
        '소명은 아래 두 분께 개인 DM으로 문의해주세요.',
        APPEAL_IDS.map(id => `<@${id}>`).join(' · '),
      ].join('\n');
      await user.send(dm);
      dmSent = true;
    } catch (_) { /* DM 차단/비공개 → 조용히 넘어감 */ }

    const r = await mod.ban(interaction.guild, interaction.member, user, reason).catch(e => ({ ok: false, error: e.message }));
    if (!r.ok) return interaction.editReply(`❌ ${r.error}`);
    return interaction.editReply(`⛔ <@${user.id}> 차단 완료.${dmSent ? ' · 사유 DM 전송됨' : ' · DM은 막혀 있어 미전송'}`);
  },
};
