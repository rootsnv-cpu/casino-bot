'use strict';

const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder,
  ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { db, queries } = require('../database');
const freeze = require('../freeze');

// 거래 불가 아이템 타입 (관리자 전용 등)
const NON_TRADEABLE = new Set(['admin']);

function acct(id) { return queries.getUser.get(id); }

// 유저 거래가능 목록(인벤 아이템 + 보유 복권역할) → 셀렉트 옵션 + 이름맵
//   value 프리픽스: 아이템 'i:<itemId>' / 역할 'r:<roleId>'
function tradeOptions(discordId, guild) {
  const nowSec = Math.floor(Date.now() / 1000);
  const nameMap = {};
  const options = [];
  // 인벤토리 아이템
  const rows = queries.getInventory.all(discordId).filter(r => r.quantity > 0 && !NON_TRADEABLE.has(r.item_type));
  for (const r of rows) {
    const val = 'i:' + r.item_id;
    nameMap[val] = r.name;
    options.push({ label: `${r.name}`.slice(0, 100), value: val, description: `보유 ${r.quantity}개 · ${r.item_type}`.slice(0, 100) });
  }
  // 보유 복권역할 (만료 안 됨)
  const grants = queries.getUserActiveRoleGrants.all(discordId, nowSec);
  for (const g of grants) {
    const role  = guild && guild.roles && guild.roles.cache.get(g.role_id);
    const rname = role ? role.name : g.role_id;
    const dleft = Math.max(0, Math.ceil((g.expires_at - nowSec) / 86400));
    const val   = 'r:' + g.role_id;
    nameMap[val] = `🎭 ${rname}`;
    options.push({ label: `🎭 ${rname}`.slice(0, 100), value: val, description: `역할 · ${dleft}일 남음`.slice(0, 100) });
  }
  return { options: options.slice(0, 25), nameMap };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('교환')
    .setDescription('다른 유저와 물품·포인트를 상호 교환합니다')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('교환할 상대')
      .setRequired(true)),

  async execute(interaction) {
    const a = interaction.user;                 // 신청자
    const b = interaction.options.getUser('유저'); // 상대

    if (b.id === a.id) return interaction.reply({ content: '❌ 본인과는 교환할 수 없습니다.', flags: 64 }).catch(() => {});
    if (b.bot)         return interaction.reply({ content: '❌ 봇과는 교환할 수 없습니다.', flags: 64 }).catch(() => {});
    if (freeze.isFrozen(a.id)) return interaction.reply({ content: '🔒 통묶 상태에서는 교환할 수 없습니다.', flags: 64 }).catch(() => {});
    if (freeze.isFrozen(b.id)) return interaction.reply({ content: '🔒 상대가 통묶 상태입니다.', flags: 64 }).catch(() => {});
    if (!acct(a.id)) return interaction.reply({ content: '❌ 계정이 없습니다. 패널에서 가입하세요.', flags: 64 }).catch(() => {});
    if (!acct(b.id)) return interaction.reply({ content: `❌ 상대(${b.username}) 계정이 없습니다.`, flags: 64 }).catch(() => {});

    try { await interaction.deferReply(); } catch { return; }

    // ── 거래 상태 ──
    const state = {
      phase: 'request', // request → build → done
      A: { id: a.id, name: a.username, items: [], roles: [], points: 0, ok: false },
      B: { id: b.id, name: b.username, items: [], roles: [], points: 0, ok: false },
      names: {}, // item_id → name (양측 통합)
    };
    const side = uid => uid === a.id ? state.A : (uid === b.id ? state.B : null);
    const other = s => s === state.A ? state.B : state.A;

    // ── 승인 대기 화면 ──
    const reqEmbed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🔁 교환 요청')
      .setDescription(`<@${a.id}> 님이 <@${b.id}> 님에게 교환을 신청했습니다.\n<@${b.id}> 님, 수락하시겠어요?`)
      .setTimestamp();
    const reqRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ex_approve').setLabel('승인').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('ex_reject').setLabel('거절').setStyle(ButtonStyle.Danger),
    );
    await interaction.editReply({ content: `<@${b.id}>`, embeds: [reqEmbed], components: [reqRow], allowedMentions: { users: [b.id] } });
    const msg = await interaction.fetchReply();

    // ── 오퍼 요약 렌더 ──
    const renderItems = s => {
      const lines = [
        ...s.items.map(id => `· ${state.names['i:' + id] || id}`),
        ...s.roles.map(rid => `· ${state.names['r:' + rid] || '🎭 역할'}`),
      ];
      return lines.length ? lines.join('\n') : '_(없음)_';
    };
    const buildEmbed = () => new EmbedBuilder()
      .setColor(state.A.ok && state.B.ok ? 0x22c55e : 0x3b82f6)
      .setTitle('🔁 교환 진행')
      .addFields(
        { name: `${state.A.ok ? '✅' : '🔸'} ${state.A.name} 내놓음`, value: `${renderItems(state.A)}\n💰 ${state.A.points.toLocaleString()}P`, inline: true },
        { name: `${state.B.ok ? '✅' : '🔸'} ${state.B.name} 내놓음`, value: `${renderItems(state.B)}\n💰 ${state.B.points.toLocaleString()}P`, inline: true },
      )
      .setFooter({ text: '양측 모두 [확정]을 누르면 교환이 실행됩니다. 오퍼를 바꾸면 확정이 초기화됩니다.' })
      .setTimestamp();

    const buildComponents = () => {
      const aOpt = tradeOptions(state.A.id, interaction.guild);
      const bOpt = tradeOptions(state.B.id, interaction.guild);
      Object.assign(state.names, aOpt.nameMap, bOpt.nameMap);
      const rows = [];
      const aSel = new StringSelectMenuBuilder().setCustomId('ex_aitem').setPlaceholder(`${state.A.name} 물품/역할 선택`).setMinValues(0);
      aSel.setMaxValues(Math.max(1, aOpt.options.length || 1));
      aSel.addOptions(aOpt.options.length ? aOpt.options : [{ label: '거래 가능한 물품/역할 없음', value: 'none', description: '인벤 아이템·보유 역할이 없습니다' }]);
      const bSel = new StringSelectMenuBuilder().setCustomId('ex_bitem').setPlaceholder(`${state.B.name} 물품/역할 선택`).setMinValues(0);
      bSel.setMaxValues(Math.max(1, bOpt.options.length || 1));
      bSel.addOptions(bOpt.options.length ? bOpt.options : [{ label: '거래 가능한 물품/역할 없음', value: 'none', description: '인벤 아이템·보유 역할이 없습니다' }]);
      rows.push(new ActionRowBuilder().addComponents(aSel));
      rows.push(new ActionRowBuilder().addComponents(bSel));
      rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ex_apts').setLabel(`${state.A.name} 포인트`).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ex_bpts').setLabel(`${state.B.name} 포인트`).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ex_cancel').setLabel('취소').setStyle(ButtonStyle.Danger),
      ));
      rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ex_aok').setLabel(`${state.A.name} 확정`).setStyle(state.A.ok ? ButtonStyle.Success : ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('ex_bok').setLabel(`${state.B.name} 확정`).setStyle(state.B.ok ? ButtonStyle.Success : ButtonStyle.Primary),
      ));
      return rows;
    };

    const resetOk = () => { state.A.ok = false; state.B.ok = false; };

    // ── 컬렉터 ──
    const collector = msg.createMessageComponentCollector({ time: 300_000 });

    const finishFail = async (reason) => {
      collector.stop('done');
      await interaction.editReply({ content: reason, embeds: [], components: [] }).catch(() => {});
    };

    collector.on('collect', async i => {
      // 당사자만
      if (i.user.id !== a.id && i.user.id !== b.id) {
        return i.reply({ content: '❌ 이 교환의 당사자가 아닙니다.', flags: 64 }).catch(() => {});
      }
      const s = side(i.user.id);

      // 승인 단계
      if (state.phase === 'request') {
        if (i.customId === 'ex_reject') {
          if (i.user.id !== b.id) return i.reply({ content: '❌ 상대만 응답할 수 있습니다.', flags: 64 }).catch(() => {});
          await i.update({ content: '🚫 교환이 거절되었습니다.', embeds: [], components: [] }).catch(() => {});
          return collector.stop('done');
        }
        if (i.customId === 'ex_approve') {
          if (i.user.id !== b.id) return i.reply({ content: '❌ 상대만 수락할 수 있습니다.', flags: 64 }).catch(() => {});
          state.phase = 'build';
          await i.update({ content: `<@${a.id}> ↔ <@${b.id}>`, embeds: [buildEmbed()], components: buildComponents(), allowedMentions: { users: [] } }).catch(() => {});
          return;
        }
        return i.reply({ content: '먼저 상대의 승인이 필요합니다.', flags: 64 }).catch(() => {});
      }

      // 빌드 단계
      if (i.customId === 'ex_cancel') {
        await i.update({ content: '🚫 교환이 취소되었습니다.', embeds: [], components: [] }).catch(() => {});
        return collector.stop('done');
      }

      // 물품 선택
      if (i.customId === 'ex_aitem' || i.customId === 'ex_bitem') {
        const ownerSide = i.customId === 'ex_aitem' ? state.A : state.B;
        if (i.user.id !== ownerSide.id) return i.reply({ content: '❌ 본인 물품만 선택할 수 있습니다.', flags: 64 }).catch(() => {});
        const vals = (i.values || []).filter(v => v !== 'none');
        ownerSide.items = vals.filter(v => v.startsWith('i:')).map(v => parseInt(v.slice(2), 10));
        ownerSide.roles = vals.filter(v => v.startsWith('r:')).map(v => v.slice(2));
        resetOk();
        return i.update({ embeds: [buildEmbed()], components: buildComponents() }).catch(() => {});
      }

      // 포인트 설정 (모달)
      if (i.customId === 'ex_apts' || i.customId === 'ex_bpts') {
        const ownerSide = i.customId === 'ex_apts' ? state.A : state.B;
        if (i.user.id !== ownerSide.id) return i.reply({ content: '❌ 본인 포인트만 설정할 수 있습니다.', flags: 64 }).catch(() => {});
        const modal = new ModalBuilder().setCustomId(`ex_ptsmodal_${i.id}`).setTitle('내놓을 포인트');
        modal.addComponents(new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('pts').setLabel('포인트 (0 이상)').setStyle(TextInputStyle.Short)
            .setValue(String(ownerSide.points)).setRequired(true),
        ));
        await i.showModal(modal).catch(() => {});
        const sub = await i.awaitModalSubmit({ time: 60_000, filter: m => m.customId === `ex_ptsmodal_${i.id}` && m.user.id === i.user.id }).catch(() => null);
        if (!sub) return;
        const val = parseInt((sub.fields.getTextInputValue('pts') || '').replace(/[^0-9]/g, ''), 10);
        const bal = acct(ownerSide.id)?.balance || 0;
        if (!Number.isFinite(val) || val < 0) { return sub.reply({ content: '❌ 올바른 수량이 아닙니다.', flags: 64 }).catch(() => {}); }
        if (val > bal) { return sub.reply({ content: `❌ 잔액 부족 (보유 ${bal.toLocaleString()}P).`, flags: 64 }).catch(() => {}); }
        ownerSide.points = val;
        resetOk();
        return sub.update({ embeds: [buildEmbed()], components: buildComponents() }).catch(() => {});
      }

      // 확정
      if (i.customId === 'ex_aok' || i.customId === 'ex_bok') {
        const ownerSide = i.customId === 'ex_aok' ? state.A : state.B;
        if (i.user.id !== ownerSide.id) return i.reply({ content: '❌ 본인 확정만 누를 수 있습니다.', flags: 64 }).catch(() => {});
        const sideEmpty = s => s.items.length === 0 && s.roles.length === 0 && s.points === 0;
        if (sideEmpty(ownerSide) && sideEmpty(other(ownerSide))) {
          return i.reply({ content: '❌ 양쪽 다 빈 교환은 확정할 수 없습니다.', flags: 64 }).catch(() => {});
        }
        ownerSide.ok = true;

        // 양측 확정 → 실행
        if (state.A.ok && state.B.ok) {
          let roleMoves = [];
          try {
            roleMoves = executeSwap(state, interaction.guild);
          } catch (e) {
            resetOk();
            await i.update({ embeds: [buildEmbed()], components: buildComponents() }).catch(() => {});
            return i.followUp({ content: `❌ 교환 실패: ${e.message}`, flags: 64 }).catch(() => {});
          }
          // 디스코드 역할 실제 이동 (DB role_grants는 이미 이전됨 · best-effort)
          for (const mv of roleMoves) {
            try {
              const fromM = await interaction.guild.members.fetch(mv.from).catch(() => null);
              const toM   = await interaction.guild.members.fetch(mv.to).catch(() => null);
              if (fromM) await fromM.roles.remove(mv.roleId, '교환: 역할 양도').catch(() => {});
              if (toM)   await toM.roles.add(mv.roleId, '교환: 역할 획득').catch(() => {});
            } catch (e) { console.error('[교환] 역할 이동 실패:', mv.roleId, e.message); }
          }
          state.phase = 'done';
          collector.stop('done');
          const done = new EmbedBuilder()
            .setColor(0x22c55e)
            .setTitle('✅ 교환 완료!')
            .addFields(
              { name: `${state.A.name} → ${state.B.name}`, value: `${renderItems(state.A)}\n💰 ${state.A.points.toLocaleString()}P`, inline: true },
              { name: `${state.B.name} → ${state.A.name}`, value: `${renderItems(state.B)}\n💰 ${state.B.points.toLocaleString()}P`, inline: true },
            )
            .setTimestamp();
          return i.update({ content: '🎉 교환 성사!', embeds: [done], components: [] }).catch(() => {});
        }
        return i.update({ embeds: [buildEmbed()], components: buildComponents() }).catch(() => {});
      }
    });

    collector.on('end', (_c, reason) => {
      if (reason !== 'done') {
        interaction.editReply({ content: '⏰ 시간 초과로 교환이 취소되었습니다.', embeds: [], components: [] }).catch(() => {});
      }
    });
  },
};

