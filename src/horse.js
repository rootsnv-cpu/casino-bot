'use strict';

const { chargeGameTax, bankSettle } = require('./bank');
const fairness = require('./fairness');

// ──────────────────────────────────────────────────────────────────────────────
// 경마 게임 매니저 (연속 루프형)
//   · 관리자가 채널 지정 → 그 채널에 경마 패널 영속 등록
//   · 한 메시지로 라운드 무한 반복: 베팅창 → 경주 애니메이션 → 결과 → 휴식 → 반복
//   · 고정배당: 말 승률가중치 → 배율 = (1/p)*(1-houseEdge)
//   · 등록정보는 global_settings('horse_panels')에 저장 → 재시작 시 자동 재개
//   · NFL Exclusive 브랜딩 (캔버스 헤더)
// ──────────────────────────────────────────────────────────────────────────────

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds } = require('./database');
const { drawHorseCanvas } = require('./horse-canvas');
let getBrand; try { ({ getBrand } = require('./brand')); } catch (_) { getBrand = () => ({}); }

const NAME_POOL = ['THUNDER', 'BLAZE', 'SHADOW', 'STORM', 'COMET', 'BOLT', 'SPIRIT', 'REBEL', 'GHOST', 'FLASH', 'TITAN', 'ARROW'];
const DEFAULT_CONFIG = { numHorses: 5, minBet: 10, maxBet: 10000, betWindowSec: 60, restPauseSec: 12, houseEdge: 0.10 };
const FRAMES = 8;
const FRAME_MS = 720;
const REFRESH_MS = 8000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

class HorseManager {
  constructor(client) {
    this.client = client;
    this.running = new Set();   // 루프 가동 중인 channelId
  }

  brandName() {
    try { const b = getBrand(); if (b && b.name) return b.name; } catch (_) {}
    return 'NFL EXCLUSIVE';
  }

  // ── 설정 (길드별 bot_settings) ──
  getConfig() {
    let cfg = { ...DEFAULT_CONFIG };
    try { const row = queries.getSetting.get('horse_config'); if (row && row.value) cfg = { ...cfg, ...JSON.parse(row.value) }; } catch (_) {}
    return cfg;
  }
  setConfig(cfg) { queries.setSetting.run('horse_config', JSON.stringify(cfg)); }

  // ── 채널 등록 (global_settings 영속) ──
  _loadPanels() {
    try { const r = queries.getGlobalSetting.get('horse_panels'); if (r && r.value) return JSON.parse(r.value); } catch (_) {}
    return {};
  }
  _savePanels(obj) { queries.setGlobalSetting.run('horse_panels', JSON.stringify(obj)); }
  _setPanel(channelId, guildId, messageId) {
    const o = this._loadPanels(); o[channelId] = { guildId: guildId || null, channelId, messageId: messageId || null }; this._savePanels(o);
  }
  _delPanel(channelId) { const o = this._loadPanels(); delete o[channelId]; this._savePanels(o); }
  _getPanelInfo(channelId) { return this._loadPanels()[channelId] || null; }

  // ── 말 라인업 / 우승 ──
  buildHorses(cfg, rng) {
    const rnd = rng || Math.random;
    const n = clamp(parseInt(cfg.numHorses) || 5, 2, 8);
    const edge = clamp(Number(cfg.houseEdge) || 0.10, 0, 0.5);
    const pool = [...NAME_POOL].sort(() => rnd() - 0.5).slice(0, n);
    const weights = pool.map(() => 0.6 + rnd() * 1.4);
    const sum = weights.reduce((a, b) => a + b, 0);
    return pool.map((name, i) => {
      const p = weights[i] / sum;
      let odds = (1 / p) * (1 - edge);
      odds = Math.max(1.1, Math.round(odds * 10) / 10);
      return { num: i + 1, name, weight: weights[i], odds };
    });
  }
  pickWinner(horses, rng) {
    const rnd = rng || Math.random;
    const sum = horses.reduce((a, h) => a + h.weight, 0);
    let r = rnd() * sum;
    for (const h of horses) { r -= h.weight; if (r <= 0) return h.num; }
    return horses[horses.length - 1].num;
  }

