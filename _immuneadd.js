'use strict';
const fs = require('fs');
function patch(file, find, replace, tag) {
  let s = fs.readFileSync(file, 'utf8');
  if (s.includes(tag)) { console.log('SKIP(이미):', file); return; }
  if (!s.includes(find)) { console.log('ANCHOR 못찾음:', file, '|', tag); return; }
  s = s.replace(find, replace);
  fs.writeFileSync(file, s);
  console.log('OK:', file, '|', tag);
}

// 갈: 대상이 뉴비면 타임아웃 차단
patch('src/commands/갈.js',
  "if (require('../freeze').isFrozen(interaction.user.id)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. (아이템 사용 불가)', flags: 64 });",
  "if (require('../freeze').isFrozen(interaction.user.id)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. (아이템 사용 불가)', flags: 64 });\n    if (require('../newbie').isNewbie(target.id)) return interaction.editReply({ content: '🐣 <@' + target.id + '>님은 뉴비 보호중이라 타임아웃할 수 없습니다.', flags: 64 });",
  "newbie-gal");

// 난사: 지목 대상이 뉴비면 차단
patch('src/commands/난사.js',
  "    if (target.bot) {\n      return interaction.reply({ content: '❌ 봇은 지목할 수 없습니다.', flags: 64 }).catch(() => {});\n    }",
  "    if (target.bot) {\n      return interaction.reply({ content: '❌ 봇은 지목할 수 없습니다.', flags: 64 }).catch(() => {});\n    }\n    if (require('../newbie').isNewbie(target.id)) {\n      return interaction.reply({ content: '🐣 <@' + target.id + '>님은 뉴비 보호중이라 지목할 수 없습니다.', flags: 64 }).catch(() => {});\n    }",
  "newbie-nansa-target");

// 난사: 랜덤 victim 선정에서 뉴비 제외
patch('src/commands/난사.js',
  "if (!m.moderatable) continue;                    // 봇이 타임아웃 불가(관리자/상위역할) 제외",
  "if (!m.moderatable) continue;                    // 봇이 타임아웃 불가(관리자/상위역할) 제외\n      if (require('../newbie').isNewbie(m.id)) continue;  // 뉴비 보호 제외",
  "newbie-nansa-random");

// rewards: 채팅 적립 뉴비 배수
patch('src/rewards.js',
  "this._givePoints(discordId, message.author.username, points, 'chat_reward', '채팅 활동 보상', tagMult * boostMult);",
  "this._givePoints(discordId, message.author.username, points, 'chat_reward', '채팅 활동 보상', tagMult * boostMult * (require('./newbie').isNewbie(discordId) ? require('./newbie').NEWBIE_MULT : 1));",
  "newbie-chat");

// rewards: 음성 적립 뉴비 배수
patch('src/rewards.js',
  "this._givePoints(discordId, session.username, points, 'voice_reward', '보이스 활동 보상 (1분)', tagMult * boostMult);",
  "this._givePoints(discordId, session.username, points, 'voice_reward', '보이스 활동 보상 (1분)', tagMult * boostMult * (require('./newbie').isNewbie(discordId) ? require('./newbie').NEWBIE_MULT : 1));",
  "newbie-voice");
