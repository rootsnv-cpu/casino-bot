require('dotenv').config({ path: '/opt/casino-bot/.env' });
const https = require('https');
const Database = require('/opt/casino-bot/node_modules/better-sqlite3');
const db = new Database('/opt/casino-bot/data/casino.db', { readonly: true });
const MAIN = '1513554970992181339';
const token = process.env.BOT_TOKEN;
const gid = process.env.GUILD_ID;
const doSend = process.argv.includes('--send');
const now = Math.floor(Date.now() / 1000);

const bm = db.prepare("SELECT value v FROM bot_settings WHERE key='boost_multiplier'").get();
const boostMult = bm ? parseFloat(bm.v) : 3;

const ROLE_EFFECTS = {
  '1516072823104344247': '✨ 레어 명예 칭호 (특수 효과 없음)',
  '1524416172836261908': '🎁 채팅 잭팟 아이템(탐아권/방어권) 드랍 확률 +3%',
  '1527118770722570360': `⚡ 상시 적립 부스트 ×${boostMult}배 (착용 중 모든 포인트 적립 ${boostMult}배, /부스트와 곱연산)`,
};

const items = db.prepare("SELECT prize_config FROM shop_items WHERE item_type='unified'").all();
const cntQ = db.prepare('SELECT COUNT(*) AS c FROM role_grants WHERE role_id=? AND expires_at>?');
const roleBands = [];
for (const it of items) {
  let bands = []; try { bands = JSON.parse(it.prize_config || '[]'); } catch {}
  for (const b of bands) {
    if (b.t === 'role' && b.role) { const max = parseInt(b.max) || 0; const holders = cntQ.get(String(b.role), now).c; roleBands.push({ role: String(b.role), max, holders }); }
  }
}

function fetchNames() {
  return new Promise(r => https.get({ host: 'discord.com', path: `/api/v10/guilds/${gid}/roles`, headers: { Authorization: 'Bot ' + token } },
    res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { const a = JSON.parse(d); const m = {}; if (Array.isArray(a)) for (const x of a) m[x.id] = x.name; r(m); } catch { r({}); } }); }).on('error', () => r({})));
}
function send(embed) {
  return new Promise(r => { const b = JSON.stringify({ embeds: [embed] });
    const req = https.request({ host: 'discord.com', path: `/api/v10/channels/${MAIN}/messages`, method: 'POST', headers: { Authorization: 'Bot ' + token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) } },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => r({ s: res.statusCode, d })); }); req.on('error', e => r({ s: 0, d: String(e) })); req.write(b); req.end(); });
}

(async () => {
  const nm = await fetchNames();
  const seen = new Set();
  const lines = [];
  for (const b of roleBands) {
    if (seen.has(b.role) || b.max <= 0) continue; seen.add(b.role);
    const left = Math.max(0, b.max - b.holders);
    const bar = left === 0 ? '🈵 마감' : `잔여 ${left}자리`;
    const eff = ROLE_EFFECTS[b.role] || '효과 정보 없음';
    lines.push(`**<@&${b.role}>**  👥 ${b.holders}/${b.max} · ${bar}\n└ ${eff}`);
  }
  const desc = lines.join('\n\n') + '\n\n> 통합복권(도파민복권)을 긁어서 역할을 획득하세요! 역할마다 특별한 효과가 있어요. 🍀';
  const embed = { title: '🎟️ 통합복권 역할 현황 & 효과', description: desc, color: 0xf1c40f, footer: { text: '실시간 보유 인원 기준' }, timestamp: new Date().toISOString() };
  console.log(desc);
  if (doSend) { const r = await send(embed); console.log('\n전송:', r.s, r.d.slice(0, 120)); } else console.log('\n(미전송) --send로 실행');
})();
