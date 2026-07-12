'use strict';

const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const fairness = require('../fairness');

function infoEmbed(uid, note) {
  const f = fairness.info(uid);
  const e = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle('🔒 공정성 (Provably Fair)')
    .setDescription(
      '이 봇의 모든 랜덤 게임(슬롯·하이로우·홀짝·블랙잭·로또·경마·가위바위보)은 **결과가 나오기 전에 시드 해시를 미리 공개**합니다.\n' +
      '서버가 결과를 유리하게 조작할 수 없고, 시드를 공개하면 누구나 직접 재현해 검증할 수 있습니다.' +
      (note ? `\n\n${note}` : ''))
    .addFields(
      { name: '🔑 서버 시드 해시 (커밋)', value: `\`${f.serverSeedHash}\``, inline: false },
      { name: '🎲 내 클라이언트 시드', value: `\`${f.clientSeed}\``, inline: true },
      { name: '🔢 현재 판번호 (nonce)', value: `**${f.nonce}**`, inline: true },
    );
  if (f.prev) {
    e.addFields({
      name: '✅ 직전 시드 (공개됨 · 검증 가능)',
      value:
        `서버시드: \`${f.prev.serverSeed}\`\n` +
        `해시: \`${f.prev.serverSeedHash.slice(0, 24)}…\`\n` +
        `클라시드: \`${f.prev.clientSeed}\` · 사용 판수: ${f.prev.rounds}\n` +
        `→ \`SHA256(서버시드)\`가 위 해시와 같은지 확인하세요.`,
      inline: false,
    });
  }
  e.setFooter({ text: '🔄 시드 회전 시 현재 서버시드가 공개되고 새 시드가 커밋됩니다 · ❓ 검증 방법 참고' });
  return e;
}

function rows(uid) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`fair_rotate|${uid}`).setLabel('🔄 시드 회전 (현재 시드 공개)').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`fair_setclient|${uid}`).setLabel('✏️ 클라이언트 시드 변경').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`fair_verify|${uid}`).setLabel('❓ 검증 방법').setStyle(ButtonStyle.Secondary),
  )];
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('공정성')
    .setDescription('게임 공정성(Provably Fair) 확인 · 시드 조회/변경/회전'),

  async execute(interaction) {
    const uid = interaction.user.id;
    await interaction.reply({ embeds: [infoEmbed(uid)], components: rows(uid), flags: 64 }).catch(() => {});
  },

  // index.js: customId.startsWith('fair_') → 여기로
  async handleButton(interaction, customId) {
    const [tag, ownerId] = customId.split('|');
    if (interaction.user.id !== ownerId) {
      return interaction.reply({ content: '❌ 본인 시드만 조작할 수 있습니다. `/공정성`으로 직접 확인하세요.', flags: 64 }).catch(() => {});
    }
    const uid = ownerId;

    if (tag === 'fair_setclient') {
      const cur = fairness.info(uid);
      const modal = new ModalBuilder()
        .setCustomId(`fair_clientmodal|${uid}`)
        .setTitle('클라이언트 시드 변경')
        .addComponents(new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('seed')
            .setLabel('새 클라이언트 시드 (직접 정하세요, 최대 64자)')
            .setStyle(TextInputStyle.Short).setPlaceholder(cur.clientSeed).setMaxLength(64).setRequired(true),
        ));
      return interaction.showModal(modal).catch(() => {});
    }

    if (tag === 'fair_verify') {
      const embed = new EmbedBuilder()
        .setColor(0x3b82f6)
        .setTitle('❓ 공정성 검증 방법')
        .setDescription(
          '**1. 시드 커밋 확인**\n게임을 하기 전 `서버 시드 해시`가 공개돼 있습니다. 서버는 이 해시에 맞는 시드를 미리 정해둔 상태라 나중에 바꿀 수 없습니다.\n\n' +
          '**2. 시드 공개(reveal)**\n`🔄 시드 회전`을 누르면 지금까지 쓰던 `서버 시드` 원본이 공개됩니다.\n\n' +
          '**3. 해시 대조**\n공개된 서버시드를 `SHA256`으로 해싱한 값이 처음 봤던 해시와 같은지 확인합니다. (같으면 서버가 시드를 안 바꿈 = 조작 없음)\n\n' +
          '**4. 결과 재현**\n각 판(nonce)의 난수는 이렇게 나옵니다:\n' +
          '```\nHMAC_SHA256(key=서버시드, msg="클라시드:nonce:0")\n→ 32바이트 결과의 앞 4바이트를 정수로 읽고\n→ 4294967296 으로 나누면 첫 난수 (0~1)\n→ 다음 4바이트로 두 번째 난수… (부족하면 msg의 :0 을 :1,:2 로)\n```\n게임은 이 난수들을 순서대로 소비합니다. 같은 시드·nonce면 항상 같은 결과 → 누구나 재현 가능합니다.')
        .setFooter({ text: 'SHA256 / HMAC-SHA256은 온라인 계산기나 파이썬 hashlib·hmac으로 확인 가능' });
      return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    }

    if (tag === 'fair_rotate') {
      const res = fairness.rotate(uid);
      const note =
        `🔓 이전 시드가 공개됐습니다!\n` +
        `\`${res.revealed.serverSeed}\`\n` +
        `→ \`SHA256\` 하면 이전에 보던 해시 \`${res.revealed.serverSeedHash.slice(0, 24)}…\` 와 같아야 합니다. (${res.revealed.rounds}판 검증 가능)\n\n` +
        `🆕 새 시드가 커밋됐습니다. nonce가 0부터 다시 시작합니다.`;
      return interaction.update({ embeds: [infoEmbed(uid, note)], components: rows(uid) }).catch(() => {});
    }
  },

  // index.js: modal fair_clientmodal → 여기로
  async handleModal(interaction) {
    const [tag, ownerId] = interaction.customId.split('|');
    if (tag !== 'fair_clientmodal') return;
    if (interaction.user.id !== ownerId) return interaction.reply({ content: '❌ 본인만 변경할 수 있습니다.', flags: 64 }).catch(() => {});
    const uid = ownerId;
    const seed = interaction.fields.getTextInputValue('seed').trim().slice(0, 64);
    if (!seed) return interaction.reply({ content: '❌ 시드를 입력하세요.', flags: 64 }).catch(() => {});
    // 클라시드 변경은 시드 회전과 함께(이전 서버시드 공개, nonce 리셋) — 결과 예측 방지
    const res = fairness.rotate(uid, seed);
    const note =
      `✅ 클라이언트 시드를 \`${res.next.clientSeed}\` 로 변경했습니다.\n` +
      `🔓 기존 시드가 공개됐습니다: \`${res.revealed.serverSeed}\` (${res.revealed.rounds}판 검증 가능)\n` +
      `🆕 새 서버시드가 커밋되고 nonce가 0부터 시작합니다.`;
    return interaction.reply({ embeds: [infoEmbed(uid, note)], components: rows(uid), flags: 64 }).catch(() => {});
  },
};
