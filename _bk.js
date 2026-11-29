const D = require('/opt/casino-bot/node_modules/better-sqlite3');
const db = new D('/opt/casino-bot/data/casino.db', { readonly: true });
const BANK = '1504131193157849118';
const bank = db.prepare("SELECT id, balance FROM users WHERE discord_id=?").get(BANK);
if (!bank) { console.log('운영기금 계정 없음'); process.exit(0); }
console.log('운영기금 현재 잔액: ' + bank.balance.toLocaleString() + 'P');
const now = Math.floor(Date.now()/1000);
function report(label, since) {
  const rows = db.prepare("SELECT type, SUM(amount) s, COUNT(1) c FROM transactions WHERE user_id=? " + (since?"AND created_at>=? ":"") + "GROUP BY type ORDER BY s DESC").all(...(since?[bank.id,since]:[bank.id]));
  console.log('\n=== ' + label + ' ===');
  let inSum=0, outSum=0;
  console.log('  [유입 +]');
  rows.filter(r=>r.s>0).forEach(r=>{ inSum+=r.s; console.log('    '+r.type.padEnd(20)+' +'+r.s.toLocaleString()+' ('+r.c+'건)'); });
  console.log('  [지출 -]');
  rows.filter(r=>r.s<0).forEach(r=>{ outSum+=r.s; console.log('    '+r.type.padEnd(20)+' '+r.s.toLocaleString()+' ('+r.c+'건)'); });
  console.log('  → 유입합 +'+inSum.toLocaleString()+' / 지출합 '+outSum.toLocaleString()+' / 순 '+(inSum+outSum).toLocaleString());
}
report('최근 24시간', now-86400);
report('전체 누적', null);
db.close();
