'use strict';

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

// ──────────────────────────────────────────────────────────────────────────────
// 자동 도움말: 봇에 로드된 슬래시 커맨드(client.commands)에서 유저용 명령어를
// 자동 수집 → 카테고리별로 표시. 새 유저 기능 추가 시 도움말 자동 갱신!
//
//  · 관리자/소유자 명령어 제외 규칙:
//      - 설명에 "관리자 / 소유자 / 전용" 포함  (예: "...(봇 소유자 전용)")
//      - 또는 커맨드 모듈에서 module.exports.adminOnly = true 로 명시
//  · 카테고리 지정(선택): 커맨드 모듈에서 module.exports.helpCategory = '게임' 등.
//      지정 안 하면 아래 CATEGORY_BY_CMD 매핑 → 그래도 없으면 '기타'(자동 노출)
// ──────────────────────────────────────────────────────────────────────────────

const ADMIN_DESC_RE = /관리자|소유자|전용/;

const CATEGORY_ORDER = ['계정/포인트', '게임', '경제/육성', '상점/아이템', '대출/페이백', '출석/활동', '기타'];
const CATEGORY_EMOJI = {
  '계정/포인트': '👤', '게임': '🎮', '경제/육성': '🧁', '상점/아이템': '🛒',
  '대출/페이백': '💳', '출석/활동': '📅', '기타': '📦',
};
// 현재 명령어 → 카테고리 (신규 명령어는 자동으로 '기타'에 들어가 노출됨)
const CATEGORY_BY_CMD = {
  내정보: '계정/포인트', 순위: '계정/포인트', 송금: '계정/포인트', 전적: '계정/포인트', history: '계정/포인트', 연동: '계정/포인트',
  games: '게임', 블랙잭: '게임', 가위바위보: '게임', 로또: '게임', 홀짝: '게임', 하이로우: '게임', 슬롯: '게임', 카지노홀덤: '게임', 경마: '게임',
  상점: '상점/아이템', 갈: '상점/아이템', 난사: '상점/아이템', 교환: '상점/아이템', 역할조회: '상점/아이템',
  대출: '대출/페이백',
  출석체크: '출석/활동', 부스트: '출석/활동', 부스트조회: '출석/활동', 뽀찌: '출석/활동', 도전과제: '출석/활동',
  마카롱: '경제/육성', 알바: '경제/육성', 땅파기: '경제/육성', 경험치: '경제/육성', 강화: '경제/육성', 공격: '경제/육성', 강화판매: '경제/육성', 상자: '경제/육성', 가방: '경제/육성', 물음표박스: '경제/육성', 파산: '경제/육성', 육성순위: '경제/육성',
};
const EXCLUDE = new Set(['도움말', '관리자도움말', '해', '라이센스']); // 메타/특수 명령어는 목록에서 제외

// 정적 페이지: 셀프대출 / 신용도 (버튼 기능이라 슬래시 커맨드 자동수집에 안 잡힘)
const LOAN_PAGE = {
  emoji: '🏦', title: '셀프대출/신용도',
  lines: [
    '**운영기금 채널의 버튼으로 누구나 즉시 대출!**',
    '• 🏦 **대출받기** — 신용등급 기준 한도/이자로 운영기금에서 즉시 지급 (1인 1대출)',
    '• 💳 **상환하기** — 원하는 금액만큼 상환 (비우면 전액)',
    '• 📊 **신용도** — 내 점수/등급/대출조건/변동내역 확인',
    '',
    '**신용점수 (시작 500점)** — 등급 따라 대출 한도·이자 차등!',
    '🟢 올라요: 출석체크 +2 · 대출 중 자동상환 +2 · 완납 +10~50 (빨리 갚을수록↑)',
    '🔴 내려요: 대출 실행 -10 · 연체 매일 -10 (+뽀찌 하루 3회 제한)',
    '⚠️ 완납 보너스는 **1일 이상 보유 + 7일에 1회**만 지급돼요',
    '',
    '**자동상환** — 대출 중엔 채팅잭팟·범프·출석 적립의 **50%**가 자동으로 상환돼요',
    '**연체** — 상환 권장기한(14일) 초과 시 신용점수 폭락! 이자는 계속 쌓여요 (일 단리)',
  ],
};

