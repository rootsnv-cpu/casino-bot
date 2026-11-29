'use strict';
const fs = require('fs');
function insert(file, anchor, code) {
  let s = fs.readFileSync(file, 'utf8');
  if (/isFrozen/.test(s)) { console.log('SKIP (이미 있음):', file); return; }
  const idx = s.indexOf(anchor);
  if (idx < 0) { console.log('ANCHOR 못찾음:', file); return; }
  const pos = idx + anchor.length;
  s = s.slice(0, pos) + code + s.slice(pos);
  fs.writeFileSync(file, s);
  console.log('OK 추가:', file);
}
const FR_EDIT = "\n    if (require('../freeze').isFrozen(interaction.user.id)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. (아이템 사용 불가)', flags: 64 });";
const FR_REPLY = "\n    if (require('../freeze').isFrozen(interaction.user.id)) return interaction.reply({ content: '🔒 **통묶** 상태입니다. (아이템 사용 불가)', flags: 64 }).catch(() => {});";
insert('src/commands/갈.js', 'const discordId = interaction.user.id;', FR_EDIT);
insert('src/commands/배경설정.js', 'const discordId = interaction.user.id;', FR_REPLY);
insert('src/commands/칭호설정.js', 'async execute(interaction) {', FR_REPLY);
insert('src/commands/칭호리롤.js', 'async execute(interaction) {', FR_REPLY);
insert('src/commands/칭호강화.js', 'async execute(interaction) {', FR_REPLY);