  _pot(raceId) { try { return queries.hbPotSum.get(raceId).pot || 0; } catch (_) { return 0; } }

  betRows(race, horses) {
    const rows = []; let row = null;
    horses.forEach((h, i) => {
      if (i % 5 === 0) { row = new ActionRowBuilder(); rows.push(row); }
      row.addComponents(new ButtonBuilder()
        .setCustomId(`horse_bet|${race.id}|${h.num}`)
        .setLabel(`${h.num}번 ${h.name} ·x${Number(h.odds).toFixed(1)}`)
        .setStyle(ButtonStyle.Primary));
    });
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('fair_what').setLabel('🔒 이건 뭔가요?').setStyle(ButtonStyle.Secondary),
    ));
    return rows;
  }

  _img(opts) { return new AttachmentBuilder(drawHorseCanvas({ ...opts, brand: this.brandName() }), { name: 'horse.png' }); }

  // 채널 패널 메시지 확보 (없거나 삭제됐으면 새로 생성하고 등록)
  async _panelMsg(channelId, guildId, firstPayload) {
    const ch = await this.client.channels.fetch(channelId).catch(() => null);
    if (!ch) return null;
    const info = this._getPanelInfo(channelId);
    let msg = info && info.messageId ? await ch.messages.fetch(info.messageId).catch(() => null) : null;
    if (!msg) {
      msg = await ch.send(firstPayload).catch(() => null);
      if (msg) this._setPanel(channelId, guildId, msg.id);
      return msg;
    }
    return msg;
  }

  // ── 채널 시작/정지 (관리자) ──
  async startChannel(channelId, guildId) {
    if (this.running.has(channelId)) return { ok: false, error: '이미 이 채널에서 경마가 돌고 있습니다.' };
    const ch = await this.client.channels.fetch(channelId).catch(() => null);
    if (!ch) return { ok: false, error: '채널을 찾을 수 없습니다. (봇이 그 채널을 볼 수 있는지 확인)' };
    this.running.add(channelId);
    this._setPanel(channelId, guildId, (this._getPanelInfo(channelId) || {}).messageId || null);
    this._loop(channelId, guildId).catch((e) => console.error('[Horse] loop 종료:', e.message));
    return { ok: true };
  }

  async stopChannel(channelId, guildId) {
    const wasRunning = this.running.delete(channelId);
    const info = this._getPanelInfo(channelId);
    this._delPanel(channelId);
    return runWithGuild(guildId, async () => {
      const active = queries.hrGetActive.get(channelId);
      if (active && active.status === 'betting') this._cancelRace(active.id);
      if (info && info.messageId) {
        const ch = await this.client.channels.fetch(channelId).catch(() => null);
        const msg = ch ? await ch.messages.fetch(info.messageId).catch(() => null) : null;
        if (msg) await msg.edit({ content: '🛑 이 채널의 경마가 종료되었습니다. 진행 중이던 베팅은 환불되었습니다.', components: [], files: [] }).catch(() => {});
      }
      return { ok: true, wasRunning };
    });
  }

  // ── 무한 루프 (채널당 1개) ──
  async _loop(channelId, guildId) {
    while (this.running.has(channelId)) {
      try {
        await this._runOneRace(channelId, guildId);
      } catch (e) {
        console.error('[Horse] 라운드 오류:', e.message);
        await sleep(5000);
      }
      if (!this.running.has(channelId)) break;
      const cfg = await runWithGuild(guildId, () => this.getConfig());
      // 결과 노출 겸 휴식
      for (let s = 0; s < (cfg.restPauseSec || 12) && this.running.has(channelId); s++) await sleep(1000);
    }
  }

  async _runOneRace(channelId, guildId) {
    return runWithGuild(guildId, async () => {
      const cfg = this.getConfig();
      const closeAt = Math.floor(Date.now() / 1000) + cfg.betWindowSec;
      // 레이스 행 먼저 생성(raceId 확보) → 그 raceId를 시드 키로 커밋 → 시드로 말 라인업 생성
      const info = queries.hrCreate.run(guildId || null, channelId, 'betting', '[]', 0, closeAt);
      const raceId = info.lastInsertRowid;
      const displayNo = ((raceId - 1) % 50000) + 1; // 표시용 라운드 번호 — 50000 초과 시 1로 순환

      // provably fair: 레이스 시드 커밋. 말 라인업(오즈)+승자 추첨 모두 이 시드로 → 완전 재현.
      let raceFair = null, raceHash = null;
      try { raceFair = fairness.roundCommit('horse', raceId, false); raceHash = raceFair.serverSeedHash; }
      catch (e) { console.error('[Horse] 시드 커밋 실패:', e.message); }
      const horses = this.buildHorses(cfg, raceFair ? raceFair.rng : undefined);
      queries.hrSetHorses.run(JSON.stringify(horses), raceId);
      const race = queries.hrGet.get(raceId);
      const fairLine = raceHash ? `\n🔒 Provably Fair · 레이스 서버해시 \`${raceHash.slice(0, 20)}…\` (결과 후 시드 공개)` : '';

      // 베팅 패널 표시 (메시지 재사용/생성)
      const firstPayload = { content: '🏇 **경마 베팅 오픈!** 말을 골라 베팅하세요.' + fairLine, files: [this._img({ phase: 'betting', raceNo: displayNo, horses, timerRemain: cfg.betWindowSec, pot: 0 })], components: this.betRows(race, horses) };
      const msg = await this._panelMsg(channelId, guildId, firstPayload);
      if (!msg) { queries.hrSetStatus.run('cancelled', raceId); this.running.delete(channelId); this._delPanel(channelId); return; }
      await msg.edit(firstPayload).catch(() => {});

      // 베팅 윈도우 (타이머 갱신)
      while (this.running.has(channelId)) {
        const remain = closeAt - Math.floor(Date.now() / 1000);
        if (remain <= 0) break;
        await sleep(Math.min(REFRESH_MS, remain * 1000));
        if (!this.running.has(channelId)) break;
        const r2 = Math.max(0, closeAt - Math.floor(Date.now() / 1000));
        await msg.edit({
          content: firstPayload.content,
          files: [this._img({ phase: 'betting', raceNo: displayNo, horses, timerRemain: r2, pot: this._pot(raceId) })],
          components: this.betRows(race, horses, raceId),
        }).catch(() => {});
      }

      // 중지됨 → 환불 취소
      if (!this.running.has(channelId)) { this._cancelRace(raceId); return; }

      // 마감 → 경주
      const claim = queries.hrClaimRacing.run(raceId);
      if (claim.changes === 0) return;
      const pot = this._pot(raceId);
      queries.hrSetPot.run(pot, raceId);
      // 커밋된 레이스 시드로 승자 추첨 (buildHorses가 소비한 rng를 이어서 → 시드 하나로 전체 재현)
      const winnerNum = this.pickWinner(horses, raceFair ? raceFair.rng : undefined);
      const finals = horses.map(h => h.num === winnerNum ? 1.0 : 0.60 + Math.random() * 0.30);
      const easeOut = (t) => 1 - Math.pow(1 - t, 2);

      for (let f = 1; f <= FRAMES; f++) {
        const t = f / FRAMES;
        const positions = horses.map((h, i) => {
          let p = finals[i] * easeOut(t) + Math.sin(t * 6 + i * 1.3) * 0.03 * (1 - t);
          if (h.num === winnerNum && f === FRAMES) p = 1.0;
          return clamp(p, 0, finals[i]);
        });
        await msg.edit({
          content: f === FRAMES ? '🏁 **결승선 통과!**' : '🏇 **경주 진행 중...**',
          files: [this._img({ phase: 'racing', raceNo: displayNo, horses, positions, pot, frame: f, winnerNum: f === FRAMES ? winnerNum : null })],
          components: [],
        }).catch(() => {});
        if (f < FRAMES) await sleep(FRAME_MS);
      }

      // 정산 + 결과
      const summary = this._settle(raceId, horses, winnerNum);
      queries.hrFinish.run(winnerNum, raceId);
      // provably fair: 레이스 시드 공개 (베팅 때 본 해시로 검증 가능)
      let revealLine = '';
      try {
        const rev = fairness.roundReveal('horse', raceId, false);
        if (rev) revealLine = `\n🔓 레이스 시드 공개: \`${rev.serverSeed}\`\n→ SHA256 하면 베팅 때 본 서버해시와 같고, 이 시드로 승자를 재현할 수 있어요. (\`🔒 이건 뭔가요?\`)`;
      } catch (_) {}
      const resImg = this._img({ phase: 'result', raceNo: displayNo, horses, positions: finals.map((v, i) => horses[i].num === winnerNum ? 1 : v), winnerNum, pot });
      await msg.edit({ content: summary.text + revealLine, files: [resImg], components: [] }).catch(() => {});
    });
  }

  // 진행중 레이스 환불 취소 (pending 베팅만 환불)
  _cancelRace(raceId) {
    try {
      const bets = queries.hbByRace.all(raceId);
      const tx = db.transaction(() => {
        for (const b of bets) {
          if (b.result !== 'pending') continue;
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(b.amount, b.discord_id);
          queries.hbSettle.run('refund', b.amount, b.id);
        }
        queries.hrSetStatus.run('cancelled', raceId);
      });
      tx();
    } catch (e) { console.error('[Horse] 취소 환불 오류:', e.message); }
  }

  // 정산 (적중자 지급). 차감은 베팅 시점에 됨.
  _settle(raceId, horses, winnerNum) {
    const wh = horses.find(h => h.num === winnerNum) || { odds: 1, name: '?' };
    const bets = queries.hbByRace.all(raceId);
    let winners = 0, totalPaid = 0, totalBet = 0; const winLines = [];
    const tx = db.transaction(() => {
      for (const b of bets) {
        totalBet += b.amount;
        if (b.horse_num === winnerNum) {
          let oMult = 1; try { oMult = require('./title-badge').effval(db, b.discord_id, 'horse_odds_mult') || 1; } catch (_) {} // 칭호 경마 배당 보너스
          const payout = require('./bank').applyPayoutBonus(db, b.discord_id, Math.round(b.amount * wh.odds * oMult), b.amount); // 칭호 게임 배당 보너스
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payout, b.discord_id);
          const u = queries.getUser.get(b.discord_id);
          if (u) queries.logTransaction.run(u.id, 'horse_win', payout, u.balance, `경마 #${raceId} 적중 (${winnerNum}번 ${wh.name})`, `horse_${raceId}`);
          const netWin = payout - b.amount;
          if (netWin > 0) chargeGameTax(db, queries, b.discord_id, netWin);
          bankSettle(db, queries, netWin, `경마 #${raceId} 승리 정산`); // 순익 운영기금 부담
          queries.hbSettle.run('win', payout, b.id);
          queries.logGameStat.run(b.discord_id, 'horse', 'win', b.amount, payout);
          winners++; totalPaid += payout;
          const _gl = require('./bank').titleGameLabel(db, b.discord_id);
          winLines.push(`<@${b.discord_id}> +${(netWin).toLocaleString()}P${_gl ? ' ' + _gl : ''}`);
        } else {
          bankSettle(db, queries, -b.amount, `경마 #${raceId} 패배 정산`); // 베팅 전액 운영기금 회수
          queries.hbSettle.run('lose', 0, b.id);
          queries.logGameStat.run(b.discord_id, 'horse', 'lose', b.amount, 0);
        }
      }
    });
    try { tx(); } catch (e) { console.error('[Horse] 정산 오류:', e.message); }
    let text = `🏆 **${winnerNum}번 ${wh.name}** 우승! (배당 x${Number(wh.odds).toFixed(1)})\n`;
    text += `💰 총 베팅 ${totalBet.toLocaleString()}P · 적중 ${winners}명 · 지급 ${totalPaid.toLocaleString()}P`;
    if (winLines.length) text += `\n🎉 ` + winLines.slice(0, 15).join('  ');
    text += `\n\n⏳ 곧 다음 레이스가 시작됩니다…`;
    return { text };
  }

  // ── 베팅 버튼 → 금액 모달 ──
  async handleButton(interaction) {
    const [action, raceIdStr, numStr] = interaction.customId.split('|');
    if (action !== 'horse_bet') return;
    const raceId = parseInt(raceIdStr), num = parseInt(numStr);
    const race = queries.hrGet.get(raceId);
    if (!race || race.status !== 'betting') return interaction.reply({ content: '❌ 베팅이 마감되었습니다.', flags: 64 }).catch(() => {});
    if ((race.close_at || 0) <= Math.floor(Date.now() / 1000)) return interaction.reply({ content: '❌ 베팅 시간이 종료되었습니다.', flags: 64 }).catch(() => {});
    const horses = JSON.parse(race.horses);
    const h = horses.find(x => x.num === num);
    if (!h) return interaction.reply({ content: '❌ 잘못된 말입니다.', flags: 64 }).catch(() => {});
    const user = queries.getUser.get(interaction.user.id);
    if (!user) return interaction.reply({ content: '❌ 계정이 없습니다.', flags: 64 }).catch(() => {});
    if (queries.hbGetUserHorse.get(raceId, interaction.user.id, num)) return interaction.reply({ content: `❌ 이미 ${num}번 ${h.name}에 베팅했습니다.`, flags: 64 }).catch(() => {});
    const cfg = this.getConfig();
    const modal = new ModalBuilder().setCustomId(`hbet|${raceId}|${num}`).setTitle(`${num}번 ${h.name} (x${Number(h.odds).toFixed(1)}) 베팅`)
      .addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('amount').setLabel(`베팅 금액 (P) — 잔액: ${user.balance.toLocaleString()}P`)
          .setStyle(TextInputStyle.Short).setPlaceholder(`${cfg.minBet.toLocaleString()} ~ ${cfg.maxBet.toLocaleString()}`).setRequired(true)));
    return interaction.showModal(modal).catch(() => {});
  }

  // ── 모달 ──
  async handleModal(interaction) {
    const id = interaction.customId;
    if (id.startsWith('hbet|'))   return this._betModal(interaction);
    if (id.startsWith('hcfg|'))   return this._cfgModal(interaction);
    if (id.startsWith('hstart|')) return this._startModal(interaction);
    if (id.startsWith('hstop|'))  return this._stopModal(interaction);
  }

  async _betModal(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const [, raceIdStr, numStr] = interaction.customId.split('|');
    const raceId = parseInt(raceIdStr), num = parseInt(numStr);
    const race = queries.hrGet.get(raceId);
    if (!race || race.status !== 'betting') return interaction.editReply('❌ 베팅이 마감되었습니다.');
    if ((race.close_at || 0) <= Math.floor(Date.now() / 1000)) return interaction.editReply('❌ 베팅 시간이 종료되었습니다.');
    const horses = JSON.parse(race.horses); const h = horses.find(x => x.num === num);
    if (!h) return interaction.editReply('❌ 잘못된 말입니다.');
    const cfg = this.getConfig();
    const amount = parseInt(interaction.fields.getTextInputValue('amount').replace(/,/g, '').trim());
    if (!Number.isFinite(amount) || amount <= 0) return interaction.editReply('❌ 올바른 금액을 입력하세요.');
    if (amount < cfg.minBet) return interaction.editReply(`❌ 최소 베팅: ${cfg.minBet.toLocaleString()}P`);
    if (amount > cfg.maxBet) return interaction.editReply(`❌ 최대 베팅: ${cfg.maxBet.toLocaleString()}P`);
    if (queries.hbGetUserHorse.get(raceId, interaction.user.id, num)) return interaction.editReply('❌ 이미 이 말에 베팅했습니다.');
    try {
      const newBal = db.transaction(() => {
        const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(amount, interaction.user.id, amount);
        if (r.changes === 0) throw new Error('잔액 부족');
        const u = queries.getUser.get(interaction.user.id);
        queries.hbCreate.run(raceId, interaction.user.id, num, amount);
        queries.logTransaction.run(u.id, 'horse_bet', -amount, u.balance, `경마 #${raceId} 베팅 (${num}번 ${h.name})`, `horse_${raceId}`);
        return u.balance;
      })();
      const exp = Math.round(amount * h.odds);
      return interaction.editReply(`✅ **${num}번 ${h.name}** (x${Number(h.odds).toFixed(1)})에 **${amount.toLocaleString()}P** 베팅!\n적중 시 예상 **${exp.toLocaleString()}P** · 잔액 ${newBal.toLocaleString()}P`);
    } catch (e) {
      if (String(e.message).includes('잔액')) return interaction.editReply('❌ 잔액이 부족합니다.');
      console.error('[Horse] 베팅 오류:', e.message); return interaction.editReply('❌ 베팅 처리 중 오류가 발생했습니다.');
    }
  }

  async _cfgModal(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const cfg = this.getConfig();
    const g = (k, d) => { const v = interaction.fields.getTextInputValue(k); return v != null && v.trim() !== '' ? v.replace(/,/g, '').trim() : d; };
    const next = {
      numHorses:    clamp(parseInt(g('numHorses', cfg.numHorses)) || cfg.numHorses, 2, 8),
      minBet:       Math.max(1, parseInt(g('minBet', cfg.minBet)) || cfg.minBet),
      maxBet:       Math.max(1, parseInt(g('maxBet', cfg.maxBet)) || cfg.maxBet),
      betWindowSec: clamp(parseInt(g('betWindowSec', cfg.betWindowSec)) || cfg.betWindowSec, 15, 600),
      restPauseSec: clamp(parseInt(g('restPauseSec', cfg.restPauseSec)) || cfg.restPauseSec, 3, 300),
      houseEdge:    clamp((parseFloat(g('houseEdgePct', cfg.houseEdge * 100)) || cfg.houseEdge * 100) / 100, 0, 0.5),
    };
    if (next.maxBet < next.minBet) next.maxBet = next.minBet;
    this.setConfig(next);
    return interaction.editReply(`✅ 경마 설정 저장됨\n· 말 수: ${next.numHorses}\n· 베팅 한도: ${next.minBet.toLocaleString()} ~ ${next.maxBet.toLocaleString()}P\n· 베팅 시간: ${next.betWindowSec}초\n· 라운드 간격: ${next.restPauseSec}초\n· 하우스 엣지: ${(next.houseEdge * 100).toFixed(1)}%\n\n(다음 라운드부터 적용)`);
  }

  async _startModal(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const raw = (interaction.fields.getTextInputValue('channelId') || '').replace(/[^0-9]/g, '').trim();
    const channelId = raw || interaction.channelId;
    const res = await this.startChannel(channelId, interaction.guildId);
    if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
    return interaction.editReply(`✅ <#${channelId}> 채널에서 경마를 시작했습니다! 라운드가 계속 자동 반복됩니다.`);
  }

  async _stopModal(interaction) {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const raw = (interaction.fields.getTextInputValue('channelId') || '').replace(/[^0-9]/g, '').trim();
    const channelId = raw || interaction.channelId;
    const res = await this.stopChannel(channelId, interaction.guildId);
    if (!res.wasRunning) return interaction.editReply(`⚠️ <#${channelId}> 채널은 경마가 돌고 있지 않았습니다. (등록 정보는 정리했습니다)`);
    return interaction.editReply(`🛑 <#${channelId}> 채널의 경마를 정지했습니다.`);
  }

  // ── 관리자 패널 버튼 ──
  async handleAdminButton(interaction, customId) {
    const chField = (cid) => new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('channelId').setLabel('채널 ID (비우면 현재 채널)').setStyle(TextInputStyle.Short)
        .setValue(cid || '').setRequired(false));
    if (customId === 'ap_horse_start') {
      const modal = new ModalBuilder().setCustomId('hstart|set').setTitle('🏇 경마 시작 (채널 지정)').addComponents(chField(interaction.channelId));
      return interaction.showModal(modal).catch(() => {});
    }
    if (customId === 'ap_horse_stop') {
      const modal = new ModalBuilder().setCustomId('hstop|set').setTitle('🛑 경마 정지 (채널 지정)').addComponents(chField(interaction.channelId));
      return interaction.showModal(modal).catch(() => {});
    }
    if (customId === 'ap_horse_cfg') {
      const cfg = this.getConfig();
      const field = (cid, label, val) => new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId(cid).setLabel(label).setStyle(TextInputStyle.Short).setValue(String(val)).setRequired(false));
      const modal = new ModalBuilder().setCustomId('hcfg|set').setTitle('🏇 경마 설정').addComponents(
        field('numHorses', '말 수 (2~8)', cfg.numHorses),
        field('minBet', '최소 베팅 (P)', cfg.minBet),
        field('maxBet', '최대 베팅 (P)', cfg.maxBet),
        field('betWindowSec', '베팅 시간 (초, 15~600)', cfg.betWindowSec),
        field('houseEdgePct', '하우스 엣지 (%)', (cfg.houseEdge * 100).toFixed(1)),
      );
      return interaction.showModal(modal).catch(() => {});
    }
  }

  // ── /경마 : 진행중 레이스 안내 ──
  async showCurrent(interaction, channelId) {
    const race = queries.hrGetActive.get(channelId);
    if (!race) {
      const panels = this._loadPanels();
      const live = Object.keys(panels);
      const where = live.length ? `\n진행 채널: ${live.map(c => `<#${c}>`).join(' ')}` : '';
      return interaction.reply({ content: `🏇 이 채널엔 진행 중인 경마가 없습니다.${where}\n관리자가 \`관리자패널 → 🏇 경마 시작\`으로 열 수 있어요.`, flags: 64 }).catch(() => {});
    }
    const horses = JSON.parse(race.horses);
    const remain = Math.max(0, (race.close_at || 0) - Math.floor(Date.now() / 1000));
    const lines = horses.map(h => `\`${h.num}번\` **${h.name}** — 배당 x${Number(h.odds).toFixed(1)}`).join('\n');
    const embed = new EmbedBuilder().setColor(0xf59e0b)
      .setAuthor({ name: `🏈 ${this.brandName()}` })
      .setTitle(`🏇 ${race.id}번 레이스 진행 중`)
      .setDescription(`${race.status === 'betting' ? `⏱ 베팅 마감까지 ${remain}초` : '🏁 경주 진행 중'}\n\n${lines}`)
      .setFooter({ text: '베팅은 이 채널의 경마 패널 버튼으로 하세요' });
    return interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
  }

  // ── 재시작 복구 + 등록 채널 자동 재개 ──
  async recover() {
    try {
      // 1) 진행중 레이스 환불·취소 (길드별)
      for (const gid of listGuildDbIds()) {
        await runWithGuild(gid, async () => {
          const dangling = queries.hrGetAllActive.all();
          for (const race of dangling) this._cancelRace(race.id);
          if (dangling.length) console.log(`[Horse] ${gid}: 중단 레이스 ${dangling.length}건 환불·취소`);
        });
      }
      // 2) 등록 채널 루프 재개
      const panels = this._loadPanels();
      const ids = Object.keys(panels);
      for (const cid of ids) {
        const info = panels[cid];
        const res = await this.startChannel(cid, info.guildId);
        if (!res.ok) { /* 채널 사라짐 등 → 등록 정리 */ this._delPanel(cid); }
      }
      if (ids.length) console.log(`[Horse] 등록 채널 ${ids.length}곳 경마 루프 재개`);
    } catch (e) { console.error('[Horse] recover 오류:', e.message); }
  }
}

module.exports = { HorseManager };
