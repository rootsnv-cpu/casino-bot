'use strict';

const {
  SlashCommandBuilder, AttachmentBuilder, EmbedBuilder,
  StringSelectMenuBuilder, ActionRowBuilder,
} = require('discord.js');
const { db, queries } = require('../database');
const { logTimeout } = require('../timeout-log');
const path = require('path');

const IMG_TIMEOUT = path.join(__dirname, '../../assets/탐아.gif');
const IMG_DEFENSE = path.join(__dirname, '../../assets/방어.jpg');
const IMG_PARTIAL = path.join(__dirname, '../../assets/이런!.gif');
const IMG_JIBAK   = path.join(__dirname, '../../assets/地爆天星.gif');
const IMG_ADMIN   = path.join(__dirname, '../../assets/깡!.jpg');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('갈')
    .setDescription('타임아웃권으로 대상을 타임아웃시킵니다')
    .addUserOption(o => o
      .setName('대상')
      .setDescription('타임아웃할 유저')
      .setRequired(true)
    ),

  async execute(interaction) {
    // ⛔ 도파민(1513) 탐아권 기능 종료
    if (interaction.guild?.id === '1513554970304319528') {
      return interaction.reply({ content: '⛔ 타임아웃권(탐아) 기능은 종료되었습니다.', flags: 64 }).catch(() => {});
    }
    const target = interaction.options.getUser('대상');

    if (target.id === interaction.user.id) {
      return interaction.reply({ content: '❌ 자기 자신에게는 사용할 수 없습니다.', flags: 64 }).catch(() => {});
    }
    if (target.bot) {
      return interaction.reply({ content: '❌ 봇에게는 사용할 수 없습니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(interaction.user.id)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. (아이템 사용 불가)', flags: 64 });
    if (require('../newbie').isNewbie(target.id)) return interaction.editReply({ content: '🐣 <@' + target.id + '>님은 뉴비 보호중이라 타임아웃할 수 없습니다.', flags: 64 });

    // 타임아웃권 + 관리자 탐아 보유 확인
    const timeoutItems = queries.getTimeoutInventory.all(discordId);
    const adminItems   = queries.getAdminTimeoutInventory.all(discordId);
    const allItems     = [...timeoutItems, ...adminItems];

    if (!allItems.length) {
      return interaction.editReply('❌ 타임아웃권이 없습니다. `/상점` 에서 구매하세요.');
    }

    // 대상 멤버 가져오기
    let targetMember;
    try {
      targetMember = await interaction.guild.members.fetch(target.id);
    } catch {
      return interaction.editReply('❌ 대상 유저를 서버에서 찾을 수 없습니다.');
    }

    // 서버 소유자만 보호
    if (targetMember.id === interaction.guild.ownerId) {
      return interaction.editReply('❌ 서버 소유자에게는 사용할 수 없습니다.');
    }

    // ── 타임아웃권 선택 ──
    const itemMs  = i => i.duration_seconds > 0 ? i.duration_seconds * 1000 : i.duration_minutes * 60 * 1000;
    const itemDur = i => i.duration_seconds > 0 ? `${i.duration_seconds}초` : `${i.duration_minutes}분`;

    let useItem;
    const sorted = [...allItems].sort((a, b) => itemMs(a) - itemMs(b));

    if (sorted.length === 1) {
      useItem = sorted[0];
    } else {
      const options = sorted.map(item => ({
        label: `${item.name} (${itemDur(item)})${item.item_type === 'admin' ? ' 👑' : ''}`,
        value: String(item.item_id),
        description: `보유: ${item.quantity}개`,
      }));

      const select = new StringSelectMenuBuilder()
        .setCustomId('gal_item_select')
        .setPlaceholder('사용할 타임아웃권을 선택하세요')
        .addOptions(options);

      const row   = new ActionRowBuilder().addComponents(select);
      const reply = await interaction.editReply({
        content: `⏱️ **${target.username}** 에게 사용할 타임아웃권을 선택하세요.`,
        components: [row],
      });

      const comp = await reply.awaitMessageComponent({
        filter: i => i.user.id === interaction.user.id && i.customId === 'gal_item_select',
        time: 30_000,
      }).catch(() => null);

      if (!comp) {
        return interaction.editReply({ content: '⏰ 시간 초과로 취소됐습니다.', components: [] });
      }

      await comp.deferUpdate();
      useItem = sorted.find(i => i.item_id === parseInt(comp.values[0]));
      await interaction.editReply({ content: '처리 중...', components: [] });
    }

    // ── 타임아웃권 소모 ── (봇 오너는 무제한: 소모 스킵)
    if (discordId !== '1476855845454217399') {
      db.transaction(() => {
        queries.decreaseInventory.run(discordId, useItem.item_id);
        queries.cleanInventory.run(discordId, useItem.item_id);
      })();
    }

    const isAdmin   = useItem.item_type === 'admin';
    let useMs       = itemMs(useItem);
    let useDur      = itemDur(useItem);
    // 칭호 타임아웃 감형(timeout_reduce) — 일반 갈만, 관리자탐아는 제외
    if (!isAdmin) {
      try {
        const tr = Math.min(0.9, require('../title-badge').effval(db, target.id, 'timeout_reduce') || 0);
        if (tr > 0) { useMs = Math.floor(useMs * (1 - tr)); const mins = Math.max(1, Math.round(useMs / 60000)); useDur = `${mins}분`; }
      } catch (_) {}
    }

    // ── 관리자 탐아: 방어 무시 ──
    if (isAdmin) {
      const defenseItems = queries.getDefenseInventory.all(target.id);

      // 방어 시도 감지 → 커스텀 임베드 (방어 소모 없이 그냥 타임아웃)
      if (defenseItems.length > 0) {
        try {
          await targetMember.timeout(useMs, `관리자 탐아 사용 by ${interaction.user.username}`);
        } catch (e) {
          return interaction.editReply(`❌ 타임아웃 적용 실패: ${e.message}`);
        }

        const att   = new AttachmentBuilder(IMG_JIBAK, { name: '地爆天星.gif' });
        const embed = new EmbedBuilder()
          .setColor(0xed4245)
          .setDescription(`# 地爆天星\n어데 <@${target.id}> 가 관리자 탐아를 방어하려하노\n너는 **${useDur}** 만큼 들어가라`)
          .setImage('attachment://地爆天星.gif')
          .setFooter({ text: `${useItem.name} 1개 소모` })
          .setTimestamp();
        await interaction.editReply({ content: '✅', components: [] });
        await logTimeout(interaction, { executor: interaction.user, target, type: '관리자탐아', result: 'timeout', duration: useDur, detail: '방어 무시(地爆天星)' }).catch(() => {});
        return interaction.followUp({ embeds: [embed], files: [att] });
      }

      // 방어권 없으면 일반 타임아웃 적용
      try {
        await targetMember.timeout(useMs, `관리자 탐아 사용 by ${interaction.user.username}`);
      } catch (e) {
        return interaction.editReply(`❌ 타임아웃 적용 실패: ${e.message}`);
      }

      const att   = new AttachmentBuilder(IMG_JIBAK, { name: '地爆天星.gif' });
      const embed = new EmbedBuilder()
        .setColor(0xed4245)
        .setDescription(`# 地爆天星\n<@${target.id}>, **${useDur}** 타임아웃을 맞습니다.`)
        .setImage('attachment://地爆天星.gif')
        .setFooter({ text: `${useItem.name} 1개 소모` })
        .setTimestamp();
      await interaction.editReply({ content: '✅', components: [] });
      await logTimeout(interaction, { executor: interaction.user, target, type: '관리자탐아', result: 'timeout', duration: useDur }).catch(() => {});
      return interaction.followUp({ embeds: [embed], files: [att] });
    }

    // ── 일반 타임아웃: 방어권 / 칭호 확률방어 확인 ──
    const defenseItems = queries.getDefenseInventory.all(target.id);
    const timeoutDuration = useItem.duration_minutes;
    const totalDefense    = defenseItems.reduce((sum, d) => sum + d.quantity * (d.duration_minutes || 1), 0);
    let defProb = 0;
    try { defProb = require('../title-badge').effval(db, target.id, 'defense_bonus') || 0; } catch (_) {}

    // ★ 칭호 확률방어: 방어권으로 못 막는 경우 defProb 확률로 완전 방어 (방어권 유무 무관, 있으면 가장 작은 1개 소모)
    if (totalDefense < timeoutDuration && defProb > 0 && Math.random() < defProb) {
      let consumeTxt = '방어권 없이';
      if (defenseItems.length > 0) {
        const minDef = [...defenseItems].sort((a, b) => (a.duration_minutes || 1) - (b.duration_minutes || 1))[0];
        db.transaction(() => {
          db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE discord_id = ? AND item_id = ?').run(target.id, minDef.item_id);
          db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ? AND quantity <= 0').run(target.id, minDef.item_id);
        })();
        consumeTxt = `${minDef.duration_minutes}분 방어권 1개로`;
      }
      const att = new AttachmentBuilder(IMG_DEFENSE, { name: '방어.jpg' });
      const embed = new EmbedBuilder()
        .setColor(0xffd700)
        .setDescription(`# 🍀🛡️ 기적의 방어!\n<@${target.id}>, **칭호 확률방어 (${Math.round(defProb * 100)}%)** 발동!\n${consumeTxt} **${timeoutDuration}분** 탐아를 완전 방어했습니다!`)
        .setImage('attachment://방어.jpg')
        .setFooter({ text: `🛡️ 칭호 방어권 효과 (${consumeTxt})` })
        .setTimestamp();
      await interaction.editReply({ content: '✅', components: [] });
      await logTimeout(interaction, { executor: interaction.user, target, type: '갈', result: 'defended', detail: `칭호 확률방어 ${Math.round(defProb * 100)}%` }).catch(() => {});
      return interaction.followUp({ embeds: [embed], files: [att] });
    }

    if (defenseItems.length > 0) {
      if (totalDefense >= timeoutDuration) {
        let remaining = timeoutDuration;
        let defMinutesConsumed = 0;
        const toConsume = [];
        const defSorted = [...defenseItems].sort((a, b) => b.duration_minutes - a.duration_minutes);

        for (const defItem of defSorted) {
          if (remaining <= 0) break;
          const perItem = defItem.duration_minutes || 1;
          const useQty  = Math.min(defItem.quantity, Math.ceil(remaining / perItem));
          toConsume.push({ item_id: defItem.item_id, qty: useQty });
          defMinutesConsumed += useQty * perItem;
          remaining -= useQty * perItem;
        }

        const excessMinutes = defMinutesConsumed - timeoutDuration;

        db.transaction(() => {
          for (const { item_id, qty } of toConsume) {
            db.prepare('UPDATE user_inventory SET quantity = quantity - ? WHERE discord_id = ? AND item_id = ?')
              .run(qty, target.id, item_id);
            db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ? AND quantity <= 0')
              .run(target.id, item_id);
          }
          if (excessMinutes > 0) {
            // 잉여 방어시간은 1분 "방어권"으로 거슬러줌 (이전 버그: timeout권으로 잘못 지급)
            // is_enabled 조건 제거: 1분 방어권 판매중지(is_enabled=0)여도 거스름은 지급해야 함(증발 버그 수정)
            const oneMin = db.prepare(
              "SELECT id FROM shop_items WHERE item_type = 'defense' AND duration_minutes = 1 LIMIT 1"
            ).get();
            if (oneMin) {
              const existing = queries.getInventoryItem.get(target.id, oneMin.id);
              if (existing) {
                db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?')
                  .run(excessMinutes, target.id, oneMin.id);
              } else {
                db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)')
                  .run(target.id, oneMin.id, excessMinutes);
              }
            }
          }
        })();

        const totalConsumed = toConsume.reduce((s, c) => s + c.qty, 0);
        const bonusText = excessMinutes > 0 ? ` | 🛡️ 1분 방어권 ${excessMinutes}개 거슬러받음` : '';
        const att   = new AttachmentBuilder(IMG_DEFENSE, { name: '방어.jpg' });
        const embed = new EmbedBuilder()
          .setColor(0x5865f2)
          .setDescription(`# 🛡️ 팅!\n<@${target.id}>, 성공적으로 방어합니다.`)
          .setImage('attachment://방어.jpg')
          .setFooter({ text: `타임아웃권 1개 소모 | 방어권 ${totalConsumed}개 소모${bonusText}` })
          .setTimestamp();
        await interaction.editReply({ content: '✅', components: [] });
        await logTimeout(interaction, { executor: interaction.user, target, type: '갈', result: 'defended', detail: `방어권 ${totalConsumed}개 소모${bonusText}` }).catch(() => {});
        return interaction.followUp({ embeds: [embed], files: [att] });

      } else {
        // 방어권 부족 + 칭호 확률방어 미발동 → 부분방어(방어권 전부 소모 + 남은 시간 타임아웃)
        const remainingMinutes = timeoutDuration - totalDefense;
        const totalConsumed    = defenseItems.reduce((s, d) => s + d.quantity, 0);

        db.transaction(() => {
          for (const defItem of defenseItems) {
            db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ?')
              .run(target.id, defItem.item_id);
          }
        })();

        try {
          await targetMember.timeout(remainingMinutes * 60 * 1000, `타임아웃권 사용 by ${interaction.user.username}`);
        } catch (e) {
          return interaction.editReply(`❌ 타임아웃 적용 실패: ${e.message}\n봇 역할 순서 또는 권한을 확인하세요.`);
        }

        const att   = new AttachmentBuilder(IMG_PARTIAL, { name: '이런!.gif' });
        const embed = new EmbedBuilder()
          .setColor(0xff9900)
          .setDescription(`# 😱 이런!\n<@${target.id}>, 방어권이 일부 부족합니다.\n**${remainingMinutes}분** 만큼 타임아웃이 적용됩니다.`)
          .setImage('attachment://이런!.gif')
          .setFooter({ text: `타임아웃권 1개 소모 | 방어권 ${totalConsumed}개 전부 소모` })
          .setTimestamp();
        await interaction.editReply({ content: '✅', components: [] });
        await logTimeout(interaction, { executor: interaction.user, target, type: '갈', result: 'partial', duration: `${remainingMinutes}분`, detail: `방어권 ${totalConsumed}개 전부 소모` }).catch(() => {});
        return interaction.followUp({ embeds: [embed], files: [att] });
      }
    }

    // ── 타임아웃 적용 (방어권 없음) ──
    try {
      await targetMember.timeout(useMs, `타임아웃권 사용 by ${interaction.user.username}`);
    } catch (e) {
      return interaction.editReply(`❌ 타임아웃 적용 실패: ${e.message}\n봇 역할 순서 또는 권한을 확인하세요.`);
    }

    const att   = new AttachmentBuilder(IMG_TIMEOUT, { name: '탐아.gif' });
    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setDescription(`# ⏱️ 갈!\n<@${target.id}>, **${useDur}** 타임아웃을 맞습니다.`)
      .setImage('attachment://탐아.gif')
      .setFooter({ text: `${useItem.name} 1개 소모` })
      .setTimestamp();
    await interaction.editReply({ content: '✅', components: [] });
    await logTimeout(interaction, { executor: interaction.user, target, type: '갈', result: 'timeout', duration: useDur }).catch(() => {});
    return interaction.followUp({ embeds: [embed], files: [att] });
  },
};
