'use strict';

// 티켓 시스템 스키마 + prepared 캐시 (길드별 DB). database.js initGameSchema에서 ensure 호출.
// 전 Phase(P2~P4) 컬럼을 한 번에 생성해 재마이그레이션을 피한다.

function ensureTicketSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ticket_panels (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      name            TEXT,
      post_channel_id TEXT,
      message_id      TEXT,
      embed_title     TEXT DEFAULT '문의하기',
      embed_desc      TEXT DEFAULT '아래 버튼을 눌러 문의를 남겨주세요.',
      embed_color     TEXT DEFAULT '#5865F2',
      thumb_url       TEXT,
      image_url       TEXT,
      btn_label       TEXT DEFAULT '티켓 열기',
      btn_style       INTEGER DEFAULT 1,   -- 1 primary / 2 secondary / 3 success / 4 danger
      btn_emoji       TEXT DEFAULT '🎫',
      support_roles   TEXT DEFAULT '',     -- csv
      category_id     TEXT,
      overflow_category TEXT,
      transcript_channel TEXT,
      save_transcript INTEGER DEFAULT 1,
      mention_ids     TEXT DEFAULT '',     -- csv (role/user)
      mention_delete  INTEGER DEFAULT 1,
      form_id         INTEGER,
      welcome_title   TEXT DEFAULT '문의가 접수되었어요',
      welcome_desc    TEXT DEFAULT '{유저}님, 담당자가 곧 도와드릴게요. 편하게 내용을 적어주세요.',
      welcome_color   TEXT DEFAULT '#5865F2',
      welcome_footer  TEXT DEFAULT '',
      welcome_fields  TEXT DEFAULT '',     -- json
      name_scheme     TEXT DEFAULT 'numuser', -- num|user|numuser|custom
      name_custom     TEXT DEFAULT '',
      cooldown_sec    INTEGER DEFAULT 0,
      max_per_user    INTEGER DEFAULT 1,   -- 0=무제한, 최대 10
      allow_user_close INTEGER DEFAULT 1,
      confirm_close   INTEGER DEFAULT 1,
      close_reasons   TEXT DEFAULT '',     -- csv (최대 25)
      allow_custom_reason INTEGER DEFAULT 1,
      claim_hide      INTEGER DEFAULT 0,
      claim_view_others INTEGER DEFAULT 1,
      claim_write_others INTEGER DEFAULT 1,
      open_roles      TEXT DEFAULT '',     -- json 규칙 [{mode:'allow'|'deny', id}]
      hours_json      TEXT DEFAULT '',     -- 운영시간 {mon:[s,e],...}
      autoclose_leave INTEGER DEFAULT 0,
      autoclose_noresp_hours INTEGER DEFAULT 0,
      autoclose_idle_hours   INTEGER DEFAULT 0,
      feedback        INTEGER DEFAULT 0,
      allow_cmd_open  INTEGER DEFAULT 1,
      created_at      INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS tickets (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_no     INTEGER,
      panel_id      INTEGER,
      channel_id    TEXT,
      opener_id     TEXT,
      claimed_by    TEXT,
      status        TEXT DEFAULT 'open',   -- open|closed
      opened_at     INTEGER DEFAULT (unixepoch()),
      closed_at     INTEGER,
      closed_by     TEXT,
      close_reason  TEXT,
      first_response_at INTEGER,
      last_user_msg_at  INTEGER,
      last_msg_at   INTEGER,
      form_answers  TEXT                    -- json
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_status  ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_tickets_channel ON tickets(channel_id);
    CREATE TABLE IF NOT EXISTS ticket_participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER, target_id TEXT, is_role INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS ticket_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER, user_id TEXT, stars INTEGER, comment TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS ticket_forms (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS ticket_form_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, form_id INTEGER, idx INTEGER,
      label TEXT, style TEXT DEFAULT 'short', required INTEGER DEFAULT 1,
      min_len INTEGER DEFAULT 0, max_len INTEGER DEFAULT 0, placeholder TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS ticket_tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, content TEXT,
      embed_json TEXT DEFAULT '', created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS ticket_staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, target_id TEXT,
      is_role INTEGER DEFAULT 1, team_name TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS ticket_blacklist (
      id INTEGER PRIMARY KEY AUTOINCREMENT, target_id TEXT, is_role INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS ticket_scheduled (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER, kind TEXT,
      run_at INTEGER, meta TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS ticket_multipanels (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, post_channel_id TEXT,
      message_id TEXT, items_json TEXT DEFAULT '[]', style TEXT DEFAULT 'buttons',
      embed_title TEXT DEFAULT '문의 센터', embed_desc TEXT DEFAULT '원하는 항목을 선택해 문의를 남겨주세요.',
      embed_color TEXT DEFAULT '#5865F2', created_at INTEGER DEFAULT (unixepoch())
    );
  `);
  // 안전 ALTER (이미 있으면 무시) — 추후 컬럼 추가용
  const alt = (s) => { try { db.exec(s); } catch (_) {} };
  alt("ALTER TABLE ticket_panels ADD COLUMN name_custom TEXT DEFAULT ''");
  alt('ALTER TABLE tickets ADD COLUMN no_autoclose INTEGER DEFAULT 0'); // /티켓설정 자동닫기제외
}

// ─── prepared 캐시 (raw db별) ───
const _cache = new WeakMap();
function tq(db) {
  let q = _cache.get(db);
  if (q) return q;
  q = {
    // panels
    insertPanel: db.prepare('INSERT INTO ticket_panels (name, post_channel_id, category_id, support_roles, transcript_channel) VALUES (?, ?, ?, ?, ?)'),
    getPanel:    db.prepare('SELECT * FROM ticket_panels WHERE id = ?'),
    listPanels:  db.prepare('SELECT * FROM ticket_panels ORDER BY id'),
    setPanelMsg: db.prepare('UPDATE ticket_panels SET post_channel_id = ?, message_id = ? WHERE id = ?'),
    deletePanel: db.prepare('DELETE FROM ticket_panels WHERE id = ?'),
    updatePanelField: null, // 동적 — tickets.js에서 화이트리스트 컬럼으로 처리
    // tickets
    nextTicketNo: db.prepare('SELECT COALESCE(MAX(ticket_no),0)+1 AS n FROM tickets'),
    insertTicket: db.prepare('INSERT INTO tickets (ticket_no, panel_id, channel_id, opener_id, form_answers) VALUES (?, ?, ?, ?, ?)'),
    getTicketByChannel: db.prepare('SELECT * FROM tickets WHERE channel_id = ?'),
    getTicket:   db.prepare('SELECT * FROM tickets WHERE id = ?'),
    openByUserPanel: db.prepare("SELECT COUNT(*) c FROM tickets WHERE opener_id = ? AND panel_id = ? AND status = 'open'"),
    openByUser:  db.prepare("SELECT COUNT(*) c FROM tickets WHERE opener_id = ? AND status = 'open'"),
    lastOpenByUserPanel: db.prepare("SELECT opened_at FROM tickets WHERE opener_id = ? AND panel_id = ? ORDER BY opened_at DESC LIMIT 1"),
    setClaim:    db.prepare('UPDATE tickets SET claimed_by = ? WHERE id = ?'),
    setStatusClosed: db.prepare("UPDATE tickets SET status = 'closed', closed_at = unixepoch(), closed_by = ?, close_reason = ? WHERE id = ?"),
    setFirstResp: db.prepare('UPDATE tickets SET first_response_at = ? WHERE id = ? AND first_response_at IS NULL'),
    touchUserMsg: db.prepare('UPDATE tickets SET last_user_msg_at = ?, last_msg_at = ? WHERE id = ?'),
    touchMsg:    db.prepare('UPDATE tickets SET last_msg_at = ? WHERE id = ?'),
    setPanelOf:  db.prepare('UPDATE tickets SET panel_id = ? WHERE id = ?'),
    setNoAutoclose: db.prepare('UPDATE tickets SET no_autoclose = ? WHERE id = ?'),
    listOpen:    db.prepare("SELECT * FROM tickets WHERE status = 'open'"),
    // participants
    addPart:     db.prepare('INSERT INTO ticket_participants (ticket_id, target_id, is_role) VALUES (?, ?, ?)'),
    delPart:     db.prepare('DELETE FROM ticket_participants WHERE ticket_id = ? AND target_id = ?'),
    listParts:   db.prepare('SELECT * FROM ticket_participants WHERE ticket_id = ?'),
    // staff
    addStaff:    db.prepare('INSERT INTO ticket_staff (kind, target_id, is_role, team_name) VALUES (?, ?, ?, ?)'),
    delStaff:    db.prepare('DELETE FROM ticket_staff WHERE kind = ? AND target_id = ?'),
    listStaff:   db.prepare('SELECT * FROM ticket_staff'),
    listStaffKind: db.prepare('SELECT * FROM ticket_staff WHERE kind = ?'),
    // blacklist
    getBlacklist: db.prepare('SELECT * FROM ticket_blacklist WHERE target_id = ?'),
    addBlacklist: db.prepare('INSERT INTO ticket_blacklist (target_id, is_role) VALUES (?, ?)'),
    delBlacklist: db.prepare('DELETE FROM ticket_blacklist WHERE target_id = ?'),
    listBlacklist: db.prepare('SELECT * FROM ticket_blacklist'),
    // forms
    insertForm:  db.prepare('INSERT INTO ticket_forms (name) VALUES (?)'),
    getForm:     db.prepare('SELECT * FROM ticket_forms WHERE id = ?'),
    listForms:   db.prepare('SELECT * FROM ticket_forms ORDER BY id'),
    deleteForm:  db.prepare('DELETE FROM ticket_forms WHERE id = ?'),
    addQuestion: db.prepare('INSERT INTO ticket_form_questions (form_id, idx, label, style, required, min_len, max_len, placeholder) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    listQuestions: db.prepare('SELECT * FROM ticket_form_questions WHERE form_id = ? ORDER BY idx'),
    delQuestions: db.prepare('DELETE FROM ticket_form_questions WHERE form_id = ?'),
    // feedback
    addFeedback: db.prepare('INSERT INTO ticket_feedback (ticket_id, user_id, stars, comment) VALUES (?, ?, ?, ?)'),
    setFeedbackComment: db.prepare('UPDATE ticket_feedback SET comment = ? WHERE id = ?'),
    avgStars:    db.prepare('SELECT AVG(stars) a, COUNT(*) c FROM ticket_feedback'),
    avgStarsByStaff: db.prepare(`SELECT AVG(f.stars) a, COUNT(*) c FROM ticket_feedback f JOIN tickets t ON f.ticket_id = t.id WHERE t.claimed_by = ?`),
    // tags
    getTag:      db.prepare('SELECT * FROM ticket_tags WHERE name = ?'),
    addTag:      db.prepare('INSERT OR REPLACE INTO ticket_tags (name, content, embed_json) VALUES (?, ?, ?)'),
    delTag:      db.prepare('DELETE FROM ticket_tags WHERE name = ?'),
    listTags:    db.prepare('SELECT name FROM ticket_tags ORDER BY name'),
    // scheduled
    addSched:    db.prepare('INSERT INTO ticket_scheduled (ticket_id, kind, run_at, meta) VALUES (?, ?, ?, ?)'),
    delSchedForTicket: db.prepare('DELETE FROM ticket_scheduled WHERE ticket_id = ? AND kind = ?'),
    delSched:    db.prepare('DELETE FROM ticket_scheduled WHERE id = ?'),
    dueSched:    db.prepare('SELECT * FROM ticket_scheduled WHERE run_at <= ?'),
    // multipanels
    insertMulti: db.prepare('INSERT INTO ticket_multipanels (name, post_channel_id, items_json, style) VALUES (?, ?, ?, ?)'),
    getMulti:    db.prepare('SELECT * FROM ticket_multipanels WHERE id = ?'),
    listMulti:   db.prepare('SELECT * FROM ticket_multipanels ORDER BY id'),
    setMultiMsg: db.prepare('UPDATE ticket_multipanels SET post_channel_id = ?, message_id = ? WHERE id = ?'),
    deleteMulti: db.prepare('DELETE FROM ticket_multipanels WHERE id = ?'),
    // stats
    countAll:    db.prepare('SELECT COUNT(*) c FROM tickets'),
    countOpen:   db.prepare("SELECT COUNT(*) c FROM tickets WHERE status = 'open'"),
    avgFirstResp: db.prepare("SELECT AVG(first_response_at - opened_at) a FROM tickets WHERE first_response_at IS NOT NULL"),
    avgHandle:   db.prepare("SELECT AVG(closed_at - opened_at) a FROM tickets WHERE status = 'closed'"),
    staffHandled: db.prepare("SELECT COUNT(*) c FROM tickets WHERE claimed_by = ? AND status = 'closed'"),
    staffClaims: db.prepare("SELECT COUNT(*) c FROM tickets WHERE claimed_by = ?"),
    staffAvgResp: db.prepare("SELECT AVG(first_response_at - opened_at) a FROM tickets WHERE claimed_by = ? AND first_response_at IS NOT NULL"),
  };
  _cache.set(db, q);
  return q;
}

// 패널 필드 수정(화이트리스트 컬럼만)
const PANEL_FIELDS = new Set(['name','embed_title','embed_desc','embed_color','thumb_url','image_url','btn_label','btn_style','btn_emoji','support_roles','category_id','overflow_category','transcript_channel','save_transcript','mention_ids','mention_delete','form_id','welcome_title','welcome_desc','welcome_color','welcome_footer','welcome_fields','name_scheme','name_custom','cooldown_sec','max_per_user','allow_user_close','confirm_close','close_reasons','allow_custom_reason','claim_hide','claim_view_others','claim_write_others','open_roles','hours_json','autoclose_leave','autoclose_noresp_hours','autoclose_idle_hours','feedback','allow_cmd_open']);
function updatePanelField(db, panelId, field, value) {
  if (!PANEL_FIELDS.has(field)) throw new Error('unknown panel field: ' + field);
  db.prepare(`UPDATE ticket_panels SET ${field} = ? WHERE id = ?`).run(value, panelId);
}

module.exports = { ensureTicketSchema, tq, updatePanelField, PANEL_FIELDS };
