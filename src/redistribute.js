'use strict';

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db, queries } = require('./database');
const { chargeGameTax, BANK_BOT_ID } = require('./bank');

const OWNER_ID    = '1476855845454217399';
const DAY = 24 * 3600;
// 봇 계정 — 재분배 대상에서 영구 제외
const BOT_IDS = new Set([
  '1504131193157849118',  // 카지노봇/운영기금 (BANK_BOT_ID)
  '175815515191640064',   // selfbot parachute
  '1220722215293550644',  // selfbot nyenhyi
]);

// ─── 멤버 목록 조회: REST 페이지네이션 (게이트웨이 fetch보다 안정적) ───
async function fetchMemberIdSet(guild) {
  const ids = new Set();
  let after = '0';
  while (true) {
    const batch = await guild.members.list({ limit: 1000, after });
    if (!batch || batch.size === 0) break;
    const keys = [...batch.keys()];
    for (const id of keys) ids.add(id);
    after = keys[keys.length - 1];
    if (batch.size < 1000) break;
  }
  return ids;
}

// ─── 미리보기 시점의 멤버 스냅샷 저장 (실행 시 동일 데이터 사용 보장) ───
const pendingMembers = new Map(); // userId -> { ids:Set, ts }
function rememberMembers(userId, idSet) {
  if (idSet) pendingMembers.set(userId, { ids: idSet, ts: Date.now() });
}
function takeMembers(userId) {
  const e = pendingMembers.get(userId);
  pendingMembers.delete(userId);
  if (e && Date.now() - e.ts < 15 * 60 * 1000) return e.ids; // 15분 내 유효
  return null;
}

// ─── 설정 ───
function getSeizeDays()  { const r = queries.getSetting.get('redist_seize_days');  return r ? (parseInt(r.value) || 7) : 7; }
function getActiveDays() { const r = queries.getSetting.get('redist_active_days'); return r ? (parseInt(r.value) || 2) : 2; }

// ─── 활동 유저 id 집합 (N일 내 채팅/음성 보상 받은 user.id) ───
function getActiveUserIdSet() {
  const since = Math.floor(Date.now() / 1000) - getSeizeDays() * DAY;
  const rows = db.prepare(`
    SELECT DISTINCT user_id FROM transactions
    WHERE type IN ('chat_reward','voice_reward') AND created_at >= ?
  `).all(since);
  return new Set(rows.map(r => r.user_id));
}

// ─── 몰수 대상: 잔액>0 (소유자 제외) 중 'N일 무활동' OR '서버 탈퇴자' ───
// memberIdSet: 현재 길드 멤버 discord_id Set. 없으면(null) 탈퇴 감지 생략(기존 동작)
function getSeizeTargets(memberIdSet = null) {
  const activeSet = getActiveUserIdSet();
  const rows = db.prepare(`
    SELECT id, discord_id, username, balance FROM users
    WHERE balance > 0 AND discord_id != ? AND discord_id != ?
  `).all(OWNER_ID, BANK_BOT_ID);
  const victims = [];
  for (const u of rows) {
    if (BOT_IDS.has(u.discord_id)) continue;
    const inactive = !activeSet.has(u.id);
    const left = memberIdSet ? !memberIdSet.has(u.discord_id) : false;
    if (inactive || left) victims.push({ ...u, left });
  }
  return victims;
}

// ─── 분배 후보: 최근 N일 채팅 활동자 (현재 멤버만). 반환 [{discord_id, username}] ───
// memberIdSet 있으면 서버 나간 사람은 후보에서 제외 (나간 사람에게 분배 방지)
function getActiveCandidates(memberIdSet = null) {
  const since = Math.floor(Date.now() / 1000) - getActiveDays() * DAY;
  const rows = db.prepare(`
    SELECT DISTINCT u.discord_id, u.username
    FROM transactions t JOIN users u ON u.id = t.user_id
    WHERE t.type = 'chat_reward' AND t.created_at >= ?
  `).all(since);
  return memberIdSet ? rows.filter(r => memberIdSet.has(r.discord_id)) : rows;
}

// ─── 미리보기 집계 ───
function preview(memberIdSet = null) {
  const victims = getSeizeTargets(memberIdSet);
  const seizeTotal = victims.reduce((a, v) => a + v.balance, 0);
  const leftCount  = victims.filter(v => v.left).length;
  const candidates = getActiveCandidates(memberIdSet);
  console.log(`[Redist] preview memberSet=${memberIdSet ? memberIdSet.size : 'null'} seize=${victims.length} left=${leftCount} total=${seizeTotal} cand=${candidates.length}`);
  return {
    seizeCount: victims.length,
    seizeTotal,
    leftCount,                                  // 서버 탈퇴자 수
    inactiveCount: victims.length - leftCount,  // 잔류 무활동자 수
    candCount: candidates.length,
    seizeDays: getSeizeDays(),
    activeDays: getActiveDays(),
  };
}

