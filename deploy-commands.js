'use strict';

require('dotenv').config();
const { REST, Routes } = require('discord.js');
const fs   = require('fs');
const path = require('path');

const commands      = [];
const commandsPath  = path.join(__dirname, 'src', 'commands');
const commandFiles  = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));

for (const file of commandFiles) {
  const cmd = require(path.join(commandsPath, file));
  if (cmd.data) commands.push(cmd.data.toJSON());
}

const rest = new REST().setToken(process.env.BOT_TOKEN);

const GUILD_IDS = [
  process.env.GUILD_ID,
  '1513554970304319528', // 운영 카지노 서버 (영구 화이트리스트)
  '1503248193792639028', // 마스터 서버 (라이센스 발급/관리 본부)
].filter(Boolean);
// 중복 guild_id 제거 (env.GUILD_ID와 하드코딩이 겹칠 수 있음)
const UNIQUE_GUILD_IDS = [...new Set(GUILD_IDS)];

(async () => {
  for (const guildId of UNIQUE_GUILD_IDS) {
    try {
      console.log(`슬래시 커맨드 등록 중... 길드 ${guildId} (${commands.length}개)`);
      await rest.put(
        Routes.applicationGuildCommands(process.env.CLIENT_ID, guildId),
        { body: commands }
      );
      console.log(`✅ 길드 ${guildId} 등록 완료!`);
    } catch (e) {
      console.error(`❌ 길드 ${guildId} 등록 실패:`, e);
    }
  }
})();
