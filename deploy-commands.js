'use strict';

require('dotenv').config();
const { REST, Routes } = require('discord.js');
const fs   = require('fs');
const path = require('path');

// ─────────────────────────────────────────────────────────────
//  커맨드 등록 (임대 / 라이센스 구조)
//  - 게임 + /라이센스  →  글로벌 등록 (초대된 모든 서버에 자동 표시, 전파 최대 1시간)
//  - /라이센스관리     →  마스터 서버에서만 노출 (발급/관리 본부 전용)
//  - 길드 스코프 명령  →  각 활성 길드에 직접 등록 (글로벌 100개 상한 회피 · 즉시 반영)
// ─────────────────────────────────────────────────────────────

const MASTER_GUILD_ID = '1503248193792639028';   // 마스터 서버 (라이센스 발급/관리 본부)
const LEGACY_GUILD_ID = '1513554970304319528';   // 운영(레거시) 길드
const ADMIN_ONLY      = ['라이센스관리'];          // 마스터 서버 전용 관리 명령
// 길드 스코프 명령 — 글로벌 100개 상한을 넘기지 않도록 각 길드에 직접 등록(즉시 반영).
// 관리자 전용 운영 툴이라 글로벌 전파(최대 1h)가 불필요. 전부 오너/지정 전용 저빈도 유틸이라
// 테넌트 길드에 글로벌로 뿌릴 이유가 없음 → 글로벌 카운트에서 제외해 상한 여유 확보.
const GUILD_SCOPED    = [
  '스티키',
  // 오너 전용 원샷 유틸 (2026-11-27 글로벌 100상한 → 길드스코프 이동)
  '공지', '비활성화', '활성화', '삭제', '상점지급', '소각현황',
  '전체지급', '전체회수', '추첨', '추첨대기', '포인트재분배',
  '부스트에어드랍', '보안리포트', '수집',
  // 관리진 전용 경매 (2026-11-29)
  '경매',
  // 관리진 전용 채널정리(나간사람 메시지 삭제) (2026-11-30)
  '정리',
  // 관리진 전용 유저 채팅 일괄삭제 (2026-11-30)
  '채팅삭제',
  // 임시 음성채널(JTC) (2026-12-01)
  '음성', '음성셋업', '음성설정', '음성기능', '음성초기화', '음성패널', '음성점검',
];

const globalCommands = [];
const masterCommands = [];
const guildScoped    = [];
const commandsPath    = path.join(__dirname, 'src', 'commands');
const commandFiles    = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));

for (const file of commandFiles) {
  const cmd = require(path.join(commandsPath, file));
  if (!cmd.data) continue;
  const json = cmd.data.toJSON();
  if (ADMIN_ONLY.includes(json.name)) masterCommands.push(json);
  else if (GUILD_SCOPED.includes(json.name)) guildScoped.push(json);
  else globalCommands.push(json);
}

const rest = new REST().setToken(process.env.BOT_TOKEN);

// 활성 길드 = 데이터 디렉토리의 길드 DB(한 번이라도 가입) + 마스터 + 레거시 + .env GUILD_ID.
// 각 길드에 길드 스코프 명령을 PUT → 옛 per-guild 게임 명령 잔재도 이 PUT이 교체 정리.
function activeGuildIds() {
  const ids = new Set([MASTER_GUILD_ID, LEGACY_GUILD_ID]);
  if (process.env.GUILD_ID) ids.add(process.env.GUILD_ID);
  try {
    for (const f of fs.readdirSync(path.join(__dirname, 'data', 'guilds'))) {
      if (f.endsWith('.db')) { const gid = f.slice(0, -3); if (/^\d+$/.test(gid)) ids.add(gid); }
    }
  } catch (_) { /* 디렉토리 없음 */ }
  return [...ids];
}

(async () => {
  try {
    // 1) 글로벌 등록 (게임 + /라이센스)
    console.log(`글로벌 커맨드 등록 중... (${globalCommands.length}개, 전파 최대 1시간)`);
    await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: globalCommands });
    console.log('✅ 글로벌 등록 완료');

    // 2) 길드별 등록 — 길드 스코프 명령(+마스터 전용). PUT이 옛 per-guild 잔재까지 교체 정리.
    for (const gid of activeGuildIds()) {
      const body = gid === MASTER_GUILD_ID ? [...masterCommands, ...guildScoped] : [...guildScoped];
      try {
        await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, gid), { body });
        console.log(`✅ 길드 ${gid} 등록 완료 (${body.length}개)`);
      } catch (e) {
        console.warn(`⚠️ 길드 ${gid} 등록 건너뜀 (봇 부재 등): ${e.message}`);
      }
    }
    console.log('🎉 등록 완료');
  } catch (e) {
    console.error('❌ 커맨드 등록 실패:', e);
    process.exit(1);
  }
})();
