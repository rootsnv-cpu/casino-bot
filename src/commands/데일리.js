'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { BANK_BOT_ID, ensureBankAccount } = require('../bank');

const DAILY_BASE = 500; // 기본 데일리 보너스 (운영기금 차감 지급 → 총량중립)

function ensureTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS daily_claims (
    discord_id TEXT NOT NULL,
    claim_date TEXT NOT NULL,
    amount     INTEGER,
    claimed_at INTEGER DEFAULT (unixepoch()),
    PRIMARY KEY (discord_id, claim_date)
  )`);
}

// KST 기준 오늘 날짜 (YYYY-MM-DD)
function kstDateKey() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('데일리')
    .setDescription('하루 1회 데일리 보너스 수령 (운영기금 지급, 칭호 효과로 증가)'),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }
    ensureTable();

    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.editReply('🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.');

    const dateKey = kstDateKey();
    const dup = db.prepare('SELECT 1 FROM daily_claims WHERE discord_id=? AND claim_date=?').get(discordId, dateKey);
    if (dup) return interaction.editReply('❌ 오늘 데일리 보너스는 이미 수령했어요! 내일 다시 오세요 🌙');

    // 기본 보너스 × 칭호 데일리 보너스 효과
    let amount = DAILY_BASE, mult = 1;
    try { mult = require('../title-badge').effval(db, discordId, 'daily_bonus') || 1; } catch (_) {}
    amount = Math.floor(DAILY_BASE * mult);

    // 운영기금 차감 지급 (총량중립)
    ensureBankAccount(db, queries);
    const bank = queries.getUser.get(BANK_BOT_ID);
    if (!bank || bank.balance < amount) return interaction.editReply('😱 운영기금이 부족해요. 잠시 후 다시 시도해주세요!');

    let user = queries.getUser.get(discordId);
    if (!user) { queries.createUser.run(discordId, interaction.user.username); user = queries.getUser.get(discordId); }

    db.transaction(() => {
      db.prepare('INSERT INTO daily_claims (discord_id, claim_date, amount) VALUES (?,?,?)').run(discordId, dateKey, amount);
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(amount, BANK_BOT_ID);
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, discordId);
      const nb = queries.getUser.get(discordId);
      queries.logTransaction.run(user.id, 'daily_bonus', amount, nb.balance, '데일리 보너스', dateKey);
    })();

    try { require('../bank-panel').refresh(); } catch (_) {}
    // 칭호 신용점수 회복 효과(credit_recover) — 데일리 수령 시 신용 +N
    let credRecover = 0;
    try { credRecover = Math.round(require('../title-badge').effval(db, discordId, 'credit_recover') || 0); if (credRecover > 0) require('../credit').addScore(discordId, credRecover, '칭호 신용 회복'); } catch (_) {}
    const nb = queries.getUser.get(discordId);
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🎈 데일리 보너스!')
      .setDescription(`오늘의 보너스 **+${amount.toLocaleString()}P** 수령! 🎉${mult > 1 ? `\n(칭호 효과 ×${mult})` : ''}`)
      .addFields({ name: '잔액', value: `${nb.balance.toLocaleString()}P`, inline: true })
      .setFooter({ text: '매일 /데일리 로 수령하세요' })
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  },
};
