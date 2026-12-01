'use strict';

// 서버 IPv6 반쪽 라우팅 회피: discord 음성(discord.media 등)이 죽은 IPv6로 연결되는 것 방지 → IPv4 우선
require('dns').setDefaultResultOrder('ipv4first');

require('dotenv').config();
const {
  Client, GatewayIntentBits, Collection, Options, Partials,
  ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder,
  EmbedBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
} = require('discord.js');
const fs   = require('fs');
const path = require('path');

const { db, queries, enterGuild, runWithGuild, listGuildDbIds } = require('./src/database');
const { RngPoller }           = require('./src/rng-poller');
const { Panel, BET_TYPE_KO }  = require('./src/panel');
const { RewardManager }       = require('./src/rewards');
const { Notifier }            = require('./src/notifier');
const { AdminPanel }          = require('./src/admin-panel');
const attendance              = require('./src/attendance');
const { handleBumpMessage }   = require('./src/bump');
const airdrop                 = require('./src/airdrop');
const payback                 = require('./src/payback');
const comp                    = require('./src/comp');
const lottoPromo             = require('./src/lotto-promo');
const progressive             = require('./src/progressive');
const licenseMiddleware       = require('./src/license-middleware');
const licenseNotifier         = require('./src/license-notifier');
const lottery                 = require('./src/lottery');
const redistribute            = require('./src/redistribute');
const autoBurn                = require('./src/auto-burn');
const giveaway                = require('./src/giveaway');
const auction                 = require('./src/auction');
const help                    = require('./src/help');
const { approveLoan, repayLoan, forceCollect, loanStatusText, calcInterest } = require('./src/loans');
const {
  makeDeck, handValue, formatHand, isBust, dealerPlay, resolveGame,
} = require('./src/blackjack');
const { CHOICES: RPS_CHOICES, getWinner: rpsWinner } = require('./src/commands/가위바위보');
const { drawBlackjackCanvas } = require('./src/blackjack-canvas');
const OG = require('./src/owner-bg'); // 유저별 커스텀 배경
const holdem = require('./src/casino-holdem');
const { drawHoldemCanvas } = require('./src/holdem-canvas');
const { drawRpsCanvas } = require('./src/rps-canvas');
const { HorseManager } = require('./src/horse');
const { CrazyTimePoller } = require('./src/crazy-time');
const crazyPanel = require('./src/crazy-panel');
const { startBridge } = require('./src/bridge');
const { startAdminApi } = require('./src/admin-api');
const { chargeGameTax, ensureBankAccount, bankDeposit, bankSettle } = require('./src/bank');
const fairness = require('./src/fairness');
const bankPanel = require('./src/bank-panel');
const shopPanel = require('./src/shop-panel');
const bankLoan = require('./src/bank-loan');
const creditSys = require('./src/credit');
const { initSticky, handleStickyMessage } = require('./src/sticky');
const music                   = require('./src/music');
const russianRoulette         = require('./src/russian-roulette');
const quizGame                = require('./src/quiz');
const level                   = require('./src/level'); // 레벨 시스템(fold-in) — require 시 logTransaction 훅 자동 등록

// ─── 봇 소유자 ID (서버 관리자 권한 없어도 항상 접근 가능) ───
const OWNER_ID = '1476855845454217399';
// 방어권 시스템방어: 봇이 직접 건 타임아웃(/해 등)은 자동방어 제외 (자기 타임아웃 되돌림 방지)
const _botTimeoutGuard = new Set();
function _guardBotTimeout(id) { _botTimeoutGuard.add(id); setTimeout(() => _botTimeoutGuard.delete(id), 15000); }

// ─── Discord 클라이언트 ───
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildModeration,
  ],

  // ── 로그: 캐시 밖(오래된) 메시지의 삭제/수정도 받기 위해 파셜 활성 ──
  partials: [Partials.Message, Partials.Channel],

  // ── 메모리 누수 차단: 캐시 상한 (무제한 캐시가 OOM 원인이었음, 2026-09-08) ──
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 50,          // 채널당 메시지 캐시 무제한→50 (첨부/내용 보유가 최대 누수원)
    GuildMemberManager: { maxSize: 2000, keepOverLimit: m => m.id === m.client.user.id },
    UserManager:        { maxSize: 2000, keepOverLimit: u => u.id === u.client.user.id },
    PresenceManager:    { maxSize: 500 },   // 난사 온라인판정 유지하되 상한
    ReactionManager: 0,
  }),

  // ── 주기적 스위핑: 오래된 캐시 evict ──
  sweepers: {
    ...Options.DefaultSweeperSettings,
    messages:     { interval: 300,  lifetime: 600 },   // 5분마다, 10분 지난 메시지 제거
    presences:    { interval: 600,  filter: () => () => true },
    users:        { interval: 3600, filter: () => u => u.id !== u.client.user.id },
    guildMembers: { interval: 3600, filter: () => m => m.id !== m.client.user.id },
  },
});

// ─── 네이티브 메모리 회수: 캔버스 버퍼 누수 완화 (--expose-gc 필요, 2026-10-25) ──
// JS 힙이 작아 V8이 GC를 거의 안 돌려 @napi-rs/canvas 네이티브 버퍼가 쌓임 → 주기적 강제 수거
if (typeof global.gc === 'function') {
  setInterval(() => { try { global.gc(); } catch (_) {} }, 10 * 60 * 1000).unref();
  console.log('[mem] periodic gc enabled (10m)');
} else {
  console.warn('[mem] global.gc 없음 — node를 --expose-gc로 실행해야 함');
}

// ─── 커맨드 로드 ───
client.commands = new Collection();
for (const file of fs.readdirSync('./src/commands').filter(f => f.endsWith('.js'))) {
  const cmd = require(path.join(__dirname, 'src/commands', file));
  if (cmd.data) client.commands.set(cmd.data.name, cmd);
}

// ─── 서비스 초기화 ───
const poller        = new RngPoller();
const panel         = new Panel(client);
const rewardManager = new RewardManager(client);
const adminPanel    = new AdminPanel(client);
const horse         = new HorseManager(client);
const crazyPoller   = new CrazyTimePoller();
// ── 핸들러 공용 컨텍스트: 추출된 src/handlers/* 모듈에 런타임 싱글톤 주입 ──
const handlerCtx = { client, poller, panel, rewardManager, adminPanel, horse, crazyPoller, crazyPanel };
require('./src/handlers/admin').bind(handlerCtx);
music.setup(client); // 🎵 Lavalink 매니저 생성 + raw voice 이벤트 릴레이 등록
const notifier      = process.env.NOTIFY_CHANNEL_ID
  ? new Notifier(client, process.env.NOTIFY_CHANNEL_ID)
  : null;

if (!notifier) console.warn('[Bot] NOTIFY_CHANNEL_ID 미설정 — 채널 알림 비활성화');

// ─── Poller 이벤트 → Panel ───
poller.on('betting_open',   data => panel.onBettingOpen(data));
poller.on('betting_closed', data => panel.onBettingClosed(data));
poller.on('lightning_reveal', data => panel.onLightningReveal(data));
poller.on('card_reveal',   data => panel.onCardReveal(data));
poller.on('game_result',    data => { panel.onGameResult(data); baccJackpotAnnounce(data).catch(() => {}); });
poller.on('bet_result',     data => panel.onBetResult(data));
poller.on('bet_placed',     data => panel.onBetPlaced(data));
poller.on('connected',      ()   => console.log('[RNG] 봇 연결됨'));
poller.on('disconnected',   ()   => console.log('[RNG] 연결 끊김'));
crazyPoller.on('betting_open',   d => crazyPanel.onBettingOpen(d));
crazyPoller.on('betting_closed', d => crazyPanel.onBettingClosed(d));
crazyPoller.on('spin_result',    d => crazyPanel.onSpinResult(d));
crazyPoller.on('bonus_open',     d => crazyPanel.onBonusOpen(d));
crazyPoller.on('bonus_result',   d => crazyPanel.onBonusResult(d));
crazyPoller.on('game_result',    d => crazyPanel.onGameResult(d));
crazyPoller.on('bet_result',     d => crazyPanel.onBetResult(d));

