'use strict';

// ─────────────────────────────────────────────────────────────
//  메시지 미러 — 채팅로그용 원문 보관소.
//  Discord 캐시엔 봇 기동 이후 지나간 메시지만 남아, 오래된 메시지가
//  삭제/수정되면 serverlog가 내용을 못 집는다("캐시에 없음").
//  → 채팅로그가 켜진 길드의 (봇 제외) 모든 메시지를 길드 DB에 미리 적재해
//    삭제/수정 시 원문·작성자·첨부를 여기서 복원한다.
//  저장 대상: log_chat_channel 설정된 길드만(불필요한 쓰기 방지).
//  보관: RETENTION_DAYS 경과분 자동 prune. 길드별 DB(message_archive).
// ─────────────────────────────────────────────────────────────

const { getGuildBundle, listGuildDbIds, runWithGuild, queries } = require('./database');

const RETENTION_DAYS = 14;         // 원문 보관 기간
const _ensured = new Set();        // 테이블 보장한 guildId
let _logGuilds = new Set();        // 채팅로그 켜진 guildId (주기 갱신)

function ensure(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS message_archive (
    message_id  TEXT PRIMARY KEY,
    channel_id  TEXT,
    author_id   TEXT,
    author_tag  TEXT,
    content     TEXT,
    attachments TEXT,
    created_at  INTEGER
  );`);
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_msgarch_created ON message_archive(created_at)'); } catch (_) {}
}

function dbFor(guildId) {
  const { db } = getGuildBundle(guildId);
  if (!_ensured.has(guildId)) { ensure(db); _ensured.add(guildId); }
  return db;
}

// 채팅로그 켜진 길드 목록 갱신 (주기 호출)
function refreshLogGuilds() {
  try {
    const s = new Set();
    for (const gid of listGuildDbIds()) {
      const on = runWithGuild(gid, () => { const r = queries.getSetting.get('log_chat_channel'); return r && r.value; });
      if (on) s.add(gid);
    }
    _logGuilds = s;
  } catch (e) { console.error('[MsgArchive] refresh:', e.message); }
}

// messageCreate 훅: 원문 적재 (best-effort, 실패해도 조용히)
function record(msg) {
  try {
    if (!msg.guild || msg.system) return;
    if (msg.author && msg.author.bot) return;
    if (!_logGuilds.has(msg.guild.id)) return;
    const atts = (msg.attachments && msg.attachments.size)
      ? JSON.stringify([...msg.attachments.values()].map(a => ({ name: a.name, url: a.url, contentType: a.contentType, size: a.size })))
      : null;
    const content = msg.content || '';
    if (!content && !atts) return; // 저장할 게 없음 (임베드-only 등)
    dbFor(msg.guild.id)
      .prepare('INSERT OR REPLACE INTO message_archive(message_id,channel_id,author_id,author_tag,content,attachments,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(msg.id, msg.channelId, msg.author ? msg.author.id : null, msg.author ? msg.author.tag : null,
        content, atts, Math.floor((msg.createdTimestamp || Date.now()) / 1000));
  } catch (_) { /* 로깅은 best-effort */ }
}

// 삭제/수정 시 원문 조회
function get(guildId, messageId) {
  try {
    return dbFor(guildId).prepare('SELECT * FROM message_archive WHERE message_id=?').get(messageId) || null;
  } catch (_) { return null; }
}

// 수정 반영: 다음 수정의 "이전"이 맞도록 최신본으로 갱신
function updateContent(guildId, messageId, content) {
  try {
    dbFor(guildId).prepare('UPDATE message_archive SET content=? WHERE message_id=?').run(content || '', messageId);
  } catch (_) {}
}

function prune() {
  const cutoff = Math.floor(Date.now() / 1000) - RETENTION_DAYS * 86400;
  for (const gid of _logGuilds) {
    try { dbFor(gid).prepare('DELETE FROM message_archive WHERE created_at < ?').run(cutoff); } catch (_) {}
  }
}

function start() {
  refreshLogGuilds();
  const iv1 = setInterval(refreshLogGuilds, 60 * 1000);
  const iv2 = setInterval(prune, 6 * 3600 * 1000);
  const t0  = setTimeout(prune, 30 * 1000);
  if (iv1.unref) iv1.unref();
  if (iv2.unref) iv2.unref();
  if (t0.unref) t0.unref();
  console.log('[MsgArchive] 메시지 미러 시작 (채팅로그 길드, ' + RETENTION_DAYS + '일 보관)');
}

module.exports = { record, get, updateContent, start, refreshLogGuilds };
