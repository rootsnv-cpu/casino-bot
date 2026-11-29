const fs = require('fs');
const p = 'src/crazy-time-canvas.js';
let s = fs.readFileSync(p, 'utf8');
let okc = 0;
function ed(from, to, tag) { if (!s.includes(from)) { console.log('[MISS] ' + tag); return; } s = s.split(from).join(to); okc++; console.log('[OK] ' + tag); }
ed("`×${mult}`", "`×${mult ?? '?'}`", 'drawCoin/drawFlapper mult 방어(2곳)');
ed("`×${result.mult}`", "`×${result.mult ?? '?'}`", 'pachinko mult 방어');
ed("gtext(ctx,`${rc==='red'?'🔴 빨강':'🔵 파랑'} 당첨! ×${rc==='red'?result.red:result.blue}`,W/2,420,f(26,'bold'),'#22c55e','center');",
   "gtext(ctx, rc ? `${rc==='red'?'🔴 빨강':'🔵 파랑'} 당첨! ×${(rc==='red'?result.red:result.blue) ?? '?'}` : '🪙 빨강/파랑 중 선택하세요! (미선택 시 자동)', W/2,420,f(24,'bold'), rc?'#22c55e':'#fbbf24','center');",
   'coinflip 당첨문구 rc 방어');
if (okc) fs.writeFileSync(p, s);
console.log('적용 ' + okc + '건');
