'use strict';

// 티켓 트랜스크립트 — 채널 메시지를 아바타·첨부가 보이는 HTML로 렌더.
// 외부 라이브러리 없이 직접 생성(의존성 최소화). 메시지는 채널에서 직접 페치.

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function fmtTime(ms) {
  const d = new Date(ms + 9 * 3600 * 1000); // KST
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

// 채널의 모든 메시지를 오래된→최신 순으로 수집(최대 limit개)
async function collectMessages(channel, limit = 1000) {
  const out = [];
  let before;
  while (out.length < limit) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || batch.size === 0) break;
    const arr = [...batch.values()];
    out.push(...arr);
    before = arr[arr.length - 1].id;
    if (batch.size < 100) break;
  }
  return out.reverse();
}

function renderHTML(meta, messages) {
  const rows = messages.map((m) => {
    const avatar = m.author.displayAvatarURL ? m.author.displayAvatarURL({ extension: 'png', size: 64 }) : '';
    const name = esc(m.member?.displayName || m.author.username || '알 수 없음');
    const time = fmtTime(m.createdTimestamp);
    let body = esc(m.content || '').replace(/\n/g, '<br>');
    // 임베드 요약
    if (m.embeds && m.embeds.length) {
      for (const e of m.embeds) {
        const t = esc(e.title || ''); const d = esc(e.description || '');
        body += `<div class="embed">${t ? `<div class="et">${t}</div>` : ''}${d ? `<div class="ed">${d.replace(/\n/g, '<br>')}</div>` : ''}</div>`;
      }
    }
    // 첨부
    let atts = '';
    if (m.attachments && m.attachments.size) {
      for (const a of m.attachments.values()) {
        if (/\.(png|jpe?g|gif|webp)$/i.test(a.name || a.url)) atts += `<div><img class="att" src="${esc(a.url)}"></div>`;
        else atts += `<div><a href="${esc(a.url)}">${esc(a.name || '첨부파일')}</a></div>`;
      }
    }
    return `<div class="msg"><img class="av" src="${esc(avatar)}"><div class="c"><div class="h"><span class="n">${name}</span><span class="t">${time}</span></div><div class="b">${body}${atts}</div></div></div>`;
  }).join('\n');

  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>티켓 #${esc(meta.ticketNo)} 트랜스크립트</title>
<style>
body{background:#313338;color:#dbdee1;font-family:'Segoe UI','Malgun Gothic',sans-serif;margin:0;padding:24px;}
.head{background:#2b2d31;border-radius:10px;padding:16px 20px;margin-bottom:18px;}
.head h1{margin:0 0 8px;font-size:20px;color:#fff;}
.head .meta{font-size:13px;color:#b5bac1;line-height:1.7;}
.msg{display:flex;gap:12px;padding:8px 10px;border-radius:8px;}
.msg:hover{background:#2e3035;}
.av{width:40px;height:40px;border-radius:50%;background:#1e1f22;}
.c{flex:1;min-width:0;}
.h{display:flex;align-items:baseline;gap:8px;}
.n{font-weight:600;color:#f2f3f5;}
.t{font-size:11px;color:#949ba4;}
.b{font-size:14px;line-height:1.5;word-wrap:break-word;}
.att{max-width:360px;max-height:280px;border-radius:6px;margin-top:4px;}
.embed{border-left:3px solid #5865F2;background:#2b2d31;border-radius:4px;padding:8px 12px;margin-top:4px;}
.et{font-weight:600;color:#fff;}.ed{font-size:13px;color:#dbdee1;}
</style></head><body>
<div class="head"><h1>🎫 티켓 #${esc(meta.ticketNo)} — ${esc(meta.panelName || '문의')}</h1>
<div class="meta">
연 사람: ${esc(meta.opener)}<br>
닫은 사람: ${esc(meta.closer)}<br>
담당(클레임): ${esc(meta.claimer || '없음')}<br>
연 시각: ${esc(meta.openedAt)} · 닫은 시각: ${esc(meta.closedAt)}<br>
사유: ${esc(meta.reason || '없음')} · 메시지 ${messages.length}개
</div></div>
${rows}
</body></html>`;
}

// 채널+티켓 메타 → {buffer, filename}
async function generate(channel, meta) {
  const messages = await collectMessages(channel);
  const html = renderHTML(meta, messages);
  return { buffer: Buffer.from(html, 'utf8'), filename: `ticket-${meta.ticketNo}.html`, count: messages.length };
}

module.exports = { generate, collectMessages, renderHTML };
