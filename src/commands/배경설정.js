'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const fs = require('fs');
const { db } = require('../database');
const OG = require('../owner-bg');

// 배경권 없이도 항상 허용되는 관리 계정(오너/공동오너)
const OWNER_IDS = ['1476855845454217399', '1513191828629884981'];
const MAX_BYTES = 8 * 1024 * 1024; // 8MB
const EXT_BY_TYPE = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp' };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('배경설정')
    .setDescription('내 캔버스 배경 이미지를 신청합니다 (배경권 보유자, 오너 승인 후 적용)')
    .addAttachmentOption((o) =>
      o.setName('이미지').setDescription('배경 이미지 (png/jpg/webp, 8MB 이하)').setRequired(true)),

  async execute(interaction) {
    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(interaction.user.id)) return interaction.reply({ content: '🔒 **통묶** 상태입니다. (아이템 사용 불가)', flags: 64 }).catch(() => {});
    const isOwner = OWNER_IDS.includes(discordId);
    const row = db.prepare('SELECT status FROM user_bg WHERE discord_id = ?').get(discordId);
    if (!isOwner && !row) {
      return interaction.reply({ content: '❌ 커스텀 배경권이 없어요. 관리자에게 문의하세요.', flags: 64 }).catch(() => {});
    }

    const att = interaction.options.getAttachment('이미지');
    const ctype = (att.contentType || '').split(';')[0].trim().toLowerCase();
    const ext = EXT_BY_TYPE[ctype];
    if (!ext) return interaction.reply({ content: '❌ png / jpg / webp 이미지만 가능해요.', flags: 64 }).catch(() => {});
    if (att.size > MAX_BYTES) return interaction.reply({ content: '❌ 이미지가 너무 커요 (최대 8MB).', flags: 64 }).catch(() => {});

    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    try {
      const res = await fetch(att.url);
      if (!res.ok) throw new Error('download ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!fs.existsSync(OG.PENDING_DIR)) fs.mkdirSync(OG.PENDING_DIR, { recursive: true });
      OG.cleanup(OG.PENDING_DIR, discordId); // 이전 대기 이미지 제거(확장자 바뀔 수 있음)
      fs.writeFileSync(OG.pendingPathOf(discordId, ext), buf);

      db.prepare(
        `INSERT INTO user_bg(discord_id, status, ext, updated_at)
         VALUES(?, 'pending', ?, unixepoch())
         ON CONFLICT(discord_id) DO UPDATE SET status='pending', ext=excluded.ext, updated_at=unixepoch()`
      ).run(discordId, ext);

      const embed = new EmbedBuilder()
        .setColor(0xfbbf24)
        .setTitle('🖼️ 배경 신청 완료')
        .setDescription('이미지가 접수됐어요. **오너 승인 후** 내 캔버스(잔액·게임 등)에 배경으로 적용됩니다.')
        .setTimestamp();
      return interaction.editReply({ embeds: [embed] });
    } catch (e) {
      console.error('[배경설정] 실패:', e.message);
      return interaction.editReply({ content: '❌ 처리 중 오류가 발생했어요. 잠시 후 다시 시도해주세요.' });
    }
  },
};
