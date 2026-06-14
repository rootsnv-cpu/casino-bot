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
    .setName('전체지급')
    .setDescription('서버 전체 유저에게 아이템 지급 (봇 소유자 전용)'),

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

    const selectId = `massgive_item_${interaction.id}`;
    const modalId  = `massgive_qty_${interaction.id}`;

    const select = new StringSelectMenuBuilder()
      .setCustomId(selectId)
      .setPlaceholder('지급할 아이템을 선택하세요')
      .addOptions(options);

    const reply = await interaction.editReply({
      content: '🎁 **전체 지급** — 지급할 아이템을 선택하세요.',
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
      .setTitle(`전체 지급: ${item.name}`);

    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('quantity')
        .setLabel('지급할 수량 (1~9999)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue('1')
    ));

    await comp.showModal(modal);

    const submit = await comp.awaitModalSubmit({
      filter: i => i.user.id === interaction.user.id && i.customId === modalId,
      time: 60_000,
    }).catch(() => null);

    if (!submit) return interaction.editReply({ content: '⏰ 시간 초과로 취소됐습니다.', components: [] });

    const qty = parseInt(submit.fields.getTextInputValue('quantity'));
    if (isNaN(qty) || qty < 1 || qty > 9999) {
      await submit.reply({ content: '❌ 수량은 1~9999 사이로 입력해주세요.', flags: 64 });
      return interaction.editReply({ components: [] });
    }

    await submit.reply({ content: `⏳ **${item.name}** × ${qty}개 전체 지급 처리 중...` });
    await interaction.editReply({ content: '처리 중...', components: [] });

    // ── DB에서 가입 유저 목록 직접 조회 & 지급 ──
    const allUsers = db.prepare('SELECT discord_id FROM users').all();

    let success = 0;

    db.transaction(() => {
      for (const { discord_id } of allUsers) {
        const existing = queries.getInventoryItem.get(discord_id, item.id);
        if (existing) {
          db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?')
            .run(qty, discord_id, item.id);
        } else {
          db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)')
            .run(discord_id, item.id, qty);
        }
        success++;
      }
    })();

    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle('🎁 전체 지급 완료')
      .addFields(
        { name: '아이템',    value: `**${item.name}** × ${qty}개`, inline: true },
        { name: '지급 성공', value: `**${success}명**`,             inline: true },
      )
      .setFooter({ text: `지급자: ${interaction.user.tag} · 🔒 봇 소유자 전용` })
      .setTimestamp();

    return interaction.editReply({ content: '', embeds: [embed], components: [] });
  },
};
