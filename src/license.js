'use strict';

// ─────────────────────────────────────────────────────────────
//  라이센스 시스템 핵심 서비스 (길드 단위 월간 라이센스)
//  - 키는 평문 미보관: SHA-256 해시만 DB 저장 (결정 3)
//  - 발급/연장은 1개월(30일) 단위
//  - 게이트 판정(evaluate)은 미들웨어가 호출 (결정 4: fail-closed)
// ─────────────────────────────────────────────────────────────

const crypto = require('crypto');
const { queries } = require('./database');

const DAY = 86400;
const MONTH_DAYS = 30;
// Crockford Base32 (I, L, O, U 제외 → 혼동 최소)
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const nowSec = () => Math.floor(Date.now() / 1000);

// 입력 코드를 정규화(대문자, 혼동문자 보정, 영숫자만) → 16자 canonical
function canonical(input) {
  return String(input || '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-Z]/g, '');
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

// 보기용 하이픈 포맷 (XXXX-XXXX-XXXX-XXXX)
function formatKey(canon) {
  return (canon.match(/.{1,4}/g) || [canon]).join('-');
}

// 80bit 랜덤 → 16자 Base32 코드 생성
function genKeyCanonical() {
  const b = crypto.randomBytes(10);
  let bits = 0n;
  for (const x of b) bits = (bits << 8n) | BigInt(x);
  let s = '';
  for (let i = 0; i < 16; i++) {
    s = ALPHABET[Number(bits & 31n)] + s;
    bits >>= 5n;
  }
  return s;
}

function audit(licenseId, guildId, action, actorId, detail) {
  try { queries.addLicenseAudit.run(licenseId || null, guildId || null, action, actorId || null, detail || null); }
  catch (_) { /* 감사로그 실패는 본 동작에 영향 없음 */ }
}

// ─── 발급 ─────────────────────────────────────────────────────
// 충돌 없는 코드를 생성해 DB에 해시로 저장. 평문 코드는 이 1회만 반환.
function createLicense({ months = 1, memo = '', plan = 'monthly', maxGuilds = 1, actorId = null } = {}) {
  const m = Math.max(1, parseInt(months, 10) || 1);
  let canon, hash;
  for (let tries = 0; tries < 5; tries++) {
    canon = genKeyCanonical();
    hash = sha256(canon);
    if (!queries.getLicenseByHash.get(hash)) break;
    canon = null;
  }
  if (!canon) throw new Error('키 생성 충돌 (재시도)');
  const info = queries.createLicense.run(hash, canon.slice(0, 4), plan, maxGuilds, m * MONTH_DAYS, memo);
  audit(info.lastInsertRowid, null, 'create', actorId, `plan=${plan} months=${m} maxGuilds=${maxGuilds}`);
  return { id: info.lastInsertRowid, key: formatKey(canon), prefix: canon.slice(0, 4), months: m, plan, maxGuilds };
}

// ─── 활성화(길드 바인딩) ──────────────────────────────────────
function activate(guildId, guildName, userId, keyInput) {
  const canon = canonical(keyInput);
  if (canon.length < 8) return { ok: false, msg: '코드 형식이 올바르지 않습니다.' };
  const lic = queries.getLicenseByHash.get(sha256(canon));
  if (!lic) return { ok: false, msg: '존재하지 않는 라이센스 코드입니다.' };
  if (lic.status === 'disabled') return { ok: false, msg: '비활성화된 라이센스입니다. 관리자에게 문의하세요.' };

  const existing = queries.getBindingByGuild.get(guildId);
  if (existing && existing.license_id !== lic.id) {
    return { ok: false, msg: '이 서버에는 이미 다른 라이센스가 등록되어 있습니다.' };
  }
  // 같은 코드 타 서버 재사용 차단 (max_guilds)
  const otherBinds = queries.getBindingsByLicense.all(lic.id).filter((x) => x.guild_id !== guildId);
  if (!existing && otherBinds.length >= (lic.max_guilds || 1)) {
    return { ok: false, msg: '이 코드는 이미 다른 서버에서 사용 중입니다.' };
  }

  if (!existing) queries.createBinding.run(lic.id, guildId, guildName || '', userId || null);

  const now = nowSec();
  let expiry;
  if (lic.activated_at && lic.expires_at && lic.expires_at > now) {
    expiry = lic.expires_at; // 이미 유효 → 기간 유지
  } else {
    expiry = now + (lic.duration_days || MONTH_DAYS) * DAY; // 신규/만료 → 새 기간
  }
  queries.setLicenseActivated.run(now, expiry, lic.id);
  audit(lic.id, guildId, 'activate', userId, `expiry=${expiry}`);
  return { ok: true, licenseId: lic.id, expiresAt: expiry, activatedAt: now, prefix: lic.key_prefix, plan: lic.plan };
}

// ─── 연장 ─────────────────────────────────────────────────────
function extend(keyInput, months = 1, actorId = null) {
  const m = Math.max(1, parseInt(months, 10) || 1);
  const lic = findLicense(keyInput);
  if (!lic) return { ok: false, msg: '존재하지 않는 라이센스입니다.' };
  const now = nowSec();
  const base = (lic.expires_at && lic.expires_at > now) ? lic.expires_at : now;
  const newExpiry = base + m * MONTH_DAYS * DAY;
  queries.extendLicenseExpiry.run(newExpiry, lic.id);
  queries.clearNotices.run(lic.id); // 연장 시 알림 기록 초기화 → 다음 만료 사이클 재알림
  audit(lic.id, null, 'extend', actorId, `+${m}m expiry=${newExpiry}`);
  return { ok: true, licenseId: lic.id, expiresAt: newExpiry };
}

// ─── 상태 변경 ────────────────────────────────────────────────
function setStatus(keyInput, status, actorId = null) {
  if (!['active', 'disabled', 'expired'].includes(status)) return { ok: false, msg: '잘못된 상태값' };
  const lic = findLicense(keyInput);
  if (!lic) return { ok: false, msg: '존재하지 않는 라이센스입니다.' };
  queries.setLicenseStatus.run(status, lic.id);
  audit(lic.id, null, 'setStatus', actorId, status);
  return { ok: true, licenseId: lic.id, status };
}

// ─── guild 바인딩 초기화 ──────────────────────────────────────
function resetGuild(keyInput, actorId = null) {
  const lic = findLicense(keyInput);
  if (!lic) return { ok: false, msg: '존재하지 않는 라이센스입니다.' };
  const binds = queries.getBindingsByLicense.all(lic.id);
  queries.deleteBindingsByLicense.run(lic.id);
  audit(lic.id, null, 'resetGuild', actorId, `removed=${binds.length}`);
  return { ok: true, licenseId: lic.id, removed: binds.length, guilds: binds.map((b) => b.guild_id) };
}

function setMemo(keyInput, memo, actorId = null) {
  const lic = findLicense(keyInput);
  if (!lic) return { ok: false, msg: '존재하지 않는 라이센스입니다.' };
  queries.setLicenseMemo.run(memo || '', lic.id);
  audit(lic.id, null, 'setMemo', actorId, memo || '');
  return { ok: true, licenseId: lic.id };
}

// ─── 조회 ─────────────────────────────────────────────────────
// 코드(평문) 또는 guild_id 또는 숫자 id 로 라이센스 1건 찾기
function findLicense(keyOrGuildOrId) {
  const raw = String(keyOrGuildOrId || '').trim();
  if (!raw) return null;
  // guild_id (전부 숫자 17자리 이상) → 바인딩 경유
  if (/^\d{16,}$/.test(raw)) {
    const b = queries.getBindingByGuild.get(raw);
    if (b) return queries.getLicenseById.get(b.license_id);
  }
  // 숫자 짧으면 license id 시도
  if (/^\d{1,9}$/.test(raw)) {
    const byId = queries.getLicenseById.get(parseInt(raw, 10));
    if (byId) return byId;
  }
  // 코드(평문)
  const canon = canonical(raw);
  if (canon.length >= 8) {
    const byHash = queries.getLicenseByHash.get(sha256(canon));
    if (byHash) return byHash;
  }
  return null;
}

function getStatusFor(guildId) { return evaluate(guildId); }

function listExpiring(days = 7) {
  const now = nowSec();
  const upper = now + days * DAY;
  return queries.getExpiringLicenses.all(now, upper);
}

// ─── 게이트 판정 (미들웨어가 호출) ────────────────────────────
function evaluate(guildId) {
  if (!guildId) return { allowed: false, reason: 'noguild' };
  if (queries.isWhitelisted.get(guildId)) return { allowed: true, reason: 'whitelist' };
  const b = queries.getBindingByGuild.get(guildId);
  if (!b) return { allowed: false, reason: 'unbound' };
  const lic = queries.getLicenseById.get(b.license_id);
  if (!lic) return { allowed: false, reason: 'nolicense' };
  if (lic.status === 'disabled') return { allowed: false, reason: 'disabled', license: lic };
  const now = nowSec();
  if (lic.expires_at && lic.expires_at <= now) {
    if (lic.status !== 'expired') queries.setLicenseStatus.run('expired', lic.id);
    return { allowed: false, reason: 'expired', license: lic, expiresAt: lic.expires_at };
  }
  queries.touchLicenseChecked.run(now, lic.id);
  return { allowed: true, reason: 'active', license: lic, expiresAt: lic.expires_at };
}

function isWhitelisted(guildId) { return !!queries.isWhitelisted.get(guildId); }
function addWhitelist(guildId, reason, actorId) {
  queries.addWhitelist.run(guildId, reason || '');
  audit(null, guildId, 'whitelistAdd', actorId, reason || '');
  return { ok: true };
}
function removeWhitelist(guildId, actorId) {
  queries.removeWhitelist.run(guildId);
  audit(null, guildId, 'whitelistRemove', actorId, '');
  return { ok: true };
}

module.exports = {
  DAY, MONTH_DAYS, nowSec, canonical, formatKey, sha256,
  createLicense, activate, extend, setStatus, resetGuild, setMemo,
  findLicense, getStatusFor, listExpiring, evaluate,
  isWhitelisted, addWhitelist, removeWhitelist,
};
