'use strict';

const {
  SlashCommandBuilder, EmbedBuilder,
  StringSelectMenuBuilder, ActionRowBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { db, queries } = require('../database');

const TYPE_LABEL = { general: '일반', timeout: '⏱️ 타임아웃', defense: '🛡️ 방어', admin: '🔒 관리자' };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('상점')
    .setDescription('상점 아이템 구매'),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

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

    const lines = items.map(item => {
      const typeLabel = TYPE_LABEL[item.item_type] || item.item_type;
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
