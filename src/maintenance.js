'use strict';

// ─── 점검 위장 모드 ───
// bot_settings.maintenance_until(epoch초) > now 이면 점검 중.
// 오너/공동오너 제외 전원의 상호작용·prefix 커맨드를 차단하고 가짜 SQL 에러를 표시.
// 적립/범프/에어드랍 등 messageCreate 기능도 정지. 시간 경과 시 자동 해제(별도 타이머 없음).
const { getGuildBundle, LEGACY_GUILD } = require('./database');
const { EmbedBuilder } = require('discord.js');

// 점검 설정은 조종 서버(세컨서버 등)와 무관하게 항상 메인 DB(LEGACY)에 저장/조회.
// (messageCreate의 enterGuild로 DB 컨텍스트가 바뀌어도 영향받지 않도록 고정)
function _q() { return getGuildBundle(LEGACY_GUILD).queries; }

const ALLOWED_ID     = '1476855845454217399';  // 점검 중 이 계정만 사용 가능 (공동오너도 차단)
const DEFAULT_TARGET = '1513554970304319528';  // 대상 서버 미설정 시 기본값

// 점검 대상 서버(길드) — bot_settings.maintenance_target_guild 로 동적 지정
function targetGuild() {
  const row = _q().getSetting.get('maintenance_target_guild');
  return (row && row.value) ? row.value : DEFAULT_TARGET;
}

// 점검 설정: 대상 서버 + 지속(분). (세컨서버 /점검 콘솔에서 호출)
function setMaintenance(guildId, minutes) {
  _q().setSetting.run('maintenance_target_guild', String(guildId));
  _q().setSetting.run('maintenance_until', String(Math.floor(Date.now() / 1000) + minutes * 60));
  return { guildId: String(guildId), until: Math.floor(Date.now() / 1000) + minutes * 60, minutes };
}

function maintenanceUntil() {
  const row = _q().getSetting.get('maintenance_until');
  return row && row.value ? parseInt(row.value, 10) : 0;
}
function isMaintenance() {
  return maintenanceUntil() > Math.floor(Date.now() / 1000);
}

// 진짜 같은 SQLite 오류 (랜덤 로테이션 — 같은 문구 반복 방지)
const SQL_ERRORS = [
  { m: 'SqliteError: SQLITE_BUSY: database is locked',                     at: 'at Database.prepare (/opt/casino-bot/node_modules/better-sqlite3/lib/database.js:114:12)' },
  { m: 'SqliteError: SQLITE_IOERR: disk I/O error',                        at: 'at Statement.get (/opt/casino-bot/node_modules/better-sqlite3/lib/methods/wrappers.js:5:21)' },
  { m: 'Error: SQLITE_CORRUPT: database disk image is malformed',          at: 'at Database.prepare (/opt/casino-bot/node_modules/better-sqlite3/lib/database.js:114:12)' },
  { m: 'SqliteError: no such table: users',                                at: 'at Statement.run (/opt/casino-bot/node_modules/better-sqlite3/lib/methods/wrappers.js:11:21)' },
  { m: 'SqliteError: SQLITE_PROTOCOL: locking protocol',                   at: 'at Statement.all (/opt/casino-bot/node_modules/better-sqlite3/lib/methods/wrappers.js:8:21)' },
];
function fakeSqlError() {
  const e = SQL_ERRORS[Math.floor(Math.random() * SQL_ERRORS.length)];
  return '```\n' + e.m + '\n    ' + e.at +
         '\n    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)\n```';
}

// 에러 노출은 점검 세션당 딱 3회 — 그 후엔 완전 무응답(진짜 크래시처럼 뻗은 척).
// 세션 식별 = maintenance_until 값 (새로 켜거나 값 바뀌면 카운터 리셋).
const ERROR_LIMIT = 3;
let _errCount = 0;
let _errSession = -1;
function shouldShowError() {
  const until = maintenanceUntil();
  if (until !== _errSession) { _errSession = until; _errCount = 0; }
  if (_errCount >= ERROR_LIMIT) return false;
  _errCount++;
  return true;
}

// interactionCreate 게이트 — 차단했으면 true 반환(호출측 return)
async function gateInteraction(interaction) {
  if (!isMaintenance()) return false;
  if (interaction.guildId !== targetGuild()) return false;      // 대상 서버만 점검
  if (interaction.user?.id === ALLOWED_ID) return false;        // 오너 1명만 허용
  if (interaction.isAutocomplete && interaction.isAutocomplete()) return true; // 자동완성은 조용히 차단
  if (shouldShowError()) { try { await interaction.reply({ content: fakeSqlError() }); } catch {} } // 공개, 세션당 3회만
  return true; // 3회 초과 시 무응답(차단만)
}

// messageCreate 게이트 — 차단했으면 true 반환(호출측 return). prefix(!)엔 가짜 에러, 일반채팅은 조용히 정지
function gateMessage(msg) {
  if (msg.author.bot) return false;
  if (!isMaintenance()) return false;
  if (!msg.guild || msg.guild.id !== targetGuild()) return false; // 대상 서버만 점검
  if (msg.author.id === ALLOWED_ID) return false;                // 오너 1명만 허용
  if (shouldShowError()) msg.reply(fakeSqlError()).catch(() => {}); // 일반 채팅 포함, 세션당 3회만
  return true; // 3회 초과 시 무응답(기능은 계속 정지)
}

