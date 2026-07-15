'use strict';

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { queries } = require('./database');

class AdminPanel {
  constructor(client) {
    this.client  = client;
    this.panels  = new Map(); // channelId → 메인 패널 메시지 ID
    this.extras  = new Map(); // channelId → 신규기능 패널 메시지 ID
    this._load();
  }

  _load() {
    const row = queries.getSetting.get('admin_panel_data');
    if (!row || !row.value) return;
    try {
      for (const [cId, v] of Object.entries(JSON.parse(row.value))) {
        // 신규 포맷: { main, extra } / 레거시 포맷: "메시지ID"(문자열)
        if (v && typeof v === 'object') {
          if (v.main)  this.panels.set(cId, v.main);
          if (v.extra) this.extras.set(cId, v.extra);
        } else if (v) {
          this.panels.set(cId, v);
        }
      }
    } catch (e) {
      console.error('[AdminPanel] 패널 데이터 파싱 실패:', e.message);
    }
  }

  _save() {
    const data = {};
    for (const [k, v] of this.panels) data[k] = { main: v, extra: this.extras.get(k) || null };
    queries.setSetting.run('admin_panel_data', JSON.stringify(data));
  }

  static makeEmbed() {
    return new EmbedBuilder()
      .setColor(0xef4444)
      .setTitle('🔐 관리자 컨트롤 패널')
      .setDescription('아래 버튼을 눌러 관리자 기능을 사용하세요.')
      .addFields(
        { name: '💰 포인트',  value: '지급 / 차감 / 잔액조정 / 유저조회',          inline: true },
        { name: '🎰 게임',    value: '게임 추가 / 제거 / 수수료 / 패널',            inline: true },
        { name: '📣 채널',    value: '채널 추가 / 제거 / 목록 / 보상설정 / 현황',   inline: true },
        { name: '💳 대출',    value: '승인 / 거절 / 강제징수 / 조회 / 관리자대출',   inline: true },
        { name: '🎁 아이템',  value: '아이템 지급 / 인벤 삭제 / 상점 목록',          inline: true },
        { name: '⚙️ 기타',    value: '공지 발송 / 경제 초기화',                      inline: true },
      )
      .setFooter({ text: '관리자 전용 — 무단 클릭 시 무시됩니다' })
      .setTimestamp();
  }

