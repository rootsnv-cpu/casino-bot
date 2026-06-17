'use strict';

// ─────────────────────────────────────────────────────────────
//  라이센스 CLI (SSH 운영용) — 슬래시 명령과 동일 서비스 사용
//  사용:
//    node scripts/license.js create [개월수=1] [메모]
//    node scripts/license.js bulk <개수> [개월수=1] [메모]
//    node scripts/license.js extend <코드|guild|id> [개월수=1]
//    node scripts/license.js disable <코드|guild|id>
//    node scripts/license.js enable  <코드|guild|id>
//    node scripts/license.js reset   <코드|guild|id>
//    node scripts/license.js lookup  <코드|guild|id>
//    node scripts/license.js expiring [일수=7]
//    node scripts/license.js whitelist add|remove|list [guild] [사유]
// ─────────────────────────────────────────────────────────────

const license = require('../src/license');
const { queries } = require('../src/database');

function kst(sec) {
  if (!sec) return '-';
  const k = new Date(sec * 1000 + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())} KST`;
}
function dleft(sec) { return sec ? Math.ceil((sec - Math.floor(Date.now() / 1000)) / 86400) : '-'; }

const a = process.argv.slice(2);
const cmd = (a[0] || '').toLowerCase();

try {
  if (cmd === 'create') {
    const r = license.createLicense({ months: parseInt(a[1], 10) || 1, memo: a.slice(2).join(' ') });
    console.log(`발급 완료  ID=${r.id}  CODE=${r.key}  (${r.months}개월)`);
  } else if (cmd === 'bulk') {
    const n = parseInt(a[1], 10) || 0;
    const months = parseInt(a[2], 10) || 1;
    const memo = a.slice(3).join(' ');
    if (n < 1) throw new Error('개수를 지정하세요');
    console.log('ID\tCODE');
    for (let i = 0; i < n; i++) {
      const r = license.createLicense({ months, memo });
      console.log(`${r.id}\t${r.key}`);
    }
  } else if (cmd === 'extend') {
    const r = license.extend(a[1], parseInt(a[2], 10) || 1);
    if (!r.ok) throw new Error(r.msg);
    console.log(`연장 완료  ID=${r.licenseId}  만료=${kst(r.expiresAt)} (D-${dleft(r.expiresAt)})`);
  } else if (cmd === 'disable' || cmd === 'enable') {
    const r = license.setStatus(a[1], cmd === 'disable' ? 'disabled' : 'active');
    if (!r.ok) throw new Error(r.msg);
    console.log(`상태 변경  ID=${r.licenseId}  status=${r.status}`);
  } else if (cmd === 'reset') {
    const r = license.resetGuild(a[1]);
    if (!r.ok) throw new Error(r.msg);
    console.log(`바인딩 초기화  ID=${r.licenseId}  removed=${r.removed}  ${r.guilds.join(',')}`);
  } else if (cmd === 'lookup') {
    const lic = license.findLicense(a[1]);
    if (!lic) throw new Error('찾을 수 없음');
    const binds = queries.getBindingsByLicense.all(lic.id);
    console.log(`#${lic.id} ${lic.key_prefix}…  status=${lic.status}  plan=${lic.plan}  maxGuilds=${lic.max_guilds}`);
    console.log(`만료=${kst(lic.expires_at)} (D-${dleft(lic.expires_at)})  활성화=${kst(lic.activated_at)}`);
    console.log(`메모: ${lic.customer_memo || '-'}`);
    console.log(`바인딩(${binds.length}/${lic.max_guilds}): ${binds.map((b) => `${b.guild_name || ''}[${b.guild_id}]`).join(', ') || '없음'}`);
  } else if (cmd === 'expiring') {
    const list = license.listExpiring(parseInt(a[1], 10) || 7);
    if (!list.length) { console.log('만료 임박 없음'); }
    for (const l of list) {
      const binds = queries.getBindingsByLicense.all(l.id);
      const g = binds.length ? (binds[0].guild_name || binds[0].guild_id) : '(미바인딩)';
      console.log(`#${l.id} ${l.key_prefix}… ${g} D-${dleft(l.expires_at)} ${kst(l.expires_at)}`);
    }
  } else if (cmd === 'whitelist') {
    const act = (a[1] || '').toLowerCase();
    if (act === 'list') {
      for (const r of queries.listWhitelist.all()) console.log(`${r.guild_id}\t${r.reason || ''}`);
    } else if (act === 'add') { license.addWhitelist(a[2], a.slice(3).join(' ')); console.log('추가됨', a[2]); }
    else if (act === 'remove') { license.removeWhitelist(a[2]); console.log('제거됨', a[2]); }
    else throw new Error('whitelist add|remove|list');
  } else {
    console.log('사용법: create|bulk|extend|disable|enable|reset|lookup|expiring|whitelist');
  }
  process.exit(0);
} catch (e) {
  console.error('오류:', e.message);
  process.exit(1);
}
