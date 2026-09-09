'use strict';

const {
  SlashCommandBuilder, AttachmentBuilder, EmbedBuilder,
} = require('discord.js');
const { db, queries } = require('../database');
const { logNansa } = require('../timeout-log');
const path = require('path');

const IMG_TIMEOUT = path.join(__dirname, '../../assets/탐아.gif');
const OWNER_ID = '1476855845454217399';

const SHOT_COUNT   = 10;       // 총 발사 수 (지목 1 + 랜덤 9)
const SHOT_MINUTES = 1;        // 발당 타임아웃 (분)
const COUNTDOWN_MS = 10_000;   // 발사 전 카운트다운

// 시전자가 소모할 탄약: 1분 탐아권 10장  또는  10분 탐아권 1장
function pickAmmo(items) {
  const oneMin = items.find(i => i.duration_minutes === 1 && (i.duration_seconds || 0) === 0 && i.quantity >= SHOT_COUNT);
  const tenMin = items.find(i => i.duration_minutes === 10 && i.quantity >= 1);
  if (tenMin) return { item_id: tenMin.item_id, qty: 1, label: `${tenMin.name} 1개` };
  if (oneMin) return { item_id: oneMin.item_id, qty: SHOT_COUNT, label: `${oneMin.name} ${SHOT_COUNT}개` };
  return null;
}

// 최근 3시간 채팅·음성·게임 활동 유저 집합 (활동 우선 난사용)
function getActiveUsers() {
  try {
    const rows = db.prepare(
      "SELECT DISTINCT u.discord_id AS did FROM transactions t JOIN users u ON t.user_id = u.id " +
      "WHERE t.created_at >= strftime('%s','now') - 10800 " +
      "AND (t.type IN ('chat_reward','voice_reward','chat_jackpot') OR t.type LIKE '%_bet' OR t.type LIKE '%_win' OR t.type LIKE 'blackjack%' OR t.type LIKE 'scratch%')"
    ).all();
    return new Set(rows.map(r => String(r.did)));
  } catch (e) { console.error('[난사] 활동유저 조회 실패:', e.message); return new Set(); }
}

