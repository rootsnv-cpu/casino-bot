'use strict';

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

// ──────────────────────────────────────────────────────────────
// 유저 도움말 페이지 (카테고리별). 명령어 추가 = 해당 lines에 한 줄만 추가!
// ──────────────────────────────────────────────────────────────
const HELP_PAGES = [
  {
    emoji: '👤', title: '계정 / 포인트',
    lines: [
      '`/잔액 [유저]` — 포인트 잔액 확인 (미입력 시 본인)',
      '`/송금 [유저] [금액]` — 다른 유저에게 포인트 송금 (수수료 차감)',
      '`/리더보드` — 포인트 TOP 10',
      '`/전적 [유저]` — 게임별 전적 통계',
      '',
      '💬 계정은 자동 생성돼요. 채팅·음성 활동으로 포인트가 쌓입니다!',
    ],
  },
  {
    emoji: '🎰', title: '바카라',
    lines: [
      '`/games` — 활성 게임 목록 및 현재 상태',
      '배팅은 **바카라 패널의 버튼**으로 해요!',
      '',
      '배당: 플레이어 `1:1` · 뱅커 `1:0.95` · 타이 `1:8` · P/B 페어 `1:11`',
    ],
  },
  {
    emoji: '🃏', title: '블랙잭 / 가위바위보',
    lines: [
      '`/블랙잭 [금액]` — 딜러와 1:1 블랙잭',
      '   버튼으로 Hit / Stand / Double, 블랙잭(21) 시 1.5배!',
      '',
      '`/가위바위보 [상대] [금액]` — 다른 유저와 1:1 베팅 대결',
      '   상대가 수락하면 시작, 이기면 판돈 획득!',
    ],
  },
  {
    emoji: '🎟️', title: '로또',
    lines: [
      '`/로또 [금액]` — 복권을 구매하고 긁어서 상금 획득',
      '   버튼을 눌러 복권을 긁어보세요! 🎴',
    ],
  },
  {
    emoji: '🛒', title: '상점 / 아이템',
    lines: [
      '`/상점` — 상점 아이템 구매',
      '`/인벤토리 [유저]` — 보유 아이템 목록 확인',
      '`/갈 [대상]` — 타임아웃권으로 대상을 타임아웃 (방어권으로 방어 가능)',
    ],
  },
  {
    emoji: '💳', title: '대출 / 페이백',
    lines: [
      '`/대출 신청` — 대출 신청 (관리자 또는 상대방 승인 필요)',
      '`/대출 목록` — 내 대출 현황 조회',
      '`/대출 상환` — 대출 상환',
      '`/대출 제의` — 상대방에게 내가 빌려주겠다고 제의',
      '',
      '`/페이백` — 지난 24시간 게임 순손실의 10% 환급 (쿨타임 24h)',
    ],
  },
  {
    emoji: '📅', title: '출석 / 활동 보상',
    lines: [
      '`/출석체크` — 매일 출석하고 보상 받기 (지정 채널에서)',
      '',
      '🎁 이렇게도 포인트를 모아요:',
      '• 채팅/음성 활동 (1분마다 적립)',
      '• 채팅 잭팟 랜덤 당첨 🎉',
      '• 서버 범프(Disboard `/bump`) 보상 🚀',
      '• 에어드랍 추첨 이벤트 🪂',
    ],
  },
  {
    emoji: '💡', title: 'TIP',
    lines: [
      '• 포인트는 채팅·음성·출석·범프·이벤트로 차곡차곡 모여요',
      '• 잠수 타면 포인트가 회수돼 활동 유저에게 재분배될 수 있어요!',
      '• 관리자 명령어는 `/관리자도움말` 에서 확인 (관리자 전용)',
    ],
  },
];

// ──────────────────────────────────────────────────────────────
// idx 페이지의 임베드 + 네비게이션 버튼 빌드 (stateless: customId에 인덱스 인코딩)
// ──────────────────────────────────────────────────────────────
function buildHelp(idx = 0) {
  const total = HELP_PAGES.length;
  const i = Math.max(0, Math.min(parseInt(idx) || 0, total - 1));
  const p = HELP_PAGES[i];

  const embed = new EmbedBuilder()
    .setColor(0x6366f1)
    .setAuthor({ name: '📖 카지노봇 도움말' })
    .setTitle(`${p.emoji} ${p.title}`)
    .setDescription(p.lines.join('\n'))
    .setFooter({ text: `페이지 ${i + 1}/${total} · 버튼으로 넘겨보세요 (나만 보여요)` });

  // 1행: 이전 / 페이지표시 / 다음
  const nav = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`helpnav|${i - 1}`).setLabel('◀ 이전').setStyle(ButtonStyle.Secondary).setDisabled(i === 0),
    new ButtonBuilder().setCustomId('help_noop').setLabel(`${i + 1} / ${total}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`helpnav|${i + 1}`).setLabel('다음 ▶').setStyle(ButtonStyle.Primary).setDisabled(i === total - 1),
  );

  // 2행~: 카테고리 바로가기 (이모지 버튼, 5개/행, 현재 페이지는 Success+비활성)
  const jumpRows = [];
  let row = null;
  HELP_PAGES.forEach((pg, j) => {
    if (j % 5 === 0) { row = new ActionRowBuilder(); jumpRows.push(row); }
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`help|${j}`)
        .setLabel(pg.emoji)
        .setStyle(j === i ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(j === i)
    );
  });

  return { embeds: [embed], components: [nav, ...jumpRows] };
}

module.exports = { buildHelp, HELP_PAGES };
