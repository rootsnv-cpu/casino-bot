'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const lottery = require('../lottery');

const OWNER_ID = '1476855845454217399';

// 당첨 공지: lotto_announce_channel 설정돼 있고 지급 채널과 다를 때만 (지급 결과는 이미 공개 임베드라 같은 채널 중복 방지)
async function announceWin(interaction, targetId, embed) {
  const chRow = queries.getSetting.get('lotto_announce_channel');
  if (!chRow || !chRow.value) return;
  const ch = await interaction.client.channels.fetch(chRow.value).catch(() => null);
  if (!ch || ch.id === interaction.channelId) return;
  ch.send({ embeds: [embed], allowedMentions: { users: [targetId] } }).catch(() => {});
}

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
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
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

    // ── 복권: 인벤 지급 대신 즉시 자동 추첨 (포인트 차감 없음, 하루한정 수량은 소모) ──
    if (item.item_type === 'lottery') {
      const res = lottery.draw(user, item, qty, { free: true });
      if (!res.ok) {
        return interaction.editReply(res.error === 'daily_limit'
          ? `❌ 오늘 판매 한정 수량 초과! 남은 수량: **${res.remain}장** (관리자패널 🔄 복권 리필로 충전 가능)`
          : '❌ 처리 중 오류가 발생했어요.');
      }
      const won = res.timeoutWins + res.defenseWins;
      const wonLines = [];
      if (res.timeoutWins > 0) wonLines.push(`⏱️ **${res.tItemName}** ${res.timeoutWins}개`);
      if (res.defenseWins > 0) wonLines.push(`🛡️ **${res.dItemName}** ${res.defenseWins}개`);

      const embed = new EmbedBuilder()
        .setColor(won > 0 ? 0x57f287 : 0x6b7280)
        .setTitle(won > 0 ? '🎟️ 복권 지급 · 당첨!' : '🎟️ 복권 지급 · 자동 추첨 완료')
        .setDescription(
          `<@${target.id}> 님에게 **${item.name}** ${qty}장 지급 → 즉시 추첨!\n` +
          (won > 0 ? `\n${wonLines.join('\n')}\n` : '\n아쉽게도 전부 꽝이에요... 😢\n') +
          `\n🎫 꽝 ${res.blanks}장`
        )
        .setFooter({ text: `지급자: ${interaction.user.tag} · 🔒 봇 소유자 전용` })
        .setTimestamp();
      await interaction.editReply({ embeds: [embed] });

      if (won > 0) {
        const announceEmbed = new EmbedBuilder()
          .setColor(0xa855f7)
          .setTitle('🎟️ 복권 당첨자 등장!')
          .setDescription(`<@${target.id}> 님이 **${item.name}** ${qty}장에서 당첨됐어요! 🎉\n\n${wonLines.join('\n')}`)
          .setTimestamp();
        await announceWin(interaction, target.id, announceEmbed);
      }
      return;
    }

    // ── 역할복권: 지급 즉시 자동 추첨 + 당첨 시 역할 부여 ──
    if (item.item_type === 'role_lottery') {
      if (!interaction.guild) return interaction.editReply('❌ 역할복권은 서버 안에서만 지급 가능합니다.');
      const tMemberR = await interaction.guild.members.fetch(target.id).catch(() => null);
      const res = lottery.drawRole(user, item, qty, interaction.guildId, { free: true, isAdmin: tMemberR?.permissions?.has('Administrator') || false });
      if (!res.ok) {
        const msg = res.error === 'daily_limit'
          ? `❌ 오늘 판매 한정 수량 초과! 남은 수량: **${res.remain}장** (관리자패널 🔄 복권 리필로 충전 가능)`
          : res.error === 'role_full'
            ? `❌ 역할 정원 마감! 현재 보유자 **${res.holders}/${res.max}명** — 만료자가 나오거나 \`/상점수정 역할복권수정\`으로 최대인원을 늘려야 지급 가능해요.`
            : res.error === 'already_holder'
              ? `❌ 대상이 이미 이 역할을 보유 중이에요! (독점 방지) 만료 <t:${res.expiresAt}:R> 이후에 지급 가능해요.`
              : res.error === 'no_role'
                ? '❌ 이 복권에 역할이 설정되지 않았어요. `/상점수정 역할복권수정`으로 설정하세요.'
                : '❌ 처리 중 오류가 발생했어요.';
        return interaction.editReply(msg);
      }

      if (res.won) {
        try {
          const member = await interaction.guild.members.fetch(target.id);
          await member.roles.add(res.roleId, '역할복권 지급 자동사용 당첨');
        } catch (e) {
          console.error('[RoleLottery] 역할 부여 실패(상점지급):', e.message);
        }
      }

      const embed = new EmbedBuilder()
        .setColor(res.won ? 0x57f287 : 0x6b7280)
        .setTitle(res.won ? '🎭 역할복권 지급 · 당첨!' : '🎭 역할복권 지급 · 자동 추첨 완료')
        .setDescription(
          `<@${target.id}> 님에게 **${item.name}** ${qty}장 지급 → 즉시 추첨!\n` +
          (res.won
            ? `\n🎭 <@&${res.roleId}> 역할 획득! (만료 <t:${res.expiresAt}:R>)\n`
            : '\n아쉽게도 전부 꽝이에요... 😢\n') +
          `\n🎫 꽝 ${res.blanks}장`
        )
        .setFooter({ text: `지급자: ${interaction.user.tag} · 🔒 봇 소유자 전용` })
        .setTimestamp();
      await interaction.editReply({ embeds: [embed] });

      if (res.won) {
        const announceEmbed = new EmbedBuilder()
          .setColor(0xa855f7)
          .setTitle('🎭 역할 당첨자 등장!')
          .setDescription(`<@${target.id}> 님이 **${item.name}**에서 <@&${res.roleId}> 역할을 획득했어요! 🎉\n만료 <t:${res.expiresAt}:R>`)
          .setTimestamp();
        await announceWin(interaction, target.id, announceEmbed);
      }
      return;
    }

    // ── 통합복권: 지급 즉시 자동 추첨 (탐아권/방어권/역할/꽝) ──
    if (item.item_type === 'unified') {
      if (!interaction.guild) return interaction.editReply('❌ 통합복권은 서버 안에서만 지급 가능합니다.');
      const tMemberU = await interaction.guild.members.fetch(target.id).catch(() => null);
      const res = lottery.drawUnified(user, item, qty, interaction.guildId, { free: true, isAdmin: tMemberU?.permissions?.has('Administrator') || false });
      if (!res.ok) {
        return interaction.editReply(res.error === 'daily_limit'
          ? `❌ 오늘 판매 한정 수량 초과! 남은 수량: **${res.remain}장** (관리자패널 🔄 복권 리필로 충전 가능)`
          : '❌ 처리 중 오류가 발생했어요.');
      }
      if (res.roleWins.length) {
        const member = await interaction.guild.members.fetch(target.id).catch(() => null);
        for (const rw of res.roleWins) {
          try { if (member) await member.roles.add(rw.role, '통합복권 지급 자동사용 당첨'); }
          catch (e) { console.error('[UnifiedLottery] 역할 부여 실패(상점지급):', e.message); }
        }
      }
      const wonLines = [];
      for (const t of res.timeoutWins) wonLines.push(`⏱️ **${t.name}** ${t.count}개`);
      for (const d of res.defenseWins) wonLines.push(`🛡️ **${d.name}** ${d.count}개`);
      for (const rw of res.roleWins)   wonLines.push(`🎭 <@&${rw.role}> 역할 (만료 <t:${rw.expiresAt}:R>)`);
      if (res.refundTotal > 0)         wonLines.push(`💰 환급 **${res.refundTotal.toLocaleString()}P**`);
      const won = wonLines.length > 0;
      const embed = new EmbedBuilder()
        .setColor(won ? 0x57f287 : 0x6b7280)
        .setTitle(won ? '🎰 통합복권 지급 · 당첨!' : '🎰 통합복권 지급 · 자동 추첨 완료')
        .setDescription(
          `<@${target.id}> 님에게 **${item.name}** ${qty}장 지급 → 즉시 추첨!\n` +
          (won ? `\n${wonLines.join('\n')}\n` : '\n아쉽게도 전부 꽝이에요... 😢\n') +
          ((res.fullRoles && res.fullRoles.length) ? `\n${res.fullRoles.map(f => `⚠️ <@&${f.role}> 은 현재 정원 (${f.holders}/${f.max})이 다 차서 나오지 않아요`).join('\n')}\n` : '') +
          `\n🎫 꽝 ${res.blanks}장`
        )
        .setFooter({ text: `지급자: ${interaction.user.tag} · 🔒 봇 소유자 전용` })
        .setTimestamp();
      await interaction.editReply({ embeds: [embed] });
      if (won) {
        const announceEmbed = new EmbedBuilder()
          .setColor(0xa855f7)
          .setTitle('🎰 통합복권 당첨자 등장!')
          .setDescription(`<@${target.id}> 님이 **${item.name}** ${qty}장에서 당첨됐어요! 🎉\n\n${wonLines.join('\n')}`)
          .setTimestamp();
        await announceWin(interaction, target.id, announceEmbed);
      }
      return;
    }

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
