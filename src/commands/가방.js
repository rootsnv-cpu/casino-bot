'use strict';

const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const inv = require('../economy/inventory');
const items = require('../economy/items');
const macaron = require('../economy/macaron');
const alba = require('../economy/alba');
const prof = require('../economy/profile');
const config = require('../economy/config');

const walletPending = new Map(); // messageId → { code, base }

// 사용/제작 가능한 아이템 (선택 메뉴 노출 순서)
const USABLE = ['box_special', 'box_large', 'box_small', 'box_sugo', 'macaron_pass', 'alba_pass', 'reset_ticket', 'debt_clear', 'smith_hammer', 'master_hammer', 'wallet', 'thick_wallet', 'paper', 'stick', 'bankrupt_form'];

function buildView(discordId) {
  const owned = inv.list(discordId); // [{item_code, qty}]
  const map = Object.fromEntries(owned.map(r => [r.item_code, r.qty]));
  const macCounts = macaron.counts(discordId);
  const LBL = macaron.GRADE_LABEL();

  const invLines = owned.length
    ? owned.map(r => `${inv.label(r.item_code)} × **${r.qty}**`).join('\n')
    : '_비어있음_';
  const macLine = Object.entries(macCounts).filter(([, n]) => n > 0).map(([g, n]) => `${LBL[g]} ${n}`).join(' · ') || '_없음_';

  const embed = new EmbedBuilder().setColor(0x6366f1).setTitle('🎒 내 가방')
    .addFields(
      { name: '아이템', value: invLines, inline: false },
      { name: '🧁 마카롱', value: macLine, inline: false },
    )
    .setFooter({ text: '아래 메뉴에서 사용/제작할 아이템을 고르세요' });

  const options = USABLE.filter(c => (map[c] || 0) > 0).map(c => ({
    label: inv.meta(c).name, value: c, emoji: inv.meta(c).emoji, description: `보유 ${map[c]}개`,
  }));
  const components = [];
  if (options.length) {
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('bag_sel').setPlaceholder('아이템 선택').addOptions(options.slice(0, 25))
    ));
  }
  return { embeds: [embed], components, flags: 64 };
}