// ─── ⚡ 라이트닝 바카라 대박 공지 (라이트닝 배수 30x+ 시 채팅 채널에 캔버스+임베드) ───
const { drawBaccaratCanvas }  = require('./src/baccarat-canvas');
const { LEGACY_GUILD }        = require('./src/database');
const BACC_JACKPOT_CHANNEL    = require('./src/attendance').ANNOUNCE_CHANNEL_ID;
const BACC_JACKPOT_MIN_MULT   = 30;

async function baccJackpotAnnounce(data) {
  try {
    const winner = data.winner;
    const mult = data.mults ? (data.mults[winner] || 1) : 1;
    if (mult < BACC_JACKPOT_MIN_MULT) return;
    // 메인 길드 당첨자 집계
    let winners = [];
    runWithGuild(LEGACY_GUILD, () => {
      const settled = queries.getSettledBets.all(data.gameId, data.roundId);
      winners = settled.filter(b => b.result === 'win' && b.bet_type === winner).sort((a, b) => b.payout - a.payout);
    });
    const totalPaid = winners.reduce((s, b) => s + (b.payout - b.amount), 0);
    const buf = drawBaccaratCanvas({
      phase: 'result',
      playerCards: data.cards.player, bankerCards: data.cards.banker,
      playerScore: data.scores.player, bankerScore: data.scores.banker,
      winner, playerPair: data.playerPair, bankerPair: data.bankerPair,
      lightning: data.lightning, mults: data.mults,
      winnerList: winners.length ? winners.map(b => `@${b.discord_id} +${(b.payout - b.amount).toLocaleString()}P`).join(', ') : '',
      beadPlate: data.beadPlate,
    });
    const file = new AttachmentBuilder(buf, { name: 'baccarat.png' });
    const wname = winner === 'player' ? '플레이어' : winner === 'banker' ? '뱅커' : '타이';
    const embed = new EmbedBuilder()
      .setColor(0xfbbf24)
      .setTitle('⚡ 라이트닝 바카라 대박 발생!')
      .setDescription(`**${wname}** 승리에서 **라이트닝 x${mult.toLocaleString()}** 폭발! 💥`)
      .addFields(
        { name: '🎴 결과', value: `${winner === 'tie' ? 'TIE' : wname + ' WIN'} · 배수 **x${mult.toLocaleString()}**`, inline: true },
        { name: '🏆 당첨', value: winners.length ? `${winners.length}명 · **+${totalPaid.toLocaleString()}P**` : '—', inline: true },
      )
      .setImage('attachment://baccarat.png')
      .setFooter({ text: '지금 /바카라 패널에서 참여! · 이긴 손패가 라이트닝 카드면 배수 폭발 ⚡' })
      .setTimestamp();
    const ch = await client.channels.fetch(BACC_JACKPOT_CHANNEL).catch(() => null);
    if (ch && typeof ch.send === 'function') {
      await ch.send({ embeds: [embed], files: [file], allowedMentions: { parse: [] } }).catch(e => console.error('[Bacc] 대박 공지 전송 실패:', e.message));
    }
  } catch (e) {
    console.error('[Bacc] 대박 공지 실패:', e.message);
  }
}


// ─── Poller 이벤트 → Notifier ───
if (notifier) {
  poller.on('betting_open', data => notifier.onBettingOpen(data));
  poller.on('game_result',  data => notifier.onGameResult(data));
  console.log(`[Bot] Notifier 활성화 — 채널: ${process.env.NOTIFY_CHANNEL_ID}`);
}

