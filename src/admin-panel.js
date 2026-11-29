'use strict';

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { queries } = require('./database');

const S = ButtonStyle;

// ──────────────────────────────────────────────────────────────
//  관리자 컨트롤 패널 — 카테고리 허브
//  · 지속 메시지 1개(허브) = 카테고리 버튼(apc_*)
//  · 카테고리 클릭 → 해당 도메인 하위 패널(ephemeral) = 실제 액션 버튼(ap_*)
//  · 모든 ap_* 핸들러는 index.js 에 있고, 하위 패널은 presentation 만 담당
//  · 오너 전용 액션(재분배/초기화/추첨/공지)은 핸들러 내부에서 게이트
// ──────────────────────────────────────────────────────────────

// 카테고리 정의: key → { label, emoji, style, desc, rows: [[btnSpec...]...] }
// btnSpec: [customId, label, style]
const CATEGORIES = {
  econ: {
    label: '경제', emoji: '💰', style: S.Success,
    desc: '포인트 지급·차감·잔액조정·유저조회 / 재분배·초기화(오너)',
    rows: [
      [['ap_give', '💰 포인트 지급', S.Success], ['ap_take', '💸 포인트 차감', S.Danger], ['ap_adjust', '⚖️ 잔액조정', S.Secondary], ['ap_userinfo', '🔍 유저 조회', S.Secondary]],
      [['ap_redist', '♻️ 포인트 재분배', S.Danger], ['ap_reset', '♻️ 경제 초기화', S.Danger]],
    ],
  },
  game: {
    label: '게임', emoji: '🎮', style: S.Primary,
    desc: '게임 추가·제거·수수료·배팅패널 / 크레이지타임·슬롯 RTP·프로그레시브',
    rows: [
      [['ap_addgame', '🎰 게임 추가', S.Primary], ['ap_removegame', '🗑️ 게임 제거', S.Danger], ['ap_commission', '📊 수수료', S.Secondary], ['ap_panel', '📋 배팅패널', S.Primary], ['ap_crazypanel', '🎡 크레이지타임 설치', S.Primary]],
      [['ap_slot_rtp', '🎛️ 슬롯 RTP', S.Primary], ['ap_prog', '🎰 프로그레시브', S.Primary]],
    ],
  },
  chan: {
    label: '채널·보상', emoji: '📣', style: S.Primary,
    desc: '적립 채널 추가·제거·목록 / 채팅·보이스 보상 설정·현황',
    rows: [
      [['ap_addch', '📣 채널 추가', S.Primary], ['ap_removech', '🚫 채널 제거', S.Danger], ['ap_chlist', '📋 채널 목록', S.Secondary], ['ap_setreward', '⚙️ 보상 설정', S.Secondary], ['ap_rewards', '📊 보상 현황', S.Secondary]],
    ],
  },
  loan: {
    label: '대출', emoji: '💳', style: S.Primary,
    desc: '대출 승인·거절·강제징수·조회·관리자대출 / 셀프대출 설정·신용도 조정',
    rows: [
      [['ap_loanapprove', '✅ 대출 승인', S.Success], ['ap_loanreject', '❌ 대출 거절', S.Danger], ['ap_forcecollect', '💪 강제 징수', S.Danger], ['ap_loanlist', '📋 대출 조회', S.Secondary], ['ap_adminloan', '💳 관리자 대출', S.Primary]],
      [['ap_bankloan_cfg', '🏦 셀프대출 설정', S.Secondary], ['ap_credit_adjust', '📊 신용도 조정', S.Primary]],
    ],
  },
  shop: {
    label: '상점·아이템', emoji: '🎁', style: S.Success,
    desc: '아이템 지급·인벤삭제·상점목록·복권관리 / 아이템 추가·수정·삭제·토글',
    rows: [
      [['ap_itemgive', '🎁 아이템 지급', S.Success], ['ap_itemdelete', '🧹 인벤 삭제', S.Danger], ['ap_shoplist', '📦 상점 목록', S.Secondary], ['ap_lotto_status', '🎰 복권 관리', S.Success]],
      [['ap_shopadd', '➕ 아이템 추가', S.Primary], ['ap_shopedit', '✏️ 아이템 수정', S.Secondary], ['ap_shopdel', '🗑️ 아이템 삭제', S.Danger], ['ap_shoptoggle', '🔘 활성 토글', S.Secondary]],
    ],
  },
  event: {
    label: '이벤트·보상설정', emoji: '🎉', style: S.Secondary,
    desc: '출석·범프·페이백·잭팟·콤프·부스트·등수/연속 보너스·잭팟드랍 / 현황·추첨(오너)',
    rows: [
      [['ap_attend_cfg', '📅 출석', S.Secondary], ['ap_bump_cfg', '🚀 범프', S.Secondary], ['ap_payback_cfg', '💸 페이백', S.Secondary], ['ap_jackpot_cfg', '🎰 잭팟', S.Secondary], ['ap_comp_cfg', '💎 콤프', S.Secondary]],
      [['ap_boost_cfg', '⚡ 부스트', S.Secondary], ['ap_attend_rank_cfg', '🏆 등수보상', S.Secondary], ['ap_attend_streak_cfg', '🔥 연속출석', S.Secondary], ['ap_jackpot_drop', '🎁 잭팟 드랍', S.Secondary]],
      [['ap_newstatus', '📊 신규기능 현황', S.Primary], ['ap_air_start', '🪂 추첨 수집', S.Success], ['ap_air_draw', '🎉 추첨 실행', S.Primary]],
    ],
  },
  sec: {
    label: '보안·모더', emoji: '🛡️', style: S.Danger,
    desc: '보안현황·자동검열·테러방지·검열타임아웃·로그채널 / 경고·타임아웃·청소·추방·차단·격리·구두경고',
    rows: [
      [['ap_sec_status', '📊 보안 현황', S.Primary], ['ap_sec_automod', '🤬 자동검열', S.Secondary], ['ap_sec_antinuke', '💥 테러방지', S.Secondary], ['ap_sec_timeout_cfg', '⏱️ 검열 타임아웃', S.Secondary], ['ap_sec_logch', '📋 로그채널', S.Secondary]],
      [['ap_mod_warn', '⚠️ 경고', S.Secondary], ['ap_mod_warnlist', '📜 경고 목록', S.Secondary], ['ap_mod_timeout', '⏱️ 타임아웃', S.Secondary], ['ap_mod_untimeout', '🔓 타임아웃 해제', S.Secondary], ['ap_mod_purge', '🧹 청소', S.Danger]],
      [['ap_mod_kick', '👢 추방', S.Danger], ['ap_mod_ban', '⛔ 차단', S.Danger], ['ap_mod_quar', '🚷 격리', S.Danger], ['ap_mod_unquar', '✅ 격리 해제', S.Success], ['ap_mod_verbal', '🗯️ 구두경고', S.Secondary]],
    ],
  },
  cfg: {
    label: '서버설정', emoji: '⚙️', style: S.Secondary,
    desc: '환영 메시지 설정·끄기·미리보기 / 공지 발송(오너)',
    rows: [
      [['ap_welcome_cfg', '👋 환영 설정', S.Primary], ['ap_welcome_off', '🔕 환영 끄기', S.Secondary], ['ap_welcome_preview', '👁️ 미리보기', S.Secondary], ['ap_announce', '📢 공지 발송', S.Primary]],
    ],
  },
  lvtk: {
    label: '레벨·티켓', emoji: '🏅', style: S.Primary,
    desc: '레벨 현황·보상역할·역할동기화 / 티켓 통계·패널 / 비활성 감쇠 현황 (세부설정은 기능설정/슬래시)',
    rows: [
      [['ap_lvl_status', '🏅 레벨 현황', S.Primary], ['ap_lvl_rewards', '🎁 보상 역할', S.Secondary], ['ap_lvl_sync', '🔄 역할 동기화', S.Success]],
      [['ap_tkt_stats', '🎫 티켓 통계', S.Primary], ['ap_tkt_panels', '📋 티켓 패널', S.Secondary], ['ap_decay_status', '💤 감쇠 현황', S.Secondary]],
    ],
  },
};

