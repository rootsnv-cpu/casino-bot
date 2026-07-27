'use strict';

require('dotenv').config();
const { REST, Routes } = require('discord.js');
const fs   = require('fs');
const path = require('path');

// ─────────────────────────────────────────────────────────────
//  커맨드 등록 (임대 / 라이센스 구조)
//  - 게임 + /라이센스  →  글로벌 등록 (초대된 모든 서버에 자동 표시, 전파 최대 1시간)
//  - /라이센스관리     →  마스터 서버에서만 노출 (발급/관리 본부 전용)
// ─────────────────────────────────────────────────────────────

const MASTER_GUILD_ID = '1503248193792639028';   // 마스터 서버 (라이센스 발급/관리 본부)
const ADMIN_ONLY      = ['라이센스관리'];          // 마스터 서버 전용 관리 명령

const globalCommands = [];
const masterCommands = [];
const commandsPath    = path.join(__dirname, 'src', 'commands');
const commandFiles    = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));

for (const file of commandFiles) {
  const cmd = require(path.join(commandsPath, file));
  if (!cmd.data) continue;
  const json = cmd.data.toJSON();
  if (ADMIN_ONLY.includes(json.name)) masterCommands.push(json);
  else globalCommands.push(json);
}

const rest = new REST().setToken(process.env.BOT_TOKEN);

// 글로벌로 이전하며 정리할 (구)길드 등록 — 마스터는 제외
const LEGACY_GUILD_IDS = [...new Set([
  process.env.GUILD_ID,
  '1513554970304319528', // (구) 운영 카지노 서버 — 이제 라이센스 방식
].filter(Boolean))].filter((g) => g !== MASTER_GUILD_ID);

(async () => {
  try {
    // 1) 글로벌 등록 (게임 + /라이센스)
    console.log(`글로벌 커맨드 등록 중... (${globalCommands.length}개, 전파 최대 1시간)`);
    await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: globalCommands });
    console.log('✅ 글로벌 등록 완료');

    // 2) 마스터 서버 전용 관리 커맨드 (/라이센스관리) — 즉시 반영
    console.log(`마스터 서버(${MASTER_GUILD_ID}) 전용 관리 커맨드 등록 중... (${masterCommands.length}개)`);
    await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, MASTER_GUILD_ID), { body: masterCommands });
    console.log('✅ 마스터 서버 전용 등록 완료');

    // 3) (구)길드 등록 정리 — 글로벌과 중복 표시 방지 (빈 배열로 덮어씀)
    for (const gid of LEGACY_GUILD_IDS) {
      try {
        await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, gid), { body: [] });
        console.log(`🧹 (구)길드 ${gid} 길드 커맨드 정리 완료`);
      } catch (e) {
        console.warn(`⚠️ (구)길드 ${gid} 정리 건너뜀 (봇 부재 등): ${e.message}`);
      }
    }
    console.log('🎉 등록 완료');
  } catch (e) {
    console.error('❌ 커맨드 등록 실패:', e);
    process.exit(1);
  }
})();