// 정적 페이지: 슬롯 안내
const SLOT_PAGE = {
  emoji: '🎰', title: '슬롯 (5종)',
  lines: [
    '**`/슬롯` — 프라그마틱 스타일 슬롯 5종!** 게임 선택 후 버튼으로 플레이 (변동성 ⚡1~5)',
    '🍭 **슈가팝 보난자** ⚡4 — 6×5 텀블 연쇄, 한방 특화, FS 멀티폭탄(x2~x100)',
    '⚡ **갓 오브 썬더** ⚡5 — 6×5 텀블 + 멀티 오브(x2~x500), FS 누적 멀티',
    '🐺 **와일드 문** ⚡3 — 5×3 25라인, 문 심볼 6개+ 머니 리스핀 (풀그리드 잭팟!)',
    '🔥 **슈퍼 세븐** ⚡5 — 클래식 과일 슬롯, 초고변동! FS 승리 x3',
    '💎 **젬 러시** ⚡2 — 5×4 20라인, 확장 와일드, 입문 추천',
    '',
    '• 🎰 스핀 / ⏩ **오토스핀 10·100회** (⏹ 중지) / 🎬 **한장씩 보기** (▶ 버튼으로 직접 넘기기)',
    '• 🛒 **프리스핀 구매** — 진입 스캐터 추첨! 운 좋으면 **+스핀 보너스** (88/10/2%)',
    '• **스캐터 많이 뜰수록 스핀 추가** (예: 4개=10회 → 6개=15회) · FS 중 리트리거!',
    '• 당첨 배수별 배너: x20 BIG → x50 MEGA → x100 EPIC(무지개)',
    '• 📋 배당표 버튼 · 베팅 1P~1만P · 순익 5% 세금 · 1분 무조작 시 자동 종료',
  ],
};

// 정적 페이지: 도전과제 안내
const CHALLENGE_PAGE = {
  emoji: '🎯', title: '도전과제',
  lines: [
    '**`/도전과제` — 미션 클리어하고 보상 받기!** 진행도는 채팅·게임·베팅·출석에서 자동 집계돼요',
    '',
    '📅 **일일 미션 — 매일 요일별 테마!** (매일 0시 리셋, 4주마다 난이도 상승)',
    '　월 🎰 슬롯 · 화 🪜 하이로우 · 수 💬 채팅 · 목 🃏 블랙잭',
    '　금 🎲 홀짝 · 토 💰 베팅 데이 · 일 🎯 종합 데이',
    '🗓️ **주간 챌린지** — 5주 로테이션, 매주 다른 목표 (월요일 리셋)',
    '🏆 **누적 칭호** — 34개 업적을 칭호로 수집! 하이롤러 · 잭팟 헌터 · 베테랑 겜블러 …',
    '',
    '• 완료하면 **[🎁 전체 보상 수령]** 버튼으로 한 번에 받기! (본인만 수령 가능)',
    '• 보상은 운영기금에서 지급 — 인플레 없는 총량 중립 방식이에요',
  ],
};

