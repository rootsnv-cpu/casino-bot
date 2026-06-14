'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('상점지급')
    .setDescription('유저에게 상점 아이템 직접 지급 (봇 소유자 전용)')
    .addUserOption(o => o
      .setName('유저')
      .setDescription('아이템을 받을 유저')
      .setRequired(true)
    )
    .addIntegerOption(o => o
      .setName('아이템')
      .setDescription('지급할 아이템 (이름 검색 가능)')
      .setRequired(true)
      .setMinValue(1)
      .setAutocomplete(true)
    )
    .addIntegerOption(o => o
      .setName('수량')
      .setDescription('지급할 수량 (기본: 1)')
      .setRequired(false)
      .setMinValue(1)
      .setMaxValue(99)
    ),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused();
    const items = queries.getAllShopItems.all();
    const filtered = items
      .filter(item =>
        String(item.id).startsWith(focused) ||
        item.name.toLowerCase().includes(focused.toLowerCase())
      )
      .slice(0, 25)
      .map(item => ({
        name: `#${item.id} ${item.name} — ${item.price.toLocaleString()}P`,
        value: item.id,
      }));
    await interaction.respond(filtered).catch(() => {});
  },

  async execute(interaction) {
    if (interaction.user.id !== OWNER_ID) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply(); } catch { return; }

    const target = interaction.options.getUser('유저');
    const itemId = interaction.options.getInteger('아이템');
    const qty    = interaction.options.getInteger('수량') ?? 1;

    const item = queries.getAllShopItems.all().find(i => i.id === itemId);
    if (!item) return interaction.editReply(`❌ **${itemId}번** 아이템이 없습니다.`);

    const user = queries.getUser.get(target.id);
    if (!user) return interaction.editReply(`❌ **${target.username}** 은(는) 미가입 유저입니다.`);

    const existing = queries.getInventoryItem.get(target.id, item.id);
    if (existing) {
      db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?')
        .run(qty, target.id, item.id);
    } else {
      db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)')
        .run(target.id, item.id, qty);
    }

    const TYPE_LABEL = { general: '일반', timeout: '⏱️ 타임아웃', defense: '🛡️ 방어' };
    const typeLabel  = TYPE_LABEL[item.item_type] || item.item_type;
    const durText    = item.item_type === 'timeout' ? ` (${item.duration_minutes}분)` : '';

    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle('🎁 아이템 지급 완료')
      .addFields(
        { name: '받은 유저', value: `<@${target.id}>`,                              inline: true },
        { name: '아이템',   value: `**${item.name}**${durText} — ${typeLabel}`,     inline: true },
        { name: '수량',     value: `**${qty}개**`,                                   inline: true },
      )
      .setFooter({ text: `지급자: ${interaction.user.tag} · 🔒 봇 소유자 전용` })
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};
