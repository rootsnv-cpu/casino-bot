'use strict';
const fs = require('fs');
let s = fs.readFileSync('index.js', 'utf8');
if (s.includes("cmd === '!뉴비조회'")) { console.log('SKIP: 이미 있음'); process.exit(0); }
const anchor = "        await msg.reply('✂️ <@' + target.id + '>님의 뉴비 보호를 해제했습니다.');\n      } else if (cmd === '!소명') {";
if (!s.includes(anchor)) { console.log('ANCHOR 못찾음'); process.exit(1); }
const block = [
  "        await msg.reply('✂️ <@' + target.id + '>님의 뉴비 보호를 해제했습니다.');",
  "      } else if (cmd === '!뉴비조회' || cmd === '!뉴비목록') {",
  "        if ((msg.author.id !== OWNER_ID && msg.author.id !== '1513191828629884981')) return;",
  "        const nb3 = require('./src/newbie');",
  "        const nbList = nb3.listNewbies();",
  "        const { EmbedBuilder: EB3 } = require('discord.js');",
  "        if (!nbList.length) { await msg.reply('🐣 현재 뉴비 보호 중인 유저가 없습니다.'); return; }",
  "        const nbLines = nbList.map(r => '• <@' + r.discord_id + '> — 해제 <t:' + r.expires_at + ':R>' + (r.created_by === 'auto' ? ' (자동)' : ''));",
  "        const nbEmbed3 = new EB3().setColor(0x22c55e).setTitle('🐣 뉴비 보호 목록 (' + nbList.length + '명)')",
  "          .setDescription(nbLines.join('\\n').slice(0, 4000))",
  "          .setFooter({ text: '타임아웃 면제 + 적립 ' + nb3.NEWBIE_MULT + '배 · !뉴비 / !뉴비컷 으로 관리' }).setTimestamp();",
  "        await msg.channel.send({ embeds: [nbEmbed3] });",
  "      } else if (cmd === '!소명') {",
].join('\n');
s = s.replace(anchor, block);
fs.writeFileSync('index.js', s);
console.log('OK: !뉴비조회 삽입 완료');
