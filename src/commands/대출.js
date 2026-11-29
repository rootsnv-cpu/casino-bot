'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { calcInterest, totalOwed, loanStatusText, repayLoan } = require('../loans');
const { BANK_BOT_ID } = require('../bank');
const { drawLoanStatus } = require('../ui-canvas');

const LOAN_ST = { pending: '승인대기', active: '진행중', overdue: '연체', repaid: '상환완료', rejected: '거절', declined: '거절', cancelled: '취소' };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('대출')
    .setDescription('대출 신청 / 목록 / 상환')

    .addSubcommand(s => s
      .setName('신청')
      .setDescription('대출 신청 (관리자 또는 상대방 승인 필요)')
      .addIntegerOption(o => o.setName('금액').setDescription('대출 금액 (P)').setRequired(true).setMinValue(1))
      .addUserOption(o => o.setName('대출자').setDescription('돈을 빌려줄 유저 (필수)').setRequired(false))
      .addIntegerOption(o => o.setName('기간').setDescription('상환 기간 (일, 미입력 시 무기한)').setRequired(false).setMinValue(1))
      .addNumberOption(o => o.setName('이자율').setDescription('이자율 % (기간 대출: 총 이자율 / 무기한: 일 이자율, 기본 5%)').setRequired(false).setMinValue(0).setMaxValue(1000))
      .addStringOption(o => o.setName('메모').setDescription('대출 사유 메모').setRequired(false))
    )
    .addSubcommand(s => s
      .setName('목록')
      .setDescription('내 대출 현황 조회')
    )
    .addSubcommand(s => s
      .setName('상환')
      .setDescription('대출 상환')
      .addIntegerOption(o => o.setName('대출id').setDescription('대출 ID').setRequired(true).setMinValue(1))
      .addIntegerOption(o => o.setName('금액').setDescription('상환 금액 (미입력 시 전액)').setRequired(false).setMinValue(1))
    )
    .addSubcommand(s => s
      .setName('제의')
      .setDescription('상대방에게 대출 제의 (내가 먼저 돈을 빌려주겠다고 제안)')
      .addUserOption(o => o.setName('대상').setDescription('돈을 빌려줄 유저').setRequired(true))
      .addIntegerOption(o => o.setName('금액').setDescription('대출 금액 (P)').setRequired(true).setMinValue(1))
      .addIntegerOption(o => o.setName('기간').setDescription('상환 기간 (일, 미입력 시 무기한)').setRequired(false).setMinValue(1))
      .addNumberOption(o => o.setName('이자율').setDescription('이자율 % (기간 대출: 총 이자율 / 무기한: 일 이자율, 기본 5%)').setRequired(false).setMinValue(0).setMaxValue(1000))
      .addStringOption(o => o.setName('메모').setDescription('메모').setRequired(false))
    ),

  async execute(interaction) {
    const sub       = interaction.options.getSubcommand();
    try { await interaction.deferReply(); } catch { return; }
    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });

    // ─── 신청 ───
    if (sub === '신청') {
      const user = queries.getUser.get(discordId);
      if (!user) return interaction.editReply('❌ 계정이 없습니다. `/register`로 먼저 가입하세요.');

      const amount     = interaction.options.getInteger('금액');
      const lenderUser = interaction.options.getUser('대출자');
      let days = interaction.options.getInteger('기간'); days = days ? Math.min(days, 14) : 14;
      const rateInput  = interaction.options.getNumber('이자율');
      const note       = interaction.options.getString('메모') || '';
      const rate       = rateInput !== null ? rateInput / 100 : 0.05;
      const dueDate = Math.floor(Date.now() / 1000) + days * 86400;
      const lenderId   = lenderUser ? lenderUser.id : null;

      if (!lenderId) return interaction.editReply('❌ 관리자 대출 신청은 운영하지 않습니다. `대출자` 항목에 유저를 지정해서 P2P 대출을 이용하세요.');
      if (lenderId === discordId) return interaction.editReply('❌ 자기 자신에게 대출 신청할 수 없습니다.');
      if (lenderUser && lenderUser.bot) return interaction.editReply('❌ 봇에게는 대출 신청할 수 없습니다.');
      if (lenderId === BANK_BOT_ID) return interaction.editReply('❌ 운영기금을 대출자로 지정할 수 없습니다. (셀프대출은 운영기금 패널을 이용하세요)');
      if (lenderId) {
        const lender = queries.getUser.get(lenderId);
        if (!lender) return interaction.editReply(`❌ ${lenderUser.username}님은 계정이 없습니다.`);
        if (lender.balance < amount) return interaction.editReply(`❌ ${lenderUser.username}님의 잔액이 부족합니다.`);
      }

      const info = queries.createLoan.run(discordId, lenderId, amount, amount, rate, 1, dueDate, 'pending', note, 0);
      const loanId = info.lastInsertRowid;

      let repayField;
      if (days) {
        const total = Math.round(amount + amount * rate);
        repayField = { name: '예상 상환액', value: `**${total.toLocaleString()}P** (${days}일 후 전액 기준)`, inline: false };
      } else {
        const est7  = Math.round(amount + amount * rate * 7);
        const est30 = Math.round(amount + amount * rate * 30);
        const est90 = Math.round(amount + amount * rate * 90);
        repayField = { name: '예상 상환액 (무기한)', value: `7일: **${est7.toLocaleString()}P** | 30일: **${est30.toLocaleString()}P** | 90일: **${est90.toLocaleString()}P**`, inline: false };
      }

      const embed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('💳 대출 신청 완료')
        .addFields(
          { name: '대출 ID', value: `#${loanId}`, inline: true },
          { name: '금액',     value: `${amount.toLocaleString()}P`, inline: true },
          { name: '이자율',   value: `${(rate * 100).toFixed(1)}%${days ? ' (기간 총 이자율)' : '/일 (일별 누적)'}`, inline: true },
          { name: '기간',     value: days ? `${days}일` : '무기한', inline: true },
          { name: '대출자',   value: lenderId ? `<@${lenderId}>` : '관리자', inline: true },
          { name: '상태',     value: '⏳ 승인 대기', inline: true },
          repayField,
          ...(note ? [{ name: '메모', value: note, inline: false }] : []),
        )
        .setDescription((lenderId
          ? `<@${lenderId}>님이 승인하거나 관리자가 /admin 대출승인 을 실행해야 지급됩니다. (ID: ${loanId})`
          : `관리자가 /admin 대출승인 을 실행해야 지급됩니다. (ID: ${loanId})`)
          + `\n⚡ 대출 진행 중엔 적립(잭팟·범프·출석 등)의 **${Math.round(require('../bank-loan').getConfig().autoRepayRatio * 100)}%**가 자동 상환됩니다.`)
        .setTimestamp();

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`loan_approve|${loanId}`).setLabel('✅ 승인').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`loan_reject|${loanId}`).setLabel('❌ 거절').setStyle(ButtonStyle.Danger),
      );

      return interaction.editReply({ embeds: [embed], components: [row] });
    }

    // ─── 제의 ───
    if (sub === '제의') {
      const targetUser = interaction.options.getUser('대상');
      const amount     = interaction.options.getInteger('금액');
      let days = interaction.options.getInteger('기간'); days = days ? Math.min(days, 14) : 14;
      const rateInput  = interaction.options.getNumber('이자율');
      const note       = interaction.options.getString('메모') || '';
      const rate       = rateInput !== null ? rateInput / 100 : 0.05;
      const dueDate = Math.floor(Date.now() / 1000) + days * 86400;

      if (targetUser.id === discordId) return interaction.editReply('❌ 본인에게 제의할 수 없습니다.');
      if (targetUser.bot)             return interaction.editReply('❌ 봇에게 제의할 수 없습니다.');

      const lender = queries.getUser.get(discordId);
      if (!lender) return interaction.editReply('❌ 계정이 없습니다. 패널에서 가입 먼저 하세요.');
      if (lender.balance < amount) return interaction.editReply(`❌ 잔액 부족. 현재: **${lender.balance.toLocaleString()}P**`);

      const borrower = queries.getUser.get(targetUser.id);
      if (!borrower) return interaction.editReply(`❌ **${targetUser.username}**님은 계정이 없습니다.`);

      // 대출자 잔액 예치
      db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(amount, discordId, amount);
      queries.logTransaction.run(lender.id, 'loan_offer_escrow', -amount, lender.balance - amount, `대출 제의 예치 → ${targetUser.username}`, null);

      const info   = queries.createLoan.run(targetUser.id, discordId, amount, amount, rate, 1, dueDate, 'pending', note, 0);
      const loanId = info.lastInsertRowid;
      db.prepare('UPDATE loans SET is_offer = 1 WHERE id = ?').run(loanId); // 제의 표식 → 제의자 철회/만료 자동환불 대상

      let repayField;
      if (days) {
        const total = Math.round(amount + amount * rate);
        repayField = { name: '예상 상환액', value: `**${total.toLocaleString()}P** (${days}일 기준)`, inline: false };
      } else {
        const est7  = Math.round(amount + amount * rate * 7);
        const est30 = Math.round(amount + amount * rate * 30);
        repayField = { name: '예상 상환액', value: `7일: **${est7.toLocaleString()}P** | 30일: **${est30.toLocaleString()}P**`, inline: false };
      }

      const embed = new EmbedBuilder()
        .setColor(0x6366f1)
        .setTitle('💳 대출 제의')
        .setDescription(`<@${discordId}>님이 <@${targetUser.id}>님에게 대출을 제의했습니다.\n수락하면 즉시 지급됩니다.\n⚡ 대출 진행 중엔 적립(잭팟·범프·출석 등)의 **${Math.round(require('../bank-loan').getConfig().autoRepayRatio * 100)}%**가 자동 상환됩니다.`)
        .addFields(
          { name: '대출 ID', value: `#${loanId}`, inline: true },
          { name: '금액',    value: `${amount.toLocaleString()}P`, inline: true },
          { name: '이자율',  value: `${(rate * 100).toFixed(1)}%${days ? ' (기간 총 이자율)' : '/일'}`, inline: true },
          { name: '기간',    value: days ? `${days}일` : '무기한', inline: true },
          repayField,
          ...(note ? [{ name: '메모', value: note, inline: false }] : []),
        )
        .setTimestamp();

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`loan_accept|${loanId}`).setLabel('✅ 수락').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`loan_decline|${loanId}`).setLabel('❌ 거절').setStyle(ButtonStyle.Danger),
      );

      return interaction.editReply({ embeds: [embed], components: [row] });
    }

    // ─── 목록 ───
    if (sub === '목록') {
      const loans     = queries.getLoansBy.all(discordId);
      const asLender  = queries.getLoansByLender.all(discordId);

      if (loans.length === 0 && asLender.length === 0)
        return interaction.editReply('📭 활성 대출이 없습니다.');

      try {
        const guild = interaction.guild;
        const nameOf = async (id) => {
          if (!guild) return id;
          try { const m = guild.members.cache.get(id) || await guild.members.fetch(id); return (m && m.displayName) || id; } catch { return id; }
        };
        const nick = (interaction.member && interaction.member.displayName) || interaction.user.username;
        const borrowed = loans.map(l => {
          const owed = totalOwed(l);               // 셀프대출 일일이자 포함(상환 엔진 repayLoan과 동일 기준)
          const interest = owed - l.remaining;
          return { id: l.id, statusText: LOAN_ST[l.status] || l.status, principal: l.principal, interest, owed };
        });
        const lent = [];
        for (const l of asLender) lent.push({ id: l.id, borrowerName: await nameOf(l.borrower_id), statusText: LOAN_ST[l.status] || l.status, owed: totalOwed(l) });
        const buf = await drawLoanStatus({ discord_id: discordId, titles: require('../challenge').getTitles(discordId), username: nick, borrowed, lent, isOwner: discordId === '1476855845454217399', isAdmin: !!(interaction.member?.permissions.has('Administrator')) });
        return interaction.editReply({ files: [new AttachmentBuilder(buf, { name: 'loans.png' })] });
      } catch (e) {
        console.error('[대출목록] 캔버스 실패:', e.message);
        const embed = new EmbedBuilder().setColor(0x6366f1).setTitle('💳 내 대출 현황').setTimestamp();
        if (loans.length) embed.addFields({ name: '📥 내 빌린 대출', value: loans.map(l => `**#${l.id}** ${loanStatusText(l)} | 원금 ${l.principal.toLocaleString()}P`).join('\n'), inline: false });
        if (asLender.length) embed.addFields({ name: '📤 내가 빌려준 대출', value: asLender.map(l => `**#${l.id}** <@${l.borrower_id}> | 회수 **${totalOwed(l).toLocaleString()}P**`).join('\n'), inline: false });
        return interaction.editReply({ embeds: [embed] });
      }
    }

    // ─── 상환 ───
    if (sub === '상환') {
      const loanId = interaction.options.getInteger('대출id');
      const loan   = queries.getLoan.get(loanId);
      if (!loan) return interaction.editReply('❌ 해당 대출을 찾을 수 없습니다.');
      if (loan.borrower_id !== discordId) return interaction.editReply('❌ 본인 대출만 상환할 수 있습니다.');

      // 상환 엔진(repayLoan)과 동일한 이자 기준(셀프대출=일일이자)을 써야 "전액"이 정확히 완납됨.
      // 이전엔 daily 플래그 누락으로 1일치 정액만 청구 → 2일+ 보유 셀프대출이 완납 안 되던 버그.
      const owed      = totalOwed(loan);
      const interest  = owed - loan.remaining;
      const inputAmt  = interaction.options.getInteger('금액');
      const amount    = inputAmt || owed;

      const { ok, msg, paid } = repayLoan(loanId, discordId, amount);
      if (!ok) return interaction.editReply(`❌ ${msg}`);

      const updated = queries.getLoan.get(loanId);
      const embed = new EmbedBuilder()
        .setColor(updated.status === 'repaid' ? 0x22c55e : 0x6366f1)
        .setTitle(updated.status === 'repaid' ? '✅ 대출 완전 상환!' : '💳 일부 상환 완료')
        .addFields(
          { name: '대출 ID',   value: `#${loanId}`, inline: true },
          { name: '상환 금액', value: `${paid.toLocaleString()}P`, inline: true },
          { name: '남은 원금', value: `${updated.remaining.toLocaleString()}P`, inline: true },
        ).setTimestamp();

      return interaction.editReply({ embeds: [embed] });
    }
  },
};