// ─── 셔플 ───
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ─── 총액 → n명 랜덤 분배 (각자 최소 1P, 합=total) ───
function randomSplit(total, n) {
  if (n <= 0) return [];
  if (total < n) return null;
  if (n === 1) return [total];
  const cuts = new Set();
  while (cuts.size < n - 1) cuts.add(1 + Math.floor(Math.random() * (total - 1)));
  const sorted = [...cuts].sort((a, b) => a - b);
  const shares = [];
  let prev = 0;
  for (const c of sorted) { shares.push(c - prev); prev = c; }
  shares.push(total - prev);
  return shares;
}

// ─── 실제 실행 (단일 트랜잭션) ───
// 반환: { ok, error?, seizeCount, seizeTotal, winners:[{id,amount}], actualN, requested }
function execute(n, memberIdSet = null) {
  const victims = getSeizeTargets(memberIdSet);
  const seizeTotal = victims.reduce((a, v) => a + v.balance, 0);
  if (victims.length === 0 || seizeTotal <= 0) {
    return { ok: false, error: 'no_seize' };
  }

  const candidates = getActiveCandidates(memberIdSet);  // 현재 멤버 활동자만 [{discord_id, username}]
  if (candidates.length === 0) {
    return { ok: false, error: 'no_candidates' };
  }

  const actualN = Math.min(n, candidates.length);
  const shares = randomSplit(seizeTotal, actualN);
  if (!shares) {
    return { ok: false, error: 'too_small', seizeTotal, actualN };
  }

  const picked = shuffle(candidates.slice()).slice(0, actualN);
  const winners = [];
  const leftCount = victims.filter(v => v.left).length;

  const run = db.transaction(() => {
    // 1) 몰수 — 한 푼도 빠짐없이 전액 (무활동 + 서버 탈퇴자)
    for (const v of victims) {
      db.prepare('UPDATE users SET balance = 0 WHERE discord_id = ?').run(v.discord_id);
      queries.logTransaction.run(v.id, 'redistribute_seized', -v.balance, 0,
        v.left ? '포인트 재분배 몰수 (서버 탈퇴)' : '포인트 재분배 몰수 (무활동)', null);
    }
    // 2) 분배
    for (let i = 0; i < picked.length; i++) {
      const discordId = picked[i].discord_id;
      const username  = picked[i].username;
      const amount = shares[i];
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, discordId);
      const updated = queries.getUser.get(discordId);
      queries.logTransaction.run(updated.id, 'redistribute_recv', amount, updated.balance, '포인트 재분배 당첨', null);
      winners.push({ id: discordId, amount, username });
    }
  });
  run();

  for (const w of winners) chargeGameTax(db, queries, w.id, w.amount);

  // 셀프 대출 자동 상환 (당첨금의 설정 비율)
  const loanRepays = require('./bank-loan').autoRepayMany(winners, '포인트 재분배');

  return { ok: true, seizeCount: victims.length, seizeTotal, leftCount, winners, actualN, requested: n, loanRepays };
}

// ─── 단일 대상 몰빵 (지정 유저 1명에게 몰수 총액 전부) ───
function executeSingle(targetDiscordId, targetUsername, memberIdSet = null) {
  const victims = getSeizeTargets(memberIdSet);
  const seizeTotal = victims.reduce((a, v) => a + v.balance, 0);
  if (victims.length === 0 || seizeTotal <= 0) return { ok: false, error: 'no_seize' };

  const leftCount = victims.filter(v => v.left).length;

  const run = db.transaction(() => {
    for (const v of victims) {
      db.prepare('UPDATE users SET balance = 0 WHERE discord_id = ?').run(v.discord_id);
      queries.logTransaction.run(v.id, 'redistribute_seized', -v.balance, 0,
        v.left ? '포인트 재분배 몰수 (서버 탈퇴)' : '포인트 재분배 몰수 (무활동)', null);
    }
    let u = queries.getUser.get(targetDiscordId);
    if (!u) { queries.createUser.run(targetDiscordId, targetUsername || targetDiscordId); u = queries.getUser.get(targetDiscordId); }
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(seizeTotal, targetDiscordId);
    const updated = queries.getUser.get(targetDiscordId);
    queries.logTransaction.run(updated.id, 'redistribute_recv', seizeTotal, updated.balance, '포인트 재분배 몰빵 지급', null);
  });
  run();

  chargeGameTax(db, queries, targetDiscordId, seizeTotal);

  // 셀프 대출 자동 상환 (몰빵 수령액의 설정 비율)
  const loanRepays = require('./bank-loan').autoRepayMany([{ id: targetDiscordId, amount: seizeTotal }], '포인트 재분배');

  return { ok: true, seizeCount: victims.length, seizeTotal, leftCount, targetId: targetDiscordId, loanRepays };
}

