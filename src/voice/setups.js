'use strict';
// ─────────────────────────────────────────────────────────────
//  셋업 종류별 임시채널 생성 로직 (순번/변수/복제) + 다이나믹(빈방 유지).
// ─────────────────────────────────────────────────────────────
const cfg = require('./config');
const vdb = require('./db');

// 가장 작은 빈 순번(1부터) 찾기.
function nextSeq(s, jtcChannelId) {
  const used = new Set(s.usedSeqs.all(jtcChannelId).map(r => r.seq).filter(n => n != null));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

function applyVars(tpl, username, seq) {
  return String(tpl || '')
    .replace(/\{username\}/g, username)
    .replace(/\{seq\}/g, String(seq));
}

// 입장 시 셋업 종류에 맞춰 임시채널 생성.
async function createFromSetup(member, jtcRow) {
  const jtc = require('./jtc'); // 순환참조 회피 지연 로드
  const guild = member.guild;
  const s = vdb.stmts(guild.id);

  if (jtcRow.setup_type === '순번') {
    const seq = nextSeq(s, jtcRow.jtc_channel_id);
    const base = jtcRow.name_template || '방';
    const name = `${base} #${seq}`;
    return jtc.createTempForUser(member, jtcRow, { name, seq, userLimit: jtcRow.user_limit, usePrefs: false });
  }

  if (jtcRow.setup_type === '변수') {
    const seq = nextSeq(s, jtcRow.jtc_channel_id);
    let tpl = jtcRow.name_template || '{username}의 라운지';
    if (jtcRow.name_pool) {
      try {
        const pool = JSON.parse(jtcRow.name_pool);
        if (Array.isArray(pool) && pool.length) tpl = pool[Math.floor(Math.random() * pool.length)];
      } catch (_) {}
    }
    const name = applyVars(tpl, member.displayName, seq);
    return jtc.createTempForUser(member, jtcRow, { name, seq, userLimit: jtcRow.user_limit, usePrefs: false });
  }

  if (jtcRow.setup_type === '복제') {
    const src = guild.channels.cache.get(jtcRow.jtc_channel_id);
    const name = src ? src.name : (jtcRow.name_template || '방');
    const userLimit = src ? src.userLimit : jtcRow.user_limit;
    const bitrate = src ? src.bitrate : undefined;
    return jtc.createTempForUser(member, jtcRow, { name, userLimit, bitrate, usePrefs: false });
  }

  // 다이나믹은 JTC 입장 흐름을 쓰지 않음(빈 방 풀에 직접 들어감). 여기 도달하면 무시.
}

// ── 다이나믹: 카테고리마다 빈 방을 항상 DYNAMIC_KEEP_EMPTY개 유지 ──
// 다이나믹 JTC 행은 jtc_channel_id = category_id, setup_type='다이나믹'.
async function ensureDynamic(guild) {
  const { ChannelType } = require('discord.js');
  const s = vdb.stmts(guild.id);
  const rows = s.listJtc.all().filter(j => j.setup_type === '다이나믹');
  for (const j of rows) {
    const pool = s.listTempByJtc.all(j.jtc_channel_id)
      .filter(t => t.owner_id === '0' && guild.channels.cache.get(t.channel_id));
    let need = cfg.DYNAMIC_KEEP_EMPTY - pool.length;
    while (need-- > 0) {
      const seq = nextSeq(s, j.jtc_channel_id);
      const tpl = j.name_template || '빈 방 #{seq}';
      const name = applyVars(tpl, '', seq).slice(0, cfg.NAME_MAX_LEN);
      const cat = guild.channels.cache.get(j.category_id);
      let ch;
      try {
        ch = await guild.channels.create({
          name, type: ChannelType.GuildVoice,
          parent: j.category_id || null,
          userLimit: j.user_limit > 0 ? j.user_limit : 0,
          reason: '다이나믹 빈 방 유지',
        });
      } catch (e) { console.error('[JTC:dyn] 빈방 생성 실패:', e.message); break; }
      s.addTemp.run({
        channel_id: ch.id, owner_id: '0', jtc_channel_id: j.jtc_channel_id,
        seq, text_channel_id: null, locked: 0, hidden: 0,
      });
    }
  }
}

// 다이나믹 빈 방에 누가 들어왔을 때 주인 지정 + 새 빈 방 보충.
async function claimDynamic(member, temp) {
  const guild = member.guild;
  const s = vdb.stmts(guild.id);
  s.setOwner.run(member.id, temp.channel_id);
  const ch = guild.channels.cache.get(temp.channel_id);
  if (ch) {
    try {
      await ch.permissionOverwrites.edit(member.id, { Connect: true, ViewChannel: true, ManageChannels: true, MoveMembers: true });
      await ch.setName(`${member.displayName}의 방`.slice(0, cfg.NAME_MAX_LEN)).catch(() => {});
    } catch (_) {}
  }
  await ensureDynamic(guild);
}

module.exports = { createFromSetup, ensureDynamic, claimDynamic, nextSeq, applyVars };
