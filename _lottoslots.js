// 통합복권 역할 정원/보유 현황 조회 → 메인채팅방 공지
require('dotenv').config({ path: '/opt/casino-bot/.env' });
const https = require('https');
const Database = require('/opt/casino-bot/node_modules/better-sqlite3');

const DB_PATH = '/opt/casino-bot/data/casino.db';
const MAIN_CHANNEL = '1513554970992181339';
const token = process.env.BOT_TOKEN;
const gid = process.env.GUILD_ID;
const doSend = process.argv.includes('--send');

const db = new Database(DB_PATH, { readonly: true });
const now = Math.floor(Date.now() / 1000);

// unified 통합복권 아이템 조회 (스키마 유연 대응)
function cols(t) { return db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name); }
const sc = cols('shop_items');
const hasEnabled = sc.includes('enabled');
const items = db.prepare(
  `SELECT * FROM shop_items WHERE item_type='unified'`
).all();

const cntQ = db.prepare('SELECT COUNT(*) AS c FROM role_grants WHERE role_id=? AND expires_at>?');

const roleBands = [];
for (const it of items) {
  const shown = hasEnabled ? it.enabled : 1;
  let bands = [];
  try { bands = JSON.parse(it.prize_config || '[]'); } catch { bands = []; }
  if (!Array.isArray(bands)) bands = [];
  for (const b of bands) {
    if (b.t === 'role' && b.role) {
      const max = parseInt(b.max) || 0;
      const holders = cntQ.get(b.role, now).c;
      roleBands.push({
        item: it.name, itemEnabled: shown, role: String(b.role),
        max, holders, days: parseInt(b.days) || 0, pct: parseFloat(b.pct) || 0,
      });
    }
  }
}

// 역할 이름 조회 (Discord REST)
function fetchRoleNames() {
  return new Promise((resolve) => {
    https.get({ host: 'discord.com', path: `/api/v10/guilds/${gid}/roles`, headers: { Authorization: 'Bot ' + token } }, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => {
        try { const r = JSON.parse(d); const m = {}; if (Array.isArray(r)) for (const x of r) m[x.id] = x.name; resolve(m); }
        catch { resolve({}); }
      });
    }).on('error', () => resolve({}));
  });
}

function sendMessage(channelId, payload) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload);
    const req = https.request({
      host: 'discord.com', path: `/api/v10/channels/${channelId}/messages`, method: 'POST',
      headers: { Authorization: 'Bot ' + token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    req.on('error', e => resolve({ status: 0, body: String(e) }));
    req.write(body); req.end();
  });
}

(async () => {
  const names = await fetchRoleNames();
  console.log('GUILD_ID=', gid, 'unified_items=', items.length, 'role_bands=', roleBands.length);
  console.log('--- 역할 밴드 원본 ---');
  for (const b of roleBands) {
    console.log(`[${b.item}${b.itemEnabled ? '' : ' (비활성)'}] ${names[b.role] || '(이름없음)'} (${b.role}) => ${b.holders}/${b.max} , ${b.days}일, ${b.pct}%`);
  }

  // 공지 임베드용 라인 구성 (활성 아이템 + max>0 인 역할만)
  const lines = [];
  const seen = new Set();
  for (const b of roleBands) {
    if (!b.itemEnabled) continue;
    if (b.max <= 0) continue;
    if (seen.has(b.role)) continue; // 같은 역할 중복 방지
    seen.add(b.role);
    const nm = names[b.role] || `역할(${b.role})`;
    const left = Math.max(0, b.max - b.holders);
    const bar = left === 0 ? '🈵 마감' : `잔여 ${left}자리`;
    lines.push(`**<@&${b.role}>** — 👥 ${b.holders}/${b.max} · ${bar}`);
  }

  const desc = lines.length ? lines.join('\n') : '현재 정원 제한이 걸린 역할 복권이 없어.';
  const embed = {
    title: '🎟️ 통합복권 역할 정원 현황',
    description: desc + '\n\n> 통합복권을 긁어서 역할에 당첨될 수 있어. 마감된 역할은 자리가 나면 다시 도전 가능!',
    color: 0xf1c40f,
    footer: { text: '실시간 보유 인원 기준' },
    timestamp: new Date().toISOString(),
  };

  console.log('\n--- 공지 미리보기 ---');
  console.log(desc);

  if (doSend) {
    const r = await sendMessage(MAIN_CHANNEL, { embeds: [embed] });
    console.log('\nSEND status=', r.status, 'body=', r.body.slice(0, 300));
  } else {
    console.log('\n(미전송: --send 플래그 없음)');
  }
})();
