'use strict';
// ─────────────────────────────────────────────────────────────
//  JTC 전용 데이터 레이어. 경제 모듈(eco_*)처럼 격리 — database.js 불변.
//  테이블은 길드별 DB에 lazy 생성(getGuildBundle). 스칼라 설정은 bot_settings 재사용.
// ─────────────────────────────────────────────────────────────
const database = require('../database');

const _ready = new WeakSet();     // 스키마 1회 적용한 db 추적
const _cache = new Map();         // guildId → prepared 번들(해당 db에 바인딩)

function ensure(db) {
  if (_ready.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS vc_jtc (
      jtc_channel_id TEXT PRIMARY KEY,
      setup_type     TEXT NOT NULL,                  -- 기본/순번/변수/복제/다이나믹
      editable       INTEGER NOT NULL DEFAULT 1,
      name_template  TEXT,                           -- 순번/변수 이름 틀
      user_limit     INTEGER NOT NULL DEFAULT 0,
      category_id    TEXT,
      perm_source    TEXT NOT NULL DEFAULT 'category', -- category | jtc
      name_pool      TEXT,                           -- JSON 배열(변수 랜덤 이름)
      seq_counter    INTEGER NOT NULL DEFAULT 0,
      created_by     TEXT,
      created_at     INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS vc_temp (
      channel_id      TEXT PRIMARY KEY,
      owner_id        TEXT NOT NULL,
      jtc_channel_id  TEXT NOT NULL,
      seq             INTEGER,
      text_channel_id TEXT,
      locked          INTEGER NOT NULL DEFAULT 0,
      hidden          INTEGER NOT NULL DEFAULT 0,
      created_at      INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS vc_temp_perms (
      channel_id  TEXT NOT NULL,
      target_id   TEXT NOT NULL,
      target_type TEXT NOT NULL,                     -- user | role
      mode        TEXT NOT NULL,                     -- permit | reject
      PRIMARY KEY (channel_id, target_id)
    );
    CREATE TABLE IF NOT EXISTS vc_user_prefs (
      user_id     TEXT PRIMARY KEY,
      last_name   TEXT,
      last_limit  INTEGER,
      last_locked INTEGER NOT NULL DEFAULT 0
    );
  `);
  _ready.add(db);
}

function stmts(guildId) {
  const gid = guildId || database.LEGACY_GUILD;
  const { db } = database.getGuildBundle(gid);
  ensure(db);
  const cached = _cache.get(gid);
  if (cached && cached._db === db) return cached;
  const s = {
    _db: db,
    // ── JTC 셋업 ──
    addJtc: db.prepare(`INSERT OR REPLACE INTO vc_jtc
      (jtc_channel_id,setup_type,editable,name_template,user_limit,category_id,perm_source,name_pool,seq_counter,created_by)
      VALUES (@jtc_channel_id,@setup_type,@editable,@name_template,@user_limit,@category_id,@perm_source,@name_pool,COALESCE(@seq_counter,0),@created_by)`),
    getJtc:   db.prepare('SELECT * FROM vc_jtc WHERE jtc_channel_id = ?'),
    listJtc:  db.prepare('SELECT * FROM vc_jtc ORDER BY created_at'),
    delJtc:   db.prepare('DELETE FROM vc_jtc WHERE jtc_channel_id = ?'),
    updJtc:   db.prepare(`UPDATE vc_jtc SET editable=@editable,name_template=@name_template,user_limit=@user_limit,
      category_id=@category_id,perm_source=@perm_source,name_pool=@name_pool WHERE jtc_channel_id=@jtc_channel_id`),
    bumpSeq:  db.prepare('UPDATE vc_jtc SET seq_counter = seq_counter + 1 WHERE jtc_channel_id = ?'),
    // ── 임시채널 ──
    addTemp: db.prepare(`INSERT OR REPLACE INTO vc_temp
      (channel_id,owner_id,jtc_channel_id,seq,text_channel_id,locked,hidden)
      VALUES (@channel_id,@owner_id,@jtc_channel_id,@seq,@text_channel_id,@locked,@hidden)`),
    getTemp:        db.prepare('SELECT * FROM vc_temp WHERE channel_id = ?'),
    getTempByOwner: db.prepare('SELECT * FROM vc_temp WHERE owner_id = ? ORDER BY created_at DESC'),
    listTemp:       db.prepare('SELECT * FROM vc_temp'),
    listTempByJtc:  db.prepare('SELECT * FROM vc_temp WHERE jtc_channel_id = ?'),
    usedSeqs:       db.prepare('SELECT seq FROM vc_temp WHERE jtc_channel_id = ? AND seq IS NOT NULL'),
    setOwner:    db.prepare('UPDATE vc_temp SET owner_id = ? WHERE channel_id = ?'),
    setTempText: db.prepare('UPDATE vc_temp SET text_channel_id = ? WHERE channel_id = ?'),
    setLocked:   db.prepare('UPDATE vc_temp SET locked = ? WHERE channel_id = ?'),
    setHidden:   db.prepare('UPDATE vc_temp SET hidden = ? WHERE channel_id = ?'),
    delTemp:     db.prepare('DELETE FROM vc_temp WHERE channel_id = ?'),
    // ── 허용/차단 ──
    setPerm:     db.prepare('INSERT OR REPLACE INTO vc_temp_perms (channel_id,target_id,target_type,mode) VALUES (?,?,?,?)'),
    getPerms:    db.prepare('SELECT * FROM vc_temp_perms WHERE channel_id = ?'),
    delPerm:     db.prepare('DELETE FROM vc_temp_perms WHERE channel_id = ? AND target_id = ?'),
    delPermsAll: db.prepare('DELETE FROM vc_temp_perms WHERE channel_id = ?'),
    // ── 설정 삭제(초기화용) ──
    delSetting:      db.prepare('DELETE FROM bot_settings WHERE key = ?'),
    delSettingsLike: db.prepare('DELETE FROM bot_settings WHERE key LIKE ?'),
    // ── 유저 마지막값(기본 셋업 불러오기) ──
    getPrefs: db.prepare('SELECT * FROM vc_user_prefs WHERE user_id = ?'),
    setPrefs: db.prepare(`INSERT INTO vc_user_prefs (user_id,last_name,last_limit,last_locked)
      VALUES (@user_id,@last_name,@last_limit,@last_locked)
      ON CONFLICT(user_id) DO UPDATE SET
        last_name=COALESCE(@last_name,last_name),
        last_limit=COALESCE(@last_limit,last_limit),
        last_locked=@last_locked`),
  };
  _cache.set(gid, s);
  return s;
}

// 스칼라 설정 — 길드별 bot_settings 키-값 재사용(voice_* 네임스페이스).
function getSetting(guildId, key, def = null) {
  const { queries } = database.getGuildBundle(guildId || database.LEGACY_GUILD);
  const row = queries.getSetting.get(key);
  return row ? row.value : def;
}
function setSetting(guildId, key, val) {
  const { queries } = database.getGuildBundle(guildId || database.LEGACY_GUILD);
  queries.setSetting.run(key, String(val));
}

module.exports = { stmts, getSetting, setSetting };
