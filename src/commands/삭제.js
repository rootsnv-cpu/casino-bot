'use strict';

const {
  SlashCommandBuilder, EmbedBuilder,
  StringSelectMenuBuilder, ActionRowBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { db, queries } = require('../database');

const OWNER_ID = '1476855845454217399';
const TYPE_LABEL = { general: '일반', timeout: '⏱️ 타임아웃', defense: '🛡️ 방어' };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('삭제')
    .setDescription('유저 인벤토리 아이템 삭제 (소유자 전용)')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('아이템을 삭제할 유저')
      .setRequired(true)
    ),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 봇 소유자 전용입니다.', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const target = interaction.options.getUser('유저');
    const items  = queries.getInventory.all(target.id);

    if (!items.length) {
      return interaction.editReply(`📦 **${target.username}** 의 인벤토리가 비어있습니다.`);
    }

    // Select Menu 옵션 (최대 25개)
    const options = items.slice(0, 25).map(item => ({
      label: `${item.name} (${item.quantity}개)`,
      value: String(item.item_id),
      description: `${TYPE_LABEL[item.item_type] || item.item_type} | 보유: ${item.quantity}개`,
    }));

    const select = new StringSelectMenuBuilder()
      .setCustomId('del_item_select')
      .setPlaceholder('삭제할 아이템을 선택하세요')
      .addOptions(options);

    const row = new ActionRowBuilder().addComponents(select);

    const lines = items.map(i =>
      `• **${i.name}** — ${TYPE_LABEL[i.item_type] || i.item_type} | **${i.quantity}개**`
    );

    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle(`🗑️ ${target.username} 인벤토리 관리`)
      .setDescription(lines.join('\n'))
      .setThumbnail(target.displayAvatarURL())
      .setFooter({ text: '아래에서 삭제할 아이템을 선택하세요' })
      .setTimestamp();

    const reply = await interaction.editReply({ embeds: [embed], components: [row] });

    // ── Select Menu 대기 (60초) ──
    const comp = await reply.awaitMessageComponent({
      filter: i => i.user.id === interaction.user.id && i.customId === 'del_item_select',
      time: 60_000,
    }).catch(() => null);

    if (!comp) {
      return interaction.editReply({ content: '⏰ 시간 초과로 취소됐습니다.', embeds: [], components: [] });
    }

    const itemId       = parseInt(comp.values[0]);
    const selectedItem = items.find(i => i.item_id === itemId);

    // ── Modal 표시 ──
    const modal = new ModalBuilder()
      .setCustomId('del_qty_modal')
      .setTitle(`${selectedItem.name} 삭제`);

    const qtyInput = new TextInputBuilder()
      .setCustomId('quantity')
      .setLabel(`삭제할 개수 (보유: ${selectedItem.quantity}개)`)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue('1');

    modal.addComponents(new ActionRowBuilder().addComponents(qtyInput));
    await comp.showModal(modal);

    // ── Modal Submit 대기 (60초) ──
    const submit = await comp.awaitModalSubmit({
      filter: i => i.user.id === interaction.user.id && i.customId === 'del_qty_modal',
      time: 60_000,
    }).catch(() => null);

    if (!submit) {
      return interaction.editReply({ content: '⏰ 시간 초과로 취소됐습니다.', embeds: [], components: [] });
    }

    const inputQty = parseInt(submit.fields.getTextInputValue('quantity'));

    if (isNaN(inputQty) || inputQty < 1) {
      await submit.reply({ content: '❌ 올바른 숫자를 입력하세요.', flags: 64 });
      return interaction.editReply({ components: [] });
    }
    if (inputQty > selectedItem.quantity) {
      await submit.reply({
        content: `❌ 보유 수량(${selectedItem.quantity}개)을 초과합니다.`,
        flags: 64,
      });
      return interaction.editReply({ components: [] });
    }

    // ── DB 처리 ──
    db.transaction(() => {
      if (inputQty >= selectedItem.quantity) {
        db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ?')
          .run(target.id, itemId);
      } else {
        db.prepare('UPDATE user_inventory SET quantity = quantity - ? WHERE discord_id = ? AND item_id = ?')
          .run(inputQty, target.id, itemId);
      }
    })();

    await submit.reply({
      content: `✅ **${target.username}** 의 **${selectedItem.name}** ${inputQty}개 삭제 완료.`,
      flags: 64,
    });
    return interaction.editReply({ embeds: [], components: [], content: '✅ 처리 완료.' });
  },
};
