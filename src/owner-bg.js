'use strict';
// ============================================================
//  유저별 캔버스 배경 레지스트리 (커스텀 배경)
//  assets/user-bg/<discord_id>.(png|jpg|jpeg|webp) 파일이 있으면
//  그 유저의 캔버스에 배경으로 깔고 검정 반투명 오버레이로 가독성 유지.
//  - 게임 캔버스가 대부분 sync라 렌더 시점엔 캐시된 이미지를 동기 draw.
//  - 상품화: 유저가 이미지 업로드 → 파일 저장 후 reloadUser(id)로 즉시 반영.
//  (구 owner-bg 호환: drawOwnerBg/initOwnerBg 별칭 유지)
// ============================================================
const fs = require('fs');
const path = require('path');
const { loadImage } = require('@napi-rs/canvas');

const OWNER_ID = '1476855845454217399';
const BG_DIR = path.join(__dirname, '..', 'assets', 'user-bg');
const PENDING_DIR = path.join(BG_DIR, 'pending'); // 승인 대기 이미지
const EXTS = ['png', 'jpg', 'jpeg', 'webp'];

// 지정 폴더에서 discord_id로 시작하는 이미지 파일 경로+ext 반환(없으면 null)
function findFile(dir, id) {
  for (const ext of EXTS) {
    const p = path.join(dir, id + '.' + ext);
    if (fs.existsSync(p)) return { path: p, ext };
  }
  return null;
}
function activePathOf(id, ext) { return path.join(BG_DIR, id + '.' + ext); }
function pendingPathOf(id, ext) { return path.join(PENDING_DIR, id + '.' + ext); }
// pending/active 폴더의 남은 파일 제거(확장자 무관)
function cleanup(dir, id) { for (const ext of EXTS) { const p = path.join(dir, id + '.' + ext); try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {} } }

const images = {}; // discord_id → Image (없으면 배경 skip)
let loaded = false;

async function loadOne(id) {
  for (const ext of EXTS) {
    const p = path.join(BG_DIR, id + '.' + ext);
    if (fs.existsSync(p)) {
      try { images[id] = await loadImage(p); return true; } catch (_) { /* 다음 확장자 시도 */ }
    }
  }
  return false;
}

// 부팅 시 1회. user-bg 폴더의 모든 배경을 캐시. 실패해도 throw 안 함.
async function initUserBg() {
  try {
    if (fs.existsSync(BG_DIR)) {
      const ids = new Set(
        fs.readdirSync(BG_DIR)
          .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
          .map((f) => f.replace(/\.(png|jpe?g|webp)$/i, ''))
      );
      for (const id of ids) await loadOne(id);
    }
  } catch (_) { /* noop */ }
  loaded = true;
  return Object.keys(images).length;
}

// 상품화용: 유저가 배경 업로드/변경 후 해당 유저 캐시만 갱신
async function reloadUser(id) {
  id = String(id);
  delete images[id];
  return loadOne(id);
}

function isOwner(id) { return id != null && String(id) === OWNER_ID; }
function hasBg(id) { return id != null && !!images[String(id)]; }
// 여러 후보 중 커스텀 배경이 있는 첫 id 반환(공용 대전 캔버스용). 없으면 null.
function pickBg(...ids) { for (const id of ids) { if (hasBg(id)) return String(id); } return null; }

// 유저 배경을 (W,H) 캔버스에 cover 스케일로 깔고 검정 dim 오버레이.
// 캔버스 배경 fillRect 직후에 호출. 반환: 그렸으면 true, 배경 없으면 false(무동작).
function drawUserBg(ctx, W, H, id, dim) {
  const img = id != null ? images[String(id)] : null;
  if (!img) return false;
  const d = (dim == null) ? 0.45 : dim; // 대비: 배경 보이면서 밝은 글씨 읽힘
  const iw = img.width, ih = img.height;
  const scale = Math.max(W / iw, H / ih); // cover
  const dw = iw * scale, dh = ih * scale;
  ctx.save();
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  ctx.fillStyle = 'rgba(0,0,0,' + d + ')';
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
  return true;
}

module.exports = {
  OWNER_ID,
  BG_DIR,
  PENDING_DIR,
  EXTS,
  findFile,
  activePathOf,
  pendingPathOf,
  cleanup,
  initUserBg,
  reloadUser,
  isOwner,
  hasBg,
  pickBg,
  drawUserBg,
  get ready() { return loaded; },
  // ── 구 owner-bg 호환 별칭 ──
  initOwnerBg: initUserBg,
  drawOwnerBg: (ctx, W, H, dim) => drawUserBg(ctx, W, H, OWNER_ID, dim),
};
