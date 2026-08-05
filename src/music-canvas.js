'use strict';

// 🎵 음악 플레이어 캔버스 — 앨범아트 + 곡정보 + 진행바 + 대기열. music.js가 호출.
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const fsMod = require('fs');

// 폰트 등록 (ui-canvas와 동일 스택, 중복 등록 무해)
let KR = 'sans-serif';
for (const p of ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', '/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc']) {
  if (fsMod.existsSync(p)) {
    try {
      GlobalFonts.registerFromPath(p, 'UiKR');
      KR = 'UiKR, NotoEmoji, sans-serif';
      try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'NotoEmoji'); } catch (_) {}
    } catch (_) {}
    break;
  }
}
const ACCENT = '#1db954';

function fmt(ms) {
  if (!ms || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h > 0 ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(ss).padStart(2, '0');
}
function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function clipText(ctx, text, maxW) {
  text = String(text == null ? '' : text);
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

// data: { title, author, thumbImg, posMs, durMs, volume, loop, paused, queue:[{title,duration}], requester, idle }
function drawMusicCard(d) {
  const W = 760;
  const q = d.queue || [];
  const qShow = Math.min(q.length, 3);
  const more = q.length > qShow;
  const baseH = 300;
  const H = qShow ? (baseH + 60 + qShow * 30 + (more ? 26 : 0) + 20) : baseH;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // 배경: 앨범아트 블러(다운스케일→업스케일로 뭉갬) + 어두운 오버레이. 썸네일 없으면 그라디언트
  if (d.thumbImg) {
    const tmp = createCanvas(48, 48);
    const tctx = tmp.getContext('2d');
    const iw = d.thumbImg.width, ih = d.thumbImg.height, sc = Math.max(48 / iw, 48 / ih);
    tctx.drawImage(d.thumbImg, (48 - iw * sc) / 2, (48 - ih * sc) / 2, iw * sc, ih * sc);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(tmp, 0, 0, W, H);
    const ov = ctx.createLinearGradient(0, 0, 0, H);
    ov.addColorStop(0, 'rgba(13,13,22,0.74)'); ov.addColorStop(1, 'rgba(13,13,22,0.92)');
    ctx.fillStyle = ov; ctx.fillRect(0, 0, W, H);
  } else {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#191927'); g.addColorStop(1, '#0d0d16');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  // 좌측 액센트 라인
  ctx.fillStyle = ACCENT; ctx.fillRect(0, 0, 6, H);

  // 앨범아트
  const ax = 30, ay = 30, as = 200;
  ctx.save();
  roundRect(ctx, ax, ay, as, as, 18); ctx.clip();
  if (d.thumbImg) {
    // cover 비율 유지
    const iw = d.thumbImg.width, ih = d.thumbImg.height;
    const scale = Math.max(as / iw, as / ih);
    const dw = iw * scale, dh = ih * scale;
    ctx.drawImage(d.thumbImg, ax + (as - dw) / 2, ay + (as - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = '#262636'; ctx.fillRect(ax, ay, as, as);
    ctx.fillStyle = '#4a4a5e'; ctx.font = '80px ' + KR;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🎵', ax + as / 2, ay + as / 2);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
  roundRect(ctx, ax, ay, as, as, 18); ctx.stroke();

  const tx = 260, tw = W - tx - 30;

  // 상태 배지
  const badge = d.idle ? '💤 대기 중' : (d.paused ? '⏸️ 일시정지' : '▶️ 재생 중');
  ctx.font = 'bold 18px ' + KR;
  const bw = ctx.measureText(badge).width + 26;
  ctx.fillStyle = d.idle ? '#3a3a4a' : (d.paused ? '#6b5b1f' : ACCENT);
  roundRect(ctx, tx, 34, bw, 30, 15); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(badge, tx + 13, 55);

  if (d.idle) {
    ctx.fillStyle = '#e8e8f0'; ctx.font = 'bold 26px ' + KR;
    ctx.fillText('음악 플레이어', tx, 105);
    ctx.fillStyle = '#9a9ab0'; ctx.font = '17px ' + KR;
    ctx.fillText(clipText(ctx, '이 채널에 노래 제목이나 유튜브 링크를', tw), tx, 140);
    ctx.fillText(clipText(ctx, '입력하면 재생됩니다. (음성채널 입장 후)', tw), tx, 166);
    return canvas.toBuffer('image/png');
  }

  // 제목
  ctx.fillStyle = '#ffffff'; ctx.font = 'bold 28px ' + KR;
  ctx.fillText(clipText(ctx, d.title, tw), tx, 108);
  // 아티스트
  ctx.fillStyle = '#a9a9c0'; ctx.font = '18px ' + KR;
  ctx.fillText(clipText(ctx, d.author || '', tw), tx, 138);

  // 진행바
  const barX = tx, barY = 172, barW = tw, barH = 8;
  const ratio = d.durMs ? Math.min(1, Math.max(0, d.posMs / d.durMs)) : 0;
  ctx.fillStyle = '#3a3a4a'; roundRect(ctx, barX, barY, barW, barH, 4); ctx.fill();
  ctx.fillStyle = ACCENT; roundRect(ctx, barX, barY, Math.max(barH, barW * ratio), barH, 4); ctx.fill();
  // 노브
  ctx.fillStyle = '#fff'; ctx.beginPath();
  ctx.arc(barX + barW * ratio, barY + barH / 2, 7, 0, Math.PI * 2); ctx.fill();
  // 시간
  ctx.fillStyle = '#9a9ab0'; ctx.font = '15px ' + KR;
  ctx.fillText(fmt(d.posMs), barX, barY + 30);
  const durTxt = d.durMs ? fmt(d.durMs) : 'LIVE';
  ctx.textAlign = 'right'; ctx.fillText(durTxt, barX + barW, barY + 30); ctx.textAlign = 'left';

  // 볼륨 / 반복 / 요청자
  const REPEAT = { off: '반복 끔', track: '한 곡 반복', queue: '전체 반복' };
  ctx.fillStyle = '#c8c8d8'; ctx.font = '16px ' + KR;
  ctx.fillText('🔊 ' + (d.volume != null ? d.volume : 100) + '%     🔁 ' + (REPEAT[d.loop] || '반복 끔'), tx, 240);
  if (d.requester) {
    ctx.fillStyle = '#7a7a90'; ctx.font = '14px ' + KR;
    ctx.fillText(clipText(ctx, '요청: ' + d.requester, tw), tx, 266);
  }

  // 대기열
  if (qShow) {
    let y = baseH + 8;
    ctx.strokeStyle = 'rgba(255,255,255,0.09)'; ctx.beginPath(); ctx.moveTo(30, y); ctx.lineTo(W - 30, y); ctx.stroke();
    y += 28;
    ctx.fillStyle = ACCENT; ctx.font = 'bold 15px ' + KR;
    ctx.fillText('📋 다음 곡 · ' + q.length + '곡', 30, y);
    y += 26;
    ctx.font = '15px ' + KR;
    for (let i = 0; i < qShow; i++) {
      const t = q[i];
      ctx.fillStyle = '#8a8aa0'; ctx.fillText(String(i + 1), 34, y + 4);
      ctx.fillStyle = '#d8d8e8';
      ctx.fillText(clipText(ctx, t.title, W - 200), 58, y + 4);
      ctx.fillStyle = '#8a8aa0'; ctx.textAlign = 'right';
      ctx.fillText(fmt(t.duration), W - 30, y + 4); ctx.textAlign = 'left';
      y += 30;
    }
    if (more) {
      ctx.fillStyle = '#70708a'; ctx.font = '14px ' + KR;
      ctx.fillText('… 외 ' + (q.length - qShow) + '곡', 58, y + 2);
    }
  }

  return canvas.toBuffer('image/png');
}

module.exports = { drawMusicCard };
