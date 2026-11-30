'use strict';

// ─────────────────────────────────────────────────────────────
//  채널 정리 — 서버를 나간 작성자의 메시지 삭제 (자기소개 채널 등)
//  · 길드 멤버 전원을 한 번 fetch해 id Set 구성(privileged GuildMembers intent 필요).
//  · 채널 메시지를 100개씩 페이지네이션하며 전수 수집.
//  · 작성자가 멤버 Set에 없고(=나감) 봇이 아니면 삭제 대상.
//  · dryRun(기본)이면 집계만, 실삭제는 개별 delete(14일 초과분 bulkDelete 불가 대응) + 레이트리밋 간격.
// ─────────────────────────────────────────────────────────────

async function fetchAllMessages(channel, hardCap = 5000) {
  const out = [];
  let before;
  while (out.length < hardCap) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || batch.size === 0) break;
    for (const m of batch.values()) out.push(m);
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  return out;
}

// opts: { dryRun=true, delayMs=400, hardCap=5000, onProgress }
async function scanLeftMembers(channel, guild, opts = {}) {
  const dryRun = opts.dryRun !== false;
  const delayMs = opts.delayMs != null ? opts.delayMs : 400;

  // 1) 현재 멤버 전원 → id Set
  let memberIds;
  try {
    const members = await guild.members.fetch();
    memberIds = new Set(members.keys());
  } catch (e) {
    return { ok: false, error: 'member_fetch_failed:' + e.message };
  }

  // 2) 메시지 전수 수집
  const msgs = await fetchAllMessages(channel, opts.hardCap || 5000);

  // 3) 나간 사람(봇 제외) 메시지 추림
  const targets = msgs.filter(m => m.author && !m.author.bot && !memberIds.has(m.author.id));
  const leftUsers = new Map();
  for (const m of targets) leftUsers.set(m.author.id, m.author.tag || m.author.username || m.author.id);

  const result = {
    ok: true, dryRun, scanned: msgs.length, memberCount: memberIds.size,
    candidates: targets.length, leftUserCount: leftUsers.size,
    sample: [...leftUsers.entries()].slice(0, 15).map(([id, tag]) => ({ id, tag })),
    deleted: 0, failed: 0,
  };
  if (dryRun) return result;

  // 4) 실삭제 (개별 — discord.js REST가 429 자동 재시도, 추가로 간격 둬 churn 완화)
  for (const m of targets) {
    try { await m.delete(); result.deleted++; }
    catch (_) { result.failed++; }
    if (typeof opts.onProgress === 'function' && (result.deleted + result.failed) % 25 === 0) {
      try { await opts.onProgress(result.deleted + result.failed, targets.length); } catch (_) {}
    }
    if (delayMs) await new Promise(r => setTimeout(r, delayMs));
  }
  return result;
}

// ─────────────────────────────────────────────────────────────
//  특정 유저의 메시지 일괄 삭제 (채널 배열 대상). /삭제 커맨드용.
//  · 14일 이내는 bulkDelete(100개씩, 빠름), 14일 초과는 개별 delete(레이트리밋 간격).
//  · dryRun(기본)이면 집계만.
// ─────────────────────────────────────────────────────────────
const FOURTEEN_MS = 14 * 24 * 60 * 60 * 1000 - 60000; // 14일 직전(bulkDelete 경계 여유)

async function purgeUserMessages(channels, userId, opts = {}) {
  const dryRun = opts.dryRun !== false;
  const delayMs = opts.delayMs != null ? opts.delayMs : 1100;
  let scanned = 0, found = 0, bulk = 0, indiv = 0, failed = 0;
  const perChannel = [];

  for (const ch of channels) {
    if (!ch || !ch.messages) continue;
    const mine = [];
    let before;
    for (;;) {
      const batch = await ch.messages.fetch({ limit: 100, before }).catch(() => null);
      if (!batch || batch.size === 0) break;
      scanned += batch.size;
      for (const m of batch.values()) if (m.author && m.author.id === userId) mine.push(m);
      before = batch.last().id;
      if (batch.size < 100) break;
    }
    if (!mine.length) continue;
    found += mine.length;
    perChannel.push({ channel: ch.name, count: mine.length });
    if (dryRun) continue;

    const now = Date.now();
    const recent = mine.filter(m => now - m.createdTimestamp < FOURTEEN_MS);
    const old = mine.filter(m => now - m.createdTimestamp >= FOURTEEN_MS);
    for (let i = 0; i < recent.length; i += 100) {
      const chunk = recent.slice(i, i + 100);
      try { const d = await ch.bulkDelete(chunk, true); bulk += d.size; }
      catch (_) { failed += chunk.length; }
      if (typeof opts.onProgress === 'function') { try { await opts.onProgress(bulk + indiv, found); } catch (_) {} }
      await new Promise(r => setTimeout(r, 1200));
    }
    for (const m of old) {
      try { await m.delete(); indiv++; } catch (_) { failed++; }
      if (typeof opts.onProgress === 'function' && (bulk + indiv) % 25 === 0) { try { await opts.onProgress(bulk + indiv, found); } catch (_) {} }
      if (delayMs) await new Promise(r => setTimeout(r, delayMs));
    }
  }
  perChannel.sort((a, b) => b.count - a.count);
  return { ok: true, dryRun, scanned, found, deleted: bulk + indiv, bulk, individual: indiv, failed, perChannel };
}

module.exports = { scanLeftMembers, fetchAllMessages, purgeUserMessages };
