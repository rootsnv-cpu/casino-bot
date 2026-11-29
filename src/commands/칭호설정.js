'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { db } = require('../database');

module.exports = {
  _data: new SlashCommandBuilder() // 통합 /칭호 설정 으로 이전 — 로더가 등록 건너뜀(execute만 위임용 보존)
    .setName('칭호설정')
    .setDescription('통합복권에서 획득한 커스텀 칭호권으로 나만의 칭호를 설정합니다 (딱 1회)')
    .addStringOption(o => o
      .setName('칭호')
      .setDescription('원하는 칭호 (1~12자, 한 번 설정하면 못 바꿔요)')
      .setRequired(true)
      .setMaxLength(12)),

  async execute(interaction) {
    if (require('../freeze').isFrozen(interaction.user.id)) return interaction.reply({ content: '🔒 **통묶** 상태입니다. (아이템 사용 불가)', flags: 64 }).catch(() => {});
    const title = (interaction.options.getString('칭호') || '').trim();
    if (!title || title.length > 12) {
      return interaction.reply({ content: '❌ 칭호는 1~12자로 입력해주세요.', flags: 64 });
    }
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS custom_title_grants (
        id INTEGER PRIMARY KEY AUTOINCREMENT, discord_id TEXT NOT NULL, title TEXT,
        won_at INTEGER DEFAULT (unixepoch()), set_at INTEGER
      );`);
    } catch (e) {}
    // ⓪ 교환으로 받은 칭호 재설정권(retitle_allowed=1)이 있으면 우선 처리 — 딱 1회 변경
    const retitle = db.prepare("SELECT id, title FROM custom_title_grants WHERE discord_id=? AND retitle_allowed=1 ORDER BY id LIMIT 1").get(interaction.user.id);
    if (retitle) {
      db.prepare('UPDATE custom_title_grants SET title=?, set_at=?, retitle_allowed=0 WHERE id=?').run(title, Math.floor(Date.now() / 1000), retitle.id);
      return interaction.reply({ content: `✅ 교환받은 칭호를 **"${title}"** 로 변경했어요! 🏷️\n※ 교환받은 칭호는 **1회만** 변경 가능합니다.`, flags: 64 });
    }
    // 딱 1회만 — 이미 설정한 칭호가 있으면 재설정 차단
    const already = db.prepare("SELECT title FROM custom_title_grants WHERE discord_id=? AND title IS NOT NULL AND title != '' LIMIT 1").get(interaction.user.id);
    if (already) {
      return interaction.reply({ content: `❌ 이미 커스텀 칭호 **"${already.title}"** 를 설정했어요.\n칭호 설정은 **딱 한 번만** 가능합니다.`, flags: 64 });
    }
    const grant = db.prepare("SELECT id FROM custom_title_grants WHERE discord_id=? AND (title IS NULL OR title='') ORDER BY id LIMIT 1").get(interaction.user.id);
    if (!grant) {
      return interaction.reply({ content: '❌ 사용할 수 있는 커스텀 칭호권이 없어요.\n🎰 **통합복권(도파민복권)** 에서 당첨되면 나만의 칭호를 설정할 수 있어요!', flags: 64 });
    }
    db.prepare('UPDATE custom_title_grants SET title=?, set_at=? WHERE id=?').run(title, Math.floor(Date.now() / 1000), grant.id);
    return interaction.reply({ content: `✅ 커스텀 칭호 **"${title}"** 설정 완료! 🏷️\n이제 \`/잔액\`·\`/인벤토리\` 등 캔버스에 표시돼요.\n※ 칭호 설정은 **딱 한 번만** 가능하니 신중히!`, flags: 64 });
  },
};
