'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const airdrop = require('../airdrop');

const OWNER_ID = '1476855845454217399';

function isBoostActive(discordId) {
  const r = queries.getBoost.get(discordId);
  if (!r) return false;
  return r.expires_at > Math.floor(Date.now() / 1000);
}

// 부스트 부여 (포인트 차감 없음 — 에어드랍/선물용). 만료 unix(초) 반환
function grantBoost(discordId, username, multiplier, hours) {
  const expiresAt = Math.floor(Date.now() / 1000) + hours * 3600;
  db.transaction(() => {
    let u = queries.getUser.get(discordId);
    if (!u) { queries.createUser.run(discordId, username || discordId); u = queries.getUser.get(discordId); }
    queries.setBoost.run(discordId, expiresAt, multiplier);
    queries.logTransaction.run(u.id, 'boost_airdrop', 0, u.balance, `부스트 에어드랍 (x${multiplier}, ${hours}시간)`, null);
  })();
  return expiresAt;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('부스트에어드랍')
    .setDescription('부스트를 지정 지급 또는 랜덤 추첨으로 뿌리기 (봇 소유자 전용)')
    .addUserOption(o => o
      .setName('대상')
      .setDescription('지정 지급할 유저 (비우면 추첨대기 풀에서 랜덤 추첨)')
      .setRequired(false))
    .addIntegerOption(o => o
      .setName('인원수')
      .setDescription('랜덤 추첨 당첨 인원 (기본 1)')
      .setMinValue(1)
      .setRequired(false))
    .addNumberOption(o => o
      .setName('배율')
      .setDescription('부스트 배율 (기본 3 · 태그 보유자는 태그배율과 곱해짐)')
      .setMinValue(1)
      .setRequired(false))
    .addIntegerOption(o => o
      .setName('시간')
      .setDescription('지속 시간(시간, 기본 24, 최대 168)')
      .setMinValue(1)
      .setMaxValue(168)
      .setRequired(false)),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    const target = interaction.options.getUser('대상');
    const n      = interaction.options.getInteger('인원수') ?? 1;
    const mult   = interaction.options.getNumber('배율') ?? 3;
    const hours  = interaction.options.getInteger('시간') ?? 24;
    const fmt    = (x) => (x % 1 === 0 ? `${x}` : x.toFixed(1));

    try { await interaction.deferReply(); } catch { return; }

    // ─── 지정 모드 ───
    if (target) {
      if (target.bot) return interaction.editReply('❌ 봇에게는 부스트를 줄 수 없어요.');
      const was = isBoostActive(target.id);
      const exp = grantBoost(target.id, target.username, mult, hours);
      const embed = new EmbedBuilder()
        .setColor(0xa855f7)
        .setTitle('⚡ 부스트 지급!')
        .setDescription(
          `<@${target.id}> 님에게 **${fmt(mult)}배** 적립률 부스트를 **${hours}시간** 지급했어요! 🎁` +
          (was ? `\n\n♻️ 기존에 켜져 있던 부스트는 새 조건으로 교체됐어요.` : '') +
          `\n\n🏷️ 서버태그 보유자라면 적립 시 태그배율까지 곱해져서 더 높게 들어가요.`
        )
        .addFields(
          { name: '배율', value: `**${fmt(mult)}배**`, inline: true },
          { name: '만료', value: `<t:${exp}:R>`, inline: true },
        )
        .setTimestamp();
      return interaction.editReply({ embeds: [embed], allowedMentions: { users: [target.id] } });
    }

    // ─── 랜덤 모드 (추첨대기 풀 재활용) ───
    const status     = airdrop.getStatus();
    const candidates = airdrop.getCandidates();
    if (!status.active || candidates.length === 0) {
      return interaction.editReply('❌ 수집된 대상이 없습니다. 먼저 `/추첨대기` 로 수집을 시작하세요.');
    }

    // 이미 부스트 중인 사람 제외 → 재추첨
    const eligible = candidates.filter(id => !isBoostActive(id));
    if (eligible.length === 0) {
      return interaction.editReply('❌ 줄 사람이 없어요. 풀에 있는 사람들이 전부 이미 부스트 중이에요.');
    }

    const actualN = Math.min(n, eligible.length);
    const picked  = shuffle(eligible.slice()).slice(0, actualN);

    let exp = 0;
    for (const id of picked) {
      const uname = interaction.guild?.members?.cache?.get(id)?.user?.username || id;
      exp = grantBoost(id, uname, mult, hours);
    }
    airdrop.reset(); // 추첨 후 풀 종료 + 마감 임베드

    const lines = picked.map((id, i) => `${i + 1}. <@${id}>`);
    const embed = new EmbedBuilder()
      .setColor(0xa855f7)
      .setTitle('🎉 부스트 에어드랍 당첨!')
      .setDescription(
        `**${fmt(mult)}배** 적립률 부스트(**${hours}시간**)를 **${actualN}명**에게 지급했어요! ⚡🪂\n\n` +
        lines.join('\n')
      )
      .addFields({ name: '만료', value: `<t:${exp}:R>`, inline: true })
      .setTimestamp();
    if (actualN < n) {
      embed.setFooter({ text: `요청 ${n}명 > 추첨 가능 후보 ${actualN}명 → 가능한 인원만 추첨됨 (부스트 중인 사람 제외)` });
    }

    return interaction.editReply({ embeds: [embed], allowedMentions: { users: picked } });
  },
};
