'use strict';

// ─────────────────────────────────────────────────────────────
//  칭호 강화 / 리롤 — 독립 커맨드(/칭호강화 · /칭호리롤)용 공용 로직
//   · 상점 collector 방식(awaitMessageComponent) 폐기 → 일반 버튼 핸들러로
//   · 확인 임베드는 각 커맨드 execute → start*()
//   · 확인 버튼(titleenhance_/titlereroll_)은 index.js isButton → handleButton()
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db, queries } = require('./database');
const tb = require('./title-badge');

function priceOf(type) {
  try { const r = db.prepare('SELECT price FROM shop_items WHERE item_type = ? ORDER BY id LIMIT 1').get(type); if (r) return r.price; } catch (_) {}
  return type === 'title_enhance' ? 5000 : 3000;
}

// ── /칭호강화 : 확인 임베드 ──
async function startEnhance(interaction) {
  const uid = interaction.user.id;
  const buyer = queries.getUser.get(uid);
  if (!buyer) return interaction.reply({ content: '❌ 미가입 계정입니다.', flags: 64 }).catch(() => {});
  const grant = tb.getPrimaryTitleGrant(db, uid);
  if (!grant) return interaction.reply({ content: '❌ 커스텀 칭호가 없어요.\n🎰 **통합복권** 에서 칭호를 먼저 획득한 뒤 사용할 수 있어요!', flags: 64 }).catch(() => {});
  const cnt = tb.titleEffectCount(db, uid), maxN = tb.maxTitleEffects(db);
  if (cnt >= maxN) return interaction.reply({ content: `❌ 이미 효과가 최대치(**${cnt}/${maxN}종**)라 더 강화할 수 없어요.`, flags: 64 }).catch(() => {});
  const price = priceOf('title_enhance');
  if (buyer.balance < price) return interaction.reply({ content: `❌ 포인트 부족!\n필요: **${price.toLocaleString()}P** | 보유: **${buyer.balance.toLocaleString()}P**`, flags: 64 }).catch(() => {});
  const okPct = Math.round(tb.enhanceChance(db, cnt) * 100);
  const emb = new EmbedBuilder().setColor(0x5865f2).setTitle('⚔️ 칭호 강화 확인')
    .setDescription(`**${price.toLocaleString()}P** 를 사용해 칭호를 강화할까요?\n\n🎯 성공확률 **${okPct}%** · 실패해도 포인트는 소모돼요.\n📜 현재 효과 ${cnt}/${maxN}종`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('titleenhance_confirm').setLabel('강화하기').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('titleenhance_cancel').setLabel('취소').setStyle(ButtonStyle.Secondary),
  );
  return interaction.reply({ embeds: [emb], components: [row], flags: 64 }).catch(() => {});
}

// ── /칭호리롤 : 확인 임베드 ──
async function startReroll(interaction) {
  const uid = interaction.user.id;
  const buyer = queries.getUser.get(uid);
  if (!buyer) return interaction.reply({ content: '❌ 미가입 계정입니다.', flags: 64 }).catch(() => {});
  const grant = tb.getPrimaryTitleGrant(db, uid);
  if (!grant) return interaction.reply({ content: '❌ 커스텀 칭호가 없어요.\n🎰 **통합복권** 에서 칭호를 먼저 획득한 뒤 사용할 수 있어요!', flags: 64 }).catch(() => {});
  const price = priceOf('title_reroll');
  if (buyer.balance < price) return interaction.reply({ content: `❌ 포인트 부족!\n필요: **${price.toLocaleString()}P** | 보유: **${buyer.balance.toLocaleString()}P**`, flags: 64 }).catch(() => {});
  const emb = new EmbedBuilder().setColor(0xf59e0b).setTitle('🎲 칭호 리롤 확인')
    .setDescription(`**${price.toLocaleString()}P** 를 사용해 칭호를 리롤할까요?\n\n⚠️ **현재 배지·효과가 전부 초기화**되고 새로 굴려요!\n(레인보우 등 높은 등급도 날아가니 신중하게!)`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('titlereroll_confirm').setLabel('리롤하기').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('titlereroll_cancel').setLabel('취소').setStyle(ButtonStyle.Secondary),
  );
  return interaction.reply({ embeds: [emb], components: [row], flags: 64 }).catch(() => {});
}

