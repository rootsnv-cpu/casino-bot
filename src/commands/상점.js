'use strict';

const {
  SlashCommandBuilder, EmbedBuilder,
  StringSelectMenuBuilder, ActionRowBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { db, queries } = require('../database');
const lottery = require('../lottery');

const TYPE_LABEL = { general: '일반', timeout: '⏱️ 타임아웃', defense: '🛡️ 방어', admin: '🔒 관리자', lottery: '🎟️ 복권', role_lottery: '🎭 역할복권', unified: '🎰 통합복권' };
const LOTTERY_TYPES = new Set(['lottery', 'role_lottery', 'unified']);

module.exports = {
  data: new SlashCommandBuilder()
    .setName('상점')
    .setDescription('상점 아이템 구매'),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (require('../freeze').isFrozen(interaction.user.id)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });

    const shopEnabled = queries.getSetting.get('shop_enabled');
    if (shopEnabled && shopEnabled.value === '0') {
      return interaction.editReply('🔒 상점이 현재 비활성화 상태입니다.');
    }

    const items = queries.getShopItems.all().filter(i => i.item_type !== 'admin');
    if (!items.length) {
      return interaction.editReply('📭 판매 중인 아이템이 없습니다.');
    }

    // 태그 보너스 안내
    const tagEnabled = queries.getSetting.get('tag_bonus_enabled');
    const tagMult    = queries.getSetting.get('tag_bonus_multiplier');
    const tagText    = (tagEnabled?.value === '1')
      ? `\n\n🏷️ 서버 태그 보유 시 포인트 **${tagMult?.value ?? '1.5'}배** 적립!`
      : '';

    const nowSec = Math.floor(Date.now() / 1000);
    // 역할복권: 유저가 이미 그 역할을 보유(만료 전)하면 grant 반환 (독점 방지 안내/차단용)
    const ownedGrant = (item) => {
      if (item.item_type !== 'role_lottery' || !item.role_id) return null;
      const g = queries.getRoleGrant.get(interaction.user.id, item.role_id);
      return (g && g.expires_at > nowSec) ? g : null;
    };

    const lines = items.map(item => {
      const typeLabel = TYPE_LABEL[item.item_type] || item.item_type;
      if (LOTTERY_TYPES.has(item.item_type)) {
        const rem = lottery.remainingToday(item);
        const remText = rem === Infinity ? '무제한' : `오늘 ${rem}장 남음`;
        let holdersText = '';
        if ((item.item_type === 'role_lottery' || item.item_type === 'unified') && item.role_id && (parseInt(item.role_max_holders) || 0) > 0) {
          holdersText = ` | 👥 ${lottery.countRoleHolders(item.role_id)}/${item.role_max_holders}명`;
        }
        const og = ownedGrant(item);
        const ownText = og ? ` | 🔒 이미 보유중 (만료 <t:${og.expires_at}:R>)` : '';
        return `**#${item.id}** ${item.name} — ${typeLabel} | **${item.price.toLocaleString()}P** | ${remText}${holdersText}${ownText}`;
      }
      const durText   = item.item_type === 'timeout' ? ` (${item.duration_minutes}분)` : '';
      const stockText = item.stock === -1 ? '무제한' : `${item.stock}개`;
      return `**#${item.id}** ${item.name}${durText} — ${typeLabel} | **${item.price.toLocaleString()}P** | 재고: ${stockText}`;
    });

    const embed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle('🛒 상점')
      .setDescription(lines.join('\n') + tagText)
      .setFooter({ text: '아래에서 구매할 아이템을 선택하세요' })
      .setTimestamp();

    const options = items.slice(0, 25).map(item => {
      if (LOTTERY_TYPES.has(item.item_type)) {
        const rem = lottery.remainingToday(item);
        const og = ownedGrant(item);
        return {
          label: item.name,
          value: String(item.id),
          description: og ? '🔒 이미 보유중 — 구매 불가' : `${item.price.toLocaleString()}P | ${rem === Infinity ? '무제한' : `오늘 ${rem}장`}`,
        };
      }
      const durText   = item.item_type === 'timeout' ? ` (${item.duration_minutes}분)` : '';
      const stockText = item.stock === -1 ? '무제한' : `${item.stock}개`;
      return {
        label: `${item.name}${durText}`,
        value: String(item.id),
        description: `${item.price.toLocaleString()}P | 재고: ${stockText}`,
      };
    });

    const select = new StringSelectMenuBuilder()
      .setCustomId('shop_item_select')
      .setPlaceholder('구매할 아이템을 선택하세요')
      .addOptions(options);

    const row   = new ActionRowBuilder().addComponents(select);
    const reply = await interaction.editReply({ embeds: [embed], components: [row] });

    // ── Select 대기 60초 ──
    const comp = await reply.awaitMessageComponent({
      filter: i => i.user.id === interaction.user.id && i.customId === 'shop_item_select',
      time: 60_000,
    }).catch(() => null);

    if (!comp) {
      return interaction.editReply({ embeds: [embed], components: [] });
    }

    const itemId       = parseInt(comp.values[0]);
    const selectedItem = items.find(i => i.id === itemId);

    // ── 역할복권 이미 보유 시 구매 전 차단 (독점 방지: 만료 전 재구매 금지) ──
    if (selectedItem.item_type === 'role_lottery' && selectedItem.role_id) {
      const g = queries.getRoleGrant.get(interaction.user.id, selectedItem.role_id);
      if (g && g.expires_at > Math.floor(Date.now() / 1000)) {
        await comp.reply({
          content: `🔒 이미 <@&${selectedItem.role_id}> 역할을 보유 중이에요!\n독점 방지를 위해 만료 <t:${g.expires_at}:R> 이후에 다시 구매할 수 있어요.`,
          flags: 64,
          allowedMentions: { parse: [] },
        });
        return interaction.editReply({ components: [] });
      }
    }

    // ── Modal: 수량 입력 ──
    const modal = new ModalBuilder()
      .setCustomId('shop_qty_modal')
      .setTitle(`${selectedItem.name} 구매`);

    const qtyInput = new TextInputBuilder()
      .setCustomId('quantity')
      .setLabel(`구매 개수 (단가: ${selectedItem.price.toLocaleString()}P)`)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue('1');

    modal.addComponents(new ActionRowBuilder().addComponents(qtyInput));
    await comp.showModal(modal);

    // ── Modal Submit 대기 60초 ──
    const submit = await comp.awaitModalSubmit({
      filter: i => i.user.id === interaction.user.id && i.customId === 'shop_qty_modal',
      time: 60_000,
    }).catch(() => null);

    if (!submit) {
      return interaction.editReply({ content: '⏰ 시간 초과로 취소됐습니다.', embeds: [], components: [] });
    }

    const qty = parseInt(submit.fields.getTextInputValue('quantity'));

    if (isNaN(qty) || qty < 1) {
      await submit.reply({ content: '❌ 올바른 숫자를 입력하세요.', flags: 64 });
      return interaction.editReply({ components: [] });
    }
    if (qty > 99) {
      await submit.reply({ content: '❌ 최대 99개까지 구매 가능합니다.', flags: 64 });
      return interaction.editReply({ components: [] });
    }

    // ── 복권(lottery) 구매: 확률 판정 후 당첨물품 지급 ──
    if (selectedItem.item_type === 'lottery') {
      const buyer = queries.getUser.get(interaction.user.id);
      if (!buyer) {
        await submit.reply({ content: '❌ 미가입 계정입니다.', flags: 64 });
        return interaction.editReply({ components: [] });
      }
      const res = lottery.draw(buyer, selectedItem, qty);
      if (!res.ok) {
        const msg = res.error === 'daily_limit'
          ? `❌ 오늘 판매 수량이 거의 소진됐어요. 남은 수량: **${res.remain}장**`
          : res.error === 'insufficient'
            ? `❌ 포인트 부족!\n필요: **${res.total.toLocaleString()}P** | 보유: **${buyer.balance.toLocaleString()}P**`
            : '❌ 구매 처리 중 오류가 발생했어요.';
        await submit.reply({ content: msg, flags: 64 });
        return interaction.editReply({ components: [] });
      }

      const won = res.timeoutWins + res.defenseWins;
      const wonLines = [];
      if (res.timeoutWins > 0) wonLines.push(`⏱️ **${res.tItemName}** ${res.timeoutWins}개`);
      if (res.defenseWins > 0) wonLines.push(`🛡️ **${res.dItemName}** ${res.defenseWins}개`);

      const selfEmbed = new EmbedBuilder()
        .setColor(won > 0 ? 0x57f287 : 0x6b7280)
        .setTitle(won > 0 ? '🎟️ 복권 당첨!' : '🎟️ 복권 결과')
        .setDescription(
          `**${selectedItem.name}** ${qty}장 구매!\n` +
          (won > 0 ? `\n${wonLines.join('\n')}\n` : '\n아쉽게도 전부 꽝이에요... 😢\n') +
          `\n🎫 꽝 ${res.blanks}장 · 💸 사용 ${res.spent.toLocaleString()}P · 잔액 ${res.balance.toLocaleString()}P`
        )
        .setTimestamp();
      await submit.reply({ embeds: [selfEmbed], flags: 64 });
      interaction.editReply({ content: '✅ 처리 완료!', embeds: [], components: [] }).catch(() => {});

      // 당첨 시 전체 채팅 공개
      if (won > 0) {
        const announceEmbed = new EmbedBuilder()
          .setColor(0xa855f7)
          .setTitle('🎟️ 복권 당첨자 등장!')
          .setDescription(`<@${interaction.user.id}> 님이 **${selectedItem.name}** ${qty}장에서 당첨됐어요! 🎉\n\n${wonLines.join('\n')}`)
          .setTimestamp();
        const chRow = queries.getSetting.get('lotto_announce_channel');
        let targetCh = null;
        if (chRow && chRow.value) targetCh = await interaction.client.channels.fetch(chRow.value).catch(() => null);
        if (!targetCh) targetCh = interaction.channel;
        targetCh?.send({ embeds: [announceEmbed], allowedMentions: { users: [interaction.user.id] } }).catch(() => {});
      }
      return;
    }

    // ── 역할 뽑기 복권: 당첨 시 역할 부여(7일, 최대 2주 누적) ──
    if (selectedItem.item_type === 'role_lottery') {
      const buyer = queries.getUser.get(interaction.user.id);
      if (!buyer) {
        await submit.reply({ content: '❌ 미가입 계정입니다.', flags: 64 });
        return interaction.editReply({ components: [] });
      }
      const isAdmin = interaction.member?.permissions?.has('Administrator') || false;
      const res = lottery.drawRole(buyer, selectedItem, qty, interaction.guildId, { isAdmin });
      if (!res.ok) {
        // 정원 마감: 전체채팅 공개 안내
        if (res.error === 'role_full') {
          const fullEmbed = new EmbedBuilder()
            .setColor(0xef4444)
            .setTitle('🎭 역할 슬롯 마감!')
            .setDescription(
              `<@${interaction.user.id}>님이 **${selectedItem.name}** 구매를 시도했지만,\n` +
              `<@&${selectedItem.role_id}> 역할 정원이 꽉 차서 구매할 수 없어요! 😢\n\n` +
              `👥 현재 보유자: **${res.holders}/${res.max}명**\n` +
              `⏳ 기존 보유자의 역할이 만료되면 다시 구매할 수 있어요!`
            )
            .setTimestamp();
          await submit.reply({ embeds: [fullEmbed], allowedMentions: { users: [interaction.user.id] } });
          return interaction.editReply({ components: [] });
        }
        const msg = res.error === 'daily_limit'
          ? `❌ 오늘 판매 수량이 거의 소진됐어요. 남은 수량: **${res.remain}장**`
          : res.error === 'already_holder'
            ? `❌ 이미 <@&${selectedItem.role_id}> 역할을 보유 중이에요!\n독점 방지를 위해 만료 <t:${res.expiresAt}:R> 이후에 다시 구매할 수 있어요.`
            : res.error === 'insufficient'
              ? `❌ 포인트 부족!\n필요: **${res.total.toLocaleString()}P** | 보유: **${buyer.balance.toLocaleString()}P**`
              : res.error === 'no_role'
                ? '❌ 이 복권에 역할이 설정되지 않았어요. 관리자에게 문의하세요.'
                : '❌ 구매 처리 중 오류가 발생했어요.';
        await submit.reply({ content: msg, flags: 64 });
        return interaction.editReply({ components: [] });
      }

      // 당첨 시 실제 역할 부여 (재시도 3회 — 사람 몰릴 때 일시적 실패 대비.
      // 그래도 실패하면 3분 주기 리컨실러(index.js)가 자동 재부여하므로 수동지급 불필요)
      if (res.won) {
        let granted = false;
        for (let attempt = 1; attempt <= 3 && !granted; attempt++) {
          try {
            const member = await interaction.guild.members.fetch(interaction.user.id);
            await member.roles.add(res.roleId, '역할복권 당첨');
            granted = true;
          } catch (e) {
            console.error(`[RoleLottery] 역할 부여 실패(시도 ${attempt}/3):`, e.code || e.message);
            if (attempt < 3) await new Promise(r => setTimeout(r, 800 * attempt));
          }
        }
        if (!granted) console.error('[RoleLottery] 역할 부여 최종 실패 → 리컨실러가 자동 재부여 예정:', interaction.user.id, res.roleId);
      }

      const selfEmbed = new EmbedBuilder()
        .setColor(res.won ? 0x57f287 : 0x6b7280)
        .setTitle(res.won ? '🎉 역할 당첨!' : '🎭 역할복권 결과')
        .setDescription(
          `**${selectedItem.name}** ${qty}장 구매!\n` +
          (res.won
            ? `\n🎭 <@&${res.roleId}> 역할 획득! (만료 <t:${res.expiresAt}:R>)\n`
            : '\n아쉽게도 전부 꽝이에요... 😢\n') +
          `\n🎫 꽝 ${res.blanks}장 · 💸 ${res.spent.toLocaleString()}P · 잔액 ${res.balance.toLocaleString()}P`
        )
        .setTimestamp();
      await submit.reply({ embeds: [selfEmbed], flags: 64 });
      interaction.editReply({ content: '✅ 처리 완료!', embeds: [], components: [] }).catch(() => {});

      if (res.won) {
        const announceEmbed = new EmbedBuilder()
          .setColor(0xa855f7)
          .setTitle('🎭 역할 당첨자 등장!')
          .setDescription(`<@${interaction.user.id}> 님이 **${selectedItem.name}**에서 <@&${res.roleId}> 역할을 획득했어요! 🎉\n만료 <t:${res.expiresAt}:R>`)
          .setTimestamp();
        const chRow = queries.getSetting.get('lotto_announce_channel');
        let targetCh = null;
        if (chRow && chRow.value) targetCh = await interaction.client.channels.fetch(chRow.value).catch(() => null);
        if (!targetCh) targetCh = interaction.channel;
        targetCh?.send({ embeds: [announceEmbed], allowedMentions: { users: [interaction.user.id] } }).catch(() => {});
      }
      return;
    }

    // ── 통합 복권: 한 장에서 탐아권/방어권/역할/꽝 판정 ──
    if (selectedItem.item_type === 'unified') {
      const buyer = queries.getUser.get(interaction.user.id);
      if (!buyer) {
        await submit.reply({ content: '❌ 미가입 계정입니다.', flags: 64 });
        return interaction.editReply({ components: [] });
      }
      const isAdmin = interaction.member?.permissions?.has('Administrator') || false;
      const res = lottery.drawUnified(buyer, selectedItem, qty, interaction.guildId, { isAdmin });
      if (!res.ok) {
        const msg = res.error === 'daily_limit'
          ? `❌ 오늘 판매 수량이 거의 소진됐어요. 남은 수량: **${res.remain}장**`
          : res.error === 'insufficient'
            ? `❌ 포인트 부족!\n필요: **${res.total.toLocaleString()}P** | 보유: **${buyer.balance.toLocaleString()}P**`
            : '❌ 구매 처리 중 오류가 발생했어요.';
        await submit.reply({ content: msg, flags: 64 });
        return interaction.editReply({ components: [] });
      }

      // 역할 당첨 시 실제 역할 부여 (여러 역할 가능, 재시도 3회 — 실패해도 3분 리컨실러가 자동 재부여)
      if (res.roleWins.length) {
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        for (const rw of res.roleWins) {
          let granted = false;
          for (let attempt = 1; member && attempt <= 3 && !granted; attempt++) {
            try { await member.roles.add(rw.role, '통합복권 역할 당첨'); granted = true; }
            catch (e) {
              console.error(`[UnifiedLottery] 역할 부여 실패(시도 ${attempt}/3):`, e.code || e.message);
              if (attempt < 3) await new Promise(r => setTimeout(r, 800 * attempt));
            }
          }
          if (!granted) console.error('[UnifiedLottery] 역할 부여 최종 실패 → 리컨실러가 자동 재부여 예정:', interaction.user.id, rw.role);
        }
      }

      const wonLines = [];
      for (const t of res.timeoutWins) wonLines.push(`⏱️ **${t.name}** ${t.count}개`);
      for (const d of res.defenseWins) wonLines.push(`🛡️ **${d.name}** ${d.count}개`);
      for (const rw of res.roleWins)   wonLines.push(`🎭 <@&${rw.role}> 역할 (만료 <t:${rw.expiresAt}:R>)`);
      if (res.refundTotal > 0)         wonLines.push(`💰 환급 **${res.refundTotal.toLocaleString()}P**`);
      if (res.customTitleWin)          wonLines.push('🏷️ **커스텀 칭호권 당첨!** `/칭호설정` 으로 나만의 칭호를 만들어보세요!');
      const won = wonLines.length > 0;

      const selfEmbed = new EmbedBuilder()
        .setColor(won ? 0x57f287 : 0x6b7280)
        .setTitle(won ? '🎰 통합복권 당첨!' : '🎰 통합복권 결과')
        .setDescription(
          `**${selectedItem.name}** ${qty}장 구매!\n` +
          (won ? `\n${wonLines.join('\n')}\n` : '\n아쉽게도 전부 꽝이에요... 😢\n') +
          ((res.fullRoles && res.fullRoles.length) ? `\n${res.fullRoles.map(f => `⚠️ <@&${f.role}> 은 현재 정원 (${f.holders}/${f.max})이 다 차서 이번엔 나오지 않아요`).join('\n')}\n` : '') +
          `\n🎫 꽝 ${res.blanks}장 · 💸 ${res.spent.toLocaleString()}P · 잔액 ${res.balance.toLocaleString()}P`
        )
        .setTimestamp();
      await submit.reply({ embeds: [selfEmbed], flags: 64, allowedMentions: { parse: [] } });
      interaction.editReply({ content: '✅ 처리 완료!', embeds: [], components: [] }).catch(() => {});

      if (won) {
        const announceEmbed = new EmbedBuilder()
          .setColor(0xa855f7)
          .setTitle('🎰 통합복권 당첨자 등장!')
          .setDescription(`<@${interaction.user.id}> 님이 **${selectedItem.name}** ${qty}장에서 당첨됐어요! 🎉\n\n${wonLines.join('\n')}`)
          .setTimestamp();
        const chRow = queries.getSetting.get('lotto_announce_channel');
        let targetCh = null;
        if (chRow && chRow.value) targetCh = await interaction.client.channels.fetch(chRow.value).catch(() => null);
        if (!targetCh) targetCh = interaction.channel;
        targetCh?.send({ embeds: [announceEmbed], allowedMentions: { users: [interaction.user.id] } }).catch(() => {});
      }
      return;
    }

    if (selectedItem.stock === 0) {
      await submit.reply({ content: '❌ 재고가 소진된 아이템입니다.', flags: 64 });
      return interaction.editReply({ components: [] });
    }
    if (selectedItem.stock !== -1 && selectedItem.stock < qty) {
      await submit.reply({ content: `❌ 재고 부족. 남은 재고: **${selectedItem.stock}개**`, flags: 64 });
      return interaction.editReply({ components: [] });
    }

    const totalPrice = selectedItem.price * qty;
    const discordId  = interaction.user.id;
    const user       = queries.getUser.get(discordId);

    if (!user) {
      await submit.reply({ content: '❌ 미가입 계정입니다. `/가입` 먼저 해주세요.', flags: 64 });
      return interaction.editReply({ components: [] });
    }
    if (user.balance < totalPrice) {
      await submit.reply({
        content: `❌ 포인트 부족!\n보유: **${user.balance.toLocaleString()}P** | 필요: **${totalPrice.toLocaleString()}P**${qty > 1 ? ` (${selectedItem.price.toLocaleString()}P × ${qty})` : ''}`,
        flags: 64,
      });
      return interaction.editReply({ components: [] });
    }

    // ── DB 처리 ──
    db.transaction(() => {
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(totalPrice, discordId);
      const updated = queries.getUser.get(discordId);
      queries.logTransaction.run(user.id, 'shop_purchase', -totalPrice, updated.balance, `상점 구매: ${selectedItem.name} x${qty}`, String(selectedItem.id));

      if (selectedItem.stock > 0) {
        db.prepare('UPDATE shop_items SET stock = stock - ? WHERE id = ? AND stock >= ?').run(qty, selectedItem.id, qty);
      }

      const existing = queries.getInventoryItem.get(discordId, selectedItem.id);
      if (existing) {
        db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?').run(qty, discordId, selectedItem.id);
      } else {
        db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)').run(discordId, selectedItem.id, qty);
      }
    })();

    const newBal   = queries.getUser.get(discordId).balance;
    const typeText = selectedItem.item_type === 'timeout'
      ? `\n⏱️ 지속 시간: **${selectedItem.duration_minutes}분**`
      : '';

    const successEmbed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle('✅ 구매 완료!')
      .setDescription(`**${selectedItem.name}** ${qty > 1 ? `**${qty}개**` : ''} 구매했습니다!${typeText}`)
      .addFields(
        { name: '지불', value: `${totalPrice.toLocaleString()}P${qty > 1 ? ` (${selectedItem.price.toLocaleString()}P × ${qty})` : ''}`, inline: true },
        { name: '잔액', value: `${newBal.toLocaleString()}P`, inline: true },
      )
      .setTimestamp();

    await submit.reply({ embeds: [successEmbed], flags: 64 });
    return interaction.editReply({ content: '✅ 구매 완료!', embeds: [], components: [] });
  },
};
