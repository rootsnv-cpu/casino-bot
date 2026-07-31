'use strict';

const { EmbedBuilder } = require('discord.js');
const { db, queries } = require('./database');

const DISBOARD_ID    = '302050872383242240';
const DEFAULT_REWARD = 50;

// Disboard 성공 임베드 마커 (한글/영어). 쿨다운·실패 응답에는 없음.
const SUCCESS_MARKERS = ['서버 갱신 완료', 'bump done', '서버를 끌어올렸'];

function isEnabled() {
  const r = queries.getSetting.get('bump_enabled');
  return !r || r.value !== '0';
}
function getReward() {
  const r = queries.getSetting.get('bump_reward');
  return r ? (parseInt(r.value) || DEFAULT_REWARD) : DEFAULT_REWARD;
}
// 연속 범프 보너스: 누적 N회마다 지급 (0 = 끄기)
function getStreakEvery() {
  const r = queries.getSetting.get('bump_streak_every');
  const n = r ? parseInt(r.value) : 5;
  return Number.isFinite(n) && n >= 0 ? n : 5;
}
function getStreakBonus() {
  const r = queries.getSetting.get('bump_streak_bonus');
  const n = r ? parseInt(r.value) : 100;
  return Number.isFinite(n) && n >= 0 ? n : 100;
}

// ─── Disboard 성공 bump 여부 판정 ───
function isBumpSuccess(message) {
  const embeds = message.embeds || [];
  for (const e of embeds) {
    const text = ((e.description || '') + ' ' + (e.title || '')).toLowerCase();
    for (const marker of SUCCESS_MARKERS) {
      if (text.includes(marker.toLowerCase())) return true;
    }
  }
  return false;
}

// ─── 범프 보상 지급 ───
function giveBumpReward(discordId, username, messageId, reward) {
  return db.transaction(() => {
    let user = queries.getUser.get(discordId);
    if (!user) {
      queries.createUser.run(discordId, username);
      user = queries.getUser.get(discordId);
    }
    let bankShort = false;
    if (require('./bank').spendBankFund(db, queries, reward, `범프 보상 (${discordId})`, 'bank_bump_out')) {
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(reward, discordId);
    } else { bankShort = true; reward = 0; }
    let updated = queries.getUser.get(discordId);
    if (reward > 0) queries.logTransaction.run(updated.id, 'bump_reward', reward, updated.balance, '범프 보상', messageId);
    queries.addBump.run(discordId, messageId, 'disboard', reward);

    // ── 연속 범프 보너스 (누적 N회마다) ──
    const count = db.prepare('SELECT COUNT(*) AS cnt FROM bump_log WHERE discord_id = ?').get(discordId).cnt;
    const every = getStreakEvery();
    let bonus = 0;
    if (every > 0 && count > 0 && count % every === 0) {
      bonus = getStreakBonus();
      if (bonus > 0) {
        if (require('./bank').spendBankFund(db, queries, bonus, `범프 누적보너스 (${discordId})`, 'bank_bump_out')) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(bonus, discordId);
          updated = queries.getUser.get(discordId);
          queries.logTransaction.run(updated.id, 'bump_streak_bonus', bonus, updated.balance, `범프 누적 ${count}회 보너스`, messageId);
        } else { bankShort = true; bonus = 0; }
      }
    }
    return { balance: updated.balance, count, bonus, bankShort };
  })();
}

// ─── messageCreate 핸들러 ───
async function handleBumpMessage(client, message) {
  try {
    if (!message || !message.author || message.author.id !== DISBOARD_ID) return;
    if (!isEnabled()) return;
    if (!isBumpSuccess(message)) return;

    // 중복 지급 방지
    if (queries.getBumpByMsg.get(message.id)) return;

    // 실행자 추적 (슬래시 커맨드 응답 메타데이터)
    const bumper = message.interactionMetadata?.user || message.interaction?.user;
    if (!bumper) {
      console.warn('[Bump] 성공 감지했으나 실행자를 찾을 수 없음 msg:', message.id);
      return;
    }

    let reward = getReward();
    try { reward = Math.floor(reward * (require('./title-badge').effval(db, bumper.id, 'bump_mult') || 1)); } catch (_) {} // 칭호 범프 보너스
    const { balance, count, bonus, bankShort } = giveBumpReward(bumper.id, bumper.username, message.id, reward);
    if (bankShort) {
      await message.channel.send({ content: `<@${bumper.id}> 🚀 범프 감사합니다! 하지만 💸 운영기금이 부족해 범프 보상을 지급하지 못했어요. 게임·활동으로 자금을 채워주세요!`, allowedMentions: { users: [bumper.id] } }).catch(() => {});
      return;
    }

    // 셀프 대출 자동 상환 (보상+보너스의 설정 비율)
    const bankLoanMod = require('./bank-loan');
    const loanRepay = bankLoanMod.autoRepay(bumper.id, reward + bonus, '범프 보상');
    const finalBalance = loanRepay ? queries.getUser.get(bumper.id).balance : balance;

    const bonusLine = bonus > 0
      ? `\n🔥 누적 범프 **${count}회** 달성! 보너스 **+${bonus.toLocaleString()}P** 추가 지급!\n`
      : '';
    const embed = new EmbedBuilder()
      .setColor(0x8b5cf6)
      .setTitle('🚀 범프 감사합니다!')
      .setDescription(
        `<@${bumper.id}>님 덕분에 서버가 끌어올려졌어요!\n` +
        `범프 보상 **${reward.toLocaleString()}P**가 지급되었습니다! 🎉\n` +
        bonusLine +
        bankLoanMod.autoRepayLine(loanRepay) +
        `\n💰 현재 잔액: **${finalBalance.toLocaleString()} P**`
      )
      .setTimestamp();

    await message.channel.send({
      content: `<@${bumper.id}>`,
      embeds: [embed],
      allowedMentions: { users: [bumper.id] },
    }).catch(() => {});

    console.log(`[Bump] 범프 보상 지급: ${bumper.username} (${bumper.id}) +${reward}P (누적 ${count}회${bonus > 0 ? `, 보너스 +${bonus}P` : ''})`);
  } catch (e) {
    console.error('[Bump] 처리 실패:', e.message);
  }
}

module.exports = { handleBumpMessage, isBumpSuccess, DISBOARD_ID };