// ─── Discord 준비 ───
client.once('ready', async () => {
  initSticky(client);
  try { const _ob = await require('./src/owner-bg').initOwnerBg(); console.log('[OwnerBg] banner ' + (_ob ? 'loaded' : 'none')); } catch (e) { console.error('[OwnerBg] init 실패:', e.message); }
  console.log(`[Bot] ${client.user.tag} 온라인!`);
  ensureBankAccount(db, queries);
  bankPanel.init(client).catch(e => console.error('[BankPanel] init 실패:', e.message));
  shopPanel.init(client).catch(e => console.error('[ShopPanel] init 실패:', e.message));

  // 기존 서버 멤버 전체 자동 가입 — 각 서버 멤버는 각 서버 DB에만 (길드별 격리)
  for (const [, guild] of client.guilds.cache) {
    await runWithGuild(guild.id, async () => {
    try {
      const members = await guild.members.fetch();
      let count = 0;
      for (const [, member] of members) {
        if (member.user.bot) continue;
        const existing = queries.getUser.get(member.user.id);
        if (!existing) {
          queries.createUser.run(member.user.id, member.user.username);
          count++;
        }
      }
      if (count > 0) console.log(`[Bot] ${guild.name}: ${count}명 자동 가입 완료`);
    } catch (e) {
      console.error(`[Bot] ${guild.name} 멤버 가져오기 실패:`, e.message);
    }
    });
  }

  poller.start();
  music.ready(client).catch(e => console.error('[Music] 재시작 패널 복구 실패:', e.message)); // 🎵 재시작 시 음악 패널 idle 리셋
  crazyPanel.init(client);
  crazyPoller.start();
  rewardManager.startVoiceTimer();
  attendance.startScheduler(client);
  creditSys.startScheduler(client); // 셀프대출 연체 체크 (매일 KST 자정 이후, 길드별)
  payback.startScheduler(client); // 매일 KST 지정 시각 자동 페이백
  comp.startScheduler(client);    // 매일 KST 지정 시각 롤링 콤프
  lottoPromo.startScheduler(client); // 통합복권 프로모 자동원복 (crontab → 봇내부 이전)
  progressive.startScheduler(client); // 프로그레시브 잭팟 라운드 자동 정산
  giveaway.startScheduler(client); // 경품(버튼 추첨) 마감 자동 추첨
  auction.startScheduler(client);  // 경매 마감 자동 낙찰 (길드별 순회)
  autoBurn.startScheduler(client); // 자동 회수·소각 (메인서버, ~2026-08-05, KST 11:00)
  licenseNotifier.startScheduler(client); // 라이센스 만료 D-7/3/1/만료 알림 (KST 10:00)
  require('./src/invites').initCache(client); // 초대 보상: 초대코드 사용횟수 캐시 초기화
  adminPanel.resync().catch(() => {}); // 저장된 관리자 패널을 최신 버튼으로 자동 동기화
  // [경마 제거 → 크레이지타임 교체] horse.recover() 비활성
  startBridge(); // 마인팜 브릿지 HTTP API 기동 (마크 플러그인 ↔ 카지노 경제 연동)
  startAdminApi(client); // 관리 API(데스크톱 exe) 기동 - 127.0.0.1 SSH터널 전용
  require('./src/commands/하이로우').startSweeper(client); // 하이로우 방치 게임 자동 정산 (60초 무응답)
  require('./src/commands/슬롯').startSweeper(client); // 슬롯 방치 세션 정리 + 중단 프리스핀 복구
  level.startSweeper(client); // 레벨: 비채팅(음성/출석 등) 레벨업 보상역할·알림 처리
  level.startTopRoleScheduler(client); // 레벨: 전체 1위 역할 자동 갱신(1시간)
  require('./src/inactivity-decay').startScheduler(client); // 비활성 포인트 감쇠(길드별 설정, 기본 OFF)
  require('./src/retention').startScheduler(); // faucet 로그 90일 retention(길드별, 기본 ON)
  require('./src/tickets').startScheduler(client); // 티켓: 닫기요청 타임아웃 + 자동닫기(무응답/유휴)
  require('./src/voice-camp').restoreAll(client); // 음성 알박기: 저장된 상주 채널 복귀
  require('./src/voice/jtc').restoreAndCleanup(client).catch(e => console.error('[JTC] 재시작 정리 실패:', e.message)); // 임시 음성채널: 빈 채널 정리 + DB 정합

  // ─── 경제 육성 시스템: config 검증 + 마카롱 시세 랜덤워크 스케줄러 ───
  try { require('./src/economy/config').validateAll(); console.log('[eco] config 확률표 검증 통과'); }
  catch (e) { console.error('[eco] config 검증 실패:', e.message); }
  {
    const ecoMarket = require('./src/economy/market');
    const tickMin = (() => { try { return require('./src/economy/config').load('macaron').market.tick_min || 20; } catch { return 20; } })();
    setInterval(() => { try { ecoMarket.tickAll(); } catch (e) { console.error('[eco market] tick 오류:', e.message); } }, tickMin * 60 * 1000);
    console.log(`[eco] 마카롱 시세 스케줄러 시작 (${tickMin}분 주기)`);
  }

  // ─── 역할복권 만료 역할 자동 회수 (1분 주기, 봇 재시작 안전) ───
  setInterval(async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    for (const gid of listGuildDbIds()) {
      await runWithGuild(gid, async () => {
        try {
          const expired = queries.getExpiredRoleGrants.all(nowSec);
          for (const g of expired) {
            try {
              const guild  = client.guilds.cache.get(g.guild_id);
              const member = guild ? await guild.members.fetch(g.discord_id).catch(() => null) : null;
              if (member && member.roles.cache.has(g.role_id)) {
                await member.roles.remove(g.role_id, '역할복권 기간 만료').catch(() => {});
              }
            } catch (e) { console.error('[RoleExpiry] 회수 실패:', e.message); }
            queries.deleteRoleGrantById.run(g.id);
          }
          if (expired.length) console.log(`[RoleExpiry] ${gid} 만료 역할 ${expired.length}개 회수`);
        } catch (e) { console.error('[RoleExpiry] 타이머 오류:', e.message); }
      });
    }
  }, 60000);
  console.log('[RoleExpiry] 역할 만료 회수 타이머 시작');

  // ─── 역할복권 자동지급 리컨실러 (3분 주기) ───
  // DB(role_grants)엔 당첨 기록이 있는데 실제 디스코드 역할이 없는 유저를 찾아 자동 재부여.
  // 사람이 몰려 roles.add가 일시적으로 실패해도 여기서 자가치유되므로 수동 지급이 필요 없다.
  const runRoleReconcile = async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    for (const gid of listGuildDbIds()) {
      await runWithGuild(gid, async () => {
        try {
          const active = queries.getActiveRoleGrants.all(nowSec);
          let fixed = 0, left = 0;
          const leftUsers = new Set();
          for (const g of active) {
            try {
              const guild = client.guilds.cache.get(g.guild_id);
              if (!guild) continue;
              const role = guild.roles.cache.get(g.role_id);
              if (!role) continue; // 삭제된 역할은 만료 스위퍼/역할삭제 훅이 처리
              if (leftUsers.has(g.discord_id)) continue; // 이미 정리한 이탈자
              let member = guild.members.cache.get(g.discord_id) || null;
              if (!member) {
                try { member = await guild.members.fetch(g.discord_id); }
                catch (e) {
                  // Unknown Member/User = 서버 이탈 확정 → 정원 반환(role_grants+인벤 삭제). 네트워크/레이트 오류는 보류(grant 유지).
                  if (e && (e.code === 10007 || e.code === 10013)) {
                    const rg = db.prepare("DELETE FROM role_grants WHERE discord_id = ?").run(g.discord_id);
                    db.prepare("DELETE FROM user_inventory WHERE discord_id = ?").run(g.discord_id);
                    leftUsers.add(g.discord_id); left += rg.changes;
                  }
                  continue;
                }
              }
              if (!member) continue;
              if (!member.roles.cache.has(g.role_id)) {
                await member.roles.add(g.role_id, '역할복권 당첨(리컨실러 자동지급)');
                fixed++;
              }
            } catch (e) { console.error('[RoleReconcile] 재부여 실패:', g.discord_id, e.code || e.message); }
          }
          if (fixed) console.log(`[RoleReconcile] ${gid} 누락 역할 ${fixed}개 자동 재부여`);
          if (left)  console.log(`[RoleReconcile] ${gid} 서버 이탈자 정원반환: 역할 ${left}건 삭제`);
        } catch (e) { console.error('[RoleReconcile] 타이머 오류:', e.message); }
      });
    }
  };
  setInterval(runRoleReconcile, 180000);
  setTimeout(runRoleReconcile, 20000); // 시작 20초 후 즉시 1회 — 그동안 쌓인 이탈자 정원 즉시 반환
  console.log('[RoleReconcile] 역할 자동지급 리컨실러 시작 (3분 주기 + 시작 직후 1회)');

  // ─── 봇 시작 시 음성방 세션 복구 ───
  let voiceRecoveryCount = 0;
  for (const [, guild] of client.guilds.cache) {
    for (const [, channel] of guild.channels.cache) {
      if (channel.type !== 2) continue; // GuildVoice
      for (const [, member] of channel.members) {
        if (member.user.bot) continue;
        rewardManager.onVoiceJoin(member.user.id, member.user.username, channel.id, null, guild.id);
        voiceRecoveryCount++;
      }
    }
  }
  console.log('[Reward] 음성방 세션 복구: ' + voiceRecoveryCount + '명');

  // 음성채널 접속 (자동 재연결 포함)
  const {
    joinVoiceChannel,
    VoiceConnectionStatus,
    entersState,
  } = require('@discordjs/voice');

  // 끊김 감지 → 자동복구 대기 → 실패 시 파괴 후 재접속하는 영속 연결 함수
  async function connectVoicePersistent(guildId, channelId) {
    // ready 시점에 캐시가 비어있을 수 있으므로 fetch로 강제 로드
    let guild = client.guilds.cache.get(guildId);
    if (!guild) {
      try { guild = await client.guilds.fetch(guildId); } catch (_) {}
    }
    if (!guild) {
      console.warn('[Voice] 서버를 찾을 수 없음:', guildId, '→ 15초 후 재시도');
      setTimeout(() => connectVoicePersistent(guildId, channelId), 15000);
      return;
    }
    let vc = guild.channels.cache.get(channelId);
    if (!vc) {
      try { vc = await guild.channels.fetch(channelId); } catch (_) {}
    }
    if (!vc) {
      console.warn('[Voice] 채널을 찾을 수 없음:', channelId, '→ 15초 후 재시도');
      setTimeout(() => connectVoicePersistent(guildId, channelId), 15000);
      return;
    }

    let connection;
    try {
      connection = joinVoiceChannel({
        channelId,
        guildId,
        adapterCreator: guild.voiceAdapterCreator,
        selfMute: true,   // 마이크(보이스) 끔
        selfDeaf: true,   // 헤드셋(듣기) 끔
      });
    } catch (e) {
      console.error('[Voice] 접속 실패:', e.message, '→ 10초 후 재시도');
      setTimeout(() => connectVoicePersistent(guildId, channelId), 10000);
      return;
    }

    // 연결이 끊기면 5초간 자동복구를 기다려보고, 안 되면 파괴 후 재접속
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      console.warn('[Voice] 연결 끊김 감지:', guild.name, '/', vc.name);
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5000),
        ]);
        console.log('[Voice] 자동 재연결 진행 중...');
      } catch {
        console.warn('[Voice] 자동복구 실패 → 재접속 시도');
        try { connection.destroy(); } catch (_) {}
        setTimeout(() => connectVoicePersistent(guildId, channelId), 5000);
      }
    });

    connection.on(VoiceConnectionStatus.Ready, () => {
      console.log('[Voice] 음성채널 접속 완료:', guild.name, '/', vc.name);
    });

    connection.on('error', (err) => {
      console.error('[Voice] 연결 오류:', err?.message);
    });
  }

  // 루시드드림 서버 음성채널 접속 (봇이 떠난 1330 서버는 제거)
  // connectVoicePersistent('1513554970304319528', '1513554971222872109'); // 2026-07-06 채널 삭제됨(로그스팸) — 새 채널 ID로 재활성화 가능
});

