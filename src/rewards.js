'use strict';

const { EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { db, queries, runWithGuild, currentGuild } = require('./database');
const { boostBreakdown } = require('./boost-format');
const { drawChatWin } = require('./ui-canvas');
const { chargeGameTax, BANK_BOT_ID } = require('./bank');
const { ownerTimeoutImmune } = require('./owner-immune');

// ─── 포인트 적립 제외 채널 (블랙리스트) ───
const REWARD_BLACKLIST_CHANNELS = new Set(['1501216584830816387', '1513554971222872109']);
// 착용 시 /부스트 효과가 상시 적용되는 역할 (/부스트 활성화와 곱연산으로 중복 적용)
const BOOST_ROLE_ID = '1527118770722570360';
// DB(allowed_channels type='blacklist') 적립 제외 채널 캐시 — 길드별 (30초 TTL)
const _blCache = new Map(); // guildId → { set, at }

class RewardManager {
  constructor(client = null) {
    this.client        = client;
    this.chatCooldowns    = new Map(); // discordId → lastRewardTimestamp
    this.voiceSessions    = new Map(); // discordId → { username, joinTime }
    this.jackpotCooldowns = new Map(); // discordId → lastJackpotAttemptTimestamp
    this._voiceTimer   = null;
  }

  // ─── 설정 조회 ───
  getChatPoints()    { const r = queries.getSetting.get('chat_reward');           return r ? (parseInt(r.value) || 0) : 0; }
  getVoicePoints()   { const r = queries.getSetting.get('voice_reward');          return r ? (parseInt(r.value) || 0) : 0; }
  // 음성 지급 주기(초). 설정 없으면 60(기존 1분 동작 보존). 길드별로 늘려 쿨 효과(예: 180=3분마다 지급).
  getVoiceIntervalSec() { const r = queries.getSetting.get('voice_reward_interval_sec'); return r ? (parseInt(r.value) || 60) : 60; }
  // 마이크 꺼짐(음소거) 시 음성 적립 차단 여부. '1'이면 ON, 없음/그 외 = OFF(기존 동작 보존, 길드 opt-in).
  voiceRequireMic() { const r = queries.getSetting.get('voice_require_mic'); return !!r && r.value === '1'; }
  isChatEnabled()    { const r = queries.getSetting.get('chat_reward_enabled');   return !r || r.value !== '0'; }
  isVoiceEnabled()   { const r = queries.getSetting.get('voice_reward_enabled');  return !r || r.value !== '0'; }

  // ─── 채팅 잭팟 설정 ───
  isJackpotEnabled()     { const r = queries.getSetting.get('chat_jackpot_enabled');     return !r || r.value !== '0'; }
  getJackpotChance()     { const r = queries.getSetting.get('chat_jackpot_chance');      return r ? (parseFloat(r.value) || 0.02) : 0.02; }
  getJackpotMax()        { const r = queries.getSetting.get('chat_jackpot_max');         return r ? (parseInt(r.value) || 10) : 10; }
  getJackpotMin()        { const r = queries.getSetting.get('chat_jackpot_min');         return r ? (parseInt(r.value) || 1) : 1; }
  getJackpotCooldownMs() { const r = queries.getSetting.get('chat_jackpot_cooldown_ms'); return r ? (parseInt(r.value) || 60000) : 60000; }

  // ─── 채널 화이트리스트 캐시 ───
  _getAllowedChatChannels() {
    try {
      const rows = queries.getAllowedChannels.all();
      if (rows.length === 0) return null; // 없으면 전체 허용
      const chatRows = rows.filter(r => r.channel_type === 'chat' || r.channel_type === 'both');
      if (chatRows.length === 0) return null; // chat/both 채널 없으면 전체 허용
      return new Set(chatRows.map(r => r.channel_id));
    } catch { return null; }
  }

  _getAllowedVoiceChannels() {
    try {
      const rows = queries.getAllowedChannels.all();
      if (rows.length === 0) return null;
      const voiceRows = rows.filter(r => r.channel_type === 'voice' || r.channel_type === 'both');
      if (voiceRows.length === 0) return null; // voice/both 채널 없으면 전체 허용
      return new Set(voiceRows.map(r => r.channel_id));
    } catch { return null; }
  }

  // ─── 채팅 보상 (1분 쿨다운) ───
  async onMessage(message) {
    if (message.author.bot || !message.guild) return;
    if (require('./freeze').isFrozen(message.author.id)) return;

    // ─── 채팅 잭팟 (채팅보상과 독립적으로 판정) ───
    this._tryJackpot(message);

    if (!this.isChatEnabled()) return;
    const points = this.getChatPoints();
    if (points <= 0) return;

    // 블랙리스트 채널 차단
    if (this._isBlacklisted(message.channelId)) return;

    // 채널 화이트리스트 체크
    const allowed = this._getAllowedChatChannels();
    if (allowed !== null && !allowed.has(message.channelId)) return;

    const discordId = message.author.id;
    const now       = Date.now();
    const last      = this.chatCooldowns.get(discordId) || 0;
    if (now - last < 60000) return;

    this.chatCooldowns.set(discordId, now);
    const tagMult   = await this._getTagMultiplier(discordId, message.author);
    const boostMult = this._getBoostMultiplier(discordId, message.member);
    this._givePoints(discordId, message.author.username, points, 'chat_reward', '채팅 활동 보상', tagMult * boostMult * (require('./newbie').isNewbie(discordId) ? require('./newbie').NEWBIE_MULT : 1));
  }

  // ─── 채팅 잭팟 판정 (확률 당첨, 쿨다운으로 도배 방지) ───
  async _tryJackpot(message) {
    try {
      if (!this.isJackpotEnabled()) return;

      // 잭팟 전용 채널 제한: jackpot_channel 설정 시 해당 채널에서만 당첨
      const jc = queries.getSetting.get('jackpot_channel');
      if (jc && jc.value && message.channelId !== jc.value) return;

      // 블랙리스트 / 화이트리스트 채널 (채팅보상과 동일 정책)
      if (this._isBlacklisted(message.channelId)) return;
      const allowed = this._getAllowedChatChannels();
      if (allowed !== null && !allowed.has(message.channelId)) return;

      const discordId = message.author.id;

      // 가입자만 (미가입자는 당첨 무효)
      const user = queries.getUser.get(discordId);
      if (!user) return;

      // 쿨다운 체크 — 도배해도 쿨다운당 1회만 확률 굴림
      const now  = Date.now();
      let cd     = this.getJackpotCooldownMs();
      try { cd = Math.floor(cd * (1 - Math.min(0.9, require('./title-badge').effval(db, discordId, 'jackpot_cd_cut') || 0))); } catch (_) {} // 칭호 잭팟 쿨타임 감소
      const last = this.jackpotCooldowns.get(discordId) || 0;
      if (now - last < cd) return;
      this.jackpotCooldowns.set(discordId, now); // 당첨 여부와 무관하게 시도 시점 갱신

      // 확률 판정 (+ 칭호 잭팟 확률 보너스)
      let _jcb = 0; try { _jcb = (require('./title-badge').effval(db, discordId, 'jackpot_chance_bonus') || 0) / 100; } catch (_) {}
      if (Math.random() >= this.getJackpotChance() + _jcb) return;

      // 당첨! 1 ~ max 랜덤 (min~max)
      let min = this.getJackpotMin();
      try { min = Math.floor(min * (require('./title-badge').effval(db, discordId, 'jackpot_min_up') || 1)); } catch (_) {} // 칭호 잭팟 최소당첨금 상향
      const max = Math.max(min, this.getJackpotMax());
      const baseAmount = min + Math.floor(Math.random() * (max - min + 1));

      // 서버태그 배율 × /부스트 × 역할부스트 — 셋 다 잭팟 당첨금에 반영 (구분 표시용 parts)
      const tagMult     = await this._getTagMultiplier(discordId, message.author);
      const boostParts  = this._getBoostParts(discordId, message.member);
      const boostMult   = boostParts.timeMult * boostParts.roleMult * (boostParts.titleMult || 1);
      const jackpotMult = tagMult * boostMult;
      let jpMult = 1; try { jpMult = require('./title-badge').effval(db, discordId, 'jackpot_mult') || 1; } catch (_) {} // 칭호 잭팟 당첨금 부스트
      const amount      = Math.floor(baseAmount * jackpotMult * jpMult);

      // 잭팟 당첨금은 운영기금에서 지급 (부족 시 당첨 무효 + 안내, 제로섬)
      if (!require('./bank').spendBankFund(db, queries, amount, `채팅잭팟 당첨 (${discordId})`, 'bank_jackpot_out')) {
        await message.channel.send({ content: `<@${discordId}> 🎰 잭팟에 당첨됐지만 💸 운영기금이 부족해 지급하지 못했어요! 게임·활동으로 자금이 채워지면 다시 지급됩니다.`, allowedMentions: { users: [discordId] } }).catch(() => {});
        console.log('[Jackpot] ' + discordId + ' 당첨 but 운영기금 부족 미지급 (' + amount + 'P)');
        return;
      }
      this._givePoints(discordId, message.author.username, amount, 'chat_jackpot', '채팅 잭팟 당첨');
      this._tryItemDrop(message, discordId); // 잭팟 당첨 시 특별 확률로 탐아권/방어권 드랍

      // 셀프 대출 자동 상환 (당첨금의 설정 비율)
      const bankLoanMod = require('./bank-loan');
      const loanRepay = bankLoanMod.autoRepay(discordId, amount, '채팅 잭팟');

      const hasBonus = jackpotMult > 1 || jpMult > 1; // 서버태그/부스트/칭호효과
      const nick = (message.member && message.member.displayName) || message.author.username;
      const avatarUrl = (message.member && message.member.displayAvatarURL)
        ? message.member.displayAvatarURL({ extension: 'png', size: 128 })
        : message.author.displayAvatarURL({ extension: 'png', size: 128 });
      /* 잭팟 당첨 캔버스 공지 채널: jackpot_announce_channel 설정 시 그 채널로 전송(발동=메인채팅방과 분리) */
      let annCh = message.channel;
      try {
        const jac = queries.getSetting.get('jackpot_announce_channel');
        if (jac && jac.value && jac.value !== message.channelId) {
          const c = await message.client.channels.fetch(jac.value).catch(() => null);
          if (c) annCh = c;
        }
      } catch (_) {}
      try {
        const buf = await drawChatWin({ discord_id: discordId,
          username:  nick,
          avatarUrl,
          titles: require('./challenge').getTitles(discordId), // 대표 칭호 배지
          amount, baseAmount, hasBonus,
          bonusText: hasBonus ? [boostBreakdown(tagMult, boostParts.timeMult, boostParts.roleMult, boostParts.titleMult), jpMult > 1 ? `🎖️칭호잭팟 +${Math.round((jpMult - 1) * 100)}%` : ''].filter(Boolean).join(' · ') : '',
          loan: loanRepay, // 대출 자동상환 캔버스에 표시
        });
        await annCh.send({
          content: `<@${discordId}>`,
          files: [new AttachmentBuilder(buf, { name: 'chatwin.png' })],
          allowedMentions: { users: [discordId] },
        }).catch(() => {});
      } catch (e) {
        console.error('[Jackpot] 캔버스 실패, 텍스트 폴백:', e.message);
        await annCh.send({
          content: `🎉 <@${discordId}> 채팅포인트 **+${amount.toLocaleString()}P** 당첨!`,
          allowedMentions: { users: [discordId] },
        }).catch(() => {});
      }

      console.log(`[Jackpot] ${message.author.username} (${discordId}) +${amount}P 당첨`);
    } catch (e) {
      console.error('[Jackpot] 판정 실패:', e.message);
    }
  }

  // ─── 보이스 입장 ───
  onVoiceJoin(discordId, username, channelId, member = null, guildId = null) {
    if (!this.voiceSessions.has(discordId)) {
      // guildId 미지정 시 현재 컨텍스트(voiceStateUpdate 핸들러)에서 캡처
      const gid = guildId || currentGuild();
      this.voiceSessions.set(discordId, { username, channelId, joinTime: Date.now(), lastPay: Date.now(), member, guildId: gid });
      console.log(`[Reward] 보이스 입장: ${username}`);
    }
  }

  // ─── 보이스 퇴장 ───
  onVoiceLeave(discordId) {
    const session = this.voiceSessions.get(discordId);
    if (!session) return;
    this.voiceSessions.delete(discordId);
    console.log(`[Reward] 보이스 퇴장: ${session.username}`);
  }

  // ─── 보이스 타이머 (1분마다 지급) ───
  startVoiceTimer() {
    if (this._voiceTimer) return;
    this._voiceTimer = setInterval(async () => {
      if (this.voiceSessions.size === 0) return;
      let paid = 0;
      // 세션마다 해당 길드 컨텍스트에서 설정/지급 (길드별 격리)
      for (const [discordId, session] of this.voiceSessions) {
        await runWithGuild(session.guildId, async () => {
          if (!this.isVoiceEnabled()) return;
          const points = this.getVoicePoints();
          if (points <= 0) return;
          if (this._isBlacklisted(session.channelId)) return;
          const allowed = this._getAllowedVoiceChannels();
          if (allowed !== null && session.channelId && !allowed.has(session.channelId)) return;
          // 음성 상태 게이트: 헤드셋(소리) 끄면 적립 중단(켜면 다음 틱 자동 재개) + 채널에 혼자면 스킵
          const _vs = this.client?.guilds.cache.get(session.guildId)?.voiceStates.cache.get(discordId);
          if (_vs) {
            if (_vs.selfDeaf || _vs.serverDeaf) return;                         // 소리 끔 = 방치 → 미지급
            if (this.voiceRequireMic() && (_vs.selfMute || _vs.serverMute)) return; // 마이크 끔 = 미지급(길드 opt-in)
            const _ch = _vs.channel;
            if (_ch && _ch.members.filter(m => !m.user.bot).size < 2) return;   // 채널에 혼자 → 미지급
          }
          // 지급 주기 게이트: 마지막 지급 후 interval(기본 60초) 경과 시 1회 지급.
          //   방치/소리끔으로 위에서 return 된 틱은 lastPay 를 밀지 않아 주기가 누적되지 않음(활동한 시간만 카운트).
          const _intervalMs = this.getVoiceIntervalSec() * 1000;
          if (Date.now() - (session.lastPay || session.joinTime || 0) < _intervalMs) return;
          session.lastPay = Date.now();
          const tagMult   = await this._getTagMultiplier(discordId, session.member?.user);
          const boostMult = this._getBoostMultiplier(discordId, session.member);
          this._givePoints(discordId, session.username, points, 'voice_reward', '보이스 활동 보상', tagMult * boostMult * (require('./newbie').isNewbie(discordId) ? require('./newbie').NEWBIE_MULT : 1));
          try { queries.addVoiceMinutes.run(Math.max(1, Math.round(this.getVoiceIntervalSec() / 60)), discordId); } catch (_) {} // 레벨: 음성 랭킹용 체류분 적산
          paid++;
        });
      }
      if (paid > 0) console.log(`[Reward] 보이스 ${paid}명 지급`);
    }, 60000);
    console.log('[Reward] 보이스 타이머 시작');
  }

  stopVoiceTimer() {
    if (this._voiceTimer) { clearInterval(this._voiceTimer); this._voiceTimer = null; }
  }

  // ─── 포인트 지급 내부 함수 ───
  _givePoints(discordId, username, amount, type, desc, multiplier = 1) {
    const finalAmount = Math.floor(amount * multiplier);
    try {
      db.transaction(() => {
        const user = queries.getUser.get(discordId);
        if (!user) return; // 미가입자 스킵
        db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(finalAmount, discordId);
        const updated = queries.getUser.get(discordId);
        queries.logTransaction.run(user.id, type, finalAmount, updated.balance, desc, null);
      })();
      // 잭팟 당첨분에서만 5% 운영기금 세금 (채팅/보이스 일반 적립 제외)
      if (type === 'chat_jackpot') chargeGameTax(db, queries, discordId, finalAmount);
    } catch (e) {
      console.error('[Reward] 포인트 지급 실패:', e.message);
    }
  }

  // ─── 잭팟 특별 드랍: 당첨 시 낮은 확률로 1분 탐아권/방어권 지급 (파밍용) ───
  //   설정: jackpot_timeout_chance / jackpot_defense_chance (%, 0=끄기) — 각각 독립 판정
  _tryItemDrop(message, discordId) {
    try {
      const tChance = parseFloat((queries.getSetting.get('jackpot_timeout_chance') || {}).value) || 0;
      const dChance = parseFloat((queries.getSetting.get('jackpot_defense_chance') || {}).value) || 0;
      if (tChance <= 0 && dChance <= 0) return;
      if (!queries.getUser.get(discordId)) return; // 미가입 스킵

      // 특정 칭호 역할(1524416172836261908) 보유 시 아이템 드랍 확률 +3%p
      let dropBonus = 0;
      try { if (message.member && message.member.roles.cache.has('1524416172836261908')) dropBonus = 3; } catch {}
      // 커스텀 칭호 드랍 보너스 효과(drop_bonus, %p 가산)
      try { dropBonus += require('./title-badge').effval(db, discordId, 'drop_bonus') || 0; } catch (_) {}

      const giveItem = (row) => {
        if (!row) return null;
        const ex = db.prepare('SELECT quantity FROM user_inventory WHERE discord_id = ? AND item_id = ?').get(discordId, row.id);
        if (ex) db.prepare('UPDATE user_inventory SET quantity = quantity + 1 WHERE discord_id = ? AND item_id = ?').run(discordId, row.id);
        else    db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, 1)').run(discordId, row.id);
        return row.name;
      };

      const drops = [];
      if (tChance > 0 && Math.random() * 100 < tChance + dropBonus) {
        const it = db.prepare("SELECT id, name FROM shop_items WHERE item_type = 'timeout' AND duration_minutes = 1 AND (duration_seconds = 0 OR duration_seconds IS NULL) ORDER BY id LIMIT 1").get();
        const n = giveItem(it); if (n) drops.push(`⏱️ **${n}**`);
      }
      if (dChance > 0 && Math.random() * 100 < dChance + dropBonus) {
        const it = db.prepare("SELECT id, name FROM shop_items WHERE item_type = 'defense' AND duration_minutes = 1 ORDER BY id LIMIT 1").get();
        const n = giveItem(it); if (n) drops.push(`🛡️ **${n}**`);
      }
      if (!drops.length) return;

      const embed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('🎁 잭팟 보너스 드랍!')
        .setDescription(`<@${discordId}> 님, 채팅 잭팟과 함께 아이템까지 획득! 🍀\n\n${drops.join('\n')}`)
        .setFooter({ text: '채팅 잭팟 특별 드랍' })
        .setTimestamp();
      message.channel.send({ embeds: [embed], allowedMentions: { users: [discordId] } }).catch(() => {});
    } catch (e) {
      console.error('[Jackpot] 아이템 드랍 오류:', e.message);
    }
  }

  // ─── 적립 제외(블랙리스트) 채널 판정: 하드코딩 + DB(type='blacklist') ───
  _isBlacklisted(channelId) {
    if (!channelId) return false;
    if (REWARD_BLACKLIST_CHANNELS.has(channelId)) return true;
    const gid = currentGuild();
    const now = Date.now();
    let c = _blCache.get(gid);
    if (!c || now - c.at > 30000) {
      try {
        const rows = queries.getAllowedChannels.all();
        c = { set: new Set(rows.filter(r => r.channel_type === 'blacklist').map(r => r.channel_id)), at: now };
      } catch { c = { set: new Set(), at: now }; }
      _blCache.set(gid, c);
    }
    return c.set.has(channelId);
  }

  // ─── 부스트 구성요소 분리 (표시용) — /부스트(시간제)와 역할부스트를 따로 반환 ───
  _getBoostParts(discordId, member = null) {
    let timeMult = 1, roleMult = 1, titleMult = 1;
    // 1) /부스트 활성 (boosts 테이블, 시간제 24h)
    try {
      const row = queries.getBoost.get(discordId);
      const nowSec = Math.floor(Date.now() / 1000);
      if (row && row.expires_at > nowSec) timeMult = parseFloat(row.multiplier) || 3;
    } catch (e) {
      console.error('[Reward] 부스트 배율 체크 실패:', e.message);
    }
    // 2) 상시 부스트 역할(NFL Booster) 착용
    try {
      if (member && member.roles && member.roles.cache.has(BOOST_ROLE_ID)) {
        const r = queries.getSetting.get('boost_multiplier');
        roleMult = (r && parseFloat(r.value)) || 3;
      }
    } catch (e) { /* 역할 체크 실패 무시 */ }
    // 3) 커스텀 칭호 적립 부스트 효과(earn_mult)
    try { titleMult = require('./title-badge').effval(db, discordId, 'earn_mult') || 1; } catch (_) {}
    return { timeMult, roleMult, titleMult };
  }

  // ─── 적립률 부스트 배율 (/부스트 24h × 상시 역할 × 칭호효과, 곱연산) ───
  _getBoostMultiplier(discordId, member = null) {
    const { timeMult, roleMult, titleMult } = this._getBoostParts(discordId, member);
    return timeMult * roleMult * (titleMult || 1);
  }

  // ─── 서버 태그 배율 ───
  async _getTagMultiplier(discordId, user) {
    try {
      const r = queries.getSetting.get('tag_bonus_enabled');
      if (!r || r.value === '0') return 1;
      const guildId = currentGuild(); // 멀티테넌트: 적립이 일어나는 현재 길드의 태그와 매칭 (env 하드코딩 버그 수정)
      if (!guildId) return 1;
      // 서버태그 판정은 게이트웨이 author의 primaryGuild가 유일한 소스다.
      // REST GET /users/:id 는 primary_guild(clan/identity)를 포함하지 않음 → force fetch는 항상 null 반환, 무의미+rate-limit만 유발하므로 제거.
      const pg = user?.primaryGuild;
      // 버그수정: 태그를 달고도 identityEnabled가 true가 아니라 null로 들어오는 부분 payload가 존재.
      // identityGuildId가 이 길드면 사용자가 명시적으로 끈(false) 게 아닌 한 태그로 인정.
      if (pg && pg.identityGuildId === guildId && pg.identityEnabled !== false) {
        const mr = queries.getSetting.get('tag_bonus_multiplier');
        return mr ? (parseFloat(mr.value) || 1.5) : 1.5;
      }
    } catch (e) {
      console.error('[Reward] 태그 배율 체크 실패:', e.message);
    }
    return 1;
  }

  // ─── 현재 설정 요약 ───
  getStatus() {
    return {
      chat:  { enabled: this.isChatEnabled(),  points: this.getChatPoints()  },
      voice: { enabled: this.isVoiceEnabled(), points: this.getVoicePoints() },
      voiceActive: this.voiceSessions.size,
    };
  }
}

module.exports = { RewardManager };