// 정적 페이지: 경제 육성 시스템 안내
const ECONOMY_PAGE = {
  emoji: '🧁', title: '경제 육성 (돈벌기→강화→던전)',
  lines: [
    '**돈 벌기 루프** — 순서대로 해금돼요 (마카롱 → 알바 → 땅파기)',
    '🧁 **`/마카롱 굽기`** 하루20회 — 등급별 마카롱 획득 → **`/마카롱 시세`** 보고 **`/마카롱 판매`**로 현금화 (구매/개수도)',
    '💼 **`/알바`** 하루50회 — 성공하면 시급·경험치 (알바 패스권으로 남은 횟수 한 번에)',
    '⛏️ **`/땅파기`** 하루200회 — 돈·유물·막대기! 200회 다 파면 수고박스 🏅',
    '📘 **`/경험치`** 12시간마다 분야 골라 경험치 보너스',
    '',
    '**무기 키우기**',
    '🔨 **`/강화`** — 무기 50단계 강화! 성공/유지/하락/파괴 (10·20·30·40은 안전)',
    '⚔️ **`/공격`** 1일1회 — 던전(해변/신사/타워/성) 토벌해 무기가격 비례 보상 (실패 시 레벨↓)',
    '🏷️ **`/강화판매`** — 무기 팔고 Lv1로 초기화',
    '',
    '**아이템 / 기타**',
    '🧰 **`/상자`** 랜덤박스 구매 → 🎒 **`/가방`**에서 개봉·사용·제작(종이/막대기)',
    '❓ **`/물음표박스`** — 두드려 단계 올리고 스톱으로 수령 (실패 시 파괴!)',
    '💥 **`/파산`** — 빚(마이너스)일 때 전액 탕감… 대신 신용 바닥 + 1일 격리 + 공개공지!',
    '',
    '※ 모든 보상/비용은 운영기금 연동(총량중립) — 인플레 없이 굴러가요',
  ],
};

// 항상 마지막에 붙는 정적 TIP 페이지
const TIP_PAGE = {
  emoji: '💡', title: 'TIP',
  lines: [
    '• 포인트는 채팅·음성·출석·범프·이벤트로 차곡차곡 모여요',
    '• 채팅 중 잭팟 랜덤 당첨 🎉 (포인트 + 낮은 확률로 탐아권/방어권 드랍!) / 서버 범프(Disboard) 보상 🚀 / 에어드랍 추첨 🪂',
    '• 게임 라인업: 바카라 🎴 블랙잭 🃏 카지노홀덤 ♠️ 가위바위보 ✊ 로또 🎟️ 홀짝 🎲 하이로우 🪜 경마 🏇 슬롯 🎰',
    '• `/부스트` ⚡ 100P로 24시간 적립률 3배! (서버태그 보유 시 4.5배) · 🚀 **NFL Booster 역할**은 상시 3배 (겹치면 최대 9배!) — `/내정보`에서 상태 확인',
    '• 🎯 **`/도전과제`** — 매일 바뀌는 **요일별 테마 미션**(월슬롯·화하이로우·수채팅·목블랙잭·금홀짝·토베팅·일종합) + 주간 챌린지 + 34개 누적 칭호 수집!',
    '• `/상점`에서 🎰 **통합복권** 구매 → 한 장에 탐아권/방어권/역할/포인트환급 확률 당첨!',
    '• `/교환` 유저끼리 물품·포인트 상호 거래 🔁 / `/난사` 탐아권으로 지목+랜덤 무차별 타임아웃 🔫',
    '• `/갈` 타임아웃권으로 대상 타임아웃 (방어권으로 막기 가능) ⏱️',
    '• 🎰 프로그레시브 잭팟 — 베팅할수록 상금 풀이 커져요! `/순위 잭팟`으로 순위·예상 수령액 확인',
    '• 🏆 **`/순위`** 하나로 통합! `포인트`(리더보드·칭호) · `활동`(레벨/XP·주간/월간/음성) · `잭팟` · `육성` 순위를 한 커맨드에서 (옛 /랭킹·/등수·/리더보드 대체)',
    '• 👤 **`/내정보`** — 잔액·랭킹·레벨·칭호·부스트·대출·출석·인벤토리·전적을 한 장의 카드로 (옛 /잔액·/인벤토리 통합)',
    '• 🔨 경매가 열리면 채널의 경매글 버튼으로 **포인트 입찰**! 역전당하면 입찰금은 즉시 환불돼요',
    '• 💸 매일 자동 페이백(손실 일부 환급) + 💎 롤링 콤프(베팅액 비례) 지급!',
    '• 포인트 다 썼다면? `/뽀찌` 🤑 잔액 10P 이하일 때 운영기금에서 지원!',
    '• 🏦 운영기금 채널에서 셀프대출 — 신용등급 따라 한도/이자 차등',
    '• 🔒 **`/공정성`** — 모든 랜덤 게임(슬롯·바카라·하이로우·홀짝·블랙잭·카지노홀덤·로또·경마·가위바위보)은 **Provably Fair**! 결과 전에 시드 해시가 공개돼 조작이 불가능하고, 직접 재현해 검증할 수 있어요. 게임 밑 **🔒 이건 뭔가요?** 버튼으로 쉽게 설명을 볼 수 있어요',
    '• 잠수 타면 포인트가 회수돼 활동 유저에게 재분배될 수 있어요!',
    '• 관리자 명령어는 `/관리자도움말` 에서 확인 (관리자 전용)',
  ],
};

