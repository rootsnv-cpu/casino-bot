'use strict';

const {
  SlashCommandBuilder, EmbedBuilder,
  StringSelectMenuBuilder, ActionRowBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
  ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { db, queries } = require('../database');
const { BANK_BOT_ID, ensureBankAccount } = require('../bank');

const OWNER_ID = '1476855845454217399';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('전체지급')
    .setDescription('서버 전체 유저에게 아이템/포인트 지급 (봇 소유자 전용)')
    .addStringOption(o => o.setName('종류').setDescription('지급 종류').setRequired(true)
      .addChoices(
        { name: '아이템 (상점 아이템 뿌리기)', value: 'item' },
        { name: '포인트 (운영기금에서 차감해 지급)', value: 'point' },
      ))
    .addIntegerOption(o => o.setName('금액').setDescription('[포인트 전용] 1인당 지급 금액 (P)').setRequired(false).setMinValue(1)),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    // 진행 과정은 오너에게만 보임 (완료 공지만 공개)
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    // ── 포인트 모드: 운영기금 → 현재 서버 멤버 균등 지급 (탈퇴자 제외) ──
    if (interaction.options.getString('종류') === 'point') {
      const amount = interaction.options.getInteger('금액');
      if (!amount) return interaction.editReply('❌ 포인트 지급은 `금액` 옵션이 필요합니다. 예: `/전체지급 종류:포인트 금액:10`');

      ensureBankAccount(db, queries);

      // 현재 서버 멤버만 (탈퇴자 제외, 봇 제외) — fetch 실패 시 부팅 때 채워진 캐시 폴백
      let memberColl;
      try {
        memberColl = await interaction.guild.members.fetch();
      } catch (e) {
        console.error('[전체지급] members.fetch 실패, 캐시 폴백:', e.message);
        memberColl = interaction.guild.members.cache;
      }
      if (!memberColl || memberColl.size === 0) {
        return interaction.editReply('❌ 서버 멤버 목록을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      }
      const memberIds = new Set(memberColl.filter(m => !m.user.bot).map(m => m.id));
      const recipients = db.prepare('SELECT discord_id FROM users WHERE discord_id != ?').all(BANK_BOT_ID)
        .filter(r => memberIds.has(r.discord_id));
      if (!recipients.length) return interaction.editReply('📭 지급 대상 유저가 없습니다.');

      const total = amount * recipients.length;
      const bank  = queries.getUser.get(BANK_BOT_ID);
      if (!bank || bank.balance < total) {
        return interaction.editReply(`❌ 운영기금 부족. 필요: **${total.toLocaleString()}P** (${amount.toLocaleString()}P × ${recipients.length}명) | 현재: **${(bank ? bank.balance : 0).toLocaleString()}P**`);
      }

      // ── 실행 전 확인 창 ──
      const goId = `massgive_pt_go_${interaction.id}`;
      const noId = `massgive_pt_no_${interaction.id}`;
      const confirmEmbed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('💰 전체 포인트 지급 — 확인')
        .setDescription('아래 내용으로 지급합니다. 진행할까요?')
        .addFields(
          { name: '대상 인원', value: `**${recipients.length.toLocaleString()}명** (현재 서버 멤버, 탈퇴자·봇 제외)`, inline: false },
          { name: '1인당',     value: `${amount.toLocaleString()}P`, inline: true },
          { name: '총 차출액', value: `**${total.toLocaleString()}P**`, inline: true },
          { name: '운영기금',  value: `${bank.balance.toLocaleString()}P → **${(bank.balance - total).toLocaleString()}P**`, inline: true },
        )
        .setTimestamp();
      const confirmRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(goId).setLabel('✅ 지급 진행').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(noId).setLabel('❌ 취소').setStyle(ButtonStyle.Danger),
      );
      const confirmMsg = await interaction.editReply({ embeds: [confirmEmbed], components: [confirmRow] });
      const click = await confirmMsg.awaitMessageComponent({
        filter: i => i.user.id === interaction.user.id && (i.customId === goId || i.customId === noId),
        time: 60_000,
      }).catch(() => null);
      if (!click || click.customId === noId) {
        return interaction.editReply({ content: click ? '🚫 지급이 취소됐습니다.' : '⏰ 시간 초과로 취소됐습니다.', embeds: [], components: [] });
      }
      try { await click.deferUpdate(); } catch {}

      // 확인 대기 중 기금 변동 대비 재검증
      const bankNow = queries.getUser.get(BANK_BOT_ID);
      if (!bankNow || bankNow.balance < total) {
        return interaction.editReply({ content: `❌ 운영기금 부족 (확인 중 잔액 변동). 필요: **${total.toLocaleString()}P** | 현재: **${(bankNow ? bankNow.balance : 0).toLocaleString()}P**`, embeds: [], components: [] });
      }

      db.transaction(() => {
        db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(total, BANK_BOT_ID);
        const b = queries.getUser.get(BANK_BOT_ID);
        queries.logTransaction.run(b.id, 'bank_mass_grant', -total, b.balance, `전체지급 ${amount.toLocaleString()}P × ${recipients.length}명`, null);
        const upd  = db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?');
        const getU = db.prepare('SELECT id, balance FROM users WHERE discord_id = ?');
        for (const { discord_id } of recipients) {
          upd.run(amount, discord_id);
          const u = getU.get(discord_id);
          queries.logTransaction.run(u.id, 'mass_grant', amount, u.balance, '전체지급 (운영기금)', null);
        }
      })();
      try { require('../bank-panel').refresh(); } catch (_) {}

      const bankAfter = queries.getUser.get(BANK_BOT_ID);
      const embed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle('💰 전체 포인트 지급 완료')
        .addFields(
          { name: '1인당',      value: `**${amount.toLocaleString()}P**`, inline: true },
          { name: '지급 인원',  value: `**${recipients.length.toLocaleString()}명**`, inline: true },
          { name: '총 지급액',  value: `**${total.toLocaleString()}P**`, inline: true },
          { name: '운영기금 잔액', value: `${bankAfter.balance.toLocaleString()}P`, inline: true },
        )
        .setFooter({ text: `지급자: ${interaction.user.tag} · 🔒 봇 소유자 전용 · 운영기금 차감 · 탈퇴자 제외` })
        .setTimestamp();
      // 완료 공지만 채널에 공개
      await interaction.channel.send({ embeds: [embed] }).catch(() => {});
      return interaction.editReply({ content: '✅ 지급 완료 — 채널에 공지를 전송했습니다.', embeds: [], components: [] });
    }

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

    await submit.reply({ content: `⏳ **${item.name}** × ${qty}개 전체 지급 처리 중...`, flags: 64 });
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

    // 완료 공지만 채널에 공개
    await interaction.channel.send({ embeds: [embed] }).catch(() => {});
    return interaction.editReply({ content: '✅ 지급 완료 — 채널에 공지를 전송했습니다.', embeds: [], components: [] });
  },
};