// 허브에 노출할 카테고리 순서 (한 줄 4개 → 4+4+1)
const CAT_ORDER = ['econ', 'game', 'chan', 'loan', 'shop', 'event', 'sec', 'cfg', 'lvtk'];

class AdminPanel {
  constructor(client) {
    this.client = client;
    this.panels = new Map(); // channelId → 허브 메시지 ID
    this.extras = new Map(); // channelId → (레거시) 2번째 메시지 ID — 재동기화 시 정리
    this._load();
  }

  _load() {
    const row = queries.getSetting.get('admin_panel_data');
    if (!row || !row.value) return;
    try {
      for (const [cId, v] of Object.entries(JSON.parse(row.value))) {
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

  // ── 허브(지속 메시지) ──
  static makeEmbed() {
    const lines = CAT_ORDER.map(k => {
      const c = CATEGORIES[k];
      return `${c.emoji} **${c.label}** — ${c.desc}`;
    });
    return new EmbedBuilder()
      .setColor(0xef4444)
      .setTitle('🔐 관리자 컨트롤 패널')
      .setDescription('아래 **카테고리 버튼**을 누르면 해당 기능 패널이 (나에게만 보이게) 열립니다.\n\n' + lines.join('\n'))
      .setFooter({ text: '관리자 전용 · 오너 전용 액션은 버튼을 눌러도 오너만 실행됩니다' })
      .setTimestamp();
  }

  static makeRows() {
    const btns = CAT_ORDER.map(k => {
      const c = CATEGORIES[k];
      return new ButtonBuilder().setCustomId('apc_' + k).setLabel(`${c.emoji} ${c.label}`).setStyle(c.style);
    });
    const rows = [];
    for (let i = 0; i < btns.length; i += 4) {
      rows.push(new ActionRowBuilder().addComponents(btns.slice(i, i + 4)));
    }
    return rows;
  }

  // ── 카테고리 하위 패널(ephemeral) ──
  static hasCategory(key) { return Object.prototype.hasOwnProperty.call(CATEGORIES, key); }

  static subEmbed(key) {
    const c = CATEGORIES[key];
    if (!c) return null;
    return new EmbedBuilder()
      .setColor(0x334155)
      .setTitle(`${c.emoji} ${c.label}`)
      .setDescription(c.desc)
      .setFooter({ text: '버튼을 누르면 입력창이 열리거나 즉시 실행됩니다' });
  }

  static subRows(key) {
    const c = CATEGORIES[key];
    if (!c) return [];
    return c.rows.map(row => new ActionRowBuilder().addComponents(
      row.map(([id, label, style]) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style))
    ));
  }

  async create(channelId) {
    const ch = await this.client.channels.fetch(channelId).catch(() => null);
    if (!ch) return null;

    // 기존 허브 + 레거시 2번째 메시지 제거
    for (const map of [this.panels, this.extras]) {
      const id = map.get(channelId);
      if (id) {
        const m = await ch.messages.fetch(id).catch(() => null);
        if (m) await m.delete().catch(() => {});
      }
    }
    this.extras.delete(channelId);

    const msg = await ch.send({ embeds: [AdminPanel.makeEmbed()], components: AdminPanel.makeRows() });
    this.panels.set(channelId, msg.id);
    this._save();
    return msg;
  }

  // 재시작 시 저장된 허브를 최신 코드로 갱신(메시지 유지) + 레거시 2번째 메시지 정리
  async resync() {
    let count = 0, changed = false;
    for (const [cId, mId] of this.panels) {
      const ch = await this.client.channels.fetch(cId).catch(() => null);
      if (!ch) continue;
      const msg = await ch.messages.fetch(mId).catch(() => null);
      if (msg) { await msg.edit({ embeds: [AdminPanel.makeEmbed()], components: AdminPanel.makeRows() }).catch(() => {}); count++; }
      const exId = this.extras.get(cId);
      if (exId) {
        const exMsg = await ch.messages.fetch(exId).catch(() => null);
        if (exMsg) await exMsg.delete().catch(() => {});
        this.extras.delete(cId);
        changed = true;
      }
    }
    if (changed) this._save();
    if (count) console.log(`[AdminPanel] 허브 패널 ${count}개 동기화 완료`);
    return count;
  }
}

module.exports = { AdminPanel, CATEGORIES, CAT_ORDER };
