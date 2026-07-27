'use strict';

const { SlashCommandBuilder, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { getProgress, claim } = require('../challenge');
const { drawChallenges } = require('../ui-canvas');

async function render(targetUser, targetMember, isSelf) {
  const nick = (targetMember && targetMember.displayName) || targetUser.username;
  const avatarUrl = (targetMember && targetMember.displayAvatarURL)
    ? targetMember.displayAvatarURL({ extension: 'png', size: 128 })
    : targetUser.displayAvatarURL({ extension: 'png', size: 128 });
  const p = getProgress(targetUser.id);
  // 칭호(업적): 보유 → 수령가능 → 진행률 순 정렬, 상위 8개(2열×4행) 메달 표시
  const rank = m => (m.claimed ? 0 : m.done ? 1 : 2);
  const achSorted = p.achieve.slice().sort((a, b) => (rank(a) - rank(b)) || ((b.current / b.target) - (a.current / a.target)));
  const achieveShow = achSorted.slice(0, 8);
  const achieveMore = p.achieve.length - achieveShow.length;
  const achieveGot = p.achieve.filter(m => m.claimed).length;
  const buf = await drawChallenges({ discord_id: targetUser.id,
    username: nick, avatarUrl, dailyTheme: p.dailyTheme,
    daily: p.daily, weekly: p.weekly,
    achieve: achieveShow, achieveMore, achieveGot,
    claimable: p.claimable, totalClaimable: p.totalClaimable,
  });
  const files = [new AttachmentBuilder(buf, { name: 'challenges.png' })];
  const components = [];
  if (isSelf && p.claimable > 0) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`chal_claimall|${targetUser.id}`) // 본인 id 인코딩 → 남이 누르면 차단
        .setLabel(`🎁 전체 보상 수령 (+${p.totalClaimable.toLocaleString()}P)`)
        .setStyle(ButtonStyle.Success)
    ));
  }
  return { files, components };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('도전과제')
    .setDescription('일일·주간·누적 도전과제 진행 현황 확인 및 보상 수령')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('확인할 유저 (미입력 시 본인)')
      .setRequired(false)),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }
    const target = interaction.options.getUser('유저') || interaction.user;
    const member = interaction.options.getMember('유저') || interaction.member;
    const isSelf = target.id === interaction.user.id;
    try {
      const { files, components } = await render(target, member, isSelf);
      return interaction.editReply({ files, components });
    } catch (e) {
      console.error('[도전과제] 렌더 실패:', e.message);
      return interaction.editReply('❌ 도전과제 정보를 불러오지 못했습니다.').catch(() => {});
    }
  },

  async handleButton(interaction) {
    const [action, ownerId] = interaction.customId.split('|');
    if (action !== 'chal_claimall') return;
    // 본인만 수령 — 남의 도전과제 메시지 버튼을 누른 경우 차단
    if (ownerId && ownerId !== interaction.user.id) {
      return interaction.reply({
        content: '❌ 본인의 도전과제가 아닙니다! `/도전과제` 로 직접 열어서 수령해주세요.',
        flags: 64,
      }).catch(() => {});
    }
    try { await interaction.deferUpdate(); } catch {}
    const p = getProgress(interaction.user.id);
    const toClaim = [...p.daily, ...p.weekly, ...p.achieve].filter(m => m.done && !m.claimed);
    let total = 0; const names = [];
    for (const m of toClaim) {
      const r = claim(interaction.user.id, m.key);
      if (r.ok) { total += r.reward; names.push(m.title); }
    }
    try {
      const { files, components } = await render(interaction.user, interaction.member, true);
      await interaction.editReply({ files, components });
    } catch (e) { console.error('[도전과제] 재렌더 실패:', e.message); }
    const msg = total > 0
      ? `🎁 도전과제 보상 **+${total.toLocaleString()}P** 수령 완료!\n· ${names.join('\n· ')}`
      : '수령할 수 있는 보상이 없어요. (운영기금 부족 시 잠시 후 재시도)';
    await interaction.followUp({ content: msg, flags: 64 }).catch(() => {});
  },
};
