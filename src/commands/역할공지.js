'use strict';
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { db, queries } = require('../database');

const OWNER_IDS = ['1476855845454217399', '1513191828629884981'];

// 역할별 효과 매핑 — 신규 역할은 여기 한 줄 추가하면 효과가 정확히 표시됨
function effectsMap() {
  const bmRow = queries.getSetting.get('boost_multiplier');
  const boostMult = bmRow ? (parseFloat(bmRow.value) || 3) : 3;
  const gvNum = (k, d) => { const r = queries.getSetting.get(k); const v = r && r.value; return (v != null && v !== '') ? (parseInt(v, 10) || d) : d; };
  const pobchiRareDaily = gvNum('pobchi_rare_daily_limit', 10);
  const pobchiRareAmount = gvNum('pobchi_rare_amount', 500);
  return {
    '1516072823104344247': `🤑 뽀찌 우대 — 하루 최대 ${pobchiRareDaily}회 · 회당 ${pobchiRareAmount.toLocaleString()}P 지급`,
    '1524416172836261908': '🎁 채팅 잭팟 아이템(탐아권/방어권) 드랍 확률 +3%',
    '1527118770722570360': `⚡ 상시 적립 부스트 ×${boostMult}배 (착용 중 모든 포인트 적립 ${boostMult}배, /부스트와 곱연산)`,
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('역할공지')
    .setDescription('통합복권 역할 정원 현황 + 효과를 이 채널에 공지합니다'),

  async execute(interaction) {
    const isOwner = OWNER_IDS.includes(interaction.user.id);
    const isAdmin = interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
    if (!isOwner && !isAdmin) return interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 });

    try {
      const now = Math.floor(Date.now() / 1000);
      const EFFECTS = effectsMap();
      const items = db.prepare("SELECT prize_config FROM shop_items WHERE item_type='unified'").all();
      const seen = new Set();
      const lines = [];
      for (const it of items) {
        let bands = []; try { bands = JSON.parse(it.prize_config || '[]'); } catch {}
        if (!Array.isArray(bands)) continue;
        for (const b of bands) {
          if (b.t !== 'role' || !b.role) continue;
          const rid = String(b.role);
          if (seen.has(rid)) continue; seen.add(rid);
          const max = parseInt(b.max) || 0;
          if (max <= 0) continue;
          const holders = queries.countActiveRoleHolders.get(rid, now).cnt;
          const left = Math.max(0, max - holders);
          const bar = left === 0 ? '🈵 마감' : `잔여 ${left}자리`;
          const eff = EFFECTS[rid] || '✨ 특별 역할 (효과 안내 준비중)';
          lines.push(`**<@&${rid}>**  👥 ${holders}/${max} · ${bar}\n└ ${eff}`);
        }
      }
      const desc = (lines.length ? lines.join('\n\n') : '등록된 역할 복권이 없어요.')
        + '\n\n> 통합복권(도파민복권)을 긁어서 역할을 획득하세요! 역할마다 특별한 효과가 있어요. 🍀';
      const embed = new EmbedBuilder()
        .setTitle('🎟️ 통합복권 역할 현황 & 효과')
        .setDescription(desc)
        .setColor(0xf1c40f)
        .setFooter({ text: '실시간 보유 인원 기준' })
        .setTimestamp();

      await interaction.channel.send({ embeds: [embed] });
      return interaction.reply({ content: '✅ 역할 현황 공지를 이 채널에 전송했어요.', flags: 64 });
    } catch (e) {
      console.error('[역할공지] 오류:', e.message);
      return interaction.reply({ content: '❌ 공지 생성 실패: ' + e.message, flags: 64 });
    }
  },
};
