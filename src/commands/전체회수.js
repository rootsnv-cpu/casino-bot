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
    .setName('전체회수')
    .setDescription('서버 전체 유저에게서 아이템/포인트 회수 (봇 소유자 전용)')
    .addStringOption(o => o.setName('종류').setDescription('회수 종류').setRequired(true)
      .addChoices(
        { name: '아이템 (상점 아이템 회수)', value: 'item' },
        { name: '포인트 (회수해서 운영기금 귀속)', value: 'point' },
      ))
    .addIntegerOption(o => o.setName('금액').setDescription('[포인트 전용] 1인당 회수 금액 (P, 잔액 부족 유저는 있는 만큼만)').setRequired(false).setMinValue(1)),

  async execute(interaction) {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      return interaction.reply({ content: '❌ 봇 소유자만 사용 가능합니다.', flags: 64 }).catch(() => {});
    }

    // 회수는 완료 결과까지 전부 오너에게만 보임
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    // ── 포인트 모드: 현재 서버 멤버에게서 걷어 운영기금 귀속 (탈퇴자 제외) ──
    if (interaction.options.getString('종류') === 'point') {
      const amount = interaction.options.getInteger('금액');
      if (!amount) return interaction.editReply('❌ 포인트 회수는 `금액` 옵션이 필요합니다. 예: `/전체회수 종류:포인트 금액:10`');

      ensureBankAccount(db, queries);

      // 현재 서버 멤버만 (탈퇴자 제외, 봇 제외) — fetch 실패 시 부팅 때 채워진 캐시 폴백
      let memberColl;
      try {
        memberColl = await interaction.guild.members.fetch();
      } catch (e) {
        console.error('[전체회수] members.fetch 실패, 캐시 폴백:', e.message);
        memberColl = interaction.guild.members.cache;
      }
      if (!memberColl || memberColl.size === 0) {
        return interaction.editReply('❌ 서버 멤버 목록을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      }
      const memberIds = new Set(memberColl.filter(m => !m.user.bot).map(m => m.id));
      const holders = db.prepare('SELECT discord_id, id, balance FROM users WHERE discord_id != ? AND balance > 0').all(BANK_BOT_ID)
        .filter(u => memberIds.has(u.discord_id));
      if (!holders.length) return interaction.editReply('📭 회수 대상 유저가 없습니다.');

      // 예상 회수액 (잔액 부족 유저는 잔액만큼)
      const expected = holders.reduce((s, u) => s + Math.min(u.balance, amount), 0);
      const fullCnt  = holders.filter(u => u.balance >= amount).length;
      const bank     = queries.getUser.get(BANK_BOT_ID);

      // ── 실행 전 확인 창 ──
      const goId = `massrevoke_pt_go_${interaction.id}`;
      const noId = `massrevoke_pt_no_${interaction.id}`;
      const confirmEmbed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('💸 전체 포인트 회수 — 확인')
        .setDescription('아래 내용으로 회수합니다. 진행할까요?')
        .addFields(
          { name: '대상 인원', value: `**${holders.length.toLocaleString()}명** (현재 서버 멤버 중 잔액 보유자, 탈퇴자·봇 제외)`, inline: false },
          { name: '1인당',     value: `${amount.toLocaleString()}P (부족 시 잔액만큼)`, inline: true },
          { name: '예상 회수액', value: `**${expected.toLocaleString()}P** (전액 가능 ${fullCnt.toLocaleString()}명)`, inline: true },
          { name: '운영기금',  value: `${bank.balance.toLocaleString()}P → **${(bank.balance + expected).toLocaleString()}P**`, inline: true },
        )
        .setTimestamp();
      const confirmRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(goId).setLabel('✅ 회수 진행').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(noId).setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
      );
      const confirmMsg = await interaction.editReply({ embeds: [confirmEmbed], components: [confirmRow] });
      const click = await confirmMsg.awaitMessageComponent({
        filter: i => i.user.id === interaction.user.id && (i.customId === goId || i.customId === noId),
        time: 60_000,
      }).catch(() => null);
      if (!click || click.customId === noId) {
        return interaction.editReply({ content: click ? '🚫 회수가 취소됐습니다.' : '⏰ 시간 초과로 취소됐습니다.', embeds: [], components: [] });
      }
      try { await click.deferUpdate(); } catch {}

      let totalCollected = 0, affected = 0;
      db.transaction(() => {
        const getBal = db.prepare('SELECT balance FROM users WHERE discord_id = ?');
        const upd    = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?');
        for (const u of holders) {
          // 확인 대기 중 잔액 변동 대비 — 실행 시점 잔액 기준
          const row = getBal.get(u.discord_id);
          const take = Math.min(row ? row.balance : 0, amount);
          if (take <= 0) continue;
          upd.run(take, u.discord_id);
          queries.logTransaction.run(u.id, 'mass_collect', -take, (row.balance - take), '전체회수 (운영기금 귀속)', null);
          totalCollected += take;
          affected++;
        }
        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(totalCollected, BANK_BOT_ID);
        const b = queries.getUser.get(BANK_BOT_ID);
        queries.logTransaction.run(b.id, 'bank_income', totalCollected, b.balance, `전체회수 ${amount.toLocaleString()}P × ${affected}명`, null);
      })();
      try { require('../bank-panel').refresh(); } catch (_) {}

      const bankAfter = queries.getUser.get(BANK_BOT_ID);
      const embed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle('💸 전체 포인트 회수 완료')
        .addFields(
          { name: '1인당',      value: `**${amount.toLocaleString()}P** (부족 시 잔액만큼)`, inline: true },
          { name: '회수 인원',  value: `**${affected.toLocaleString()}명**`, inline: true },
          { name: '총 회수액',  value: `**${totalCollected.toLocaleString()}P**`, inline: true },
          { name: '운영기금 잔액', value: `${bankAfter.balance.toLocaleString()}P`, inline: true },
        )
        .setFooter({ text: `회수자: ${interaction.user.tag} · 🔒 봇 소유자 전용 · 운영기금 귀속 · 탈퇴자 제외` })
        .setTimestamp();
      return interaction.editReply({ embeds: [embed], components: [] });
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

    const selectId = `massrevoke_item_${interaction.id}`;
    const modalId  = `massrevoke_qty_${interaction.id}`;

    const select = new StringSelectMenuBuilder()
      .setCustomId(selectId)
      .setPlaceholder('회수할 아이템을 선택하세요')
      .addOptions(options);

    const reply = await interaction.editReply({
      content: '🗑️ **전체 회수** — 회수할 아이템을 선택하세요.',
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
      .setTitle(`전체 회수: ${item.name}`);

    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('quantity')
        .setLabel('회수할 수량 (전량 회수는 "전량" 입력)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue('전량')
    ));

    await comp.showModal(modal);

    const submit = await comp.awaitModalSubmit({
      filter: i => i.user.id === interaction.user.id && i.customId === modalId,
      time: 60_000,
    }).catch(() => null);

    if (!submit) return interaction.editReply({ content: '⏰ 시간 초과로 취소됐습니다.', components: [] });

    const rawQty = submit.fields.getTextInputValue('quantity').trim();
    const isAll  = rawQty === '전량';
    const qty    = isAll ? null : parseInt(rawQty);

    if (!isAll && (isNaN(qty) || qty < 1)) {
      await submit.reply({ content: '❌ 숫자 또는 "전량"을 입력해주세요.', flags: 64 });
      return interaction.editReply({ components: [] });
    }

    await submit.reply({
      content: `⏳ **${item.name}** ${isAll ? '전량' : `${qty}개`} 전체 회수 처리 중...`,
      flags: 64,
    });
    await interaction.editReply({ content: '처리 중...', components: [] });

    // ── 전체 회수 처리 ──
    let success = 0;

    db.transaction(() => {
      if (isAll) {
        const result = db.prepare('DELETE FROM user_inventory WHERE item_id = ?').run(item.id);
        success = result.changes;
      } else {
        const holders = db.prepare(
          'SELECT discord_id, quantity FROM user_inventory WHERE item_id = ? AND quantity > 0'
        ).all(item.id);

        for (const row of holders) {
          if (row.quantity <= qty) {
            db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ?')
              .run(row.discord_id, item.id);
          } else {
            db.prepare('UPDATE user_inventory SET quantity = quantity - ? WHERE discord_id = ? AND item_id = ?')
              .run(qty, row.discord_id, item.id);
          }
          success++;
        }
      }
    })();

    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle('🗑️ 전체 회수 완료')
      .addFields(
        { name: '아이템',    value: `**${item.name}** ${isAll ? '전량' : `× ${qty}개`}`, inline: true },
        { name: '회수 대상', value: `**${success}명**`,                                    inline: true },
      )
      .setFooter({ text: `회수자: ${interaction.user.tag} · 🔒 봇 소유자 전용` })
      .setTimestamp();

    return interaction.editReply({ content: '', embeds: [embed], components: [] });
  },
};