// ─── 봇이 새 서버에 초대됨 → guild_id 자동수집 + 라이센스 미등록 안내 ───
client.on('guildCreate', guild => {
  enterGuild(guild.id);
  require('./src/guild-onboard').onGuildCreate(guild);
});

// ─── 서버 신규 입장 → 자동 가입 + 환영 메시지 ───
client.on('guildMemberAdd', member => {
  try { if (member.user && !member.user.bot) require('./src/newbie').setNewbie(member.id, require('./src/newbie').NEWBIE_DAYS, 'auto'); } catch (_) {}
  enterGuild(member.guild?.id);
  if (member.user.bot) return;
  if (require('./src/kkang').shouldCut(member)) return; // 깡계 컷: 환영/가입 스킵 (kkang 리스너가 DM+강퇴 처리)
  const existing = queries.getUser.get(member.user.id);
  if (!existing) {
    queries.createUser.run(member.user.id, member.user.username);
    console.log(`[Bot] 자동 가입: ${member.user.username}`);
  }
  require('./src/commands/환영메세지').onMemberAdd(member);
  require('./src/invites').onMemberAdd(member); // 초대 보상: 초대자 판별 + 기록
  level.onMemberAdd(member); // 재입장: 보유 XP 기준 보상역할 재지급
});

// ─── 서버 이탈 → 조기 이탈 초대 무효화 ───
client.on('guildMemberRemove', member => {
  enterGuild(member.guild?.id);
  require('./src/invites').onMemberRemove(member);
  require('./src/tickets').onMemberRemove(member).catch(() => {}); // 티켓: 작성자 이탈 시 autoclose_leave 패널 자동 닫기
  // 이탈 유저 역할 정원(role_grants) + 인벤(user_inventory) 자동 정리
  try {
    if (member.user && !member.user.bot) {
      const rg = db.prepare("DELETE FROM role_grants WHERE discord_id = ?").run(member.id);
      const inv = db.prepare("DELETE FROM user_inventory WHERE discord_id = ?").run(member.id);
      if (rg.changes || inv.changes) console.log(`[MemberLeave] 이탈 정리: ${member.user?.username || member.id} — 역할 ${rg.changes}건, 인벤 ${inv.changes}건 삭제`);
    }
  } catch (e) { console.error('[MemberLeave] 정리 오류:', e.message); }
});

// ─── 초대코드 생성/삭제 → 초대 캐시 동기화 ───
client.on('inviteCreate', inv => { require('./src/invites').onInviteCreate(inv); });
client.on('inviteDelete', inv => { require('./src/invites').onInviteDelete(inv); });

// ─── 역할 변경 감지 → 인증 역할 획득 시 환영 메시지 ───
client.on('guildMemberUpdate', (oldMember, newMember) => {
  enterGuild(newMember.guild?.id);
  if (newMember.user && newMember.user.bot) return;
  require('./src/commands/환영메세지').onMemberUpdate(oldMember, newMember);

  // ── 방어권 시스템 타임아웃 방어 (도파민 1513 전용) ──
  // 관리자/디스코드 네이티브 타임아웃이 새로 걸리면, 방어권 보유 유저는 자동 해제 + 방어권 1개 소모
  try {
    if (newMember.guild?.id === '1513554970304319528') {
      const _now = Date.now();
      const _before = oldMember.communicationDisabledUntilTimestamp || 0;
      const _after  = newMember.communicationDisabledUntilTimestamp || 0;
      if (_after > _now && !(_before > _now) && !_botTimeoutGuard.has(newMember.id)) {
        const _def = queries.getDefenseInventory.get(newMember.id);
        if (_def && _def.quantity > 0) {
          newMember.timeout(null, '방어권 자동 방어').then(() => {
            db.prepare('UPDATE user_inventory SET quantity = quantity - 1 WHERE discord_id = ? AND item_id = ?').run(newMember.id, _def.item_id);
            db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ? AND quantity <= 0').run(newMember.id, _def.item_id);
            console.log('[Defense] 시스템 타임아웃 방어: ' + (newMember.user?.username || newMember.id) + ' (' + _def.name + ' 소모)');
            newMember.send('🛡️ **' + newMember.guild.name + '**에서 걸린 타임아웃을 **방어권**으로 자동 방어했습니다. (' + _def.name + ' 1개 소모)').catch(() => {});
            try {
              const _ch = newMember.guild.channels.cache.get('1513554970992181345');
              if (_ch) _ch.send({ embeds: [ new EmbedBuilder().setColor(0x3498db).setTitle('🛡️ 방어권 발동').setDescription('<@' + newMember.id + '> 님이 걸린 타임아웃을 **방어권**으로 막았습니다!').setFooter({ text: _def.name + ' 1개 소모' }).setTimestamp() ], allowedMentions: { users: [newMember.id] } }).catch(() => {});
            } catch (_) {}
          }).catch((e) => {
            console.log('[Defense] 방어 실패(역할 위계 추정): ' + (newMember.user?.username || newMember.id) + ' — ' + e.message);
          });
        }
      }
    }
  } catch (e) { console.error('[Defense] 시스템방어 오류:', e.message); }

  // 역할 회수 감지(수동/서버설정 불문) → 역할복권 인벤 기록 자동 삭제 (동기화)
  try {
    const removed = oldMember.roles.cache.filter(r => !newMember.roles.cache.has(r.id));
    for (const [rid] of removed) {
      const res = queries.deleteRoleGrantByUserRole.run(newMember.id, rid);
      if (res.changes) console.log(`[RoleSync] 역할 회수 → 인벤 기록 삭제: ${newMember.user?.username || newMember.id} / ${rid}`);
    }
  } catch (e) { console.error('[RoleSync] guildMemberUpdate 오류:', e.message); }
});

// ─── 서버에서 역할 자체가 삭제됨 → 해당 역할 인벤 기록 전체 정리 ───
client.on('guildRoleDelete', role => {
  enterGuild(role.guild?.id);
  try {
    const res = queries.deleteRoleGrantsByRole.run(role.id);
    if (res.changes) console.log(`[RoleSync] 역할 삭제됨 → 인벤 기록 ${res.changes}건 정리: ${role.name} (${role.id})`);
  } catch (e) { console.error('[RoleSync] guildRoleDelete 오류:', e.message); }
});

