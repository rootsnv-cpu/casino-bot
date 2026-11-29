'use strict';
const fs = require('fs');
let s = fs.readFileSync('index.js', 'utf8');
if (s.includes("cmd === '!뉴비'")) { console.log('SKIP: 이미 !뉴비 있음'); process.exit(0); }

// ── 1) prefix: !소명 블록 앞에 !뉴비 / !뉴비컷 추가 ──
const anchor1 = "      } else if (cmd === '!소명') {";
if (!s.includes(anchor1)) { console.log('FAIL: !소명 anchor 못찾음'); process.exit(1); }
const block1 = [
  "      } else if (cmd === '!뉴비') {",
  "        if ((msg.author.id !== OWNER_ID && msg.author.id !== '1513191828629884981')) return;",
  "        if (!target) { await msg.reply('❌ `!뉴비 @유저 [일]` — 일 생략 시 2일 보호 (타임아웃 면제 + 적립 2배)'); return; }",
  "        const nb1 = require('./src/newbie');",
  "        const daysArg = args.slice(1).find(a => /^\\d+$/.test(a));",
  "        const days = daysArg !== undefined ? parseInt(daysArg, 10) : nb1.NEWBIE_DAYS;",
  "        const nbExp = nb1.setNewbie(target.id, days, msg.author.id);",
  "        const { EmbedBuilder: EB1 } = require('discord.js');",
  "        const nbEmbed = new EB1().setColor(0x22c55e).setTitle('🐣 뉴비 보호')",
  "          .setDescription('<@' + target.id + '>님이 **' + days + '일간 뉴비 보호**를 받습니다.\\n타임아웃(갈/난사) 면제 + 채팅/음성 적립 ' + nb1.NEWBIE_MULT + '배')",
  "          .addFields({ name: '해제 시각', value: '<t:' + nbExp + ':R>', inline: true })",
  "          .setFooter({ text: '지정: ' + msg.author.username }).setTimestamp();",
  "        await msg.channel.send({ embeds: [nbEmbed] });",
  "      } else if (cmd === '!뉴비컷') {",
  "        if ((msg.author.id !== OWNER_ID && msg.author.id !== '1513191828629884981')) return;",
  "        if (!target) { await msg.reply('❌ !뉴비컷 @유저'); return; }",
  "        const nb2 = require('./src/newbie');",
  "        if (!nb2.isNewbie(target.id)) { await msg.reply('⚠️ 뉴비 보호 상태가 아닙니다.'); return; }",
  "        nb2.clearNewbie(target.id);",
  "        await msg.reply('✂️ <@' + target.id + '>님의 뉴비 보호를 해제했습니다.');",
  anchor1,
].join('\n');
s = s.replace(anchor1, block1);

// ── 2) 입장 자동 뉴비 ──
const anchor2 = "client.on('guildMemberAdd', member => {";
if (s.includes(anchor2)) {
  s = s.replace(anchor2, anchor2 + "\n  try { if (member.user && !member.user.bot) require('./src/newbie').setNewbie(member.id, require('./src/newbie').NEWBIE_DAYS, 'auto'); } catch (_) {}");
} else {
  console.log('WARN: guildMemberAdd anchor 못찾음 (자동뉴비 skip)');
}

fs.writeFileSync('index.js', s);
console.log('OK: index.js 삽입 완료');