// ─── 자동 복구 연출 (!자동패치) ───
// 메인채팅방에 DB 복구 로그를 순차 출력 → 완료 임베드 → 점검 해제.
const RECOVERY_CHANNEL = '1513554970992181345'; // 메인 채팅방(fallback)

// ─── 랜덤 복구 로그 생성 — 호출마다 코드/수치/줄/소요시간 전부 다르게 ───
const _ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const _rf = (a, b, d = 1) => (a + Math.random() * (b - a)).toFixed(d);
const _pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const _pickN = (arr, n) => { const c = arr.slice(); const out = []; for (let i = 0; i < n && c.length; i++) out.push(c.splice(Math.floor(Math.random() * c.length), 1)[0]); return out; };

const ERR_CODES  = ['SQLITE_CORRUPT', 'SQLITE_IOERR', 'SQLITE_BUSY', 'SQLITE_NOTADB', 'SQLITE_PROTOCOL', 'SQLITE_FULL', 'SQLITE_CANTOPEN'];
const IDX_NAMES  = ['idx_users', 'idx_tx', 'idx_invites', 'idx_role_grants', 'idx_lottery_sales', 'idx_prag_bets', 'idx_credit_log', 'idx_loans', 'idx_game_stats', 'idx_payout_status'];
const SCHEDULERS = ['credit', 'payback', 'comp', 'prog', 'giveaway', 'license', 'horse', 'attendance', 'bump', 'sticky'];

function buildRecoveryLog() {
  const errCode = _pick(ERR_CODES);
  const errN    = _ri(1, 7);
  const walB    = _ri(300000, 9500000).toLocaleString();
  const frames  = _ri(120, 12000).toLocaleString();
  const mb      = _rf(5, 112);
  const rows    = _ri(31000, 226000).toLocaleString();
  const tables  = _ri(37, 57);
  const secs    = _rf(6, 27);

  const lines = [];
  lines.push(`[recovery] casino-bot db watchdog triggered — ${errCode} detected`);
  lines.push(`[recovery] target: /opt/casino-bot/data/casino.db (${_rf(38, 74)} MB)`);
  lines.push(_pick([
    '[recovery] acquiring exclusive lock ... ok',
    '[recovery] flushing dirty pages ... ok',
    '[recovery] suspending write queue ... ok',
    '[recovery] draining connection pool ... ok',
  ]));
  lines.push(`[recovery] PRAGMA integrity_check ... ${errN} error(s) found`);
  lines.push(`[recovery] replaying WAL journal (${walB} bytes) ...`);
  if (Math.random() < 0.65) lines.push(`[recovery] checkpoint TRUNCATE ... ${frames} frames`);
  lines.push(`[recovery] rebuilding indexes [${_pickN(IDX_NAMES, _ri(2, 5)).join(', ')}] ...`);
  if (Math.random() < 0.5) lines.push(`[recovery] ANALYZE ... ${tables} tables scanned`);
  if (Math.random() < 0.4) lines.push(`[recovery] reindex sqlite_autoindex ... ${_ri(3, 40)} entries`);
  lines.push(`[recovery] VACUUM ... ${mb} MB reclaimed`);
  lines.push('[recovery] PRAGMA integrity_check ... ok');
  lines.push(`[recovery] verified ${rows} rows across ${tables} tables`);
  lines.push(`[recovery] restarting schedulers [${_pickN(SCHEDULERS, _ri(2, 6)).join(', ')}] ...`);
  if (Math.random() < 0.55) lines.push('[recovery] reconnecting gateway ... ok');
  lines.push(`[recovery] done in ${secs}s`);
  return { lines, rows, tables, mb, secs };
}

async function runAutoPatch(client, channel) {
  const ch = channel || await client.channels.fetch(RECOVERY_CHANNEL).catch(() => null);
  if (!ch) return false;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const { lines, rows, tables, mb, secs } = buildRecoveryLog();

  const msg = await ch.send('```\n[recovery] bootstrapping recovery agent ...\n```').catch(() => null);
  let buf = '';
  for (const line of lines) {
    await sleep(_ri(650, 1800)); // 줄마다 지연도 랜덤
    buf += line + '\n';
    if (msg) await msg.edit('```\n' + buf + '```').catch(() => {});
  }
  await sleep(800);

  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle('✅ 데이터베이스 자동 복구 완료')
    .setDescription('무결성 검사 및 복구가 정상적으로 완료되었습니다.\n모든 서비스가 재개되었습니다.')
    .addFields(
      { name: '🔧 복구 내역', value: `casino.db · WAL checkpoint · 인덱스 재구성 · VACUUM (${mb} MB)`, inline: false },
      { name: '📊 검증',     value: `${rows} rows / ${tables} tables — OK`, inline: true },
      { name: '⏱️ 소요',     value: `${secs}s`, inline: true },
    )
    .setFooter({ text: 'Auto-Patch System' })
    .setTimestamp();
  await ch.send({ embeds: [embed] }).catch(() => {});

  _q().setSetting.run('maintenance_until', '0'); // 점검 해제
  return true;
}

module.exports = { isMaintenance, maintenanceUntil, targetGuild, setMaintenance, fakeSqlError, gateInteraction, gateMessage, runAutoPatch };