// ── 확인 버튼 처리 (index.js isButton) ──
async function handleButton(interaction) {
  const cid = interaction.customId;
  const uid = interaction.user.id;
  if (cid === 'titleenhance_cancel' || cid === 'titlereroll_cancel') {
    return interaction.update({ content: '❌ 취소했어요.', embeds: [], components: [] }).catch(() => {});
  }
  const isEnhance = cid === 'titleenhance_confirm';
  const type  = isEnhance ? 'title_enhance' : 'title_reroll';
  const price = priceOf(type);

  // 재검사 (확인 대기 중 상태 변동 대비)
  const grant = tb.getPrimaryTitleGrant(db, uid);
  if (!grant) return interaction.update({ content: '❌ 커스텀 칭호가 없어요.', embeds: [], components: [] }).catch(() => {});
  if (isEnhance) {
    const cnt = tb.titleEffectCount(db, uid), maxN = tb.maxTitleEffects(db);
    if (cnt >= maxN) return interaction.update({ content: `❌ 이미 효과가 최대치(${cnt}/${maxN}종)입니다.`, embeds: [], components: [] }).catch(() => {});
  }
  const buyer = queries.getUser.get(uid);
  if (!buyer || buyer.balance < price) return interaction.update({ content: `❌ 포인트가 부족해요! (필요 ${price.toLocaleString()}P)`, embeds: [], components: [] }).catch(() => {});

  // 차감 + 적용 (원자적). 강화 실패해도 포인트 소모.
  let result;
  db.transaction(() => {
    db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(price, uid);
    const upd = queries.getUser.get(uid);
    queries.logTransaction.run(buyer.id, 'shop_purchase', -price, upd.balance, `${isEnhance ? '칭호 강화권' : '칭호 리롤권'} 사용`, type);
    result = isEnhance ? tb.enhanceTitle(db, uid) : tb.rerollTitle(db, uid);
  })();
  const balance = queries.getUser.get(uid).balance;
  if (!result || !result.ok) {
    return interaction.update({ content: '❌ 처리 중 오류가 발생했어요. 관리자에게 문의해주세요.', embeds: [], components: [] }).catch(() => {});
  }

  const emb = new EmbedBuilder().setTimestamp();
  let pubTitle, pubDesc, pubColor;
  if (isEnhance && result.success) {
    const line    = tb.effectText(result.addedKey, result.addedVal);
    const all     = tb.getTitleEffects(db, uid);
    const allText = Object.entries(all).map(([k, v]) => tb.effectText(k, v)).filter(Boolean).join(' · ') || '없음';
    pubColor = 0x57f287;
    emb.setColor(pubColor).setTitle('⚔️ 칭호 강화 성공!')
      .setDescription(`**[${result.grade}]** 새 능력 획득! ✨\n\n➕ **${line}**\n\n📜 현재 효과 (${result.count}/${result.max}종): ${allText}\n💸 사용 ${price.toLocaleString()}P · 잔액 ${balance.toLocaleString()}P`);
    pubTitle = '⚔️ 칭호 강화 성공!';
    pubDesc  = `<@${uid}> 님이 **[${result.grade}]** 새 능력을 획득했어요! ✨\n➕ **${line}**\n📜 현재 효과 **${result.count}/${result.max}종**`;
  } else if (isEnhance) {
    const pct = Math.round(result.chance * 100);
    pubColor = 0xed4245;
    emb.setColor(pubColor).setTitle('💥 칭호 강화 실패...')
      .setDescription(`아쉽게도 강화에 실패했어요 (성공확률 ${pct}%). 😢\n기존 효과는 그대로 유지돼요.\n\n📜 현재 효과: ${result.count}/${result.max}종\n💸 사용 ${price.toLocaleString()}P · 잔액 ${balance.toLocaleString()}P`);
    pubTitle = '💥 칭호 강화 실패...';
    pubDesc  = `<@${uid}> 님이 칭호 강화(성공확률 ${pct}%)를 시도했지만 실패했어요... 😢`;
  } else {
    const roll       = result.roll;
    const beforeTier = tb.tierInfo(result.before.tier);
    const afterTier  = tb.tierInfo(roll.badge_tier);
    const afterEff   = Object.entries(roll.effects || {}).map(([k, v]) => tb.effectText(k, v)).filter(Boolean).join(' · ') || '없음';
    pubColor = 0xa855f7;
    emb.setColor(pubColor).setTitle('🎲 칭호 리롤 완료!')
      .setDescription(`**[${roll.grade}]** 등급으로 다시 굴렸어요!\n\n🔄 이전: ${beforeTier ? beforeTier.name : '없음'} 배지 · 효과 ${result.before.keys.length}종\n✨ 이후: **${afterTier ? afterTier.name : '없음'}** 배지 · ${afterEff}\n\n💸 사용 ${price.toLocaleString()}P · 잔액 ${balance.toLocaleString()}P`);
    pubTitle = '🎲 칭호 리롤!';
    pubDesc  = `<@${uid}> 님이 칭호를 **[${roll.grade}]** 등급으로 다시 굴렸어요!\n✨ **${afterTier ? afterTier.name : '없음'}** 배지 · ${afterEff}`;
  }

  await interaction.update({ embeds: [emb], components: [] }).catch(() => {});

  // 공개 공지 (성공/실패/리롤 무조건)
  const pubEmb = new EmbedBuilder().setColor(pubColor).setTitle(pubTitle).setDescription(pubDesc).setTimestamp();
  const chRow = queries.getSetting.get('lotto_announce_channel');
  let targetCh = null;
  if (chRow && chRow.value) targetCh = await interaction.client.channels.fetch(chRow.value).catch(() => null);
  if (!targetCh) targetCh = interaction.channel;
  targetCh?.send({ embeds: [pubEmb], allowedMentions: { users: [uid] } }).catch(() => {});
}

module.exports = { startEnhance, startReroll, handleButton };