// ── 원자 스왑 실행 (확정 시점 재검증) ──
function executeSwap(state, guild) {
  if (freeze.isFrozen(state.A.id) || freeze.isFrozen(state.B.id)) throw new Error('통묶 상태 유저 포함');
  const A = queries.getUser.get(state.A.id);
  const B = queries.getUser.get(state.B.id);
  if (!A || !B) throw new Error('계정 오류');
  const nowSec = Math.floor(Date.now() / 1000);
  const roleMoves = []; // { roleId, from, to } — 디스코드 역할 실제 이동용

  db.transaction(() => {
    // 1) 포인트 잔액 재검증
    if (state.A.points > A.balance) throw new Error(`${state.A.name} 잔액 부족`);
    if (state.B.points > B.balance) throw new Error(`${state.B.name} 잔액 부족`);

    // 2) 아이템 소유 재검증 + 이동
    const moveItems = (fromId, toId, itemIds) => {
      for (const itemId of itemIds) {
        const inv = queries.getInventoryItem.get(fromId, itemId);
        if (!inv || inv.quantity < 1) throw new Error('보유하지 않은 아이템 포함');
        db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE discord_id = ? AND item_id = ?').run(fromId, itemId);
        db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ? AND quantity <= 0').run(fromId, itemId);
        const dst = queries.getInventoryItem.get(toId, itemId);
        if (dst) db.prepare('UPDATE user_inventory SET quantity = quantity + 1 WHERE discord_id = ? AND item_id = ?').run(toId, itemId);
        else     db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, 1)').run(toId, itemId);
      }
    };
    moveItems(state.A.id, state.B.id, state.A.items);
    moveItems(state.B.id, state.A.id, state.B.items);

    // 2.5) 역할(role_grants) 이전 — 만료시간 유지, 상대가 이미 보유 시 차단
    const moveRoles = (fromId, toId, roleIds) => {
      for (const roleId of roleIds) {
        const g = queries.getRoleGrant.get(fromId, roleId);
        if (!g || g.expires_at <= nowSec) throw new Error('보유하지 않은(만료된) 역할 포함');
        const dst = queries.getRoleGrant.get(toId, roleId);
        if (dst && dst.expires_at > nowSec) throw new Error('상대가 이미 보유한 역할 포함');
        queries.deleteRoleGrantByUserRole.run(fromId, roleId);
        queries.upsertRoleGrant.run(toId, roleId, g.guild_id, g.expires_at);
        roleMoves.push({ roleId, from: fromId, to: toId });
      }
    };
    moveRoles(state.A.id, state.B.id, state.A.roles);
    moveRoles(state.B.id, state.A.id, state.B.roles);

    // 3) 포인트 이동 (순액 정산)
    const aNet = state.B.points - state.A.points; // A가 받는 순액
    if (aNet !== 0) {
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(aNet, state.A.id);
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(aNet, state.B.id);
    }

    const A2 = queries.getUser.get(state.A.id);
    const B2 = queries.getUser.get(state.B.id);
    if (A2.balance < 0 || B2.balance < 0) throw new Error('잔액 오류(음수)');
    queries.logTransaction.run(A2.id, 'exchange', aNet, A2.balance, `교환 ↔ ${state.B.name}`, null);
    queries.logTransaction.run(B2.id, 'exchange', -aNet, B2.balance, `교환 ↔ ${state.A.name}`, null);
  })();

  return roleMoves;
}
