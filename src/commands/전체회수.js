'use strict';

const {
  SlashCommandBuilder, EmbedBuilder,
  StringSelectMenuBuilder, ActionRowBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { db, queries } = require('../database');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('전체회수')
    .setDescription('서버 전체 유저에게서 아이템 회수 (봇 소유자 전용)'),

  async execute(interaction) {
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply(); } catch { return; }

    const items = queries.getAllShopItems.all();
    if (!items.length) return interaction.editReply('📭 등록된 아이템이 없습니다.');

    // ── 아이템 선택 ──
    const TYPE_LABEL = { general: '일반', timeout: '⏱️ 타임아웃', defense: '🛡️ 방어', admin: '🔒 관리자' };
    const options = items.slice(0, 25).map(item => ({
      label: `#${item.id} ${item.name}`,
      value: String(item.id),
      description: `${item.price.toLocaleString()}P | ${TYPE_LABEL[item.item_type] || item.item_type}`,
    }));

    const selectId = `massrevoke_item_${interaction.id}`;
    const modalId  = `massrevoke_qty_${interaction.id}`;

    const select = new StringSelectMenuBuilder()
      .setCustomId(selectId)
      .setPlaceholder('회수할 아이템을 선택하세요')
      .addOptions(options);

    const reply = await interaction.editReply({
      content: '🗑️ **전체 회수** — 회수할 아이템을 선택하세요.',
      components: [new ActionRowBuilder().addComponents(select)],
    });

    const comp = await reply.awaitMessageComponent({
      filter: i => i.user.id === interaction.user.id && i.customId === selectId,
      time: 60_000,
    }).catch(() => null);

    if (!comp) return interaction.editReply({ content: '⏰ 시간 초과로 취소됐습니다.', components: [] });

    const itemId = parseInt(comp.values[0]);
    const item   = items.find(i => i.id === itemId);

    // ── 수량 모달 ──
    const modal = new ModalBuilder()
      .setCustomId(modalId)
      .setTitle(`전체 회수: ${item.name}`);

    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('quantity')
        .setLabel('회수할 수량 (전량 회수는 "전량" 입력)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue('전량')
    ));

    await comp.showModal(modal);

    const submit = await comp.awaitModalSubmit({
      filter: i => i.user.id === interaction.user.id && i.customId === modalId,
      time: 60_000,
    }).catch(() => null);

    if (!submit) return interaction.editReply({ content: '⏰ 시간 초과로 취소됐습니다.', components: [] });

    const rawQty = submit.fields.getTextInputValue('quantity').trim();
    const isAll  = rawQty === '전량';
    const qty    = isAll ? null : parseInt(rawQty);

    if (!isAll && (isNaN(qty) || qty < 1)) {
      await submit.reply({ content: '❌ 숫자 또는 "전량"을 입력해주세요.', flags: 64 });
      return interaction.editReply({ components: [] });
    }

    await submit.reply({
      content: `⏳ **${item.name}** ${isAll ? '전량' : `${qty}개`} 전체 회수 처리 중...`,
      flags: 64,
    });
    await interaction.editReply({ content: '처리 중...', components: [] });

    // ── 전체 회수 처리 ──
    let success = 0;

    db.transaction(() => {
      if (isAll) {
        const result = db.prepare('DELETE FROM user_inventory WHERE item_id = ?').run(item.id);
        success = result.changes;
      } else {
        const holders = db.prepare(
          'SELECT discord_id, quantity FROM user_inventory WHERE item_id = ? AND quantity > 0'
        ).all(item.id);

        for (const row of holders) {
          if (row.quantity <= qty) {
            db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ?')
              .run(row.discord_id, item.id);
          } else {
            db.prepare('UPDATE user_inventory SET quantity = quantity - ? WHERE discord_id = ? AND item_id = ?')
              .run(qty, row.discord_id, item.id);
          }
          success++;
        }
      }
    })();

    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle('🗑️ 전체 회수 완료')
      .addFields(
        { name: '아이템',    value: `**${item.name}** ${isAll ? '전량' : `× ${qty}개`}`, inline: true },
        { name: '회수 대상', value: `**${success}명**`,                                    inline: true },
      )
      .setFooter({ text: `회수자: ${interaction.user.tag} · 🔒 봇 소유자 전용` })
      .setTimestamp();

    return interaction.editReply({ content: '', embeds: [embed], components: [] });
  },
};
