// 통합복권 프로모(150원) 5천장 판매 시 300원 자동 원복 + 공지
// crontab: */5 * * * * cd /opt/casino-bot && node _lottoprice_watch.js
require('dotenv').config({ path: '/opt/casino-bot/.env' });
const https = require('https');
const Database = require('/opt/casino-bot/node_modules/better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db');
const MAIN = '1513554970992181339';
const token = process.env.BOT_TOKEN;

const gv = (k) => { const r = db.prepare("SELECT value v FROM bot_settings WHERE key=?").get(k); return r ? r.v : null; };
const sv = (k, val) => db.prepare("INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)").run(k, String(val));
const soldOf = (id) => db.prepare("SELECT COALESCE(SUM(sold),0) s FROM lottery_sales WHERE item_id=?").get(id).s;

// ── 초기화 모드: 현재 누적을 baseline으로 저장 ──
if (process.argv.includes('--init')) {
  const itemId = 24, target = 5000, revert = 300;
  const base = soldOf(itemId);
  sv('lotto_promo_item', itemId); sv('lotto_promo_baseline', base);
  sv('lotto_promo_target', target); sv('lotto_promo_revert_price', revert); sv('lotto_promo_active', '1');
  console.log(`프로모 초기화: item#${itemId} baseline=${base} target=${target} revert=${revert}원`);
  process.exit(0);
}

// ── 체크 모드 (crontab) ──
if (gv('lotto_promo_active') !== '1') { console.log('[promo] 비활성 — 스킵'); process.exit(0); }
const itemId = parseInt(gv('lotto_promo_item')) || 24;
const baseline = parseInt(gv('lotto_promo_baseline')) || 0;
const target = parseInt(gv('lotto_promo_target')) || 5000;
const revert = parseInt(gv('lotto_promo_revert_price')) || 300;

const sold = soldOf(itemId);
const promoSold = sold - baseline;
console.log(`[promo] 누적 ${sold} / baseline ${baseline} / 프로모판매 ${promoSold}/${target}`);
if (promoSold < target) process.exit(0);

// ── 목표 달성 → 원복 + 공지 ──
const item = db.prepare("SELECT name, price FROM shop_items WHERE id=?").get(itemId);
db.prepare("UPDATE shop_items SET price=? WHERE id=?").run(revert, itemId);
sv('lotto_promo_active', '0');
console.log(`[promo] 달성! 원복 ${item.price}→${revert}원`);

const embed = {
  title: '🎟️ 통합복권 가격 원복 안내',
  description: `**${item.name}** 인하 프로모션이 종료됐어! (총 ${target.toLocaleString()}장 판매 달성 🎉)\n\n가격이 **${revert.toLocaleString()}원**으로 돌아갔어. 그동안 많이 이용해줘서 고마워!`,
  color: 0xf1c40f,
  footer: { text: '다음 이벤트도 기대해줘' },
  timestamp: new Date().toISOString(),
};
const b = JSON.stringify({ embeds: [embed] });
const req = https.request({ host: 'discord.com', path: `/api/v10/channels/${MAIN}/messages`, method: 'POST',
  headers: { Authorization: 'Bot ' + token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) } },
  res => { let d = ''; res.on('data', c => d += c); res.on('end', () => console.log('[promo] 공지 전송', res.statusCode)); });
req.on('error', e => console.log('[promo] 공지 err', e.message)); req.write(b); req.end();