// ─── 채팅 보상 + 범프 보상 ───
client.on('messageCreate', msg => {
  enterGuild(msg.guild?.id);
  // ── 렉코드(채팅 크래시) 자동방어: 위험 메시지면 삭제+28일 타임아웃 후 중단 ──
  if (require('./src/anticrash').guard(msg)) return;
  if (require('./src/maintenance').gateMessage(msg)) return; // 점검 위장 모드
  require('./src/security').onMessage(msg).catch(() => {}); // 보안: 자연어 명령 + 자동검열 (셋업 길드만)
  rewardManager.onMessage(msg);
  if (msg.guild && msg.member && !msg.author.bot) level.onActivity(msg.guild, msg.member, msg.channel); // 레벨업 즉시 처리(변동 시만)
  handleBumpMessage(client, msg);
  airdrop.addActivity(msg);
  handleStickyMessage(msg);
  music.handleMessage(msg).catch(() => {}); // 🎵 음악 전용 채널 곡 입력 → 재생/큐추가
  require('./src/invites').onMessage(msg); // 초대 보상: 초대된 사람 채팅 카운트 → 조건 달성 시 지급
  quizGame.onMessage(msg); // 🧠 퀴즈 진행 중이면 채팅으로 정답 수집
  require('./src/tickets').onMessage(msg); // 🎫 티켓 채널 메시지 추적(첫 응답/마지막 활동)

  // ─── prefix 커맨드 (!해 !통묶 !소명) ───
  if (!msg.author.bot && msg.content.startsWith('!')) {
    (async () => {
      const OWNER_ID = '1476855845454217399';
      const args    = msg.content.trim().split(/\s+/);
      const cmd     = args[0];
      const target  = msg.mentions.users.first();
      if (cmd === '!자동패치') { if (msg.author.id === '1476855845454217399') require('./src/maintenance').runAutoPatch(client, msg.channel).catch(() => {}); return; }
      if (cmd === '!점검') { const m = require('./src/maintenance'); if (msg.author.id === '1476855845454217399') { if (args[1]) { const r = m.setMaintenance(args[1], parseInt(args[2])||30); msg.reply('가짜 점검 ON — 대상 '+r.guildId+', '+r.minutes+'분. !자동패치로 복구.').catch(()=>{}); } else msg.reply('사용법: !점검 서버ID 분').catch(()=>{}); } return; }

      if (cmd === '!해') {
        if (!require('./src/commands/해').HAE_WHITELIST.has(msg.author.id)) return; // 해 화이트리스트 (/해와 공유)
        const haeRemain = 60_000 - (Date.now() - (msg.client._haeLastUse || 0));
        if (haeRemain > 0) { await msg.reply('⏳ 해 쿨타임 **' + Math.ceil(haeRemain / 1000) + '초** 남았습니다.').catch(() => {}); return; }
        const { EmbedBuilder, AttachmentBuilder } = require('discord.js');
        const path = require('path');
        await msg.guild.members.fetch().catch(() => {});
        const eligible = [...msg.guild.members.cache.values()].filter(m => {
          if (m.user.bot) return false;
          if (m.id === msg.author.id) return false;
          if (m.permissions.has('Administrator')) return false;
          if (m.permissions.has('ModerateMembers')) return false;
          return true;
        });
        if (!eligible.length) { await msg.reply('❌ 타임아웃 가능한 멤버가 없습니다.'); return; }
        const victim = eligible[Math.floor(Math.random() * eligible.length)];
        _guardBotTimeout(victim.id); // 방어권 자동방어 대상서 제외(봇 자기 타임아웃)
        try { await victim.timeout(10_000, '해 - 랜덤 타임아웃'); } catch {
          await msg.reply('❌ 타임아웃 권한 없음.'); return;
        }
        msg.client._haeLastUse = Date.now(); // 성공 시에만 쿨타임 소모
        const GIF_PATH = path.join(__dirname, 'assets/해.gif');
        const file  = new AttachmentBuilder(GIF_PATH, { name: '해.gif' });
        const embed = new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle('解').setDescription('<@' + victim.id + '>, 세상이 갈라집니다')
          .setImage('attachment://해.gif')
          .setFooter({ text: '랜덤 타임아웃 10초 적용' })
          .setTimestamp();
        await msg.channel.send({ content: '<@' + victim.id + '>', embeds: [embed], files: [file], allowedMentions: { users: [victim.id] } }).catch(() => {});

      } else if (cmd === '!통묶') {
        if ((msg.author.id !== OWNER_ID && msg.author.id !== '1513191828629884981')) return; // 오너 전용
        if (!target) { await msg.reply('❌ `!통묶 @유저 [분]` — 분 생략 시 5분, `0`이면 영구'); return; }
        const { isFrozen, freeze, isPermanent } = require('./src/freeze');
        if (isFrozen(target.id)) { await msg.reply('⚠️ 이미 통묶 상태입니다. (`!소명`으로 해제 후 재설정)'); return; }
        // 멘션이 아닌 첫 숫자 토큰 = 통묶 시간(분). 없으면 기본 5분, 0이면 영구.
        const minsArg = args.slice(1).find(a => /^\d+$/.test(a));
        const mins = minsArg !== undefined ? parseInt(minsArg, 10) : 5;
        const expiresAt = freeze(target.id, msg.author.id, mins === 0 ? 0 : mins * 60);
        const perm = isPermanent(expiresAt);
        const { EmbedBuilder } = require('discord.js');
        const embed = new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle('🔒 통묶')
          .setDescription('<@' + target.id + '>님의 포인트 적립/사용/게임이 ' + (perm ? '**영구 차단**됩니다. (`!소명`으로만 해제)' : '**' + mins + '분간 차단**됩니다.'))
          .addFields(
            { name: '대상', value: '<@' + target.id + '> (' + target.username + ')', inline: true },
            { name: '해제 시각', value: perm ? '♾️ 영구 (소명 시 해제)' : '<t:' + expiresAt + ':R>', inline: true },
          )
          .setFooter({ text: '집행: ' + msg.author.username })
          .setTimestamp();
        await msg.channel.send({ embeds: [embed] });

      } else if (cmd === '!뉴비') {
        if ((msg.author.id !== OWNER_ID && msg.author.id !== '1513191828629884981')) return;
        if (!target) { await msg.reply('❌ `!뉴비 @유저 [일]` — 일 생략 시 2일 보호 (타임아웃 면제 + 적립 2배)'); return; }
        const nb1 = require('./src/newbie');
        const daysArg = args.slice(1).find(a => /^\d+$/.test(a));
        const days = daysArg !== undefined ? parseInt(daysArg, 10) : nb1.NEWBIE_DAYS;
        const nbExp = nb1.setNewbie(target.id, days, msg.author.id);
        const { EmbedBuilder: EB1 } = require('discord.js');
        const nbEmbed = new EB1().setColor(0x22c55e).setTitle('🐣 뉴비 보호')
          .setDescription('<@' + target.id + '>님이 **' + days + '일간 뉴비 보호**를 받습니다.\n타임아웃(갈/난사) 면제 + 채팅/음성 적립 ' + nb1.NEWBIE_MULT + '배')
          .addFields({ name: '해제 시각', value: '<t:' + nbExp + ':R>', inline: true })
          .setFooter({ text: '지정: ' + msg.author.username }).setTimestamp();
        await msg.channel.send({ embeds: [nbEmbed] });
      } else if (cmd === '!뉴비컷') {
        if ((msg.author.id !== OWNER_ID && msg.author.id !== '1513191828629884981')) return;
        if (!target) { await msg.reply('❌ !뉴비컷 @유저'); return; }
        const nb2 = require('./src/newbie');
        if (!nb2.isNewbie(target.id)) { await msg.reply('⚠️ 뉴비 보호 상태가 아닙니다.'); return; }
        nb2.clearNewbie(target.id);
        await msg.reply('✂️ <@' + target.id + '>님의 뉴비 보호를 해제했습니다.');
      } else if (cmd === '!뉴비조회' || cmd === '!뉴비목록') {
        if ((msg.author.id !== OWNER_ID && msg.author.id !== '1513191828629884981')) return;
        const nb3 = require('./src/newbie');
        const nbList = nb3.listNewbies();
        const { EmbedBuilder: EB3 } = require('discord.js');
        if (!nbList.length) { await msg.reply('🐣 현재 뉴비 보호 중인 유저가 없습니다.'); return; }
        const nbLines = nbList.map(r => '• <@' + r.discord_id + '> — 해제 <t:' + r.expires_at + ':R>' + (r.created_by === 'auto' ? ' (자동)' : ''));
        const nbEmbed3 = new EB3().setColor(0x22c55e).setTitle('🐣 뉴비 보호 목록 (' + nbList.length + '명)')
          .setDescription(nbLines.join('\n').slice(0, 4000))
          .setFooter({ text: '타임아웃 면제 + 적립 ' + nb3.NEWBIE_MULT + '배 · !뉴비 / !뉴비컷 으로 관리' }).setTimestamp();
        await msg.channel.send({ embeds: [nbEmbed3] });
      } else if (cmd === '!소명') {
        if ((msg.author.id !== OWNER_ID && msg.author.id !== '1513191828629884981')) return; // 오너 전용
        if (!target) { await msg.reply('❌ !소명 @유저'); return; }
        const { isFrozen, unfreeze } = require('./src/freeze');
        if (!isFrozen(target.id)) { await msg.reply('⚠️ 통묶 상태가 아닙니다.'); return; }
        unfreeze(target.id);
        const { EmbedBuilder } = require('discord.js');
        const embed = new EmbedBuilder()
          .setColor(0x22c55e)
          .setTitle('🔓 소명')
          .setDescription('<@' + target.id + '>님의 통묶이 **즉시 해제**되었습니다.')
          .addFields({ name: '대상', value: '<@' + target.id + '> (' + target.username + ')', inline: true })
          .setFooter({ text: '해제: ' + msg.author.username })
          .setTimestamp();
        await msg.channel.send({ embeds: [embed] });
      } else if (cmd === '!히히') {
        const _hnow = Date.now();
        if (_hnow - ((global._hihiCD = global._hihiCD || new Map()).get(msg.author.id) || 0) < 60000) return; // 쿨타임 1분 (전원 사용 가능)
        global._hihiCD.set(msg.author.id, _hnow);
        const { drawHihi } = require('./src/ui-canvas');
        const buf = await drawHihi();
        await msg.channel.send({ files: [new AttachmentBuilder(buf, { name: 'hihi.png' })] });
      } else if (cmd === '!필필') {
        const _pnow = Date.now();
        if (_pnow - ((global._pilpilCD = global._pilpilCD || new Map()).get(msg.author.id) || 0) < 60000) return; // 쿨타임 1분 (전원 사용 가능)
        global._pilpilCD.set(msg.author.id, _pnow);
        const { drawHihi } = require('./src/ui-canvas');
        const buf = await drawHihi({ name: '김 필 필', subtitle: '백수  ( 알콜중독자 )', title: '술캠의 악마' });
        await msg.channel.send({ files: [new AttachmentBuilder(buf, { name: 'pilpil.png' })] });
      } else if (cmd === '!찐막') {
        if (msg.author.id !== '1474230163079303169') return; // 지정 유저 전용
        const _jnow = Date.now();
        if (_jnow - ((global._jjinmakCD = global._jjinmakCD || new Map()).get(msg.author.id) || 0) < 3000) return; // 쿨타임 3초
        global._jjinmakCD.set(msg.author.id, _jnow);
        const { drawJjinmak } = require('./src/ui-canvas');
        const buf = await drawJjinmak();
        await msg.channel.send({ files: [new AttachmentBuilder(buf, { name: 'jjinmak.png' })] }).catch(() => {});
      }
    })().catch(console.error);
  }

  // 신규 멤버(입장 48h 이내) 채팅 카운트
  if (msg.guild && msg.author && !msg.author.bot) {
    const member = msg.guild.members.cache.get(msg.author.id);
    if (member?.joinedTimestamp && (Date.now() - member.joinedTimestamp) <= 172800000) {
      try { queries.incrNewMemberChat.run(msg.author.id); } catch (_) {}
    }
  }
});

