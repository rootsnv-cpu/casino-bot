'use strict';

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { AsyncLocalStorage } = require('async_hooks');

const dataDir = path.join(__dirname, '../data');
const guildsDir = path.join(dataDir, 'guilds');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(guildsDir)) fs.mkdirSync(guildsDir, { recursive: true });

// 운영(레거시) 길드 — 기존 casino.db를 그대로 사용 (무중단, 데이터 이동 없음).
// 컨텍스트가 없는 경로(스케줄러/게임루프)도 이 길드로 귀결 → 운영 봇 동작 불변.
const LEGACY_GUILD = '1513554970304319528';

// 트랜잭션 훅 — logTransaction 기록 시마다 부가 처리(레벨 XP 적산 등)를 실행한다.
//  late-bind: database.js는 level.js를 require하지 않고, level.js가 로드될 때 자신을 등록한다(순환참조 회피).
//  훅은 raw guild db와 {user_id,type,amount,balance,...}를 받는다. 예외는 삼켜 적립을 절대 깨지 않는다.
let _txHook = null;
function setTransactionHook(fn) { _txHook = fn; }
// raw db → guildId 역매핑(훅에서 길드 식별용). getGuildBundle/부팅 시 채운다.
const _dbGuild = new WeakMap();
function guildIdOfDb(d) { return _dbGuild.get(d) || LEGACY_GUILD; }

