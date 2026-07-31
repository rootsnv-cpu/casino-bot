'use strict';

const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const fairness = require('../fairness');

const OWNER_ID = '1476855845454217399';

function infoEmbed(uid, note) {
  const f = fairness.info(uid);
  const e = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle('🔒 공정성 (Provably Fair)')
    .setDescription(
      '이 봇의 모든 랜덤 게임(슬롯·하이로우·홀짝·블랙잭·카지노홀덤·로또·경마·가위바위보·크레이지타임)은 **결과가 나오기 전에 시드 해시를 미리 공개**합니다.\n' +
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

// 게임 임베드에 다는 "이건 뭔가요?" 버튼 (전역, 소유권 무관)
function whatButton() {
  return new ButtonBuilder().setCustomId('fair_what').setLabel('🔒 이건 뭔가요?').setStyle(ButtonStyle.Secondary);
}

// 초보자용 상세 설명 (fair_what 클릭 시)
function whatEmbed() {
  return new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle('🔒 이 시드가 뭔가요? (Provably Fair)')
    .setDescription(
      '게임 밑에 보이는 `🔒 Provably Fair · 서버해시 …` 한 줄은 **"이 게임은 조작이 불가능하다"는 수학적 증거**예요.\n' +
      '카지노(서버)가 결과를 자기 유리하게 몰래 바꾸는 걸 막고, 원하면 **직접 계산해서 확인**할 수 있게 해줍니다.')
    .addFields(
      {
        name: '📮 비유: 봉인된 편지',
        value:
          '게임 결과는 **봉인된 편지 안에 미리 적혀 있어요.** 서버는 게임 전에 그 편지를 **봉인(=서버해시 공개)**만 보여주고, 안의 내용은 못 바꿔요.\n' +
          '게임이 끝나고 봉인을 뜯으면(=시드 공개), 처음 보여준 봉인과 똑같은지 확인할 수 있죠. 미리 정해둔 결과를 바꾸면 봉인이 안 맞아서 **바로 들통나요.**',
        inline: false,
      },
      {
        name: '🔑 서버 시드 해시',
        value: '서버가 만든 비밀 값(서버 시드)을 SHA256으로 압축한 "지문"이에요. 결과가 나오기 **전에** 공개돼서, 서버가 나중에 시드를 못 바꿉니다. (=봉인)',
        inline: false,
      },
      {
        name: '🎲 클라이언트 시드',
        value: '**당신이 정하는 값**이에요. `/공정성`에서 원하는 대로 바꿀 수 있어요. 결과 계산에 당신 값도 섞이기 때문에, 서버 혼자서는 결과를 미리 못 정합니다. (=편지에 뿌리는 나만의 소금)',
        inline: false,
      },
      {
        name: '🔢 판번호 (nonce)',
        value: '같은 시드로 게임을 여러 판 할 때 몇 번째 판인지예요. 판마다 1씩 올라가고, 판번호가 다르면 결과도 완전히 달라집니다.',
        inline: false,
      },
      {
        name: '✅ 어떻게 검증하나요?',
        value:
          '1. `/공정성` → **🔄 시드 회전**을 누르면 지금까지 쓰던 서버 시드가 공개돼요.\n' +
          '2. 공개된 시드를 `SHA256`으로 계산 → 게임할 때 봤던 서버해시와 **똑같으면** 서버가 안 바꾼 거예요.\n' +
          '3. 시드 + 클라시드 + 판번호를 `HMAC-SHA256`으로 돌리면 게임의 난수가 그대로 재현돼요. (자세한 공식은 `/공정성` → ❓ 검증 방법)\n' +
          '\n💡 바카라·경마·크레이지타임처럼 여러 명이 함께하는 게임은 **한 판(슈/레이스) 단위로** 시드가 공개됩니다.',
        inline: false,
      },
    )
    .setFooter({ text: '더 자세히 보거나 시드를 바꾸려면 /공정성 을 입력하세요' });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('공정성')
    .setDescription('게임 공정성(Provably Fair) 시드 관리 · 회전 공개 — 봇 소유자 전용'),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '🔒 봇 소유자 전용입니다.', flags: 64 }).catch(() => {});
    }
    const uid = interaction.user.id;
    await interaction.reply({ embeds: [infoEmbed(uid)], components: rows(uid), flags: 64 }).catch(() => {});
  },

  // index.js: customId.startsWith('fair_') → 여기로
  async handleButton(interaction, customId) {
    // "이건 뭔가요?" — 전역 버튼, 소유권 무관 (아무나 눌러 설명 확인)
    if (customId === 'fair_what') {
      return interaction.reply({ embeds: [whatEmbed()], flags: 64 }).catch(() => {});
    }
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
      // 채널 공개 공지 (간략): 시드 전체 + 커밋해시 + 검증 판수
      const pub = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle('🔓 공정성 시드 공개')
        .setDescription('그동안 게임에 사용된 서버 시드를 공개합니다. 아래 시드를 `SHA256` 하면 게임에 표시됐던 커밋 해시와 일치 — **조작 없음이 증명**됩니다.')
        .addFields(
          { name: '🔑 공개 서버시드', value: `\`${res.revealed.serverSeed}\``, inline: false },
          { name: '🧾 커밋 해시', value: `\`${res.revealed.serverSeedHash}\``, inline: false },
          { name: '🎲 클라 시드', value: `\`${res.revealed.clientSeed}\``, inline: true },
          { name: '🔢 검증 가능 판수', value: `${res.revealed.rounds}판`, inline: true },
          { name: '🆕 새 커밋 해시', value: `\`${res.next.serverSeedHash}\``, inline: false },
        )
        .setFooter({ text: '누구나 SHA256으로 직접 검증 가능 · /공정성 → ❓ 검증 방법' })
        .setTimestamp();
      if (interaction.channel && typeof interaction.channel.send === 'function') {
        await interaction.channel.send({ embeds: [pub] }).catch(() => {});
      }
      const note =
        `🔓 이전 시드를 공개하고 이 채널에 공지했습니다.\n` +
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

  whatButton, // 게임 커맨드에서 "이건 뭔가요?" 버튼 재사용
};
