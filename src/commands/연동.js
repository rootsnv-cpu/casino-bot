'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getGuildBundle, LEGACY_GUILD } = require('../database');
const { ensureSchema } = require('../bridge');

// 마인팜 연동은 항상 메인 카지노 길드(casino.db)의 지갑과 묶는다.
function mdb() { return getGuildBundle(LEGACY_GUILD).db; }
const now = () => Math.floor(Date.now() / 1000);

module.exports = {
  data: new SlashCommandBuilder()
    .setName('연동')
    .setDescription('마인크래프트(마인팜) 계정과 디스코드 포인트 지갑을 연동합니다')
    .addStringOption(o => o
      .setName('코드')
      .setDescription('마크에서 /연동 으로 받은 6자리 코드 (미입력 시 연동 상태 확인)')
      .setRequired(false)
    ),

  async execute(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    try { ensureSchema(); } catch { /* 테이블 이미 존재 */ }

    const db   = mdb();
    const did  = interaction.user.id;
    const code = (interaction.options.getString('코드') || '').trim();

    // ── 코드 미입력: 현재 연동 상태 표시 ──
    if (!code) {
      const link = db.prepare('SELECT * FROM mc_links WHERE discord_id = ?').get(did);
      const embed = new EmbedBuilder().setColor(0x22c55e).setTitle('🔗 마인팜 연동 상태');
      if (link) {
        embed.setDescription(`✅ 연동됨\n• 마크 닉네임: **${link.mc_name || '?'}**\n• UUID: \`${link.mc_uuid}\``);
      } else {
        embed.setColor(0xef4444).setDescription(
          '❌ 아직 연동되지 않았어요.\n\n' +
          '**연동 방법**\n' +
          '1️⃣ 마인팜 서버 접속 후 `/연동` 입력\n' +
          '2️⃣ 화면에 뜬 6자리 코드 확인\n' +
          '3️⃣ 여기서 `/연동 코드:123456` 입력'
        );
      }
      return interaction.editReply({ embeds: [embed] });
    }

    // ── 코드 입력: 연동 처리 ──
    if (!/^\d{6}$/.test(code)) return interaction.editReply('❌ 코드는 6자리 숫자예요.');

    const row = db.prepare('SELECT * FROM mc_link_codes WHERE code = ?').get(code);
    if (!row)                return interaction.editReply('❌ 존재하지 않는 코드예요. 마크에서 다시 `/연동` 해주세요.');
    if (row.expires_at < now()) {
      db.prepare('DELETE FROM mc_link_codes WHERE code = ?').run(code);
      return interaction.editReply('❌ 만료된 코드예요(10분 경과). 마크에서 다시 `/연동` 해주세요.');
    }

    // 이미 다른 디스코드에 연동된 마크 계정인지
    const uuidLink = db.prepare('SELECT * FROM mc_links WHERE mc_uuid = ?').get(row.mc_uuid);
    if (uuidLink && uuidLink.discord_id !== did) {
      return interaction.editReply('❌ 이 마크 계정은 이미 다른 디스코드 계정에 연동돼 있어요.');
    }

    // 연동 저장(재연동 허용: 기존 discord 매핑 갱신)
    db.prepare('DELETE FROM mc_links WHERE discord_id = ? OR mc_uuid = ?').run(did, row.mc_uuid);
    db.prepare('INSERT INTO mc_links (discord_id, mc_uuid, mc_name, linked_at) VALUES (?, ?, ?, ?)')
      .run(did, row.mc_uuid, row.mc_name || null, now());
    db.prepare('DELETE FROM mc_link_codes WHERE code = ?').run(code);

    // 현재 잔액 표시
    const { queries } = getGuildBundle(LEGACY_GUILD);
    const u = queries.getUser.get(did);
    const bal = u ? u.balance.toLocaleString() : '0';

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🎉 마인팜 연동 완료!')
      .setDescription(
        `**${row.mc_name || '마크 계정'}** ↔ <@${did}> 연동 성공!\n\n` +
        `이제 마인팜 서버에서 \`/상점\` 으로 포인트를 쓸 수 있어요.\n` +
        `💰 현재 잔액: **${bal} P**`
      )
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  },
};