// ─── 버튼 핸들러 (index.js isButton에서 위임) ───
async function handleButton(interaction) {
  const customId = interaction.customId;

  if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
    return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
  }

  if (customId === 'redist_cancel') {
    return interaction.update({ content: '❌ 포인트 재분배가 취소되었습니다.', embeds: [], components: [] }).catch(() => {});
  }

  if (customId.startsWith('redist_confirm|')) {
    const parts    = customId.split('|');
    const n        = parseInt(parts[1]) || 1;
    const targetId = parts[2] || '';   // 비어있으면 랜덤 모드

    await interaction.update({ content: '⏳ 재분배 처리 중...', embeds: [], components: [] }).catch(() => {});

    let memberIdSet = takeMembers(interaction.user.id);
    if (!memberIdSet) {
      try { memberIdSet = await fetchMemberIdSet(interaction.guild); } catch (e) { console.error('[Redist] handleButton 멤버조회 실패:', e.message); }
    }
    console.log(`[Redist] handleButton memberSet=${memberIdSet ? memberIdSet.size : 'null'} target=${targetId || 'random'}`);

    // ── 몰빵 모드 ──
    if (targetId) {
      const targetMember = await interaction.guild.members.fetch(targetId).catch(() => null);
      const targetUsername = targetMember?.user?.username || targetId;
      const res = executeSingle(targetId, targetUsername, memberIdSet);

      if (!res.ok) {
        const msg = res.error === 'no_seize' ? '❌ 몰수 대상이 없습니다.' : '❌ 재분배 중 오류가 발생했습니다.';
        return interaction.editReply({ content: msg }).catch(() => {});
      }

      const singleTax = Math.floor(res.seizeTotal * 0.05);
      const embed = new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle('💸 포인트 재분배 완료! (몰빵)')
        .setDescription(
          `**${res.seizeCount}명**(잠수+탈퇴)에게서 몰수한 포인트 전액을\n` +
          `<@${res.targetId}>님에게 몰빵 지급했습니다! 🎯` +
          (res.leftCount ? `\n_(서버 탈퇴자 ${res.leftCount}명 포함)_` : '')
        )
        .addFields({ name: '지급 총액', value: `**${res.seizeTotal.toLocaleString()} P**`, inline: true })
        .setFooter({ text: `활동 안 하면 포인트가 재분배됩니다 — 활동 ㄱㄱ! | 💼 5% (${singleTax.toLocaleString()}P)는 서버 운영기금에 적립됩니다` })
        .setTimestamp();

      const singleRepayField = require('./bank-loan').autoRepaySummaryField(res.loanRepays);
      if (singleRepayField) embed.addFields(singleRepayField);

      await interaction.editReply({ content: '✅ 포인트 재분배(몰빵) 완료!', embeds: [], components: [] }).catch(() => {});
      return interaction.channel.send({ embeds: [embed], allowedMentions: { users: [res.targetId] } }).catch(() => {});
    }

    // ── 랜덤 분배 모드 ──
    const res = execute(n, memberIdSet);

    if (!res.ok) {
      const msg = res.error === 'no_seize'      ? '❌ 몰수 대상이 없습니다. (7일 무활동 & 잔액 보유자 없음)'
                : res.error === 'no_candidates' ? '❌ 분배 대상(최근 활동자)이 없습니다.'
                : res.error === 'too_small'     ? `❌ 몰수 총액(${res.seizeTotal.toLocaleString()}P)이 ${res.actualN}명에게 분배하기엔 너무 적습니다.`
                : '❌ 재분배 중 오류가 발생했습니다.';
      return interaction.editReply({ content: msg }).catch(() => {});
    }

    const sorted = res.winners.slice().sort((a, b) => b.amount - a.amount);
    const lines = sorted.map((w, i) => `${i + 1}. <@${w.id}> (${w.username || '알수없음'}) — **+${w.amount.toLocaleString()} P**`);

    const randTax = Math.floor(res.seizeTotal * 0.05);
    const embed = new EmbedBuilder()
      .setColor(0xef4444)
      .setTitle('💸 포인트 재분배 완료!')
      .setDescription(
        `**${res.seizeCount}명**(잠수+탈퇴)에게서 몰수한 **${res.seizeTotal.toLocaleString()} P** 를\n` +
        `최근 활동한 **${res.actualN}명**에게 랜덤 분배했습니다! 🎲` +
        (res.leftCount ? `\n_(서버 탈퇴자 ${res.leftCount}명 포함)_` : '') +
        `\n\n` +
        lines.join('\n')
      )
      .setFooter({ text: `활동 안 하면 포인트가 재분배됩니다 — 활동 ㄱㄱ! | 💼 5% (${randTax.toLocaleString()}P)는 서버 운영기금에 적립됩니다` })
      .setTimestamp();

    const randRepayField = require('./bank-loan').autoRepaySummaryField(res.loanRepays);
    if (randRepayField) embed.addFields(randRepayField);

    await interaction.editReply({ content: '✅ 포인트 재분배 완료! 결과를 채널에 공개했어요.', embeds: [], components: [] }).catch(() => {});
    return interaction.channel.send({
      embeds: [embed],
      allowedMentions: { users: sorted.map(w => w.id) },
    }).catch(() => {});
  }
}

module.exports = { preview, execute, executeSingle, handleButton, getSeizeTargets, getActiveCandidates, fetchMemberIdSet, rememberMembers, takeMembers, OWNER_ID };
