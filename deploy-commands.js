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
  '1513554970304319528',
].filter(Boolean);

(async () => {
  for (const guildId of GUILD_IDS) {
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