// ─── 보이스 보상 ───
require('./src/serverlog').register(client); // 서버로그: 채팅/유저/역할 이벤트 라우팅
require('./src/antinuke').register(client); // 보안: 테러방지 감사로그 감시 (셋업 길드만)
require('./src/kkang').register(client); // 보안: 깡계 자동강퇴 감시 (/깡계 컷 길드만)
client.on('voiceStateUpdate', (oldState, newState) => {
  enterGuild(newState.guild?.id || oldState.guild?.id);
  const userId    = newState.member?.user?.id;
  const username  = newState.member?.user?.username;
  const channelId = newState.channelId;
  if (!userId) return;
  const wasIn = !!oldState.channelId;
  const isIn  = !!newState.channelId;
  if (!wasIn && isIn)  rewardManager.onVoiceJoin(userId, username, channelId);
  if (wasIn  && !isIn) rewardManager.onVoiceLeave(userId);
  // 🔊 임시 음성채널(JTC) — 입장 생성/빈 채널 정리. 적립 로직과 독립(실패해도 적립 영향 X).
  Promise.resolve(require('./src/voice/jtc').onVoiceStateUpdate(oldState, newState))
    .catch(e => console.error('[JTC] voiceState 오류:', e.message));
});

// ─── 인터랙션 처리 ───
client.on('interactionCreate', async interaction => {
  enterGuild(interaction.guildId);
  // ── 봇 소유자 뱃지: 오너가 친 상호작용 응답 임베드에 '👑 봇 소유자' 자동 표시 ──
  if ((interaction.user?.id === '1476855845454217399' || interaction.user?.id === '1513191828629884981')) require('./src/owner-badge').applyOwnerBadge(interaction);
  if (await require('./src/maintenance').gateInteraction(interaction)) return; // 점검 위장 모드

  // ── 자동완성 ──
  if (interaction.isAutocomplete()) {
    const cmd = client.commands.get(interaction.commandName);
    if (cmd?.autocomplete) {
      await cmd.autocomplete(interaction).catch(() => {});
    }
    return;
  }

  // ── 라이센스 게이트 (슬래시·버튼·셀렉트·모달 공통. 오너·화이트리스트·/라이센스 계열은 미들웨어가 예외 처리) ──
  if (interaction.guildId) {
    const gcmd = interaction.isChatInputCommand() ? client.commands.get(interaction.commandName) : null;
    const gate = licenseMiddleware.check(interaction, gcmd);
    if (!gate.allowed) {
      return interaction.reply({ embeds: [gate.embed], flags: 64 }).catch(() => {});
    }
  }

  // ── 도박 쿨타임 게이트: '새 게임 시작' 남발 방지 (유저별 N초 1회). 진행 중 액션·라운드형 패널(바카라/크레이지타임)은 미적용 ──
  //   대상: 개인게임 슬래시(홀짝/하이로우/블랙잭/가위바위보/러시안룰렛/카지노홀덤) + 슬롯 실제 베팅(slot_spin 버튼)
  //   길드별 설정: game_cooldown_enabled(기본 OFF, '1'이면 ON) / game_cooldown_sec(기본 60). 오너 면제.
  {
    const isGameSlash = interaction.isChatInputCommand() &&
      ['홀짝', '하이로우', '블랙잭', '가위바위보', '카지노홀덤'].includes(interaction.commandName);
    const isSlotSpin  = interaction.isButton() && interaction.customId.startsWith('slot_spin');
    if (interaction.guildId && (isGameSlash || isSlotSpin)) {
      const r = require('./src/game-cooldown').check(interaction.guildId, interaction.user.id);
      if (!r.ok) {
        const sec = Math.ceil(r.remainMs / 1000);
        return interaction.reply({ content: `⏳ 도박 쿨타임이에요 — **${sec}초** 후에 다시 할 수 있어요. (게임 남발 방지)`, flags: 64 }).catch(() => {});
      }
    }
  }

  // ── 🎫 티켓 시스템 (버튼/모달/셀렉트 통합 라우팅, 영속 customId — 재시작해도 동작) ──
  if ((interaction.isButton() || interaction.isModalSubmit() || interaction.isAnySelectMenu()) && /^(ticket_|tk_|mp_|tkfb_)/.test(interaction.customId || '')) {
    return require('./src/tickets').handleInteraction(interaction).catch(e => { console.error('[Ticket] 인터랙션:', e.message); });
  }

  // ── 🔊 임시 음성채널(JTC) 영속 라우팅 (버튼/셀렉트/모달, 재시작 생존) ──
  if ((interaction.isButton() || interaction.isModalSubmit() || interaction.isAnySelectMenu()) && /^vc_/.test(interaction.customId || '')) {
    return require('./src/handlers/voice-buttons').handle(interaction).catch(e => { console.error('[JTC] 인터랙션:', e.message); });
  }

  // ── 컨텍스트 메뉴(메시지/유저 우클릭 → 앱) ──
  if (interaction.isMessageContextMenuCommand() || interaction.isUserContextMenuCommand()) {
    const cmd = client.commands.get(interaction.commandName);
    if (cmd?.execute) { try { await cmd.execute(interaction); } catch (e) { console.error('[Bot] 컨텍스트메뉴 오류:', e.message); } }
    return;
  }

  // ── 슬래시 커맨드 ──
  if (interaction.isChatInputCommand()) {
    const cmd = client.commands.get(interaction.commandName);
    if (!cmd) return;
    // 383850482172428298 — 10% 확률로 기능 대신 군가 ㅋㅋ
    if (interaction.user.id === '383850482172428298' && Math.random() < 0.1) {
      return interaction.reply({ content: 'https://www.youtube.com/watch?v=p6I95jd3I_w' }).catch(() => {});
    }
    try {
      await cmd.execute(interaction, poller, panel, rewardManager, adminPanel, horse, crazyPoller, crazyPanel);
    } catch (e) {
      if (e.code === 10062) return;
      console.error(`[Bot] 커맨드 오류 (${interaction.commandName}):`, e);
      const reply = { content: '❌ 커맨드 실행 중 오류가 발생했습니다.', flags: 64 };
      if (interaction.deferred || interaction.replied) await interaction.editReply(reply).catch(() => {});
      else await interaction.reply(reply).catch(() => {});
    }
    return;
  }

  // ── 버튼 클릭 ──
  if (interaction.isButton()) {
    try {
      const customId = interaction.customId;

      // ── 🎵 음악 플레이어 컨트롤 버튼 ──
      if (customId.startsWith('music_')) {
        return music.handleButton(interaction);
      }

      // ── 🔫 러시안룰렛 버튼 ──
      if (customId.startsWith('quiz_')) {
        return quizGame.handleButton(interaction);
      }
      if (customId.startsWith('rr_')) {
        return russianRoulette.handleButton(interaction);
      }

      // ── 경제 육성 시스템 버튼 ──
      if (customId.startsWith('dig_'))       return client.commands.get('땅파기').handleButton(interaction);
      if (customId.startsWith('exp_pick_'))  return client.commands.get('경험치').handleButton(interaction);
      if (customId === 'wpn_enhance')        return client.commands.get('강화').handleButton(interaction);
      if (customId.startsWith('wpnsell_'))   return client.commands.get('강화판매').handleButton(interaction);
      if (customId.startsWith('atk_'))       return client.commands.get('공격').handleButton(interaction);
      if (customId.startsWith('bag_'))       return client.commands.get('가방').handleButton(interaction);
      if (customId.startsWith('shopbox_'))   return client.commands.get('상자').handleButton(interaction);
      if (customId.startsWith('qbox_'))      return client.commands.get('물음표박스').handleButton(interaction);
      if (customId === 'shop_open')          return client.commands.get('상점').execute(interaction);

      // ── 칭호 강화/리롤 확인 버튼 (상점 collector 폐기 → 일반 버튼 핸들러) ──
      if (customId.startsWith('titlereroll_') || customId.startsWith('titleenhance_')) {
        return require('./src/title-ops').handleButton(interaction);
      }

      // ── 도움말 페이지 네비게이션 ──
      if (customId === 'help_noop') return;
      if (customId.startsWith('help|') || customId.startsWith('helpnav|')) {
        const idx = parseInt(customId.split('|')[1]) || 0;
        return interaction.update(help.buildHelp(idx, interaction.client.commands)).catch(() => {});
      }

      // ── 포인트 재분배 확인/취소 버튼 ──
      if (customId.startsWith('redist_')) {
        return redistribute.handleButton(interaction);
      }

      // ── 경품(버튼 추첨) 참가/리스트 버튼 ──
      if (customId.startsWith('gaw_')) {
        return giveaway.handleButton(interaction);
      }

      // ── 경매 입찰/내역/즉시낙찰 버튼 ──
      if (customId.startsWith('auction_')) {
        return auction.handleButton(interaction);
      }

      // ── 도전과제 보상 수령 버튼 ──
      if (customId.startsWith('chal_')) {
        return require('./src/commands/도전과제').handleButton(interaction);
      }

      // ── 운영기금 셀프 대출 버튼 (대출/상환/신용도) ──
      if (customId.startsWith('bankloan_')) {
        await require('./src/handlers/admin').handleBankLoanButton(interaction, customId);
        return;
      }

      // ──────────────────────────────────────────────
      // 유틸 버튼 (패널 내 가입/잔액/내역)
      // ──────────────────────────────────────────────
      if (customId === 'util_info') return require('./src/handlers/util-buttons').handle(interaction, handlerCtx);

      // ──────────────────────────────────────────────
      // 바카라 배팅 버튼 → 모달
      // ──────────────────────────────────────────────
      if (customId.startsWith('ct')) return require('./src/handlers/crazytime-buttons').handle(interaction, handlerCtx);

      if (customId.startsWith('bet_')) return require('./src/handlers/baccarat-bet').handle(interaction, handlerCtx);

      // ──────────────────────────────────────────────
      // 블랙잭 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('bj_')) return require('./src/handlers/blackjack-buttons').handle(interaction, handlerCtx);

      // ──────────────────────────────────────────────
      // 카지노 홀덤 버튼 (Call / Fold)
      // ──────────────────────────────────────────────
      if (customId.startsWith('holdem_')) return require('./src/handlers/holdem-buttons').handle(interaction, handlerCtx);

      // ──────────────────────────────────────────────
      // 가위바위보 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('rps_')) return require('./src/handlers/rps-buttons').handle(interaction, handlerCtx);

      // ──────────────────────────────────────────────
      // 대출 승인 / 거절 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('loan_')) return require('./src/handlers/loan-buttons').handle(interaction, handlerCtx);
      // ──────────────────────────────────────────────
      // 로또 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('scratch_reveal|')) return require('./src/handlers/scratch-buttons').handle(interaction, handlerCtx);

      // ──────────────────────────────────────────────
      // 홀짝 버튼 (홀/짝 선택 → 즉시 정산)
      // ──────────────────────────────────────────────
      if (customId.startsWith('oe_')) {
        await interaction.client.commands.get('홀짝').handleButton(interaction, customId);
        return;
      }

      // ──────────────────────────────────────────────
      // 하이로우 버튼 (하이/로우/캐시아웃)
      // ──────────────────────────────────────────────
      if (customId.startsWith('hl_')) {
        await interaction.client.commands.get('하이로우').handleButton(interaction, customId);
        return;
      }

      // ──────────────────────────────────────────────
      // 슬롯 버튼 (스핀/오토/프리스핀 구매/베팅/배당표/종료)
      // ──────────────────────────────────────────────
      if (customId.startsWith('slot_')) {
        await interaction.client.commands.get('슬롯').handleButton(interaction, customId);
        return;
      }

      // ──────────────────────────────────────────────
      // 공정성 버튼 (시드 회전/클라시드 변경/검증방법)
      // ──────────────────────────────────────────────
      if (customId.startsWith('fair_')) {
        await interaction.client.commands.get('공정성').handleButton(interaction, customId);
        return;
      }

      // ──────────────────────────────────────────────
      // 프로그레시브 잭팟 관리 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('prog_')) {
        await require('./src/handlers/admin').handleProgButton(interaction, customId);
        return;
      }

      // ──────────────────────────────────────────────
      // 경마 베팅 버튼 (말 선택 → 금액 모달)
      // ──────────────────────────────────────────────
      if (customId.startsWith('horse_')) {
        await horse.handleButton(interaction);
        return;
      }

      // ──────────────────────────────────────────────
      // 경마 관리자 버튼 (시작 / 설정)
      // ──────────────────────────────────────────────
      if (customId === 'ap_crazypanel') {
        if (!(interaction.member?.permissions?.has('Administrator') || interaction.user.id === OWNER_ID)) { await interaction.reply({ content: '🔒 관리자 전용입니다.', flags: 64 }).catch(() => {}); return; }
        await crazyPanel.setChannel(interaction.guildId, interaction.channelId);
        await interaction.reply({ content: '🎡 이 채널에 크레이지타임 패널을 설치했어요! 곧 라운드가 자동 표시됩니다.', flags: 64 }).catch(() => {});
        return;
      }
      if (customId.startsWith('ap_horse_')) {
        const isOwner = (interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981');
        const isAdmin = interaction.member?.permissions.has('Administrator');
        if (!isOwner && !isAdmin) {
          await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
          return;
        }
        await horse.handleAdminButton(interaction, customId);
        return;
      }

      // ──────────────────────────────────────────────
      // 관리자 패널 — 카테고리 허브 (apc_*) → 하위 패널 ephemeral
      // ──────────────────────────────────────────────
      if (customId.startsWith('apc_')) {
        const isOwner = (interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981');
        const isAdmin = interaction.member?.permissions.has('Administrator');
        if (!isOwner && !isAdmin) {
          await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
          return;
        }
        const catKey = customId.slice('apc_'.length);
        if (!AdminPanel.hasCategory(catKey)) {
          await interaction.reply({ content: '❌ 알 수 없는 카테고리입니다.', flags: 64 }).catch(() => {});
          return;
        }
        await interaction.reply({
          embeds: [AdminPanel.subEmbed(catKey)],
          components: AdminPanel.subRows(catKey),
          flags: 64,
        }).catch(() => {});
        return;
      }

      // ──────────────────────────────────────────────
      // 관리자 패널 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('ap_') || customId.startsWith('lotto_')) {
        const isOwner = (interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981');
        const isAdmin = interaction.member?.permissions.has('Administrator');
        if (!isOwner && !isAdmin) {
          await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
          return;
        }
        await require('./src/handlers/admin').handleAdminPanelButton(interaction, customId);
        return;
      }

    } catch (e) {
      console.error('[Bot] 버튼 핸들러 오류:', e);
    }
    return;
  }


  // ── 셀렉트 메뉴 ──
  if (interaction.isStringSelectMenu()) {
    if (interaction.customId.startsWith('slot_pick')) {
      try { await interaction.client.commands.get('슬롯').handleSelect(interaction); }
      catch (e) { console.error('[Bot] 슬롯 셀렉트 오류:', e); }
      return;
    }
    if (interaction.customId === 'bag_sel') {
      try { await interaction.client.commands.get('가방').handleSelect(interaction); }
      catch (e) { console.error('[Bot] 가방 셀렉트 오류:', e); }
      return;
    }
    return;
  }

  // ── 모달 제출 ──
  if (interaction.isModalSubmit()) {
    if (interaction.customId.startsWith('auction_')) return auction.handleModal(interaction);
    return require('./src/handlers/modals').handle(interaction, handlerCtx);
  }
});


// ─── 에러 핸들러 ───
client.on('error', err => console.error('[Bot] Discord 클라이언트 에러:', err));
process.on('uncaughtException',  err => console.error('[Bot] Uncaught Exception:', err));
process.on('unhandledRejection', err => console.error('[Bot] Unhandled Rejection:', err));

// ─── 프로세스 종료 ───
function ecoRefundOnExit() { try { const n = require('./src/economy/qbox').refundAll(); if (n) console.log(`[eco] 물음표박스 ${n}건 입장료 환불`); } catch (_) {} }
process.on('SIGINT',  () => { ecoRefundOnExit(); poller.stop(); process.exit(0); });
process.on('SIGTERM', () => { ecoRefundOnExit(); poller.stop(); process.exit(0); });

// ─── 봇 시작 ───
client.login(process.env.BOT_TOKEN);


// ── [MEMWATCH] 메모리 누수 진단용 임시 샘플러 (2026-10-04, 진단 후 제거) ──
setInterval(() => {
  const m = process.memoryUsage();
  const mb = (x) => Math.round(x / 1048576);
  let handles = 0, requests = 0, timers = -1, sockets = -1;
  try { const h = process._getActiveHandles(); handles = h.length;
    timers = h.filter(x => x && x.constructor && x.constructor.name === 'Timeout').length;
    sockets = h.filter(x => x && x.constructor && /Socket|TLS/.test(x.constructor.name)).length;
  } catch (_) {}
  try { requests = process._getActiveRequests().length; } catch (_) {}
  console.log(`[MEMWATCH] rss=${mb(m.rss)}MB heapUsed=${mb(m.heapUsed)} heapTotal=${mb(m.heapTotal)} external=${mb(m.external)} arrBuf=${mb(m.arrayBuffers)} handles=${handles} timers=${timers} sockets=${sockets} reqs=${requests} up=${Math.round(process.uptime()/60)}m`);
}, 120000).unref();