  static makeRows() {
    return [
      // ── 1행: 포인트 관리 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_give').setLabel('💰 포인트 지급').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('ap_take').setLabel('💸 포인트 차감').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ap_adjust').setLabel('⚖️ 잔액조정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_userinfo').setLabel('🔍 유저 조회').setStyle(ButtonStyle.Secondary),
      ),
      // ── 2행: 게임 관리 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_addgame').setLabel('🎰 게임 추가').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('ap_removegame').setLabel('🗑️ 게임 제거').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ap_commission').setLabel('📊 수수료 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_panel').setLabel('📋 배팅패널 생성').setStyle(ButtonStyle.Primary),
      ),
      // ── 3행: 채널 / 보상 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_addch').setLabel('📣 채널 추가').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('ap_removech').setLabel('🚫 채널 제거').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ap_chlist').setLabel('📋 채널 목록').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_setreward').setLabel('⚙️ 보상 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_rewards').setLabel('📊 보상 현황').setStyle(ButtonStyle.Secondary),
      ),
      // ── 4행: 대출 관리 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_loanapprove').setLabel('✅ 대출 승인').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('ap_loanreject').setLabel('❌ 대출 거절').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ap_forcecollect').setLabel('💪 강제 징수').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ap_loanlist').setLabel('📋 대출 조회').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_adminloan').setLabel('💳 관리자 대출').setStyle(ButtonStyle.Primary),
      ),
      // ── 5행: 아이템 / 기타 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_itemgive').setLabel('🎁 아이템 지급').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('ap_itemdelete').setLabel('🧹 인벤 삭제').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ap_shoplist').setLabel('📦 상점 목록').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_announce').setLabel('📢 공지 발송').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('ap_reset').setLabel('♻️ 경제 초기화').setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  // ── 신규 기능 패널 (출석/범프/페이백/잭팟/에어드랍/재분배) ──
  static makeEmbed2() {
    return new EmbedBuilder()
      .setColor(0x8b5cf6)
      .setTitle('🆕 신규 기능 컨트롤 패널')
      .setDescription('출석·범프·페이백·잭팟·에어드랍·재분배 기능을 관리하세요.')
      .addFields(
        { name: '🎉 이벤트',    value: '추첨 수집 / 추첨 실행 / 포인트 재분배',     inline: true },
        { name: '⚙️ 보상 설정', value: '출석 / 범프 / 페이백 / 잭팟 / 콤프',         inline: true },
        { name: '📊 현황',      value: '신규 기능 설정값 한눈에 보기',             inline: true },
        { name: '🏇 경마',      value: '경마 시작 / 경마 설정',                     inline: true },
        { name: '🏆 출석·범프 보너스', value: '등수보상 / 연속출석 / 연속범프(범프 설정에 통합)', inline: true },
        { name: '🏦 셀프대출', value: '대출 설정 / 신용도 조정', inline: true },
      )
      .setFooter({ text: '관리자 전용 — 이벤트 실행은 봇 소유자만 가능' })
      .setTimestamp();
  }

  static makeRows2() {
    return [
      // ── 1행: 이벤트 (소유자 액션) ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_air_start').setLabel('🪂 추첨 수집시작').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('ap_air_draw').setLabel('🎉 추첨 실행').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('ap_redist').setLabel('♻️ 포인트 재분배').setStyle(ButtonStyle.Danger),
      ),
      // ── 2행: 보상 설정 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_attend_cfg').setLabel('📅 출석 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_bump_cfg').setLabel('🚀 범프 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_payback_cfg').setLabel('💸 페이백 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_jackpot_cfg').setLabel('🎰 잭팟 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_boost_cfg').setLabel('⚡ 부스트 설정').setStyle(ButtonStyle.Secondary),
      ),
      // ── 3행: 현황 / 복권 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_newstatus').setLabel('📊 신규기능 현황').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('ap_comp_cfg').setLabel('💎 콤프 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_lotto_status').setLabel('🎟️ 복권 현황').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_lotto_refill').setLabel('🔄 복권 리필').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('ap_prog').setLabel('🎰 프로그레시브').setStyle(ButtonStyle.Primary),
      ),
      // ── 4행: 경마 / 슬롯 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_horse_start').setLabel('🏇 경마 시작').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('ap_horse_stop').setLabel('🛑 경마 정지').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ap_horse_cfg').setLabel('🏇 경마 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_slot_rtp').setLabel('🎛️ 슬롯 RTP').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('ap_jackpot_drop').setLabel('🎁 잭팟 드랍').setStyle(ButtonStyle.Secondary),
      ),
      // ── 5행: 출석 보너스 / 셀프대출 ──
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ap_attend_rank_cfg').setLabel('🏆 출석 등수보상').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_attend_streak_cfg').setLabel('🔥 연속출석 보너스').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_bankloan_cfg').setLabel('🏦 셀프대출 설정').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ap_credit_adjust').setLabel('📊 신용도 조정').setStyle(ButtonStyle.Primary),
      ),
    ];
  }

  async create(channelId) {
    const ch = await this.client.channels.fetch(channelId).catch(() => null);
    if (!ch) return null;

    // 기존 메인 패널 삭제
    const existingMsgId = this.panels.get(channelId);
    if (existingMsgId) {
      const existingMsg = await ch.messages.fetch(existingMsgId).catch(() => null);
      if (existingMsg) await existingMsg.delete().catch(() => {});
    }
    // 기존 신규기능 패널 삭제
    const existingExtraId = this.extras.get(channelId);
    if (existingExtraId) {
      const existingExtra = await ch.messages.fetch(existingExtraId).catch(() => null);
      if (existingExtra) await existingExtra.delete().catch(() => {});
    }

    const msg   = await ch.send({ embeds: [AdminPanel.makeEmbed()],  components: AdminPanel.makeRows() });
    const extra = await ch.send({ embeds: [AdminPanel.makeEmbed2()], components: AdminPanel.makeRows2() });
    this.panels.set(channelId, msg.id);
    this.extras.set(channelId, extra.id);
    this._save();
    return msg;
  }

  // 저장된 패널 메시지의 버튼/임베드를 최신 코드로 갱신 (메시지 유지, 봇 재시작 시 동기화)
  async resync() {
    let count = 0;
    for (const [cId, mId] of this.panels) {
      const ch = await this.client.channels.fetch(cId).catch(() => null);
      if (!ch) continue;
      const msg = await ch.messages.fetch(mId).catch(() => null);
      if (msg) { await msg.edit({ embeds: [AdminPanel.makeEmbed()],  components: AdminPanel.makeRows()  }).catch(() => {}); count++; }
      const exId = this.extras.get(cId);
      if (exId) {
        const exMsg = await ch.messages.fetch(exId).catch(() => null);
        if (exMsg) await exMsg.edit({ embeds: [AdminPanel.makeEmbed2()], components: AdminPanel.makeRows2() }).catch(() => {});
      }
    }
    if (count) console.log(`[AdminPanel] 패널 ${count}개 동기화 완료`);
    return count;
  }
}

module.exports = { AdminPanel };
