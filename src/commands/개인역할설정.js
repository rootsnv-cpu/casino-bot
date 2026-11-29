"use strict";

const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { db } = require("../database");

const HEX = /^#?[0-9a-fA-F]{6}$/;
// 유효 hex -> '#RRGGBB', 미입력 -> null, 형식오류 -> undefined
function norm(c) { if (!c) return null; c = c.trim(); if (!HEX.test(c)) return undefined; return c.startsWith("#") ? c : ("#" + c); }

// 개인역할권/그라데이션 역할권 당첨(personal_role_grants 미수령 토큰) 1개를 소모해
// 당첨자 전용 디스코드 역할을 신규 생성·부여. 영구(만료 없음).
// 봇에 '역할 관리' 권한 + 봇 최고 역할이 생성될 역할보다 위여야 동작.
module.exports = {
  data: new SlashCommandBuilder()
    .setName("개인역할설정")
    .setDescription("당첨된 개인역할권으로 나만의 역할을 생성합니다")
    .addStringOption(o => o.setName("이름").setDescription("역할 이름 (최대 100자)").setMaxLength(100).setRequired(true))
    .addStringOption(o => o.setName("색1").setDescription("기본 색 (예: #2FBF84)").setRequired(true))
    .addStringOption(o => o.setName("색2").setDescription("그라데이션 2번째 색 (그라데이션 역할권만)").setRequired(false))
    .addStringOption(o => o.setName("색3").setDescription("홀로그램 3번째 색 (그라데이션 역할권만)").setRequired(false)),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (!interaction.guild) return interaction.editReply("❌ 서버에서만 사용할 수 있어요.");
    const uid = interaction.user.id;

    db.exec(`CREATE TABLE IF NOT EXISTS personal_role_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT, discord_id TEXT NOT NULL, guild_id TEXT,
      variant TEXT NOT NULL DEFAULT 'solid', role_id TEXT,
      won_at INTEGER DEFAULT (unixepoch()), set_at INTEGER );`);

    // 미수령 토큰 (그라데이션 우선)
    const token = db.prepare("SELECT * FROM personal_role_grants WHERE discord_id = ? AND role_id IS NULL ORDER BY (variant='gradient') DESC, won_at ASC LIMIT 1").get(uid);
    if (!token) return interaction.editReply("❌ 사용할 수 있는 개인역할권이 없어요.\n🎰 **통합복권**에서 먼저 당첨돼야 해요!");

    const c1 = norm(interaction.options.getString("색1"));
    const c2 = norm(interaction.options.getString("색2"));
    const c3 = norm(interaction.options.getString("색3"));
    if (c1 === undefined || c2 === undefined || c3 === undefined) {
      return interaction.editReply("❌ 색은 6자리 HEX로 넣어주세요. 예: `#2FBF84`");
    }
    const name = interaction.options.getString("이름").trim().slice(0, 100);
    const isGradient = token.variant === "gradient";

    const colors = { primaryColor: c1 };
    if (isGradient) {
      if (!c2) return interaction.editReply("❌ 그라데이션 역할권은 **색2**까지 넣어야 그라데이션이 적용돼요.");
      colors.secondaryColor = c2;
      if (c3) colors.tertiaryColor = c3;
    }

    const me = interaction.guild.members.me;
    if (!me || !me.permissions.has("ManageRoles")) {
      return interaction.editReply("❌ 봇에 **역할 관리** 권한이 없어요. 관리자에게 권한 부여를 요청하세요.");
    }

    // 역할 생성 — 그라데이션 실패(부스트 부족 등) 시 단색 폴백
    let role, degraded = false;
    try {
      role = await interaction.guild.roles.create({ name, colors, reason: `개인역할권 사용 (${uid})`, permissions: [] });
    } catch (e) {
      if (isGradient) {
        try {
          role = await interaction.guild.roles.create({ name, colors: { primaryColor: c1 }, reason: `개인역할권 단색폴백 (${uid})`, permissions: [] });
          degraded = true;
        } catch (e2) {
          return interaction.editReply(`❌ 역할 생성 실패: ${e2.message || e2.code}`);
        }
      } else {
        return interaction.editReply(`❌ 역할 생성 실패: ${e.message || e.code}`);
      }
    }

    // 봇 역할 바로 아래로 위치 + 멤버 부여
    try {
      const pos = Math.max(1, me.roles.highest.position - 1);
      await role.setPosition(pos).catch(() => {});
      const member = await interaction.guild.members.fetch(uid).catch(() => null);
      if (member) await member.roles.add(role, "개인역할권 부여");
    } catch (e) {
      console.error("[PersonalRole] 부여/위치조정 실패:", e.code || e.message);
    }

    // 토큰 수령 처리(소모)
    db.prepare("UPDATE personal_role_grants SET role_id = ?, set_at = unixepoch() WHERE id = ?").run(role.id, token.id);

    const embed = new EmbedBuilder()
      .setColor(0x2fbf84)
      .setTitle(isGradient ? "🌈 그라데이션 역할 생성 완료" : "🎨 개인역할 생성 완료")
      .setDescription(`<@&${role.id}> 역할을 만들어 달아드렸어요! (영구)` + (degraded ? "\n\n⚠️ 서버 부스트 레벨이 부족해 **단색**으로 적용됐어요. (그라데이션은 부스트 2레벨↑ 필요)" : ""))
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  },
};