// ─────────────────────────────────────────────────────────────
//  게임/경제 스키마 (길드별 DB에 적용) — 라이센스 테이블 제외
// ─────────────────────────────────────────────────────────────
function initGameSchema(db) {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id TEXT UNIQUE NOT NULL,
      username TEXT,
      balance INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      balance INTEGER NOT NULL,
      description TEXT,
      ref TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS prag_games (
      game_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      table_key TEXT NOT NULL,
      game_type TEXT DEFAULT 'baccarat',
      min_bet INTEGER DEFAULT 1000,
      max_bet INTEGER DEFAULT 5000000,
      is_enabled INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS prag_rounds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game_id TEXT NOT NULL,
      round_id TEXT NOT NULL,
      winner TEXT DEFAULT '',
      cards TEXT DEFAULT '',
      payout INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (unixepoch()),
      UNIQUE(game_id, round_id)
    );
    CREATE TABLE IF NOT EXISTS prag_bets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game_id TEXT NOT NULL,
      round_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      discord_id TEXT NOT NULL,
      bet_type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      result TEXT DEFAULT 'pending',
      payout INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS bot_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS allowed_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT UNIQUE NOT NULL,
      channel_name TEXT,
      channel_type TEXT NOT NULL DEFAULT 'both',
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS blackjack_games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      bet INTEGER NOT NULL,
      player_hand TEXT NOT NULL DEFAULT '[]',
      dealer_hand TEXT NOT NULL DEFAULT '[]',
      deck TEXT NOT NULL DEFAULT '[]',
      status TEXT DEFAULT 'playing',
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS casino_holdem_games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      ante INTEGER NOT NULL,
      aa INTEGER NOT NULL DEFAULT 0,
      player_hand TEXT NOT NULL DEFAULT '[]',
      dealer_hand TEXT NOT NULL DEFAULT '[]',
      community TEXT NOT NULL DEFAULT '[]',
      status TEXT DEFAULT 'await_call',
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS rps_games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      challenger_id TEXT NOT NULL,
      opponent_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      bet INTEGER NOT NULL,
      challenger_choice TEXT,
      opponent_choice TEXT,
      status TEXT DEFAULT 'pending',
      winner_id TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS loans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      borrower_id TEXT NOT NULL,
      lender_id TEXT,
      principal INTEGER NOT NULL,
      remaining INTEGER NOT NULL,
      interest_rate REAL NOT NULL DEFAULT 0.05,
      interest_period INTEGER NOT NULL DEFAULT 1,
      due_date INTEGER,
      status TEXT DEFAULT 'pending',
      note TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      updated_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS loan_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER NOT NULL,
      payer_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS economy_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reset_type TEXT NOT NULL DEFAULT 'manual',
      keep_amount INTEGER DEFAULT 0,
      next_reset INTEGER,
      last_reset INTEGER,
      created_by TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS game_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id TEXT NOT NULL,
      game_type TEXT NOT NULL,
      result TEXT NOT NULL,
      amount INTEGER NOT NULL,
      payout INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS prog_history (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      round_no    INTEGER NOT NULL,
      started_at  INTEGER NOT NULL,
      ended_at    INTEGER NOT NULL,
      pool        INTEGER NOT NULL,
      total_paid  INTEGER NOT NULL DEFAULT 0,
      winners     TEXT    DEFAULT '[]',
      created_at  INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS shop_items (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      name             TEXT    NOT NULL,
      description      TEXT    DEFAULT '',
      price            INTEGER NOT NULL,
      item_type        TEXT    DEFAULT 'general',
      duration_minutes INTEGER DEFAULT 0,
      stock            INTEGER DEFAULT -1,
      is_enabled       INTEGER DEFAULT 1,
      created_at       INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS user_inventory (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id  TEXT    NOT NULL,
      item_id     INTEGER NOT NULL REFERENCES shop_items(id),
      quantity    INTEGER DEFAULT 1,
      acquired_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS lottery_sales (
      item_id   INTEGER NOT NULL,
      date_key  TEXT    NOT NULL,
      sold      INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (item_id, date_key)
    );
    CREATE TABLE IF NOT EXISTS role_grants (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id  TEXT    NOT NULL,
      role_id     TEXT    NOT NULL,
      guild_id    TEXT    NOT NULL,
      expires_at  INTEGER NOT NULL,
      created_at  INTEGER DEFAULT (unixepoch()),
      trade_count INTEGER DEFAULT 0,
      UNIQUE(discord_id, role_id)
    );
    CREATE TABLE IF NOT EXISTS scratch_tickets (
      discord_id TEXT PRIMARY KEY,
      bet        INTEGER NOT NULL,
      symbols    TEXT    NOT NULL,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS highlow_games (
      discord_id TEXT PRIMARY KEY,
      bet        INTEGER NOT NULL,
      card       TEXT    NOT NULL,
      rank       INTEGER NOT NULL,
      mult       REAL    NOT NULL DEFAULT 1,
      steps      INTEGER NOT NULL DEFAULT 0,
      history    TEXT    NOT NULL DEFAULT '[]',
      channel_id TEXT,
      message_id TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      updated_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS fairness_seeds (
      discord_id            TEXT PRIMARY KEY,
      server_seed           TEXT NOT NULL,
      server_seed_hash      TEXT NOT NULL,
      client_seed           TEXT NOT NULL,
      nonce                 INTEGER NOT NULL DEFAULT 0,
      prev_server_seed      TEXT,
      prev_server_seed_hash TEXT,
      prev_client_seed      TEXT,
      prev_nonce            INTEGER,
      updated_at            INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS fairness_rounds (
      game_key         TEXT NOT NULL,
      round_id         TEXT NOT NULL,
      server_seed      TEXT NOT NULL,
      server_seed_hash TEXT NOT NULL,
      revealed         INTEGER NOT NULL DEFAULT 0,
      created_at       INTEGER DEFAULT (unixepoch()),
      PRIMARY KEY (game_key, round_id)
    );
    CREATE TABLE IF NOT EXISTS slot_games (
      discord_id TEXT PRIMARY KEY,
      game_id    TEXT    NOT NULL,
      bet        INTEGER NOT NULL,
      mode       TEXT    NOT NULL DEFAULT 'idle',
      fs_left    INTEGER NOT NULL DEFAULT 0,
      fs_total   INTEGER NOT NULL DEFAULT 0,
      fs_win     INTEGER NOT NULL DEFAULT 0,
      fs_accum   REAL    NOT NULL DEFAULT 0,
      fs_scale   REAL    NOT NULL DEFAULT 1,
      fs_paid    INTEGER NOT NULL DEFAULT 0,
      channel_id TEXT,
      message_id TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      updated_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS attendance (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id  TEXT    NOT NULL,
      date_key    TEXT    NOT NULL,
      rank        INTEGER NOT NULL DEFAULT 0,
      reward      INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER DEFAULT (unixepoch()),
      UNIQUE(discord_id, date_key)
    );
    CREATE TABLE IF NOT EXISTS bump_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id  TEXT    NOT NULL,
      message_id  TEXT    UNIQUE,
      source      TEXT    DEFAULT 'disboard',
      reward      INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS boosts (
      discord_id  TEXT    PRIMARY KEY,
      expires_at  INTEGER NOT NULL,
      multiplier  REAL    NOT NULL DEFAULT 3,
      created_at  INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS giveaways (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id      TEXT    NOT NULL,
      message_id      TEXT,
      host_id         TEXT    NOT NULL,
      prize_text      TEXT    NOT NULL,
      prize_points    INTEGER NOT NULL DEFAULT 0,   -- 0=텍스트상품, >0=당첨자별 자동 P지급
      winners_count   INTEGER NOT NULL DEFAULT 1,
      require_role_id TEXT    DEFAULT NULL,          -- NULL=조건없음
      entry_fee       INTEGER NOT NULL DEFAULT 0,    -- 참여비 P (봇 운영기금 적립)
      image_url       TEXT    DEFAULT NULL,
      status          TEXT    NOT NULL DEFAULT 'active', -- active/ended/cancelled
      winner_ids      TEXT    DEFAULT '[]',
      created_at      INTEGER DEFAULT (unixepoch()),
      end_at          INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS giveaway_entries (
      giveaway_id INTEGER NOT NULL,
      discord_id  TEXT    NOT NULL,
      fee_paid    INTEGER NOT NULL DEFAULT 0,
      joined_at   INTEGER DEFAULT (unixepoch()),
      PRIMARY KEY (giveaway_id, discord_id)
    );
    -- ── 경매(관리진이 열고 멤버가 입찰, 커스텀 텍스트 상품, escrow 방식) ──
    -- escrow: 현재 최고가(top_bid)만큼이 항상 운영기금에 예치됨. 역전 시 직전 입찰자 즉시 환불,
    --         낙찰 시 예치금은 운영기금에 잔류(싱크·총량중립). 취소 시 현 최고입찰자 환불.
    CREATE TABLE IF NOT EXISTS auctions (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id     TEXT    NOT NULL,
      message_id     TEXT,
      host_id        TEXT    NOT NULL,
      item_text      TEXT    NOT NULL,           -- 커스텀 상품명
      desc_text      TEXT    DEFAULT NULL,        -- 설명(선택)
      start_price    INTEGER NOT NULL DEFAULT 0,  -- 시작가(최초 최소 입찰액)
      min_increment  INTEGER NOT NULL DEFAULT 1,  -- 최소 입찰 단위
      buyout_price   INTEGER DEFAULT NULL,        -- 즉시낙찰가(NULL=없음)
      anti_snipe_sec INTEGER NOT NULL DEFAULT 0,  -- 마감직전 입찰 시 연장 초(0=off)
      top_bidder_id  TEXT    DEFAULT NULL,        -- 현재 최고 입찰자
      top_bid        INTEGER NOT NULL DEFAULT 0,  -- 현재 최고가(= 예치금)
      bid_count      INTEGER NOT NULL DEFAULT 0,
      image_url      TEXT    DEFAULT NULL,
      status         TEXT    NOT NULL DEFAULT 'active', -- active/ended/cancelled
      created_at     INTEGER DEFAULT (unixepoch()),
      end_at         INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auction_bids (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      auction_id  INTEGER NOT NULL,
      discord_id  TEXT    NOT NULL,
      amount      INTEGER NOT NULL,
      created_at  INTEGER DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_auction_bids_aid ON auction_bids(auction_id, id DESC);
    CREATE TABLE IF NOT EXISTS horse_races (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id    TEXT,
      channel_id  TEXT    NOT NULL,
      message_id  TEXT,
      status      TEXT    DEFAULT 'betting',
      horses      TEXT    NOT NULL,
      winner_num  INTEGER,
      pot         INTEGER DEFAULT 0,
      close_at    INTEGER,
      created_at  INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS horse_bets (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      race_id     INTEGER NOT NULL,
      discord_id  TEXT    NOT NULL,
      horse_num   INTEGER NOT NULL,
      amount      INTEGER NOT NULL,
      payout      INTEGER DEFAULT 0,
      result      TEXT    DEFAULT 'pending',
      created_at  INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS new_member_chat (
      discord_id  TEXT PRIMARY KEY,
      count       INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS user_bg (
      discord_id  TEXT PRIMARY KEY,
      status      TEXT    NOT NULL DEFAULT 'granted', -- granted(권부여) / pending(승인대기) / active(적용중)
      ext         TEXT    DEFAULT NULL,               -- 이미지 확장자 png/jpg/webp
      note        TEXT    DEFAULT NULL,
      granted_by  TEXT    DEFAULT NULL,
      updated_at  INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS invites (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      inviter_id   TEXT    NOT NULL,
      invitee_id   TEXT    NOT NULL,
      guild_id     TEXT    NOT NULL,
      code         TEXT,
      chat_count   INTEGER DEFAULT 0,
      qualified    INTEGER DEFAULT 0,
      rewarded     INTEGER DEFAULT 0,
      disqualified INTEGER DEFAULT 0,
      joined_at    INTEGER DEFAULT (unixepoch()),
      left_at      INTEGER,
      rewarded_at  INTEGER,
      UNIQUE(invitee_id, guild_id)
    );
    CREATE INDEX IF NOT EXISTS idx_invites_inviter ON invites(inviter_id, guild_id);
    CREATE TABLE IF NOT EXISTS timeout_log (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id    TEXT,
      executor_id   TEXT,
      executor_name TEXT,
      target_id     TEXT,
      target_name   TEXT,
      type          TEXT,
      result        TEXT,
      duration      TEXT,
      detail        TEXT,
      created_at    INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_timeout_log_channel ON timeout_log(channel_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_timeout_log_exec ON timeout_log(executor_id, created_at);
    CREATE TABLE IF NOT EXISTS custom_title_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      discord_id TEXT NOT NULL,
      title TEXT,
      color TEXT,
      won_at INTEGER DEFAULT (unixepoch()),
      set_at INTEGER,
      trade_count INTEGER DEFAULT 0,
      retitle_allowed INTEGER DEFAULT 0
    );
  `);

  // ALTER (없을 때만)
  const alterSafe = (sql) => { try { db.exec(sql); } catch (e) { /* 이미 있으면 무시 */ } };
  alterSafe('ALTER TABLE custom_title_grants ADD COLUMN color TEXT');
  alterSafe('ALTER TABLE custom_title_grants ADD COLUMN trade_count INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE custom_title_grants ADD COLUMN retitle_allowed INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE custom_title_grants ADD COLUMN badge_icon INTEGER DEFAULT -1'); // 배지 아이콘(0~19, -1=없음)
  alterSafe('ALTER TABLE custom_title_grants ADD COLUMN badge_tier INTEGER DEFAULT -1'); // 배지 티어/색(0~4, -1=없음)
  alterSafe('ALTER TABLE custom_title_grants ADD COLUMN tax_cut REAL DEFAULT 0');        // 게임 세금 감면율(0~1) — 레거시(effects.game_tax_cut로 흡수)
  alterSafe("ALTER TABLE custom_title_grants ADD COLUMN effects TEXT DEFAULT '{}'");     // 효과 JSON {key:value} (title-badge EFFECTS)
  alterSafe('ALTER TABLE role_grants ADD COLUMN trade_count INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE prag_games  ADD COLUMN commission   REAL    DEFAULT 0.05');
  alterSafe("ALTER TABLE prag_bets ADD COLUMN bonus_choice TEXT DEFAULT ''");
  alterSafe("ALTER TABLE prag_rounds ADD COLUMN bead_plate   TEXT    DEFAULT ''");
  alterSafe("ALTER TABLE prag_games  ADD COLUMN game_type2   TEXT    DEFAULT 'baccarat'");
  alterSafe('ALTER TABLE shop_items  ADD COLUMN duration_seconds INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE blackjack_games ADD COLUMN split_hand TEXT DEFAULT NULL');
  alterSafe('ALTER TABLE blackjack_games ADD COLUMN active_hand INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE shop_items ADD COLUMN lotto_timeout_chance REAL    DEFAULT 0');
  alterSafe('ALTER TABLE shop_items ADD COLUMN lotto_defense_chance REAL    DEFAULT 0');
  alterSafe('ALTER TABLE shop_items ADD COLUMN lotto_timeout_item   INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE shop_items ADD COLUMN lotto_defense_item   INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE shop_items ADD COLUMN lotto_daily_limit    INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE shop_items ADD COLUMN role_id         TEXT    DEFAULT NULL');
  alterSafe('ALTER TABLE shop_items ADD COLUMN role_win_chance REAL    DEFAULT 0');
  alterSafe('ALTER TABLE shop_items ADD COLUMN role_days       INTEGER DEFAULT 7');
  alterSafe('ALTER TABLE shop_items ADD COLUMN role_max_stack  INTEGER DEFAULT 2');
  alterSafe('ALTER TABLE shop_items ADD COLUMN role_max_holders INTEGER DEFAULT 0');
  alterSafe("ALTER TABLE shop_items ADD COLUMN prize_config TEXT DEFAULT ''"); // 통합복권 JSON 확률표
  // payback/comp 등이 사용하는 추가 컬럼 (운영 DB엔 이미 존재할 수 있음)
  alterSafe('ALTER TABLE users ADD COLUMN payback_last_at INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE loans       ADD COLUMN front_fee     INTEGER DEFAULT 0');
  alterSafe('ALTER TABLE loans       ADD COLUMN is_offer      INTEGER DEFAULT 0'); // 1=대출 제의(제의자 예치금 보유), 0=신청/레거시 → 만료 자동환불 대상 구분
  db.exec(`CREATE TABLE IF NOT EXISTS user_freezes (
    discord_id TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    created_at INTEGER DEFAULT (unixepoch())
  )`);

  // 환영 발송 이력 — 이미 환영한 유저 재입장/역할 재획득 시 중복 발송 방지
  db.exec(`CREATE TABLE IF NOT EXISTS welcomed_users (
    discord_id  TEXT PRIMARY KEY,
    welcomed_at INTEGER DEFAULT (unixepoch())
  )`);

  // 신용도 시스템 (셀프대출)
  alterSafe('ALTER TABLE users ADD COLUMN credit_score INTEGER DEFAULT 500');
  db.exec(`CREATE TABLE IF NOT EXISTS credit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id  TEXT    NOT NULL,
    delta       INTEGER NOT NULL,
    score_after INTEGER NOT NULL,
    reason      TEXT,
    created_at  INTEGER DEFAULT (unixepoch())
  )`);

  // ─── 레벨 시스템 (fold-in: XP = 활동 적립 누적, users 레코드에 녹임) ───
  //  별도 XP 화폐를 만들지 않고, transactions의 활동 type 적립분을 그대로 레벨 XP로 적산한다.
  alterSafe('ALTER TABLE users ADD COLUMN lifetime_xp   INTEGER DEFAULT 0'); // 누적 XP(단조 증가, 레벨 산출 기준)
  alterSafe('ALTER TABLE users ADD COLUMN weekly_xp     INTEGER DEFAULT 0'); // 주간 XP(랭킹용, weekly_key 바뀌면 0)
  alterSafe('ALTER TABLE users ADD COLUMN monthly_xp    INTEGER DEFAULT 0'); // 월간 XP(랭킹용, monthly_key 바뀌면 0)
  alterSafe("ALTER TABLE users ADD COLUMN weekly_key    TEXT DEFAULT ''");   // 주 식별키(KST 월요일 기준), lazy 리셋 판정
  alterSafe("ALTER TABLE users ADD COLUMN monthly_key   TEXT DEFAULT ''");   // 월 식별키(KST), lazy 리셋 판정
  alterSafe('ALTER TABLE users ADD COLUMN voice_minutes INTEGER DEFAULT 0'); // 누적 음성 체류(분) — 음성 랭킹용
  alterSafe('ALTER TABLE users ADD COLUMN last_level    INTEGER DEFAULT 0'); // 마지막으로 announce/역할동기화 한 레벨
  db.exec(`CREATE TABLE IF NOT EXISTS level_rewards (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    level      INTEGER NOT NULL,
    role_id    TEXT    NOT NULL,
    created_at INTEGER DEFAULT (unixepoch()),
    UNIQUE(level, role_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS level_channels (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    target_id      TEXT    NOT NULL UNIQUE,
    is_category    INTEGER DEFAULT 0,
    required_level INTEGER NOT NULL,
    auto_role_id   TEXT,
    created_at     INTEGER DEFAULT (unixepoch())
  )`);
  // 범용 스티키(채널별 고정 메시지) — /스티키 커맨드. 채널당 1행.
  db.exec(`CREATE TABLE IF NOT EXISTS sticky_boards (
    channel_id  TEXT PRIMARY KEY,
    content     TEXT NOT NULL,
    as_embed    INTEGER DEFAULT 0,
    threshold   INTEGER DEFAULT 3,
    last_msg_id TEXT,
    created_by  TEXT,
    created_at  INTEGER DEFAULT (unixepoch())
  )`);

  
  // transactions 핫패스 인덱스: 콤프/페이백/소각/도전과제/감쇠가 user_id+type+created_at 범위로 조회(91만행 풀스캔 제거)
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_tx_user_type_created ON transactions(user_id, type, created_at)'); } catch (_) {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_tx_type_created ON transactions(type, created_at)'); } catch (_) {}

  // RNG 바카라 게임 row 초기 삽입
  db.prepare(`
    INSERT OR IGNORE INTO prag_games (game_id, name, table_key, game_type, min_bet, max_bet, commission)
    VALUES ('rng-baccarat-1', 'RNG 바카라', 'rng-1', 'baccarat', 500, 5000000, 0.05)
  `).run();
  db.prepare(`
    INSERT OR IGNORE INTO prag_games (game_id, name, table_key, game_type, min_bet, max_bet, commission)
    VALUES ('crazy-time-1', '🎡 Crazy Time', 'crazy-1', 'crazytime', 10, 5000000, 0.05)
  `).run();

  // 경제 육성 시스템 테이블 (길드별) — 무기/마카롱/알바/땅파기/박스/쿨타임
  try { require('./economy/db').ensureEcoSchema(db); } catch (e) { console.error('[eco] ensureEcoSchema 실패:', e.message); }
  try { require('./ticket-db').ensureTicketSchema(db); } catch (e) { console.error('[ticket] ensureTicketSchema 실패:', e.message); }
}

// 운영 길드(globalDb) 전용 시드 — 기존 하드코딩 적립제외 채널
function seedLegacyChannels(db) {
  db.prepare("INSERT OR IGNORE INTO allowed_channels (channel_id, channel_name, channel_type) VALUES ('1513554971222872109', '잠수방', 'blacklist')").run();
  db.prepare("INSERT OR IGNORE INTO allowed_channels (channel_id, channel_name, channel_type) VALUES ('1501216584830816387', '적립제외', 'blacklist')").run();
}

// ─────────────────────────────────────────────────────────────
//  라이센스 스키마 (글로벌 DB 전용) — 길드를 가로지르는 관리 데이터
// ─────────────────────────────────────────────────────────────
function initLicenseSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS licenses (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      key_hash        TEXT    UNIQUE NOT NULL,
      key_prefix      TEXT,
      plan            TEXT    DEFAULT 'monthly',
      max_guilds      INTEGER DEFAULT 1,
      status          TEXT    DEFAULT 'active',
      duration_days   INTEGER DEFAULT 30,
      expires_at      INTEGER,
      created_at      INTEGER DEFAULT (unixepoch()),
      activated_at    INTEGER,
      last_checked_at INTEGER,
      customer_memo   TEXT    DEFAULT '',
      notes           TEXT    DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS license_bindings (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      license_id           INTEGER NOT NULL,
      guild_id             TEXT    NOT NULL UNIQUE,
      guild_name           TEXT    DEFAULT '',
      activated_by_user_id TEXT,
      bound_at             INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS license_whitelist (
      guild_id   TEXT PRIMARY KEY,
      reason     TEXT DEFAULT '',
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS license_notices (
      license_id INTEGER NOT NULL,
      guild_id   TEXT    NOT NULL,
      milestone  TEXT    NOT NULL,
      sent_at    INTEGER DEFAULT (unixepoch()),
      PRIMARY KEY (license_id, guild_id, milestone)
    );
    CREATE TABLE IF NOT EXISTS license_audit (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      license_id INTEGER,
      guild_id   TEXT,
      action     TEXT,
      actor_id   TEXT,
      detail     TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS global_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);
  // (제거 2026-07-26) 1513 운영 길드 영구무료 화이트리스트 시드 — 임대 전환으로 1513도 라이센스 방식. 부팅마다 재삽입되던 것 차단.
  // db.prepare("INSERT OR IGNORE INTO license_whitelist (guild_id, reason) VALUES ('1513554970304319528', '운영 길드 영구무료')").run();
  // 게이트 kill switch — 글로벌 설정 (모든 길드 공통). '1'일 때만 차단.
  db.prepare("INSERT OR IGNORE INTO global_settings (key, value) VALUES ('license_gate_enabled', '0')").run();
}

// ─────────────────────────────────────────────────────────────
//  게임 queries 빌드 (db 인자) — 라이센스 제외
// ─────────────────────────────────────────────────────────────
function buildGameQueries(db) {
  return {
    // Users
    getUser:         db.prepare('SELECT * FROM users WHERE discord_id = ?'),
    getUserByName:   db.prepare('SELECT * FROM users WHERE username = ? LIMIT 1'),
    createUser:      db.prepare('INSERT OR IGNORE INTO users (discord_id, username) VALUES (?, ?)'),
    // 환영 발송 이력 (중복 환영 방지)
    isWelcomed:      db.prepare('SELECT 1 FROM welcomed_users WHERE discord_id = ?'),
    markWelcomed:    db.prepare('INSERT OR IGNORE INTO welcomed_users (discord_id, welcomed_at) VALUES (?, unixepoch())'),
    getBalance:        db.prepare('SELECT balance FROM users WHERE discord_id = ?'),
    getBalanceRank:    db.prepare('SELECT discord_id, username, balance FROM users ORDER BY balance DESC LIMIT 10'),
    // Transactions
    // logTransaction — 모든 적립/차감의 단일 insert 지점. 래퍼로 감싸 _txHook(레벨 XP 적산)을 전 모듈에 자동 적용.
    logTransaction: (() => {
      const _stmt = db.prepare('INSERT INTO transactions (user_id, type, amount, balance, description, ref) VALUES (?, ?, ?, ?, ?, ?)');
      return {
        run: (user_id, type, amount, balance, description, ref) => {
          const res = _stmt.run(user_id, type, amount, balance, description, ref);
          if (_txHook) { try { _txHook(db, { user_id, type, amount, balance, description, ref }); } catch (e) { console.error('[txHook] XP 적산 실패:', e.message); } }
          return res;
        },
      };
    })(),
    getUserHistory: db.prepare(`
      SELECT pb.*, pg.name as game_name, pr.winner as round_winner
      FROM prag_bets pb
      JOIN prag_games pg ON pb.game_id = pg.game_id
      LEFT JOIN prag_rounds pr ON pb.game_id = pr.game_id AND pb.round_id = pr.round_id
      WHERE pb.discord_id = ?
      ORDER BY pb.created_at DESC
      LIMIT ?
    `),
    // Games
    getPragGames: db.prepare('SELECT * FROM prag_games WHERE is_enabled = 1'),
    getPragGame:  db.prepare('SELECT * FROM prag_games WHERE game_id = ? AND is_enabled = 1'),
    // Rounds
    createRound:       db.prepare('INSERT OR IGNORE INTO prag_rounds (game_id, round_id) VALUES (?, ?)'),
    updateRoundResult: db.prepare('UPDATE prag_rounds SET winner = ?, cards = ? WHERE game_id = ? AND round_id = ?'),
    // Bets
    createBet:       db.prepare('INSERT INTO prag_bets (game_id, round_id, user_id, discord_id, bet_type, amount) VALUES (?, ?, ?, ?, ?, ?)'),
    getBetByType:    db.prepare('SELECT * FROM prag_bets WHERE game_id = ? AND round_id = ? AND discord_id = ? AND bet_type = ?'),
    getUnsettledBets: db.prepare("SELECT * FROM prag_bets WHERE game_id = ? AND round_id = ? AND result = 'pending'"),
    getSettledBets:  db.prepare("SELECT * FROM prag_bets WHERE game_id = ? AND round_id = ? AND result != 'pending'"),
    settleBet:       db.prepare('UPDATE prag_bets SET result = ?, payout = ? WHERE id = ?'),
    // Settings (길드별)
    getSetting: db.prepare('SELECT value FROM bot_settings WHERE key = ?'),
    setSetting: db.prepare('INSERT OR REPLACE INTO bot_settings (key, value) VALUES (?, ?)'),
    // ─── 범용 스티키(채널별 고정 메시지) ───
    getStickyBoard:    db.prepare('SELECT * FROM sticky_boards WHERE channel_id = ?'),
    listStickyBoards:  db.prepare('SELECT * FROM sticky_boards ORDER BY created_at ASC'),
    upsertStickyBoard: db.prepare(`INSERT INTO sticky_boards (channel_id, content, as_embed, threshold, created_by, created_at)
      VALUES (@channel_id, @content, @as_embed, @threshold, @created_by, unixepoch())
      ON CONFLICT(channel_id) DO UPDATE SET content=@content, as_embed=@as_embed, threshold=@threshold, created_by=@created_by`),
    setStickyBoardMsg: db.prepare('UPDATE sticky_boards SET last_msg_id = ? WHERE channel_id = ?'),
    deleteStickyBoard: db.prepare('DELETE FROM sticky_boards WHERE channel_id = ?'),
    // ─── 레벨 시스템 (fold-in) ───
    getLevelUser:     db.prepare('SELECT id, discord_id, username, balance, lifetime_xp, weekly_xp, monthly_xp, weekly_key, monthly_key, voice_minutes, last_level FROM users WHERE discord_id = ?'),
    getLevelUserById: db.prepare('SELECT id, discord_id, username, balance, lifetime_xp, weekly_xp, monthly_xp, weekly_key, monthly_key, voice_minutes, last_level FROM users WHERE id = ?'),
    bumpXp:          db.prepare('UPDATE users SET lifetime_xp = lifetime_xp + ?, weekly_xp = ?, monthly_xp = ?, weekly_key = ?, monthly_key = ? WHERE id = ?'),
    setLastLevel:    db.prepare('UPDATE users SET last_level = ? WHERE discord_id = ?'),
    addVoiceMinutes: db.prepare('UPDATE users SET voice_minutes = voice_minutes + ? WHERE discord_id = ?'),
    setLifetimeXp:   db.prepare('UPDATE users SET lifetime_xp = ? WHERE discord_id = ?'),
    addLifetimeXp:   db.prepare('UPDATE users SET lifetime_xp = MAX(0, lifetime_xp + ?) WHERE discord_id = ?'),
    countLeveled:    db.prepare('SELECT COUNT(*) AS c FROM users WHERE lifetime_xp > 0'),
    allLeveledUsers: db.prepare('SELECT id, discord_id, username, lifetime_xp, last_level FROM users WHERE lifetime_xp > 0'),
    myLifetimeRank:  db.prepare('SELECT COUNT(*)+1 AS rank FROM users WHERE lifetime_xp > (SELECT COALESCE((SELECT lifetime_xp FROM users WHERE discord_id = ?), 0))'),
    myBalanceRank:   db.prepare('SELECT COUNT(*)+1 AS rank FROM users WHERE balance > (SELECT COALESCE((SELECT balance FROM users WHERE discord_id = ?), 0))'),
    rankLifetime:    db.prepare('SELECT discord_id, username, lifetime_xp, last_level FROM users WHERE lifetime_xp > 0 ORDER BY lifetime_xp DESC LIMIT ? OFFSET ?'),
    rankWeekly:      db.prepare('SELECT discord_id, username, weekly_xp  FROM users WHERE weekly_key = ?  AND weekly_xp  > 0 ORDER BY weekly_xp  DESC LIMIT ? OFFSET ?'),
    rankMonthly:     db.prepare('SELECT discord_id, username, monthly_xp FROM users WHERE monthly_key = ? AND monthly_xp > 0 ORDER BY monthly_xp DESC LIMIT ? OFFSET ?'),
    rankVoice:       db.prepare('SELECT discord_id, username, voice_minutes FROM users WHERE voice_minutes > 0 ORDER BY voice_minutes DESC LIMIT ? OFFSET ?'),
    resetUserLevel:  db.prepare('UPDATE users SET lifetime_xp = 0, weekly_xp = 0, monthly_xp = 0, voice_minutes = 0, last_level = 0 WHERE discord_id = ?'),
    resetAllLevels:  db.prepare('UPDATE users SET lifetime_xp = 0, weekly_xp = 0, monthly_xp = 0, voice_minutes = 0, last_level = 0'),
    // 레벨 보상역할
    addLevelReward:    db.prepare('INSERT OR IGNORE INTO level_rewards (level, role_id) VALUES (?, ?)'),
    removeLevelReward: db.prepare('DELETE FROM level_rewards WHERE level = ? AND role_id = ?'),
    listLevelRewards:  db.prepare('SELECT level, role_id FROM level_rewards ORDER BY level, id'),
    rewardsUpToLevel:  db.prepare('SELECT level, role_id FROM level_rewards WHERE level <= ? ORDER BY level, id'),
    // 레벨 잠금 채널
    addLevelChannel:    db.prepare('INSERT OR REPLACE INTO level_channels (target_id, is_category, required_level, auto_role_id) VALUES (?, ?, ?, ?)'),
    removeLevelChannel: db.prepare('DELETE FROM level_channels WHERE target_id = ?'),
    listLevelChannels:  db.prepare('SELECT target_id, is_category, required_level, auto_role_id FROM level_channels ORDER BY required_level'),
    getLevelChannel:    db.prepare('SELECT target_id, is_category, required_level, auto_role_id FROM level_channels WHERE target_id = ?'),
    // Timeout log (타임아웃권 사용 로그)
    logTimeout: db.prepare('INSERT INTO timeout_log (channel_id, executor_id, executor_name, target_id, target_name, type, result, duration, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    getTimeoutLogsByChannel:  db.prepare('SELECT * FROM timeout_log WHERE channel_id = ? ORDER BY created_at DESC LIMIT ?'),
    getTimeoutLogsByExecutor: db.prepare('SELECT * FROM timeout_log WHERE executor_id = ? ORDER BY created_at DESC LIMIT ?'),
    // 커스텀 칭호 (설정된 것만 · 거래/인벤 표시용)
    getCustomTitlesSet: db.prepare("SELECT id, title, color, trade_count, retitle_allowed, badge_icon, badge_tier, tax_cut, effects FROM custom_title_grants WHERE discord_id = ? AND title IS NOT NULL AND title != '' ORDER BY id"),
    // 인벤 표시용 — 이름 미설정(title NULL)이지만 효과/tax_cut 있는 칭호도 포함(칭호권만 뽑고 /칭호설정 안 한 경우 안내)
    getInvCustomTitles: db.prepare("SELECT id, title, color, trade_count, retitle_allowed, badge_icon, badge_tier, tax_cut, effects FROM custom_title_grants WHERE discord_id = ? AND ((title IS NOT NULL AND title != '') OR (effects IS NOT NULL AND effects != '' AND effects != '{}') OR (tax_cut IS NOT NULL AND tax_cut > 0)) ORDER BY (title IS NOT NULL AND title != '') DESC, id"),
    // Allowed Channels
    getAllowedChannels:    db.prepare('SELECT * FROM allowed_channels'),
    getChannel:           db.prepare('SELECT * FROM allowed_channels WHERE channel_id = ?'),
    addChannel:           db.prepare('INSERT OR REPLACE INTO allowed_channels (channel_id, channel_name, channel_type) VALUES (?, ?, ?)'),
    removeChannel:        db.prepare('DELETE FROM allowed_channels WHERE channel_id = ?'),
    // Blackjack
    createBJGame:    db.prepare('INSERT INTO blackjack_games (discord_id, channel_id, bet, player_hand, dealer_hand, deck) VALUES (?, ?, ?, ?, ?, ?)'),
    getBJGame:       db.prepare("SELECT * FROM blackjack_games WHERE discord_id = ? AND status = 'playing' ORDER BY created_at DESC LIMIT 1"),
    getBJGameById:   db.prepare('SELECT * FROM blackjack_games WHERE id = ?'),
    updateBJGame:    db.prepare('UPDATE blackjack_games SET player_hand = ?, dealer_hand = ?, deck = ?, status = ?, message_id = ? WHERE id = ?'),
    updateBJGameSplit: db.prepare('UPDATE blackjack_games SET player_hand=?, dealer_hand=?, deck=?, status=?, message_id=?, split_hand=?, active_hand=? WHERE id=?'),
    // Casino Hold'em
    getHoldemGame:     db.prepare("SELECT * FROM casino_holdem_games WHERE discord_id = ? AND status = 'await_call' ORDER BY created_at DESC LIMIT 1"),
    getHoldemGameById: db.prepare('SELECT * FROM casino_holdem_games WHERE id = ?'),
    updateHoldemGame:  db.prepare('UPDATE casino_holdem_games SET status = ?, message_id = ? WHERE id = ?'),
    // RPS
    createRPSGame:   db.prepare('INSERT INTO rps_games (challenger_id, opponent_id, channel_id, bet) VALUES (?, ?, ?, ?)'),
    getRPSGame:      db.prepare('SELECT * FROM rps_games WHERE id = ?'),
    getRPSByMsg:     db.prepare('SELECT * FROM rps_games WHERE message_id = ?'),
    updateRPSGame:   db.prepare('UPDATE rps_games SET challenger_choice = ?, opponent_choice = ?, status = ?, winner_id = ?, message_id = ? WHERE id = ?'),
    // Loans
    createLoan:      db.prepare('INSERT INTO loans (borrower_id, lender_id, principal, remaining, interest_rate, interest_period, due_date, status, note, front_fee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    getLoan:         db.prepare('SELECT * FROM loans WHERE id = ?'),
    getLoansBy:      db.prepare("SELECT * FROM loans WHERE borrower_id = ? AND status IN ('pending','active','overdue') ORDER BY created_at DESC"),
    getLoansByLender:db.prepare("SELECT * FROM loans WHERE lender_id = ? AND status IN ('pending','active','overdue') ORDER BY created_at DESC"),
    getAllActiveLoans:db.prepare("SELECT * FROM loans WHERE status IN ('active','overdue','pending') ORDER BY created_at DESC"),
    updateLoan:      db.prepare('UPDATE loans SET remaining = ?, status = ?, updated_at = unixepoch() WHERE id = ?'),
    updateLoanStatus:db.prepare('UPDATE loans SET status = ?, updated_at = unixepoch() WHERE id = ?'),
    logLoanPayment:  db.prepare('INSERT INTO loan_payments (loan_id, payer_id, amount) VALUES (?, ?, ?)'),
    // Scratch
    getScratchTicket:    db.prepare('SELECT * FROM scratch_tickets WHERE discord_id = ? AND created_at > unixepoch() - 60'),
    hasScratchTicket:    db.prepare('SELECT 1 FROM scratch_tickets WHERE discord_id = ? AND created_at > unixepoch() - 60'),
    setScratchTicket:    db.prepare('INSERT OR REPLACE INTO scratch_tickets (discord_id, bet, symbols) VALUES (?, ?, ?)'),
    deleteScratchTicket: db.prepare('DELETE FROM scratch_tickets WHERE discord_id = ?'),
    // HighLow
    getHighlow:      db.prepare('SELECT * FROM highlow_games WHERE discord_id = ?'),
    setHighlow:      db.prepare('INSERT OR REPLACE INTO highlow_games (discord_id, bet, card, rank, mult, steps, history, channel_id, message_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updateHighlow:   db.prepare('UPDATE highlow_games SET card = ?, rank = ?, mult = ?, steps = ?, history = ?, updated_at = unixepoch() WHERE discord_id = ?'),
    touchHighlowMsg: db.prepare('UPDATE highlow_games SET channel_id = ?, message_id = ? WHERE discord_id = ?'),
    deleteHighlow:   db.prepare('DELETE FROM highlow_games WHERE discord_id = ?'),
    getStaleHighlow: db.prepare('SELECT * FROM highlow_games WHERE updated_at <= ?'),
    // Slot
    getSlot:         db.prepare('SELECT * FROM slot_games WHERE discord_id = ?'),
    setSlot:         db.prepare('INSERT OR REPLACE INTO slot_games (discord_id, game_id, bet, mode, channel_id, message_id) VALUES (?, ?, ?, ?, ?, ?)'),
    updateSlotMode:  db.prepare('UPDATE slot_games SET mode = ?, updated_at = unixepoch() WHERE discord_id = ?'),
    updateSlotBet:   db.prepare('UPDATE slot_games SET bet = ?, updated_at = unixepoch() WHERE discord_id = ?'),
    startSlotFs:     db.prepare("UPDATE slot_games SET fs_left = ?, fs_total = ?, fs_win = 0, fs_accum = 0, fs_scale = ?, fs_paid = ?, mode = 'fs', updated_at = unixepoch() WHERE discord_id = ?"),
    updateSlotFs:    db.prepare("UPDATE slot_games SET fs_left = ?, fs_total = ?, fs_win = ?, fs_accum = ?, mode = 'fs', updated_at = unixepoch() WHERE discord_id = ?"),
    clearSlotFs:     db.prepare("UPDATE slot_games SET fs_left = 0, fs_total = 0, fs_win = 0, fs_accum = 0, fs_paid = 0, mode = 'idle', updated_at = unixepoch() WHERE discord_id = ?"),
    touchSlotMsg:    db.prepare('UPDATE slot_games SET channel_id = ?, message_id = ?, updated_at = unixepoch() WHERE discord_id = ?'),
    deleteSlot:      db.prepare('DELETE FROM slot_games WHERE discord_id = ?'),
    getStaleSlot:    db.prepare('SELECT * FROM slot_games WHERE updated_at <= ?'),
    // Game Stats
    logGameStat:     db.prepare('INSERT INTO game_stats (discord_id, game_type, result, amount, payout) VALUES (?, ?, ?, ?, ?)'),
    getStatsByGame:  db.prepare('SELECT game_type, result, COUNT(*) as cnt, SUM(amount) as total_bet, SUM(payout) as total_payout FROM game_stats WHERE discord_id = ? GROUP BY game_type, result'),
    getGameLeaderboard: db.prepare("SELECT discord_id, COUNT(*) as games, SUM(CASE WHEN result='win' THEN 1 ELSE 0 END) as wins FROM game_stats WHERE game_type = ? GROUP BY discord_id ORDER BY wins DESC LIMIT 10"),
    // Progressive
    logProgHistory:  db.prepare('INSERT INTO prog_history (round_no, started_at, ended_at, pool, total_paid, winners) VALUES (?, ?, ?, ?, ?, ?)'),
    getProgHistory:  db.prepare('SELECT * FROM prog_history ORDER BY id DESC LIMIT ?'),
    // Economy Reset
    createReset:     db.prepare('INSERT INTO economy_resets (reset_type, keep_amount, next_reset, created_by) VALUES (?, ?, ?, ?)'),
    getResetSchedule:db.prepare('SELECT * FROM economy_resets ORDER BY created_at DESC LIMIT 1'),
    updateReset:     db.prepare('UPDATE economy_resets SET last_reset = unixepoch(), next_reset = ? WHERE id = ?'),
    // Shop Items
    getShopItems:      db.prepare("SELECT * FROM shop_items WHERE is_enabled = 1 ORDER BY id"),
    getShopItem:       db.prepare("SELECT * FROM shop_items WHERE id = ? AND is_enabled = 1"),
    getShopItemAny:    db.prepare("SELECT * FROM shop_items WHERE id = ?"),
    getAllShopItems:    db.prepare("SELECT * FROM shop_items ORDER BY id"),
    addShopItem:       db.prepare("INSERT INTO shop_items (name, description, price, item_type, duration_minutes, stock, duration_seconds) VALUES (?, ?, ?, ?, ?, ?, ?)"),
    updateShopItem:    db.prepare("UPDATE shop_items SET name=?, description=?, price=?, item_type=?, duration_minutes=?, duration_seconds=?, stock=?, is_enabled=? WHERE id=?"),
    deleteShopItem:    db.prepare("DELETE FROM shop_items WHERE id=?"),
    decreaseStock:     db.prepare("UPDATE shop_items SET stock = stock - 1 WHERE id = ? AND stock > 0"),
    // Inventory
    getInventory:      db.prepare("SELECT ui.*, si.name, si.item_type, si.duration_minutes, si.duration_seconds FROM user_inventory ui JOIN shop_items si ON ui.item_id = si.id WHERE ui.discord_id = ? ORDER BY ui.acquired_at DESC"),
    getInventoryItem:  db.prepare("SELECT * FROM user_inventory WHERE discord_id = ? AND item_id = ?"),
    addInventoryItem:  db.prepare("INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, 1)"),
    increaseInventory: db.prepare("UPDATE user_inventory SET quantity = quantity + 1 WHERE discord_id = ? AND item_id = ?"),
    getTimeoutInventory: db.prepare("SELECT ui.item_id, ui.quantity, si.name, si.duration_minutes, si.duration_seconds, si.item_type FROM user_inventory ui JOIN shop_items si ON ui.item_id = si.id WHERE ui.discord_id = ? AND si.item_type = 'timeout' AND ui.quantity > 0"),
    getAdminTimeoutInventory: db.prepare("SELECT ui.item_id, ui.quantity, si.name, si.duration_minutes, si.duration_seconds, si.item_type FROM user_inventory ui JOIN shop_items si ON ui.item_id = si.id WHERE ui.discord_id = ? AND si.item_type = 'admin' AND (si.duration_minutes > 0 OR si.duration_seconds > 0) AND ui.quantity > 0"),
    getDefenseInventory: db.prepare("SELECT ui.item_id, ui.quantity, si.name, si.duration_minutes FROM user_inventory ui JOIN shop_items si ON ui.item_id = si.id WHERE ui.discord_id = ? AND si.item_type = 'defense' AND ui.quantity > 0"),
    decreaseInventory:   db.prepare("UPDATE user_inventory SET quantity = quantity - 1 WHERE discord_id = ? AND item_id = ? AND quantity > 0"),
    cleanInventory:      db.prepare("DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ? AND quantity <= 0"),
    // Attendance
    getAttendanceToday:   db.prepare("SELECT * FROM attendance WHERE discord_id = ? AND date_key = ?"),
    countAttendanceToday: db.prepare("SELECT COUNT(*) AS cnt FROM attendance WHERE date_key = ?"),
    addAttendance:        db.prepare("INSERT INTO attendance (discord_id, date_key, rank, reward) VALUES (?, ?, ?, ?)"),
    // Bump
    getBumpByMsg:         db.prepare("SELECT 1 FROM bump_log WHERE message_id = ?"),
    addBump:              db.prepare("INSERT OR IGNORE INTO bump_log (discord_id, message_id, source, reward) VALUES (?, ?, ?, ?)"),
    // Boost
    getBoost:             db.prepare("SELECT * FROM boosts WHERE discord_id = ?"),
    setBoost:             db.prepare("INSERT OR REPLACE INTO boosts (discord_id, expires_at, multiplier) VALUES (?, ?, ?)"),
    deleteBoost:          db.prepare("DELETE FROM boosts WHERE discord_id = ?"),
    // Lottery
    getLotteryItems:      db.prepare("SELECT * FROM shop_items WHERE item_type = 'lottery' ORDER BY id"),
    addLotteryItem:       db.prepare(`INSERT INTO shop_items
                            (name, description, price, item_type, stock, is_enabled,
                             lotto_timeout_chance, lotto_defense_chance, lotto_timeout_item, lotto_defense_item, lotto_daily_limit)
                            VALUES (?, ?, ?, 'lottery', -1, 1, ?, ?, ?, ?, ?)`),
    updateLotteryMeta:    db.prepare(`UPDATE shop_items SET
                            lotto_timeout_chance = ?, lotto_defense_chance = ?,
                            lotto_timeout_item = ?, lotto_defense_item = ?, lotto_daily_limit = ?
                            WHERE id = ?`),
    getLotterySold:       db.prepare("SELECT sold FROM lottery_sales WHERE item_id = ? AND date_key = ?"),
    addLotterySold:       db.prepare(`INSERT INTO lottery_sales (item_id, date_key, sold) VALUES (?, ?, ?)
                            ON CONFLICT(item_id, date_key) DO UPDATE SET sold = sold + excluded.sold`),
    // Role Lottery
    getRoleLotteryItems:  db.prepare("SELECT * FROM shop_items WHERE item_type = 'role_lottery' ORDER BY id"),
    addRoleLotteryItem:   db.prepare(`INSERT INTO shop_items
                            (name, description, price, item_type, stock, is_enabled,
                             role_id, role_win_chance, role_days, role_max_stack, lotto_daily_limit, role_max_holders)
                            VALUES (?, ?, ?, 'role_lottery', -1, 1, ?, ?, ?, ?, ?, ?)`),
    updateRoleLotteryMeta: db.prepare(`UPDATE shop_items SET
                            role_id = ?, role_win_chance = ?, role_days = ?, role_max_stack = ?, lotto_daily_limit = ?, role_max_holders = ?
                            WHERE id = ?`),
    // Unified Lottery (통합복권: JSON 확률표 prize_config 로 탐아권/방어권/역할여러개/환급/꽝 자유조합)
    addUnifiedLotteryItem: db.prepare(`INSERT INTO shop_items
                            (name, description, price, item_type, stock, is_enabled, prize_config, lotto_daily_limit)
                            VALUES (?, ?, ?, 'unified', -1, 1, ?, ?)`),
    updateUnifiedLotteryMeta: db.prepare(`UPDATE shop_items SET
                            name = ?, price = ?, prize_config = ?, lotto_daily_limit = ?, is_enabled = ?
                            WHERE id = ?`),
    countActiveRoleHolders: db.prepare("SELECT COUNT(*) AS cnt FROM role_grants WHERE role_id = ? AND expires_at > ?"),
    // Role Grants
    getRoleGrant:         db.prepare("SELECT * FROM role_grants WHERE discord_id = ? AND role_id = ?"),
    upsertRoleGrant:      db.prepare(`INSERT INTO role_grants (discord_id, role_id, guild_id, expires_at) VALUES (?, ?, ?, ?)
                            ON CONFLICT(discord_id, role_id) DO UPDATE SET expires_at = excluded.expires_at, guild_id = excluded.guild_id`),
    getActiveRoleGrants:  db.prepare("SELECT * FROM role_grants WHERE expires_at > ? ORDER BY expires_at"),
    getUserActiveRoleGrants: db.prepare("SELECT * FROM role_grants WHERE discord_id = ? AND expires_at > ? ORDER BY expires_at"),
    getExpiredRoleGrants: db.prepare("SELECT * FROM role_grants WHERE expires_at <= ?"),
    deleteRoleGrantById:  db.prepare("DELETE FROM role_grants WHERE id = ?"),
    deleteRoleGrantByUserRole: db.prepare("DELETE FROM role_grants WHERE discord_id = ? AND role_id = ?"),
    deleteRoleGrantsByRole:    db.prepare("DELETE FROM role_grants WHERE role_id = ?"),
    // Provably Fair
    getFairness:       db.prepare("SELECT * FROM fairness_seeds WHERE discord_id = ?"),
    setFairness:       db.prepare("INSERT OR REPLACE INTO fairness_seeds (discord_id, server_seed, server_seed_hash, client_seed, nonce) VALUES (?, ?, ?, ?, 0)"),
    bumpFairnessNonce: db.prepare("UPDATE fairness_seeds SET nonce = nonce + 1, updated_at = unixepoch() WHERE discord_id = ?"),
    rotateFairness:    db.prepare(`UPDATE fairness_seeds SET
                          server_seed = ?, server_seed_hash = ?, client_seed = ?, nonce = 0,
                          prev_server_seed = ?, prev_server_seed_hash = ?, prev_client_seed = ?, prev_nonce = ?,
                          updated_at = unixepoch() WHERE discord_id = ?`),
    // Provably Fair — 공유게임 라운드 시드 (프록시 쿼리는 현재 길드 DB; 글로벌은 fairness.js가 globalDb로 직접 처리)
    getFairRound:      db.prepare("SELECT * FROM fairness_rounds WHERE game_key = ? AND round_id = ?"),
    setFairRound:      db.prepare("INSERT OR REPLACE INTO fairness_rounds (game_key, round_id, server_seed, server_seed_hash, revealed) VALUES (?, ?, ?, ?, 0)"),
    revealFairRound:   db.prepare("UPDATE fairness_rounds SET revealed = 1 WHERE game_key = ? AND round_id = ?"),
    // Giveaway (버튼 참가형 추첨)
    gawCreate:       db.prepare(`INSERT INTO giveaways
                       (channel_id, host_id, prize_text, prize_points, winners_count, require_role_id, entry_fee, image_url, end_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    gawSetMessage:   db.prepare("UPDATE giveaways SET message_id = ? WHERE id = ?"),
    gawGet:          db.prepare("SELECT * FROM giveaways WHERE id = ?"),
    gawGetByMsg:     db.prepare("SELECT * FROM giveaways WHERE message_id = ?"),
    gawGetActive:    db.prepare("SELECT * FROM giveaways WHERE status = 'active' ORDER BY id"),
    gawGetDue:       db.prepare("SELECT * FROM giveaways WHERE status = 'active' AND end_at <= ?"),
    gawSetStatus:    db.prepare("UPDATE giveaways SET status = ? WHERE id = ?"),
    gawSetResult:    db.prepare("UPDATE giveaways SET status = 'ended', winner_ids = ? WHERE id = ?"),
    gawAddEntry:     db.prepare("INSERT OR IGNORE INTO giveaway_entries (giveaway_id, discord_id, fee_paid) VALUES (?, ?, ?)"),
    gawRemoveEntry:  db.prepare("DELETE FROM giveaway_entries WHERE giveaway_id = ? AND discord_id = ?"),
    gawGetEntry:     db.prepare("SELECT * FROM giveaway_entries WHERE giveaway_id = ? AND discord_id = ?"),
    gawListEntries:  db.prepare("SELECT discord_id, fee_paid FROM giveaway_entries WHERE giveaway_id = ? ORDER BY joined_at"),
    gawCountEntries: db.prepare("SELECT COUNT(*) AS cnt FROM giveaway_entries WHERE giveaway_id = ?"),
    // ─── 경매 (Auction) ───
    aucCreate:      db.prepare(`INSERT INTO auctions
                       (channel_id, host_id, item_text, desc_text, start_price, min_increment, buyout_price, anti_snipe_sec, image_url, end_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    aucSetMessage:  db.prepare("UPDATE auctions SET message_id = ? WHERE id = ?"),
    aucGet:         db.prepare("SELECT * FROM auctions WHERE id = ?"),
    aucGetActive:   db.prepare("SELECT * FROM auctions WHERE status = 'active' ORDER BY id"),
    aucGetDue:      db.prepare("SELECT * FROM auctions WHERE status = 'active' AND end_at <= ?"),
    aucSetStatus:   db.prepare("UPDATE auctions SET status = ? WHERE id = ?"),
    aucExtend:      db.prepare("UPDATE auctions SET end_at = ? WHERE id = ?"),
    // 입찰 반영 (최고가 갱신). 호출 측 트랜잭션 안에서 escrow 이동과 함께 사용.
    aucSetTop:      db.prepare("UPDATE auctions SET top_bidder_id = ?, top_bid = ?, bid_count = bid_count + 1 WHERE id = ?"),
    aucAddBid:      db.prepare("INSERT INTO auction_bids (auction_id, discord_id, amount) VALUES (?, ?, ?)"),
    aucListBids:    db.prepare("SELECT discord_id, amount, created_at FROM auction_bids WHERE auction_id = ? ORDER BY id DESC LIMIT ?"),
    aucCountBidders: db.prepare("SELECT COUNT(DISTINCT discord_id) AS cnt FROM auction_bids WHERE auction_id = ?"),
    // Horse Racing (경마)
    hrCreate:       db.prepare("INSERT INTO horse_races (guild_id, channel_id, status, horses, pot, close_at) VALUES (?, ?, ?, ?, ?, ?)"),
    hrSetMessage:   db.prepare("UPDATE horse_races SET message_id = ? WHERE id = ?"),
    hrSetHorses:    db.prepare("UPDATE horse_races SET horses = ? WHERE id = ?"),
    hrGet:          db.prepare("SELECT * FROM horse_races WHERE id = ?"),
    hrGetActive:    db.prepare("SELECT * FROM horse_races WHERE channel_id = ? AND status IN ('betting','racing') ORDER BY id DESC LIMIT 1"),
    hrGetAllActive: db.prepare("SELECT * FROM horse_races WHERE status IN ('betting','racing') ORDER BY id"),
    hrClaimRacing:  db.prepare("UPDATE horse_races SET status = 'racing' WHERE id = ? AND status = 'betting'"),
    hrSetStatus:    db.prepare("UPDATE horse_races SET status = ? WHERE id = ?"),
    hrSetPot:       db.prepare("UPDATE horse_races SET pot = ? WHERE id = ?"),
    hrFinish:       db.prepare("UPDATE horse_races SET status = 'done', winner_num = ? WHERE id = ?"),
    hbCreate:       db.prepare("INSERT INTO horse_bets (race_id, discord_id, horse_num, amount) VALUES (?, ?, ?, ?)"),
    hbGetUserHorse: db.prepare("SELECT * FROM horse_bets WHERE race_id = ? AND discord_id = ? AND horse_num = ?"),
    hbByRace:       db.prepare("SELECT * FROM horse_bets WHERE race_id = ?"),
    hbSettle:       db.prepare("UPDATE horse_bets SET result = ?, payout = ? WHERE id = ?"),
    hbPotSum:       db.prepare("SELECT COALESCE(SUM(amount),0) AS pot FROM horse_bets WHERE race_id = ?"),
    // 신규 멤버 채팅 카운트
    incrNewMemberChat: db.prepare("INSERT INTO new_member_chat (discord_id, count) VALUES (?, 1) ON CONFLICT(discord_id) DO UPDATE SET count = count + 1"),
    getNewMemberChat:  db.prepare("SELECT count FROM new_member_chat WHERE discord_id = ?"),
    // 초대 보상
    addInvite:         db.prepare("INSERT OR IGNORE INTO invites (inviter_id, invitee_id, guild_id, code, disqualified) VALUES (?, ?, ?, ?, ?)"),
    getInviteByInvitee: db.prepare("SELECT * FROM invites WHERE invitee_id = ? AND guild_id = ?"),
    setInviteChat:     db.prepare("UPDATE invites SET chat_count = ? WHERE id = ?"),
    markInviteRewarded: db.prepare("UPDATE invites SET qualified = 1, rewarded = 1, rewarded_at = unixepoch() WHERE id = ?"),
    markInviteLeft:    db.prepare("UPDATE invites SET left_at = unixepoch(), disqualified = 1 WHERE invitee_id = ? AND guild_id = ? AND rewarded = 0"),
    countInvitesByInviter: db.prepare("SELECT COUNT(*) AS cnt FROM invites WHERE inviter_id = ? AND guild_id = ? AND rewarded = 1"),
  };
}

// ─────────────────────────────────────────────────────────────
//  라이센스 queries 빌드 (글로벌 DB 전용)
// ─────────────────────────────────────────────────────────────
function buildLicenseQueries(db) {
  return {
    createLicense:        db.prepare(`INSERT INTO licenses (key_hash, key_prefix, plan, max_guilds, duration_days, status, customer_memo)
                            VALUES (?, ?, ?, ?, ?, 'active', ?)`),
    getLicenseByHash:     db.prepare("SELECT * FROM licenses WHERE key_hash = ?"),
    getLicenseById:       db.prepare("SELECT * FROM licenses WHERE id = ?"),
    setLicenseActivated:  db.prepare("UPDATE licenses SET activated_at = COALESCE(activated_at, ?), expires_at = ?, status = 'active' WHERE id = ?"),
    extendLicenseExpiry:  db.prepare("UPDATE licenses SET expires_at = ?, status = 'active' WHERE id = ?"),
    setLicenseStatus:     db.prepare("UPDATE licenses SET status = ? WHERE id = ?"),
    touchLicenseChecked:  db.prepare("UPDATE licenses SET last_checked_at = ? WHERE id = ?"),
    setLicenseMemo:       db.prepare("UPDATE licenses SET customer_memo = ? WHERE id = ?"),
    getExpiringLicenses:  db.prepare("SELECT * FROM licenses WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at > ? AND expires_at <= ? ORDER BY expires_at"),
    getActiveExpired:     db.prepare("SELECT * FROM licenses WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?"),
    getBindingByGuild:    db.prepare("SELECT * FROM license_bindings WHERE guild_id = ?"),
    countBindings:        db.prepare("SELECT COUNT(*) AS n FROM license_bindings WHERE license_id = ?"),
    getBindingsByLicense: db.prepare("SELECT * FROM license_bindings WHERE license_id = ?"),
    createBinding:        db.prepare(`INSERT INTO license_bindings (license_id, guild_id, guild_name, activated_by_user_id) VALUES (?, ?, ?, ?)`),
    deleteBindingByGuild: db.prepare("DELETE FROM license_bindings WHERE guild_id = ?"),
    deleteBindingsByLicense: db.prepare("DELETE FROM license_bindings WHERE license_id = ?"),
    isWhitelisted:        db.prepare("SELECT 1 FROM license_whitelist WHERE guild_id = ?"),
    addWhitelist:         db.prepare("INSERT OR IGNORE INTO license_whitelist (guild_id, reason) VALUES (?, ?)"),
    removeWhitelist:      db.prepare("DELETE FROM license_whitelist WHERE guild_id = ?"),
    listWhitelist:        db.prepare("SELECT * FROM license_whitelist ORDER BY created_at"),
    hasNotice:            db.prepare("SELECT 1 FROM license_notices WHERE license_id = ? AND guild_id = ? AND milestone = ?"),
    markNotice:           db.prepare("INSERT OR IGNORE INTO license_notices (license_id, guild_id, milestone) VALUES (?, ?, ?)"),
    clearNotices:         db.prepare("DELETE FROM license_notices WHERE license_id = ?"),
    addLicenseAudit:      db.prepare("INSERT INTO license_audit (license_id, guild_id, action, actor_id, detail) VALUES (?, ?, ?, ?, ?)"),
    // 글로벌 설정 (게이트 모드 등) — 모든 길드 공통
    getGlobalSetting:     db.prepare("SELECT value FROM global_settings WHERE key = ?"),
    setGlobalSetting:     db.prepare("INSERT OR REPLACE INTO global_settings (key, value) VALUES (?, ?)"),
  };
}

// ─────────────────────────────────────────────────────────────
//  DB 인스턴스 구성
// ─────────────────────────────────────────────────────────────
// 글로벌 DB = 기존 casino.db (운영 길드 게임데이터 + 라이센스). 무중단.
const globalDb = new Database(path.join(dataDir, 'casino.db'));
initGameSchema(globalDb);
seedLegacyChannels(globalDb);
initLicenseSchema(globalDb);
const globalGameQueries = buildGameQueries(globalDb);
_dbGuild.set(globalDb, LEGACY_GUILD); // 운영(레거시) 길드 db 매핑
const licenseQueries = buildLicenseQueries(globalDb);
const licenseNames = new Set(Object.keys(licenseQueries));

// 길드별 게임 DB 캐시
const guildBundles = new Map(); // guild_id → { db, queries }
function getGuildBundle(guildId) {
  if (!guildId || guildId === LEGACY_GUILD) return { db: globalDb, queries: globalGameQueries };
  let b = guildBundles.get(guildId);
  if (!b) {
    const gdb = new Database(path.join(guildsDir, `${guildId}.db`));
    initGameSchema(gdb);
    b = { db: gdb, queries: buildGameQueries(gdb) };
    guildBundles.set(guildId, b);
    _dbGuild.set(gdb, guildId);
  }
  return b;
}

// 활성 길드 목록 = 운영길드(LEGACY) + 한 번이라도 생성된 길드 DB들.
// 스케줄러/배치가 전체 길드를 순회할 때 사용.
function listGuildDbIds() {
  const ids = [LEGACY_GUILD];
  try {
    for (const f of fs.readdirSync(guildsDir)) {
      if (f.endsWith('.db')) ids.push(f.slice(0, -3));
    }
  } catch (_) { /* 디렉토리 없음 */ }
  return [...new Set(ids)]; // LEGACY가 guilds 폴더에도 잔재(.db)로 있으면 중복 제거
}

// ─── 길드 컨텍스트 (AsyncLocalStorage) ───
const guildContext = new AsyncLocalStorage();
function runWithGuild(guildId, fn) { return guildContext.run(guildId || LEGACY_GUILD, fn); }
// 이벤트 핸들러 첫 줄에서 호출 → 해당 실행 흐름 전체에 길드 컨텍스트 적용
function enterGuild(guildId) { guildContext.enterWith(guildId || LEGACY_GUILD); }
function currentGuild() { return guildContext.getStore() || LEGACY_GUILD; }

// ─── db 프록시: 현재 길드의 게임 DB로 라우팅 ───
const db = new Proxy({}, {
  get(_t, prop) {
    const real = getGuildBundle(currentGuild()).db;
    const v = real[prop];
    return typeof v === 'function' ? v.bind(real) : v;
  },
});

// ─── queries 프록시: 라이센스명은 글로벌, 그 외는 현재 길드 게임 DB ───
const queries = new Proxy({}, {
  get(_t, prop) {
    if (licenseNames.has(prop)) return licenseQueries[prop];
    return getGuildBundle(currentGuild()).queries[prop];
  },
  has(_t, prop) {
    return licenseNames.has(prop) || (prop in globalGameQueries);
  },
});

module.exports = { db, queries, runWithGuild, enterGuild, currentGuild, LEGACY_GUILD, globalDb, getGuildBundle, listGuildDbIds, setTransactionHook, guildIdOfDb };
