'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { queries } = require('../database');
const { BANK_BOT_ID } = require('../bank');

const OWNER_ID = '1476855845454217399';
const FRONT_FEE_RATE = 0.10;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('관리자대출')
    .setDescription('관리자 명의로 유저에게 대출 제의 (시스템 자금, 잔액 차감 없음)')
    .addUserOption(o => o.setName('대상').setDescription('대출받을 유저').setRequired(true))
    .addIntegerOption(o => o.setName('금액').setDescription('대출 금액 (P)').setRequired(true).setMinValue(1))
    .addNumberOption(o => o.setName('이자율').setDescription('이자율 % (기간 대출: 총 이자율 / 무기한: 일 이자율, 기본 5%)').setRequired(false).setMinValue(0).setMaxValue(1000))
    .addIntegerOption(o => o.setName('기간').setDescription('상환 기간 (일, 미입력 시 무기한)').setRequired(false).setMinValue(1))
    .addStringOption(o => o.setName('메모').setDescription('메모').setRequired(false)),

  async execute(interaction) {
    const isOwner = (interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981');
    const isAdmin = interaction.member?.permissions.has('Administrator');
    if (!isOwner && !isAdmin) {
      await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
      return;
    }

    try { await interaction.deferReply(); } catch { return; }

    const targetUser = interaction.options.getUser('대상');
    const amount     = interaction.options.getInteger('금액');
    const rateInput  = interaction.options.getNumber('이자율');
    const days       = interaction.options.getInteger('기간');
    const note       = interaction.options.getString('메모') || '';
    const rate       = rateInput !== null ? rateInput / 100 : 0.05;
    const dueDate    = days ? Math.floor(Date.now() / 1000) + days * 86400 : null;

    if (targetUser.bot) return interaction.editReply('❌ 봇에게 대출할 수 없습니다.');
    if (targetUser.id === interaction.user.id) return interaction.editReply('❌ 본인에게는 사용할 수 없습니다.');

    const borrower = queries.getUser.get(targetUser.id);
    if (!borrower) return interaction.editReply(`❌ **${targetUser.username}**님은 계정이 없습니다.`);

    const frontFee = Math.floor(amount * FRONT_FEE_RATE);
    const payout   = amount - frontFee;

    const info   = queries.createLoan.run(targetUser.id, BANK_BOT_ID, amount, amount, rate, 1, dueDate, 'pending', note, frontFee);
    const loanId = info.lastInsertRowid;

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
      .setColor(0xf59e0b)
      .setTitle('💳 관리자 대출 제의')
      .setDescription(
        `<@${interaction.user.id}>(관리자)가 <@${targetUser.id}>님에게 대출을 제의했습니다.\n` +
        `수락하면 즉시 지급됩니다.`
      )
      .addFields(
        { name: '대출 ID',   value: `#${loanId}`,                                                      inline: true },
        { name: '대출 원금', value: `${amount.toLocaleString()}P`,                                     inline: true },
        { name: '선이자',    value: `${frontFee.toLocaleString()}P (10%)`,                             inline: true },
        { name: '실수령액',  value: `**${payout.toLocaleString()}P**`,                                 inline: true },
        { name: '이자율',    value: `${(rate * 100).toFixed(1)}%${days ? ' (기간 총 이자율)' : '/일'}`, inline: true },
        { name: '기간',      value: days ? `${days}일` : '무기한',                                     inline: true },
        repayField,
        ...(note ? [{ name: '메모', value: note, inline: false }] : []),
      )
      .setFooter({ text: `제의받은 본인만 수락/거절 가능 | 대출 ID: ${loanId}` })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`loan_accept|${loanId}`).setLabel('✅ 수락').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`loan_decline|${loanId}`).setLabel('❌ 거절').setStyle(ButtonStyle.Danger),
    );

    return interaction.editReply({ embeds: [embed], components: [row] });
  },
};
