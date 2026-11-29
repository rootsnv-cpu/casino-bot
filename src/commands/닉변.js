"use strict";

const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { db, queries } = require("../database");

// 닉변권(인벤 아이템, item_type='nickname')을 1개 소모해 본인 서버 닉네임 변경.
// 통합복권 'item' 밴드로 지급됨. 봇에 '별명 관리' 권한 + 봇 역할이 대상보다 위여야 동작.
module.exports = {
  data: new SlashCommandBuilder()
    .setName("닉변")
    .setDescription("닉네임 변경권을 사용해 내 서버 닉네임을 바꿉니다")
    .addStringOption(o => o
      .setName("새닉네임")
      .setDescription("바꿀 닉네임 (최대 32자, 비우면 원래 유저명으로 초기화)")
      .setMaxLength(32)
      .setRequired(false)),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guildId) return interaction.editReply("❌ 서버에서만 사용할 수 있어요.");

    const uid  = interaction.user.id;
    const item = db.prepare("SELECT id, name FROM shop_items WHERE item_type = 'nickname' ORDER BY id LIMIT 1").get();
    if (!item) return interaction.editReply("❌ 이 서버에는 닉네임 변경권이 설정돼 있지 않아요.");

    const inv = queries.getInventoryItem.get(uid, item.id);
    if (!inv || inv.quantity < 1) {
      return interaction.editReply(`❌ **${item.name}** 이(가) 없어요.\n🎰 **통합복권**에서 먼저 획득해야 사용할 수 있어요!`);
    }

    const member = await interaction.guild.members.fetch(uid).catch(() => null);
    if (!member) return interaction.editReply("❌ 멤버 정보를 불러오지 못했어요.");

    const newNick = (interaction.options.getString("새닉네임") || "").trim() || null; // null = 초기화

    // 닉 변경 먼저 시도 → 성공해야 소모 (fail-closed)
    try {
      await member.setNickname(newNick, `닉네임 변경권 사용 (${uid})`);
    } catch (e) {
      const reason = (e.code === 50013)
        ? "봇 권한이 부족하거나, 당신의 최고 역할이 봇보다 높아요. (봇에 **별명 관리** 권한 + 봇 역할을 더 위로)"
        : (e.message || "알 수 없는 오류");
      return interaction.editReply(`❌ 닉네임 변경 실패: ${reason}\n(변경권은 소모되지 않았어요)`);
    }

    // 성공 → 1개 소모
    db.prepare("UPDATE user_inventory SET quantity = quantity - 1 WHERE discord_id = ? AND item_id = ?").run(uid, item.id);
    db.prepare("DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ? AND quantity <= 0").run(uid, item.id);

    const left = (queries.getInventoryItem.get(uid, item.id) || {}).quantity || 0;
    const embed = new EmbedBuilder()
      .setColor(0x2fbf84)
      .setTitle("✏️ 닉네임 변경 완료")
      .setDescription(`새 닉네임: **${newNick || member.user.username}**\n남은 **${item.name}**: ${left}개`)
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  },
};