// 방어권 1분 소모 (거스름돈은 1분 방어권으로 환급 — /갈 로직과 동일)
function consumeOneMinDefense(victimId) {
  const defenseItems = queries.getDefenseInventory.all(victimId);
  if (!defenseItems.length) return false;
  // 가장 짧은 방어권부터 소모
  const defSorted = [...defenseItems].sort((a, b) => (a.duration_minutes || 1) - (b.duration_minutes || 1));
  const use = defSorted[0];
  const per = use.duration_minutes || 1;
  const excess = per - SHOT_MINUTES; // 10분 방어권으로 1분 막으면 9분 환급
  db.transaction(() => {
    db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE discord_id = ? AND item_id = ?')
      .run(victimId, use.item_id);
    db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ? AND quantity <= 0')
      .run(victimId, use.item_id);
    if (excess > 0) {
      // is_enabled 조건 제거: 1분 방어권 판매중지(is_enabled=0)여도 거스름은 지급해야 함(증발 버그 수정)
      const oneMin = db.prepare(
        "SELECT id FROM shop_items WHERE item_type = 'defense' AND duration_minutes = 1 LIMIT 1"
      ).get();
      if (oneMin) {
        const existing = queries.getInventoryItem.get(victimId, oneMin.id);
        if (existing) db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?').run(excess, victimId, oneMin.id);
        else          db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)').run(victimId, oneMin.id, excess);
      }
    }
  })();
  return true;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('난사')
    .setDescription('탐아권을 소모해 지목 대상 + 무작위 인원을 무차별 1분 타임아웃 난사합니다')
    .addUserOption(o => o
      .setName('대상')
      .setDescription('반드시 포함할 지목 대상')
      .setRequired(true)),

  async execute(interaction) {
    // ⛔ 도파민(1513) 탐아권 기능 종료
    if (interaction.guild?.id === '1513554970304319528') {
      return interaction.reply({ content: '⛔ 난사(탐아권) 기능은 종료되었습니다.', flags: 64 }).catch(() => {});
    }
    const target   = interaction.options.getUser('대상');
    const casterId = interaction.user.id;

    if (require('../freeze').isFrozen(casterId)) {
      return interaction.reply({ content: '🔒 **통묶** 상태에서는 난사할 수 없습니다.', flags: 64 }).catch(() => {});
    }
    if (target.bot) {
      return interaction.reply({ content: '❌ 봇은 지목할 수 없습니다.', flags: 64 }).catch(() => {});
    }
    if (require('../newbie').isNewbie(target.id)) {
      return interaction.reply({ content: '🐣 <@' + target.id + '>님은 뉴비 보호중이라 지목할 수 없습니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply(); } catch { return; }

    // ── 1) 탄약 확인 ──
    const timeoutItems = queries.getTimeoutInventory.all(casterId);
    const ammo = pickAmmo(timeoutItems);
    if (!ammo) {
      return interaction.editReply(
        `❌ 탄약 부족! 난사하려면 **1분 탐아권 ${SHOT_COUNT}장** 또는 **10분 탐아권 1장**이 필요합니다.\n\`/상점\` 에서 구매하세요.`
      );
    }

    // ── 2) 탄약 즉시 소모 (카운트다운 중 이중지출 방지) ──
    db.transaction(() => {
      const r = db.prepare('UPDATE user_inventory SET quantity = quantity - ? WHERE discord_id = ? AND item_id = ? AND quantity >= ?')
        .run(ammo.qty, casterId, ammo.item_id, ammo.qty);
      if (r.changes === 0) throw new Error('ammo_gone');
      db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ? AND quantity <= 0').run(casterId, ammo.item_id);
    })();

    // ── 3) 카운트다운 임베드 ──
    const countdown = new EmbedBuilder()
      .setColor(0xff2d2d)
      .setTitle('🔫 총기난사 개시!')
      .setDescription(
        `<@${casterId}> 님이 난사를 시작합니다!\n\n` +
        `⏱️ **${COUNTDOWN_MS / 1000}초 후** 무차별 발사됩니다. **알아서 피해라!**\n` +
        `🛡️ 방어권 보유자는 자동 방어됩니다.\n\n` +
        `🎯 지목: <@${target.id}>`
      )
      .setFooter({ text: `탄약 소모: ${ammo.label} · ${SHOT_COUNT}발 · 발당 ${SHOT_MINUTES}분` })
      .setTimestamp();
    await interaction.editReply({ embeds: [countdown], allowedMentions: { users: [casterId, target.id] } });

    await new Promise(r => setTimeout(r, COUNTDOWN_MS));

    // ── 4) 피해자 선정: 지목 대상(확정) + 랜덤 (봇/오너/서버장/타임아웃불가 제외) ──
    let guild = interaction.guild;
    try { await guild.members.fetch(); } catch { /* 캐시로 진행 */ }

    const pool = [];
    for (const [, m] of guild.members.cache) {
      if (m.user.bot) continue;
      if (m.id === casterId) continue;                 // 시전자 제외
      if (m.id === target.id) continue;                // 지목 대상은 별도 확정
      if ((m.id === OWNER_ID || m.id === '1513191828629884981')) continue;                 // 봇 소유자 보호
      if (m.id === guild.ownerId) continue;            // 서버장 보호
      if (!m.moderatable) continue;                    // 봇이 타임아웃 불가(관리자/상위역할) 제외
      if (require('../newbie').isNewbie(m.id)) continue;  // 뉴비 보호 제외
      pool.push(m);
    }
    // ── 활동 유저 우선 랜덤: 온라인 AND 최근 3시간(채팅·음성·게임) 활동자 70%, 나머지 전체 30% ──
    const activeSet = getActiveUsers();
    const isOnline = (m) => !!(m.presence && m.presence.status && m.presence.status !== 'offline');
    const activePool = pool.filter(m => isOnline(m) && activeSet.has(m.id));
    const shuffle = (arr) => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } };
    shuffle(activePool); shuffle(pool);
    const activeTarget = Math.round((SHOT_COUNT - 1) * 0.7); // 랜덤 9명 중 약 70%(6명)는 활동 유저에서
    const picked = new Set();
    const randoms = [];
    for (const m of activePool) { if (randoms.length >= activeTarget) break; if (!picked.has(m.id)) { picked.add(m.id); randoms.push(m); } }
    // 나머지(30% + 활동 부족분)는 전체 풀에서 랜덤 충원
    for (const m of pool) { if (randoms.length >= SHOT_COUNT - 1) break; if (!picked.has(m.id)) { picked.add(m.id); randoms.push(m); } }

    // 지목 대상 멤버 확보 (오너/서버장이면 지목이라도 보호)
    let targetMember = null;
    if ((target.id !== OWNER_ID && target.id !== '1513191828629884981') && target.id !== guild.ownerId) {
      targetMember = await guild.members.fetch(target.id).catch(() => null);
    }

    const victims = [];
    if (targetMember) victims.push({ member: targetMember, aimed: true });
    for (const m of randoms) victims.push({ member: m, aimed: false });

    // ── 5) 발사 ──
    const lines = [];
    const victimResults = [];
    let hit = 0, blocked = 0, failed = 0;
    for (const v of victims) {
      const m = v.member;
      const tag = v.aimed ? '🎯' : '💥';
      // 방어권 있으면 자동 방어
      if (consumeOneMinDefense(m.id)) {
        blocked++;
        lines.push(`${tag} <@${m.id}> — 🛡️ **방어 성공!**`);
        victimResults.push({ id: m.id, username: m.user?.username, result: 'defended', duration: '' });
        continue;
      }
      try {
        await m.timeout(SHOT_MINUTES * 60 * 1000, `난사 by ${interaction.user.username}`);
        hit++;
        lines.push(`${tag} <@${m.id}> — ⏱️ **${SHOT_MINUTES}분** 타임아웃!`);
        victimResults.push({ id: m.id, username: m.user?.username, result: 'timeout', duration: `${SHOT_MINUTES}분` });
      } catch (e) {
        failed++;
        lines.push(`${tag} <@${m.id}> — ❌ 실패(${e.code || 'ERR'})`);
        victimResults.push({ id: m.id, username: m.user?.username, result: 'failed', duration: '' });
      }
    }

    if (!victims.length) {
      return interaction.followUp('💨 발사 대상이 아무도 없었습니다... (타임아웃 가능한 인원 없음)');
    }

    const att = new AttachmentBuilder(IMG_TIMEOUT, { name: '탐아.gif' });
    const result = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle('🔫💥 총기난사 결과')
      .setDescription(lines.join('\n'))
      .setImage('attachment://탐아.gif')
      .setFooter({ text: `발사 ${victims.length} · 명중 ${hit} · 방어 ${blocked}${failed ? ` · 실패 ${failed}` : ''} | 탄약: ${ammo.label}` })
      .setTimestamp();

    await logNansa(interaction, { executor: interaction.user, ammoLabel: ammo.label, victims: victimResults }).catch(() => {});

    return interaction.followUp({
      embeds: [result],
      files: [att],
      allowedMentions: { parse: [] },
    });
  },
};
