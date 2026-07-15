require('dotenv').config();
const Database = require('better-sqlite3');
const { REST, Routes } = require('discord.js');
const db = new Database('/opt/casino-bot/data/casino.db');
const FUND = '1504131193157849118';
const CH = '1513554970992181339';
const rest = new REST().setToken(process.env.BOT_TOKEN);

// ── 오류보상 500P (fund 제외 전 유저) ──
const before = db.prepare('SELECT SUM(balance) s FROM users').get().s;
const give = db.transaction(() => {
  const users = db.prepare('SELECT id, discord_id, balance FROM users WHERE discord_id != ?').all(FUND);
  const upd = db.prepare('UPDATE users SET balance = balance + 500 WHERE discord_id = ?');
  const log = db.prepare("INSERT INTO transactions (user_id, type, amount, balance, description) VALUES (?, 'error_comp', 500, ?, '오류보상 500P')");
  for (const u of users) { upd.run(u.discord_id); log.run(u.id, u.balance + 500); }
  return users.length;
});
const n = give();
const after = db.prepare('SELECT SUM(balance) s FROM users').get().s;
console.log(`오류보상 지급: ${n}명 × 500P = ${after - before}P (총잔액 ${before} → ${after})`);

// ── 공지 임베드 ──
const embed = {
  title: '🛠️ 게임 업데이트 & 오류보상',
  color: 0x22c55e,
  description:
    '더 편하게 즐기시라고 몇 가지 손봤어요! 🔧\n\n' +
    '**🎰 최소 배팅 조정**\n' +
    '　└ 🎴 바카라: **500P**부터\n' +
    '　└ 🃏 블랙잭·🎲 홀짝·🪜 하이로우·🎟️ 로또·🎰 슬롯·✊ 가위바위보·🏇 경마: **10P**부터\n\n' +
    '**🎴 바카라 수수료 자동 계산** ⚡\n' +
    '　└ 이제 **쏠 금액만 입력**하면 라이트닝 수수료가 자동으로 빠져요!\n' +
    '　└ 입력액의 **2/3가 실제 배팅** (예: 750 쏘면 → 배팅 500 + 수수료 250)\n' +
    '　└ 잔액 계산 없이 그냥 쏘고 싶은 만큼 입력하면 끝! 👍\n\n' +
    '**🎁 오류보상**\n' +
    '　└ 그동안 이것저것 손보느라 불편 끼쳐드려 죄송해요!\n' +
    '　└ 사과의 의미로 **전 유저에게 500P** 지급 완료! 💰',
  footer: { text: '즐거운 게임 되세요! 🎰' },
  timestamp: new Date().toISOString(),
};
(async () => {
  await rest.post(Routes.channelMessages(CH), { body: { embeds: [embed], allowed_mentions: { parse: [] } } });
  console.log('✅ 공지 발송 완료 → 메인채팅방');
})().catch(e => console.error('❌ 공지 실패', e.status, e.message));