// ── client.commands → 유저 명령어를 카테고리별 페이지 배열로 변환 ──
function buildPages(commands) {
  const groups = {};
  if (commands && typeof commands.values === 'function') {
    for (const cmd of commands.values()) {
      if (!cmd || !cmd.data) continue;
      const name = cmd.data.name;
      const desc = cmd.data.description || '';
      if (EXCLUDE.has(name)) continue;
      if (cmd.adminOnly || ADMIN_DESC_RE.test(desc)) continue; // 관리자/소유자 명령어 제외
      const cat = cmd.helpCategory || CATEGORY_BY_CMD[name] || '기타';
      (groups[cat] || (groups[cat] = [])).push({ name, desc });
    }
  }

  // 카테고리 정렬: 정의된 순서 우선, 그 외(신규 카테고리)는 뒤에, '기타'는 항상 마지막
  const known = CATEGORY_ORDER.filter(c => c !== '기타' && groups[c]);
  const extra = Object.keys(groups).filter(c => !CATEGORY_ORDER.includes(c)).sort();
  const ordered = [...known, ...extra];
  if (groups['기타']) ordered.push('기타');

  const pages = ordered.map(cat => ({
    emoji: CATEGORY_EMOJI[cat] || '📁',
    title: cat,
    lines: groups[cat]
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
      .map(c => `\`/${c.name}\` — ${c.desc}`),
  }));

  pages.push(SLOT_PAGE);      // 슬롯 5종 안내
  pages.push(CHALLENGE_PAGE); // 도전과제 안내
  pages.push(ECONOMY_PAGE);   // 경제 육성 시스템 안내
  pages.push(LOAN_PAGE);      // 셀프대출/신용도 안내
  pages.push(TIP_PAGE);       // TIP은 항상 마지막
  return pages;
}

// ── idx 페이지의 임베드 + 네비 버튼 (stateless: customId에 인덱스 인코딩) ──
function buildHelp(idx = 0, commands = null) {
  const pages = buildPages(commands);
  const total = pages.length;
  const i = Math.max(0, Math.min(parseInt(idx) || 0, total - 1));
  const p = pages[i];

  const embed = new EmbedBuilder()
    .setColor(0x6366f1)
    .setAuthor({ name: '📖 카지노봇 도움말' })
    .setTitle(`${p.emoji} ${p.title}`)
    .setDescription(p.lines.length ? p.lines.join('\n') : '(명령어 없음)')
    .setFooter({ text: `페이지 ${i + 1}/${total} · 버튼으로 넘겨보세요 (나만 보여요)` });

  // 1행: 이전 / 페이지표시 / 다음  (네비는 helpnav| 프리픽스 → 카테고리버튼과 customId 충돌 방지)
  const nav = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`helpnav|${i - 1}`).setLabel('◀ 이전').setStyle(ButtonStyle.Secondary).setDisabled(i === 0),
    new ButtonBuilder().setCustomId('help_noop').setLabel(`${i + 1} / ${total}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`helpnav|${i + 1}`).setLabel('다음 ▶').setStyle(ButtonStyle.Primary).setDisabled(i === total - 1),
  );

  // 2행~: 카테고리 바로가기 (이모지 버튼, 5개/행). 최대 4행(20개)까지만 — Discord 5행 제한 보호
  const components = [nav];
  let row = null;
  pages.slice(0, 20).forEach((pg, j) => {
    if (j % 5 === 0) { row = new ActionRowBuilder(); components.push(row); }
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`help|${j}`)
        .setLabel(pg.emoji)
        .setStyle(j === i ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(j === i)
    );
  });

  return { embeds: [embed], components };
}

module.exports = { buildHelp, buildPages };
