require('dotenv').config({ path: '/opt/casino-bot/.env' });
const https = require('https');
const Database = require('/opt/casino-bot/node_modules/better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db');
const MAIN = '1513554970992181339';
const token = process.env.BOT_TOKEN;
const NEW = 150;
const doSend = process.argv.includes('--send');

const items = db.prepare("SELECT id, name, price FROM shop_items WHERE item_type='unified'").all();
console.log('=== 통합복권 (item_type=unified) ===');
for (const it of items) console.log(`#${it.id} ${it.name}: ${it.price}원`);
if (!items.length) { console.log('통합복권 없음'); process.exit(0); }
const first = items[0];
const oldPrice = first.price;

function send(embed) {
  return new Promise(r => {
    const b = JSON.stringify({ embeds: [embed] });
    const req = https.request({ host: 'discord.com', path: `/api/v10/channels/${MAIN}/messages`, method: 'POST',
      headers: { Authorization: 'Bot ' + token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) } },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => r({ s: res.statusCode, d })); });
    req.on('error', e => r({ s: 0, d: String(e) })); req.write(b); req.end();
  });
}

(async () => {
  if (doSend) {
    const r = db.prepare("UPDATE shop_items SET price=? WHERE item_type='unified'").run(NEW);
    console.log(`\n가격 변경: ${r.changes}건 → ${NEW}원`);
    const embed = {
      title: '🎟️ 통합복권 가격 인하!',
      description: `**${first.name}** 가격이 내려갔어! 🎉\n\n~~${oldPrice.toLocaleString()}원~~ → **${NEW.toLocaleString()}원**\n\n한 장으로 탐아권·방어권·역할까지 한 방에 노려봐!`,
      color: 0xf1c40f,
      footer: { text: '지금 바로 /상점 에서 긁어보세요' },
      timestamp: new Date().toISOString(),
    };
    const sr = await send(embed);
    console.log('공지 전송:', sr.s, sr.d.slice(0, 200));
  } else {
    console.log(`\n(미전송) 변경 예정: ${oldPrice}원 → ${NEW}원. --send로 실행`);
  }
})();