module.exports = {
  data: new SlashCommandBuilder().setName('가방').setDescription('내 아이템을 확인하고 사용/제작한다 (나만 보기)'),

  async execute(interaction) {
    const uid = interaction.user.id;
    prof.ensureUser(uid, interaction.user.username);
    return interaction.reply(buildView(uid));
  },

  async handleSelect(interaction) {
    const uid = interaction.user.id;
    const code = interaction.values[0];

    // 박스 개봉
    if (code.startsWith('box_')) {
      const r = items.openBox(uid, code);
      if (!r.ok) return interaction.update(buildView(uid));
      return interaction.update({ ...mergeResult(uid, boxText(r)) });
    }
    if (code === 'reset_ticket') {
      const r = items.useResetTicket(uid);
      return interaction.update(mergeResult(uid, r.ok ? '🔄 마카롱/알바/땅파기 오늘 횟수가 초기화됐어요!' : '보유하지 않았어요.'));
    }
    if (code === 'debt_clear') {
      const r = items.useDebtClear(uid);
      return interaction.update(mergeResult(uid, r.ok ? `🧾 빚 **${r.cleared.toLocaleString()}P** 을 전부 청산했어요!` : (r.reason === 'no_debt' ? '빚이 없어요.' : '보유하지 않았어요.')));
    }
    if (code === 'smith_hammer') {
      const r = items.useSmithHammer(uid);
      return interaction.update(mergeResult(uid, r.ok ? `🔨 내구도 **+${r.gain}** 회복! (${r.dur}/${r.maxdur})` : '보유하지 않았어요.'));
    }
    if (code === 'master_hammer') {
      const r = items.useMasterHammer(uid);
      return interaction.update(mergeResult(uid, r.ok ? `⚒️ 최대 내구도 영구 상승! 이제 **${r.maxdur}** 까지!` : (r.reason === 'maxed' ? `이미 최대치(${r.cap})예요.` : '보유하지 않았어요.')));
    }
    if (code === 'macaron_pass') {
      const r = macaron.macaronPass(uid);
      if (!r.ok) return interaction.update(mergeResult(uid, r.reason === 'none_left' ? '오늘 남은 굽기가 없어요.' : '패스권이 없어요.'));
      const g = Object.entries(r.grades).map(([k, v]) => `${k} ${v}`).join(', ') || '없음';
      return interaction.update(mergeResult(uid, `🎫 마카롱 패스권 사용 — ${r.processed}회 굽기! 획득: ${g} (경험치 +${r.expGain})`));
    }
    if (code === 'alba_pass') {
      const r = alba.albaPass(uid);
      if (!r.ok) return interaction.update(mergeResult(uid, r.reason === 'none_left' ? '오늘 남은 알바가 없어요.' : '패스권이 없어요.'));
      return interaction.update(mergeResult(uid, `🎟️ 알바 패스권 사용 — ${r.processed}회 처리! 순수익 **${r.netMoney.toLocaleString()}P** (경험치 +${r.expGain})`));
    }
    if (code === 'wallet' || code === 'thick_wallet') {
      if (!items.consumeWallet(uid, code)) return interaction.update(mergeResult(uid, '지갑이 없어요.'));
      const base = items.rollWallet(code);
      const embed = new EmbedBuilder().setColor(0xeab308).setTitle(`${inv.meta(code).emoji} ${inv.meta(code).name}`)
        .setDescription('지갑을 어떻게 할까요?\n🏠 **집으로** — 100% 획득\n🚔 **경찰서** — 50% 꽝 / 50% 2배');
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('bag_wallet_home').setLabel('집으로').setEmoji('🏠').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('bag_wallet_police').setLabel('경찰서').setEmoji('🚔').setStyle(ButtonStyle.Danger),
      );
      const msg = await interaction.update({ embeds: [embed], components: [row], fetchReply: true });
      walletPending.set(msg.id, { uid, code, base });
      setTimeout(() => walletPending.delete(msg.id), 120000);
      return;
    }
    if (code === 'paper' || code === 'stick') {
      const recipes = config.load('boxes').recipes[code];
      const have = inv.count(uid, code);
      const rows = [];
      let cur = new ActionRowBuilder();
      recipes.forEach((rec, i) => {
        if (cur.components.length === 5) { rows.push(cur); cur = new ActionRowBuilder(); }
        cur.addComponents(new ButtonBuilder().setCustomId(`bag_craft_${code}_${i}`)
          .setLabel(`${inv.meta(rec.out).name} (${rec.cost}개)`).setStyle(ButtonStyle.Secondary).setDisabled(have < rec.cost));
      });
      if (cur.components.length) rows.push(cur);
      const embed = new EmbedBuilder().setColor(0x6366f1).setTitle(`🔧 ${inv.meta(code).name} 제작`)
        .setDescription(`보유: **${have}개**\n만들 아이템을 고르세요.`);
      return interaction.update({ embeds: [embed], components: rows });
    }
    if (code === 'bankrupt_form') {
      return interaction.update(mergeResult(uid, '📑 파산신청서는 /파산 사용 시 쿨타임 없이 자동 소모돼요.'));
    }
    return interaction.update(buildView(uid));
  },

  async handleButton(interaction) {
    const uid = interaction.user.id;
    const id = interaction.customId;

    if (id === 'bag_wallet_home' || id === 'bag_wallet_police') {
      const p = walletPending.get(interaction.message.id);
      if (!p || p.uid !== uid) return interaction.reply({ content: '⌛ 만료됐어요.', flags: 64 }).catch(() => {});
      walletPending.delete(interaction.message.id);
      const r = items.applyWallet(uid, p.base, id === 'bag_wallet_home' ? 'home' : 'police');
      return interaction.update(mergeResult(uid, `${r.result} — **${r.payout > 0 ? '+' : ''}${r.payout.toLocaleString()}P**`));
    }
    if (id.startsWith('bag_craft_')) {
      const [, , material, idx] = id.split('_');
      const r = items.craft(uid, material, parseInt(idx, 10));
      if (!r.ok) return interaction.update(mergeResult(uid, r.reason === 'not_enough' ? `재료 부족 (${r.have}/${r.cost})` : '제작 실패'));
      return interaction.update(mergeResult(uid, `🔧 ${inv.meta(r.out).name} 제작 완료! (${inv.meta(material).name} -${r.cost}, 남은 ${r.left})`));
    }
    return interaction.update(buildView(uid));
  },

  _buildView: buildView,
};

// 결과 메시지 + 갱신된 가방 뷰 병합 (buildView 가 매번 새 EmbedBuilder 생성)
function mergeResult(uid, text) {
  const view = buildView(uid);
  view.embeds[0].setDescription(typeof text === 'string' ? `> ${text}` : null);
  return { embeds: view.embeds, components: view.components };
}
function boxText(r) {
  if (r.type === 'money')   return `📦 ${r.money.toLocaleString()}P 획득!`;
  if (r.type === 'bill')    return `📦 청구서... ${r.money.toLocaleString()}P`;
  if (r.type === 'macaron') return `📦 ${r.grade} 마카롱 ${r.qty.toLocaleString()}개!`;
  if (r.type === 'exp')     return `📦 ${r.track} 경험치 +${r.exp}`;
  if (r.type === 'item')    return `📦 ${inv.label(r.code)} 획득!`;
  return '📦 빈 상자였어요...';
}
