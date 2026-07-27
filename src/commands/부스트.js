'use strict';

const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { fmt, boostBreakdown } = require('../boost-format');
const { drawBoost } = require('../ui-canvas');

// ─── 부스트 기본값 (관리자 패널 '⚡ 부스트 설정'으로 bot_settings 조정 가능) ───
const DEFAULT_COST  = 100; // 기본 사용 비용 (P)
const DEFAULT_MULT  = 3;     // 기본 적립 배율
const DEFAULT_HOURS = 24;    // 기본 지속 시간

module.exports = {
  data: new SlashCommandBuilder()
    .setName('부스트')
    .setDescription('포인트로 24시간 적립률 부스트 (서버태그 보유 시 더 높게!)'),

  async execute(interaction) {
    const cfgRaw = (k) => { const x = queries.getSetting.get(k); return x && x.value ? x.value : null; };
    const BOOST_COST       = parseInt(cfgRaw('boost_cost'))         || DEFAULT_COST;
    const BOOST_MULTIPLIER = parseFloat(cfgRaw('boost_multiplier')) || DEFAULT_MULT;
    const BOOST_HOURS      = parseInt(cfgRaw('boost_hours'))        || DEFAULT_HOURS;

    const discordId = interaction.user.id;
    if (require('../freeze').isFrozen(discordId)) return interaction.reply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 }).catch(() => {});
    const username  = interaction.user.username;
    const nowSec    = Math.floor(Date.now() / 1000);

    // 계정 없으면 자동 생성
    if (!queries.getUser.get(discordId)) {
      queries.createUser.run(discordId, username);
    }
    const user = queries.getUser.get(discordId);

    // ─── 이미 부스트 중이면 거부 (본인만 보이게) ───
    const existing = queries.getBoost.get(discordId);
    if (existing && existing.expires_at > nowSec) {
      const remain = existing.expires_at - nowSec;
      const h = Math.floor(remain / 3600);
      const m = Math.floor((remain % 3600) / 60);
      const embed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('⚡ 이미 부스트 중!')
        .setDescription(
          `지금 적립률 부스트가 활성화돼 있어요.\n` +
          `**${h}시간 ${m}분** 뒤(<t:${existing.expires_at}:R>)에 만료되면 다시 사용할 수 있어요!`
        )
        .setTimestamp();
      return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    }

    // ─── 잔액 부족 거부 (본인만 보이게) ───
    if (user.balance < BOOST_COST) {
      const embed = new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle('❌ 포인트 부족')
        .setDescription(
          `부스트 사용에는 **${BOOST_COST.toLocaleString()}P**가 필요해요.\n` +
          `현재 잔액: **${user.balance.toLocaleString()}P**`
        )
        .setTimestamp();
      return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    }

    // ─── 통과 → 공개 응답 ───
    try { await interaction.deferReply(); } catch { return; }

    // 서버태그 보유 여부 판정 (개인화 안내용)
    // 배율은 실제 적립 순간마다 실시간 계산됨 — 여기서 구한 값은 안내 표시용
    let tagMult         = 1;
    let tagBonusEnabled = true;
    let tagBonusMult    = 1.5;
    try {
      const te = queries.getSetting.get('tag_bonus_enabled');
      tagBonusEnabled = !te || te.value !== '0';
      const mr = queries.getSetting.get('tag_bonus_multiplier');
      if (mr) tagBonusMult = parseFloat(mr.value) || 1.5;
      if (tagBonusEnabled) {
        const guildId = process.env.GUILD_ID;
        const u = await interaction.client.users.fetch(discordId, { force: true });
        if (guildId && u?.primaryGuild?.identityEnabled === true &&
            u.primaryGuild.identityGuildId === guildId) {
          tagMult = tagBonusMult;
        }
      }
    } catch (e) {
      console.error('[Boost] 태그 판정 실패:', e.message);
    }
    const effMult   = tagMult * BOOST_MULTIPLIER;
    const multLabel = fmt(effMult);
    const potLabel  = fmt(tagBonusMult * BOOST_MULTIPLIER); // 태그 달면 도달하는 배율

    let _btMult = 1; try { _btMult = require('../title-badge').effval(db, discordId, 'boost_time_mult') || 1; } catch (_) {} // 칭호 부스트 지속 연장
    const expiresAt = nowSec + Math.floor(BOOST_HOURS * 3600 * _btMult);

    // ─── 차감 + 부스트 등록 (원자적 트랜잭션) ───
    try {
      db.transaction(() => {
        db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(BOOST_COST, discordId);
        const updated = queries.getUser.get(discordId);
        queries.logTransaction.run(user.id, 'boost', -BOOST_COST, updated.balance, `적립률 부스트 ${BOOST_HOURS}시간`, null);
        queries.setBoost.run(discordId, expiresAt, BOOST_MULTIPLIER);
      })();
    } catch (e) {
      console.error('[Boost] 부스트 처리 실패:', e.message);
      return interaction.editReply({ content: '⚠️ 부스트 처리 중 오류가 발생했어요. 잠시 후 다시 시도해주세요.' }).catch(() => {});
    }

    const after = queries.getUser.get(discordId);

    const nick = (interaction.member && interaction.member.displayName) || username;
    const avatarUrl = (interaction.member && interaction.member.displayAvatarURL)
      ? interaction.member.displayAvatarURL({ extension: 'png', size: 128 })
      : interaction.user.displayAvatarURL({ extension: 'png', size: 128 });
    try {
      const buf = await drawBoost({ discord_id: discordId,
        username: nick, avatarUrl, titles: require('../challenge').getTitles(discordId), isOwner: discordId === '1476855845454217399', isAdmin: !!(interaction.member && ['1513554970316898530','1513554970316898532','1513554970316898533','1513554970316898528'].some(r => interaction.member.roles.cache.has(r))),
        cost: BOOST_COST, hours: BOOST_HOURS, multLabel,
        breakdown: boostBreakdown(tagMult, BOOST_MULTIPLIER),
        expiresSec: expiresAt, balance: after.balance,
        hasTag: tagMult > 1, potLabel,
      });
      return interaction.editReply({ content: `<@${discordId}>`, files: [new AttachmentBuilder(buf, { name: 'boost.png' })], allowedMentions: { users: [discordId] } }).catch(() => {});
    } catch (e) {
      console.error('[Boost] 캔버스 실패:', e.message);
      return interaction.editReply({ content: `⚡ <@${discordId}> 적립률 부스트 발동! **${multLabel}배** · ${BOOST_HOURS}시간` }).catch(() => {});
    }
  },
};
