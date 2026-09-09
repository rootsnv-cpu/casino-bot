'use strict';

// 서버 IPv6 반쪽 라우팅 회피: discord 음성(discord.media 등)이 죽은 IPv6로 연결되는 것 방지 → IPv4 우선
require('dns').setDefaultResultOrder('ipv4first');

require('dotenv').config();
const {
  Client, GatewayIntentBits, Collection, Options,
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
const bankLoan = require('./src/bank-loan');
const creditSys = require('./src/credit');
const { initSticky, handleStickyMessage } = require('./src/sticky');
const music                   = require('./src/music');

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
  ],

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

// ─── 커맨드 로드 ───
client.commands = new Collection();
for (const file of fs.readdirSync('./src/commands').filter(f => f.endsWith('.js'))) {
  const cmd = require(path.join(__dirname, 'src/commands', file));
  if (cmd.data) client.commands.set(cmd.data.name, cmd);
}

// ─── 서비스 초기화 ───
const poller        = new RngPoller();
const panel         = new Panel(client);
const rewardManager = new RewardManager();
const adminPanel    = new AdminPanel(client);
const horse         = new HorseManager(client);
const crazyPoller   = new CrazyTimePoller();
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
  autoBurn.startScheduler(client); // 자동 회수·소각 (메인서버, ~2026-08-05, KST 11:00)
  licenseNotifier.startScheduler(client); // 라이센스 만료 D-7/3/1/만료 알림 (KST 10:00)
  require('./src/invites').initCache(client); // 초대 보상: 초대코드 사용횟수 캐시 초기화
  adminPanel.resync().catch(() => {}); // 저장된 관리자 패널을 최신 버튼으로 자동 동기화
  // [경마 제거 → 크레이지타임 교체] horse.recover() 비활성
  startBridge(); // 마인팜 브릿지 HTTP API 기동 (마크 플러그인 ↔ 카지노 경제 연동)
  startAdminApi(client); // 관리 API(데스크톱 exe) 기동 - 127.0.0.1 SSH터널 전용
  require('./src/commands/하이로우').startSweeper(client); // 하이로우 방치 게임 자동 정산 (60초 무응답)
  require('./src/commands/슬롯').startSweeper(client); // 슬롯 방치 세션 정리 + 중단 프리스핀 복구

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
  const existing = queries.getUser.get(member.user.id);
  if (!existing) {
    queries.createUser.run(member.user.id, member.user.username);
    console.log(`[Bot] 자동 가입: ${member.user.username}`);
  }
  require('./src/commands/환영메세지').onMemberAdd(member);
  require('./src/invites').onMemberAdd(member); // 초대 보상: 초대자 판별 + 기록
});

// ─── 서버 이탈 → 조기 이탈 초대 무효화 ───
client.on('guildMemberRemove', member => {
  enterGuild(member.guild?.id);
  require('./src/invites').onMemberRemove(member);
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
  rewardManager.onMessage(msg);
  handleBumpMessage(client, msg);
  airdrop.addActivity(msg);
  handleStickyMessage(msg);
  music.handleMessage(msg).catch(() => {}); // 🎵 음악 전용 채널 곡 입력 → 재생/큐추가
  require('./src/invites').onMessage(msg); // 초대 보상: 초대된 사람 채팅 카운트 → 조건 달성 시 지급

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

      // ── 도전과제 보상 수령 버튼 ──
      if (customId.startsWith('chal_')) {
        return require('./src/commands/도전과제').handleButton(interaction);
      }

      // ── 운영기금 셀프 대출 버튼 (대출/상환/신용도) ──
      if (customId.startsWith('bankloan_')) {
        await handleBankLoanButton(interaction, customId);
        return;
      }

      // ──────────────────────────────────────────────
      // 유틸 버튼 (패널 내 가입/잔액/내역)
      // ──────────────────────────────────────────────
      if (customId === 'util_info') {
        const user = queries.getUser.get(interaction.user.id);
        if (!user) {
          // 계정 없으면 자동 생성
          queries.createUser.run(interaction.user.id, interaction.user.username);
          await interaction.reply({
            content: `✅ **${interaction.user.username}** 계정이 자동 생성되었습니다!\n초기 잔액: **0 P**\n관리자에게 포인트 충전을 요청하세요.`,
            flags: 64,
          }).catch(() => {});
          return;
        }

        // 잔액 + 최근 배팅 5건
        const BET_KO    = { player: '플레이어', banker: '뱅커', tie: '타이', player_pair: 'P페어', banker_pair: 'B페어' };
        const RES_EMOJI = { win: '🏆', lose: '💸', push: '↩️', pending: '⏳' };
        const bets = queries.getUserHistory.all(interaction.user.id, 5);

        let content = `🧑 **${user.username}**\n💰 잔액: **${user.balance.toLocaleString()} P**`;

        if (bets.length > 0) {
          const WINNER_KO = { player: '🔵P WIN', banker: '🔴B WIN', tie: '🟢TIE' };
          const lines = bets.map(b => {
            const emoji = RES_EMOJI[b.result] || '❓';
            const roundResult = b.round_winner ? ` [${WINNER_KO[b.round_winner] || b.round_winner}]` : '';
            let suffix = '';
            if (b.result === 'win')  suffix = ` → 수익 +${(b.payout - b.amount).toLocaleString()}P`;
            if (b.result === 'push') suffix = ` → 원금 반환`;
            if (b.result === 'lose') suffix = ` → 손실 -${b.amount.toLocaleString()}P`;
            return `${emoji} ${BET_KO[b.bet_type] || b.bet_type} ${b.amount.toLocaleString()}P${roundResult}${suffix}`;
          });
          content += `\n\n📋 **최근 배팅 내역**\n${lines.join('\n')}`;
        } else {
          content += '\n\n📭 배팅 내역이 없습니다.';
        }

        await interaction.reply({ content, flags: 64 }).catch(() => {});
        return;
      }

      // ──────────────────────────────────────────────
      // 바카라 배팅 버튼 → 모달
      // ──────────────────────────────────────────────
      if (customId.startsWith('ctpre_')) {
        const [ctpact, ctpgame] = customId.split('|');
        const ctppreset = ctpact.replace('ctpre_', '');
        const ctpst = crazyPoller.getGameState(ctpgame);
        if (!ctpst || !ctpst.bettingOpen) { await interaction.reply({ content: '❌ 베팅이 마감되었습니다.', flags: 64 }).catch(() => {}); return; }
        const ctpuser = queries.getUser.get(interaction.user.id);
        if (!ctpuser) { await interaction.reply({ content: '❌ 계정이 없습니다.', flags: 64 }).catch(() => {}); return; }
        const ctplabel = ctppreset === 'bonus' ? '🎁 보너스 4칸' : ctppreset === 'num' ? '🔢 숫자 4칸' : '💎 5·10·보너스 6칸';
        const ctpmodal = new ModalBuilder().setCustomId('ctpremodal|' + ctppreset + '|' + ctpgame).setTitle('올인 베팅 · ' + ctplabel).addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('칸당 베팅 금액 · 잔액 ' + ctpuser.balance.toLocaleString()).setStyle(TextInputStyle.Short).setPlaceholder('각 칸에 이 금액씩 베팅됩니다').setRequired(true)));
        await interaction.showModal(ctpmodal).catch(() => {});
        return;
      }
      if (customId.startsWith('ctbet_')) {
        const [ctact, ctgame] = customId.split('|');
        const ctspot = ctact.replace('ctbet_', '');
        const ctstate = crazyPoller.getGameState(ctgame);
        if (!ctstate || !ctstate.bettingOpen) { await interaction.reply({ content: '❌ 베팅이 마감되었습니다.', flags: 64 }).catch(() => {}); return; }
        const ctuser = queries.getUser.get(interaction.user.id);
        if (!ctuser) { await interaction.reply({ content: '❌ 계정이 없습니다.', flags: 64 }).catch(() => {}); return; }
        const ctg = queries.getPragGame.get(ctgame);
        const ctmodal = new ModalBuilder().setCustomId(`ctmodal|${ctspot}|${ctgame}`).setTitle('🎡 크레이지타임 베팅').addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('베팅 금액 · 잔액 ' + ctuser.balance.toLocaleString()).setStyle(TextInputStyle.Short).setPlaceholder((ctg ? ctg.min_bet : 10) + ' ~ ' + (ctg ? ctg.max_bet : 5000000)).setRequired(true)));
        await interaction.showModal(ctmodal).catch(() => {});
        return;
      }
      if (customId.startsWith('ctbonus_')) {
        const [ctbact, ctbrid] = customId.split('|');
        const ctbpp = ctbact.split('_');
        const ctbseg = ctbpp[1], ctbchoice = ctbpp.slice(2).join('_');
        const ctbok = crazyPoller.setBonusChoice(interaction.guildId, interaction.user.id, ctbrid, ctbseg, ctbchoice);
        await interaction.reply({ content: ctbok ? '✅ 선택 완료!' : '❌ 선택 실패 (베팅 없음/마감)', flags: 64 }).catch(() => {});
        return;
      }
      if (customId === 'ctinfo') {
        const ctig = 'crazy-time-1';
        const ctist = crazyPoller.getGameState(ctig);
        const ctirid = ctist ? ctist.currentRound : null;
        const ctidid = interaction.user.id;
        const cticur = ctirid ? db.prepare(`SELECT bet_type, amount, bonus_choice FROM prag_bets WHERE game_id = ? AND round_id = ? AND discord_id = ? AND result = 'pending'`).all(ctig, ctirid, ctidid) : [];
        const ctirec = db.prepare(`SELECT bet_type, amount, result, payout FROM prag_bets WHERE game_id = ? AND discord_id = ? AND result != 'pending' ORDER BY id DESC LIMIT 6`).all(ctig, ctidid);
        let ctimsg = '🎡 **내 크레이지타임 베팅**';
        if (cticur.length) ctimsg += '\n\n**⏳ 이번 라운드 (진행 중)**\n' + cticur.map(b => '· ' + b.bet_type + ' ' + b.amount.toLocaleString() + 'P' + (b.bonus_choice ? ' (보너스: ' + b.bonus_choice + ')' : '')).join('\n');
        else ctimsg += '\n\n이번 라운드 베팅 없음 — 휠 아래 버튼으로 베팅하세요!';
        if (ctirec.length) ctimsg += '\n\n**📊 최근 결과**\n' + ctirec.map(b => '· ' + b.bet_type + ' ' + b.amount.toLocaleString() + 'P → ' + (b.result === 'win' ? '✅ +' + (b.payout || 0).toLocaleString() + 'P' : '❌ 꽝')).join('\n');
        await interaction.reply({ content: ctimsg, flags: 64 }).catch(() => {});
        return;
      }
      if (customId === 'ctfair') {
        await interaction.reply({ content: '🔒 크레이지타임은 라운드마다 서버시드 해시를 공개합니다 (Provably Fair). 라운드 종료 시 시드 공개로 검증돼요.', flags: 64 }).catch(() => {});
        return;
      }

      if (customId.startsWith('bet_')) {
        const [action, gameId] = customId.split('|');
        if (!gameId || gameId === 'idle') return;
        const betType = action.replace('bet_', '');
        const state   = poller.getGameState(gameId);
        if (!state || !state.bettingOpen) { await interaction.reply({ content: '❌ 배팅이 마감되었습니다.', flags: 64 }).catch(() => {}); return; }
        const user = queries.getUser.get(interaction.user.id);
        if (!user) { await interaction.reply({ content: '❌ 계정이 없습니다. `/register`로 먼저 가입하세요.', flags: 64 }).catch(() => {}); return; }
        const game   = queries.getPragGame.get(gameId);
        const minBet = game ? game.min_bet : 500;
        const maxBet = game ? game.max_bet : 5000000;
        const isMain = (betType === 'player' || betType === 'banker' || betType === 'tie');
        const modal = new ModalBuilder()
          .setCustomId(`modal|${betType}|${gameId}`)
          .setTitle(`${BET_TYPE_KO[betType] || betType} 배팅`)
          .addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('amount')
              .setLabel(isMain ? `쏠 금액(⚡수수료 포함) · 잔액 ${user.balance.toLocaleString()}` : `배팅 금액 (P) · 잔액 ${user.balance.toLocaleString()}`)
              .setStyle(TextInputStyle.Short)
              .setPlaceholder(isMain ? `입력액의 2/3가 배팅 (예:750→배팅500) · 잔액껏 쏴도 OK` : `${minBet.toLocaleString()} ~ ${maxBet.toLocaleString()}`)
              .setRequired(true),
          ));
        await interaction.showModal(modal).catch(() => {});
        return;
      }

      // ──────────────────────────────────────────────
      // 블랙잭 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('bj_')) {
        const [action, gameIdStr] = customId.split('|');
        const gameId = parseInt(gameIdStr);
        const game   = queries.getBJGameById.get(gameId);
        if (!game || game.discord_id !== interaction.user.id) {
          await interaction.reply({ content: '❌ 본인 게임만 조작할 수 있습니다.', flags: 64 }).catch(() => {});
          return;
        }
        if (game.status !== 'playing') {
          await interaction.reply({ content: '❌ 이미 종료된 게임입니다.', flags: 64 }).catch(() => {});
          return;
        }

        try { await interaction.deferUpdate(); } catch { return; }

        let playerHand = JSON.parse(game.player_hand);
        let dealerHand = JSON.parse(game.dealer_hand);
        let deck       = JSON.parse(game.deck);
        const user     = queries.getUser.get(game.discord_id);
        let bet        = game.bet;

        const inSplit   = game.split_hand !== null && game.split_hand !== undefined;
        const activeHnd = inSplit ? (game.active_hand || 0) : -1;

        const splitBtns = () => [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`bj_hit|${gameId}`).setLabel('Hit +1').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId(`bj_stand|${gameId}`).setLabel('Stand 멈춤').setStyle(ButtonStyle.Secondary),
        )];

        const resolveSplit = async (ph, sh, dh, dk) => {
          const { hand: dFinal } = dealerPlay(dh, dk);
          const r1 = resolveGame(ph, dFinal, bet);
          const r2 = resolveGame(sh, dFinal, bet);
          // 칭호 게임 배당 보너스 (스플릿 H1/H2 순익 증액)
          try { const p1 = require('./src/bank').applyPayoutBonus(db, game.discord_id, r1.payout, bet); if (p1 !== r1.payout) r1.payout = p1; } catch (_) {}
          try { const p2 = require('./src/bank').applyPayoutBonus(db, game.discord_id, r2.payout, bet); if (p2 !== r2.payout) r2.payout = p2; } catch (_) {}
          if (r1.payout > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(r1.payout, game.discord_id);
            if (r1.payout - bet > 0) chargeGameTax(db, queries, game.discord_id, r1.payout - bet);
            bankSettle(db, queries, r1.payout - bet, '블랙잭 스플릿 정산 (H1)');
          } else {
            bankSettle(db, queries, -bet, '블랙잭 스플릿 패배 정산 (H1)');
          }
          if (r2.payout > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(r2.payout, game.discord_id);
            if (r2.payout - bet > 0) chargeGameTax(db, queries, game.discord_id, r2.payout - bet);
            bankSettle(db, queries, r2.payout - bet, '블랙잭 스플릿 정산 (H2)');
          } else {
            bankSettle(db, queries, -bet, '블랙잭 스플릿 패배 정산 (H2)');
          }
          const fu1 = queries.getUser.get(game.discord_id);
          if (fu1) queries.logTransaction.run(fu1.id, 'blackjack_' + r1.result, r1.payout - bet, fu1.balance, r1.text + ' (H1)', null);
          const fu2 = queries.getUser.get(game.discord_id);
          if (fu2) queries.logTransaction.run(fu2.id, 'blackjack_' + r2.result, r2.payout - bet, fu2.balance, r2.text + ' (H2)', null);
          queries.logGameStat.run(game.discord_id, 'blackjack', r1.result, bet, r1.payout);
          queries.logGameStat.run(game.discord_id, 'blackjack', r2.result, bet, r2.payout);
          queries.updateBJGameSplit.run(
            JSON.stringify(ph), JSON.stringify(dFinal), JSON.stringify(dk),
            'done', game.message_id, JSON.stringify(sh), 0, gameId
          );
          const fu3 = queries.getUser.get(game.discord_id);
          const resBuf = drawBlackjackCanvas({ bgId: game.discord_id,
            phase: 'result', playerHand: ph, dealerHand: dFinal,
            playerScore: handValue(ph), dealerScore: handValue(dFinal),
            bet, balance: fu3 ? fu3.balance : 0,
            result: r1.result, resultText: r1.text,
            splitHand: sh, splitScore: handValue(sh),
            splitResult: r2.result, splitResultText: r2.text,
            activeHand: -1,
          });
          await interaction.editReply({ files: [new AttachmentBuilder(resBuf, { name: 'blackjack.png' })], embeds: [], components: [] }).catch(() => {});
        };

        // ════ SPLIT ════
        if (action === 'bj_split') {
          if (!user || user.balance < bet) {
            await interaction.followUp({ content: '❌ 스플릿 추가 베팅 잔액 부족', flags: 64 }).catch(() => {});
            return;
          }
          db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(bet, game.discord_id);
          const hand1     = [playerHand[0], deck.pop()];
          const splitHand = [playerHand[1], deck.pop()];
          queries.updateBJGameSplit.run(
            JSON.stringify(hand1), JSON.stringify(dealerHand), JSON.stringify(deck),
            'playing', game.message_id, JSON.stringify(splitHand), 0, gameId
          );
          const cu = queries.getUser.get(game.discord_id);
          const sBuf = drawBlackjackCanvas({ bgId: game.discord_id,
            phase: 'playing', playerHand: hand1, dealerHand,
            playerScore: handValue(hand1), dealerScore: handValue(dealerHand),
            bet, balance: cu ? cu.balance : 0,
            splitHand, splitScore: handValue(splitHand), activeHand: 0,
          });
          await interaction.editReply({ files: [new AttachmentBuilder(sBuf, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
          return;
        }

        // ════ HIT ════
        if (action === 'bj_hit') {
          if (inSplit) {
            if (activeHnd === 0) {
              playerHand.push(deck.pop());
              const sh = JSON.parse(game.split_hand);
              const done1 = isBust(playerHand) || handValue(playerHand) === 21;
              if (done1) {
                queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 1, gameId);
                const cu = queries.getUser.get(game.discord_id);
                const b = drawBlackjackCanvas({ bgId: game.discord_id,
                  phase: 'playing', playerHand, dealerHand,
                  playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                  bet, balance: cu ? cu.balance : 0,
                  splitHand: sh, splitScore: handValue(sh), activeHand: 1,
                });
                await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
              } else {
                queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 0, gameId);
                const cu = queries.getUser.get(game.discord_id);
                const b = drawBlackjackCanvas({ bgId: game.discord_id,
                  phase: 'playing', playerHand, dealerHand,
                  playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                  bet, balance: cu ? cu.balance : 0,
                  splitHand: sh, splitScore: handValue(sh), activeHand: 0,
                });
                await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
              }
              return;
            }
            let sh = JSON.parse(game.split_hand);
            sh.push(deck.pop());
            if (isBust(sh) || handValue(sh) === 21) {
              await resolveSplit(playerHand, sh, dealerHand, deck);
            } else {
              queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 1, gameId);
              const cu = queries.getUser.get(game.discord_id);
              const b = drawBlackjackCanvas({ bgId: game.discord_id,
                phase: 'playing', playerHand, dealerHand,
                playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                bet, balance: cu ? cu.balance : 0,
                splitHand: sh, splitScore: handValue(sh), activeHand: 1,
              });
              await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
            }
            return;
          }
          playerHand.push(deck.pop());
          if (isBust(playerHand)) {
            queries.updateBJGame.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'bust', game.message_id, gameId);
            bankSettle(db, queries, -bet, '블랙잭 버스트 패배 정산');
            if (user) queries.logTransaction.run(user.id, 'blackjack_bust', -bet, user.balance, '블랙잭 버스트', null);
            queries.logGameStat.run(game.discord_id, 'blackjack', 'bust', bet, 0);
            {
              const bustBuf = drawBlackjackCanvas({ bgId: game.discord_id,
                phase: 'bust', playerHand, dealerHand,
                playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                bet: game.bet, balance: user ? user.balance : 0,
                result: 'bust', resultText: '💥 BUST!',
              });
              await interaction.editReply({ files: [new AttachmentBuilder(bustBuf, { name: 'blackjack.png' })], embeds: [], components: [] }).catch(() => {});
            }
            return;
          }
          const currentUser = queries.getUser.get(game.discord_id);
          const canDouble   = currentUser && currentUser.balance >= bet;
          const rows = [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`bj_hit|${gameId}`).setLabel('Hit +1').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`bj_stand|${gameId}`).setLabel('Stand 멈춤').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`bj_double|${gameId}`).setLabel('Double 2배').setStyle(ButtonStyle.Danger).setDisabled(!canDouble),
          )];
          queries.updateBJGame.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, gameId);
          {
            const playBuf = drawBlackjackCanvas({ bgId: game.discord_id,
              phase: 'playing', playerHand, dealerHand,
              playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
              bet: game.bet, balance: currentUser ? currentUser.balance : 0,
            });
            await interaction.editReply({ files: [new AttachmentBuilder(playBuf, { name: 'blackjack.png' })], embeds: [], components: rows }).catch(() => {});
          }
          return;
        }

        // ════ DOUBLE ════
        if (action === 'bj_double') {
          if (inSplit) {
            await interaction.followUp({ content: '❌ 스플릿 진행 중에는 더블다운 불가', flags: 64 }).catch(() => {});
            return;
          }
          if (!user || user.balance < bet) {
            await interaction.followUp({ content: '❌ 잔액 부족으로 더블 불가', flags: 64 }).catch(() => {});
            return;
          }
          db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(bet, game.discord_id);
          bet = bet * 2;
          playerHand.push(deck.pop());
          const dealerResult = dealerPlay(dealerHand, deck);
          dealerHand = dealerResult.hand; deck = dealerResult.deck;
        }

        // ════ STAND / DOUBLE 결과 ════
        if (action === 'bj_stand' || action === 'bj_double') {
          if (inSplit && action === 'bj_stand') {
            if (activeHnd === 0) {
              const sh = JSON.parse(game.split_hand);
              queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 1, gameId);
              const cu = queries.getUser.get(game.discord_id);
              const b = drawBlackjackCanvas({ bgId: game.discord_id,
                phase: 'playing', playerHand, dealerHand,
                playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                bet, balance: cu ? cu.balance : 0,
                splitHand: sh, splitScore: handValue(sh), activeHand: 1,
              });
              await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
              return;
            }
            const sh = JSON.parse(game.split_hand);
            await resolveSplit(playerHand, sh, dealerHand, deck);
            return;
          }
          if (action === 'bj_stand') {
            const dr = dealerPlay(dealerHand, deck);
            dealerHand = dr.hand; deck = dr.deck;
          }
          const { result, payout, text } = resolveGame(playerHand, dealerHand, action === 'bj_double' ? bet : game.bet);
          const bjBet = action === 'bj_double' ? bet : game.bet;
          const payBj = require('./src/bank').applyPayoutBonus(db, game.discord_id, payout, bjBet); // 칭호 게임 배당 보너스
          if (payBj > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payBj, game.discord_id);
            if (payBj - bjBet > 0) chargeGameTax(db, queries, game.discord_id, payBj - bjBet);
            bankSettle(db, queries, payBj - bjBet, '블랙잭 정산'); // push는 net=0 no-op
          } else {
            bankSettle(db, queries, -bjBet, '블랙잭 패배 정산');
          }
          const finalUser = queries.getUser.get(game.discord_id);
          if (finalUser) {
            const netChange = payBj - bjBet;
            queries.logTransaction.run(finalUser.id, 'blackjack_' + result, netChange, finalUser.balance, text, null);
          }
          queries.logGameStat.run(game.discord_id, 'blackjack', result, game.bet, payBj);
          queries.updateBJGame.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), result, game.message_id, gameId);
          {
            const gLabel = payBj > bjBet ? require('./src/bank').titleGameLabel(db, game.discord_id) : '';
            const resBuf = drawBlackjackCanvas({ bgId: game.discord_id,
              phase: result === 'bust' ? 'bust' : 'result',
              playerHand, dealerHand,
              playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
              bet: action === 'bj_double' ? bet : game.bet,
              balance: finalUser ? finalUser.balance : 0,
              result, resultText: text,
            });
            await interaction.editReply({ content: gLabel || undefined, files: [new AttachmentBuilder(resBuf, { name: 'blackjack.png' })], embeds: [], components: [] }).catch(() => {});
          }
          return;
        }
      }

      // ──────────────────────────────────────────────
      // 카지노 홀덤 버튼 (Call / Fold)
      // ──────────────────────────────────────────────
      if (customId.startsWith('holdem_')) {
        const BANK_BOT_ID = '1504131193157849118';
        const [action, gameIdStr] = customId.split('|');
        const gameId = parseInt(gameIdStr);
        const game   = queries.getHoldemGameById.get(gameId);
        if (!game || game.discord_id !== interaction.user.id) {
          await interaction.reply({ content: '❌ 본인 게임만 조작할 수 있습니다.', flags: 64 }).catch(() => {});
          return;
        }
        if (game.status !== 'await_call') {
          await interaction.reply({ content: '❌ 이미 종료된 게임입니다.', flags: 64 }).catch(() => {});
          return;
        }
        try { await interaction.deferUpdate(); } catch { return; }

        const playerHole = JSON.parse(game.player_hand);
        const dealerHole = JSON.parse(game.dealer_hand);
        const community  = JSON.parse(game.community);
        const called     = (action === 'holdem_call');

        // Call 시 추가 베팅(Ante×2) 차감
        if (called) {
          const callBet = game.ante * 2;
          const u2 = queries.getUser.get(game.discord_id);
          if (!u2 || u2.balance < callBet) {
            await interaction.followUp({ content: '❌ Call 추가 베팅(' + callBet.toLocaleString() + 'P) 잔액이 부족합니다. Fold 해주세요.', flags: 64 }).catch(() => {});
            return;
          }
          db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(callBet, game.discord_id, callBet);
        }

        const r = holdem.resolve({ ante: game.ante, aa: game.aa, called, playerHole, dealerHole, community });
        // 칭호 게임 배당 보너스 — 순익 증액 (payout/net 동시 갱신)
        try { const bp = require('./src/bank').applyPayoutBonus(db, game.discord_id, r.payout, r.staked); if (bp !== r.payout) { r.payout = bp; r.net = bp - r.staked; } } catch (_) {}

        // 정산: payout 지급 + 운영기금(BANK) net 역방향 (총량중립)
        if (r.payout > 0) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(r.payout, game.discord_id);
        }
        db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(r.net, BANK_BOT_ID);

        const gameResult = (r.outcome === 'win' || r.outcome === 'no_qualify') ? 'win' : (r.outcome === 'push' ? 'push' : 'lose');
        const line = holdem.resultLine(r);
        const finalUser = queries.getUser.get(game.discord_id);
        if (finalUser) queries.logTransaction.run(finalUser.id, 'holdem_' + r.outcome, r.net, finalUser.balance, line, null);
        queries.logGameStat.run(game.discord_id, 'casino_holdem', gameResult, game.ante, r.payout);
        queries.updateHoldemGame.run('done', game.message_id, gameId);

        const buf = drawHoldemCanvas({ bgId: game.discord_id,
          phase: 'result', playerHole, dealerHole, community,
          ante: game.ante, call: called ? game.ante * 2 : 0, aa: game.aa,
          balance: finalUser ? finalUser.balance : 0,
          outcome: r.outcome, resultText: line,
          playerName: r.playerName, dealerName: r.dealerName, dealerQual: r.dealerQual,
          aaName: r.aaName, aaWin: r.aaWin, aaMult: r.aaMult, net: r.net, tieNote: r.tieNote,
        });
        const gLabelH = r.net > 0 ? require('./src/bank').titleGameLabel(db, game.discord_id) : '';
        await interaction.editReply({ content: gLabelH || undefined, files: [new AttachmentBuilder(buf, { name: 'holdem.png' })], embeds: [], components: [] }).catch(() => {});
        return;
      }

      // ──────────────────────────────────────────────
      // 가위바위보 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('rps_')) {
        const [action, gameIdStr] = customId.split('|');
        const gameId = parseInt(gameIdStr);
        const rpsGame = queries.getRPSGame.get(gameId);
        if (!rpsGame) { await interaction.reply({ content: '❌ 게임을 찾을 수 없습니다.', flags: 64 }).catch(() => {}); return; }

        // 취소 (도전자 본인만)
        if (action === 'rps_cancel') {
          if (interaction.user.id !== rpsGame.challenger_id) {
            await interaction.reply({ content: '❌ 도전자 본인만 취소할 수 있습니다.', flags: 64 }).catch(() => {}); return;
          }
          if (rpsGame.status !== 'pending') {
            await interaction.reply({ content: '❌ 이미 수락된 게임은 취소할 수 없습니다.', flags: 64 }).catch(() => {}); return;
          }
          queries.updateRPSGame.run(null, null, 'cancelled', null, rpsGame.message_id, gameId);
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
          {
            const oCancelUser = await interaction.client.users.fetch(rpsGame.opponent_id).catch(() => null);
            const cancelBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
              phase: 'result', winner: 'draw',
              challengerName: interaction.user.username,
              opponentName: oCancelUser?.username || rpsGame.opponent_id,
              bet: rpsGame.bet,
            });
            await interaction.update({ content: '🚫 도전자가 취소했습니다. 베팅금 반환.', files: [new AttachmentBuilder(cancelBuf, { name: 'rps.png' })], embeds: [], components: [] }).catch(() => {});
          }
          return;
        }

        // 수락/거절
        if (action === 'rps_accept' || action === 'rps_reject') {
          if (rpsGame.opponent_id === client.user.id) {
            await interaction.reply({ content: '❌ 봇 대전에는 수락/거절이 없습니다.', flags: 64 }).catch(() => {}); return;
          }
          if (interaction.user.id !== rpsGame.opponent_id) {
            await interaction.reply({ content: '❌ 도전 대상이 아닙니다.', flags: 64 }).catch(() => {}); return;
          }
          if (rpsGame.status !== 'pending') { await interaction.reply({ content: '❌ 이미 처리된 게임입니다.', flags: 64 }).catch(() => {}); return; }

          if (action === 'rps_reject') {
            queries.updateRPSGame.run(null, null, 'cancelled', null, rpsGame.message_id, gameId);
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
            {
              const cUserR = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
              const rejectBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
                phase: 'result', winner: 'draw',
                challengerName: cUserR?.username || rpsGame.challenger_id,
                opponentName: interaction.user.username,
                bet: rpsGame.bet,
              });
              await interaction.update({ files: [new AttachmentBuilder(rejectBuf, { name: 'rps.png' })], embeds: [], components: [] }).catch(() => {});
            }
            return;
          }

          // 수락: 상대방 잔액 차감 + 선택 버튼 표시
          const oUser = queries.getUser.get(rpsGame.opponent_id);
          if (!oUser || oUser.balance < rpsGame.bet) {
            await interaction.reply({ content: '❌ 잔액이 부족합니다.', flags: 64 }).catch(() => {}); return;
          }
          db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(rpsGame.bet, rpsGame.opponent_id, rpsGame.bet);
          queries.updateRPSGame.run(null, null, 'playing', null, rpsGame.message_id, gameId);

          const choiceRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`rps_choose|${gameId}|scissors`).setLabel('✂️ 가위').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`rps_choose|${gameId}|rock`).setLabel('🪨 바위').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`rps_choose|${gameId}|paper`).setLabel('📄 보').setStyle(ButtonStyle.Primary),
          );
          {
            const cUserA = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
            const playBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
              phase: 'playing',
              challengerName: cUserA?.username || rpsGame.challenger_id,
              opponentName: interaction.user.username,
              bet: rpsGame.bet,
            });
            await interaction.update({ files: [new AttachmentBuilder(playBuf, { name: 'rps.png' })], embeds: [], components: [choiceRow] }).catch(() => {});
          }
          return;
        }

        // 선택
        if (action === 'rps_choose') {
          const [, , choice] = customId.split('|');
          const isChallenger = interaction.user.id === rpsGame.challenger_id;
          const isOpponent   = interaction.user.id === rpsGame.opponent_id;
          if (!isChallenger && !isOpponent) {
            await interaction.reply({ content: '❌ 이 게임의 참가자가 아닙니다.', flags: 64 }).catch(() => {}); return;
          }
          if (rpsGame.status !== 'playing') { await interaction.reply({ content: '❌ 이미 종료된 게임입니다.', flags: 64 }).catch(() => {}); return; }

          // ── 봇 대전 즉시 처리 ─────────────────────────────
          if (rpsGame.opponent_id === client.user.id) {
            if (!isChallenger) {
              await interaction.reply({ content: '❌ 봇 대전 게임입니다.', flags: 64 }).catch(() => {}); return;
            }
            const rec = db.prepare("UPDATE rps_games SET challenger_choice = ? WHERE id = ? AND status = 'playing' AND challenger_choice IS NULL").run(choice, gameId);
            if (rec.changes === 0) {
              await interaction.reply({ content: '✅ 이미 선택했습니다.', flags: 64 }).catch(() => {}); return;
            }

            // 봇 손 = 1 nonce (유저가 손 낸 뒤 봇 손 확정 → commit-reveal)
            const rpsFair = fairness.draw(rpsGame.challenger_id);
            const BOT_CHOICES = ['rock', 'scissors', 'paper'];
            const botChoice = BOT_CHOICES[Math.floor(rpsFair.rng() * BOT_CHOICES.length)];
            const BANK_BOT_ID = '1504131193157849118';

            const claim = db.prepare("UPDATE rps_games SET status = 'revealing' WHERE id = ? AND status = 'playing'").run(gameId);
            if (claim.changes === 0) { await interaction.deferUpdate().catch(() => {}); return; }

            const outcome = rpsWinner(choice, botChoice); // a=유저승, b=봇승, draw
            if (outcome === 'a') {
              // 유저 승리: 2배 지급, 추가분은 운영기금에서
              db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet * 2, rpsGame.challenger_id);
              db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ?').run(rpsGame.bet, BANK_BOT_ID);
              chargeGameTax(db, queries, rpsGame.challenger_id, rpsGame.bet);
              const wUser = queries.getUser.get(rpsGame.challenger_id);
              if (wUser) queries.logTransaction.run(wUser.id, 'rps_win', rpsGame.bet, wUser.balance, '가위바위보 봇 승리', null);
              queries.logGameStat.run(rpsGame.challenger_id, 'rps', 'win', rpsGame.bet, rpsGame.bet * 2);
            } else if (outcome === 'b') {
              // 봇 승리: 유저 베팅금 운영기금으로
              db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, BANK_BOT_ID);
              const lUser = queries.getUser.get(rpsGame.challenger_id);
              if (lUser) queries.logTransaction.run(lUser.id, 'rps_lose', -rpsGame.bet, lUser.balance, '가위바위보 봇 패배', null);
              queries.logGameStat.run(rpsGame.challenger_id, 'rps', 'lose', rpsGame.bet, 0);
            } else {
              // 무승부: 환불
              db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
              queries.logGameStat.run(rpsGame.challenger_id, 'rps', 'draw', rpsGame.bet, rpsGame.bet);
            }
            db.prepare("UPDATE rps_games SET challenger_choice = ?, opponent_choice = ?, status = 'done', winner_id = ? WHERE id = ?")
              .run(choice, botChoice, outcome === 'a' ? rpsGame.challenger_id : null, gameId);

            await interaction.update({ content: '🥁 가위… 바위… 보! **3초 후 결과 공개** ⏳', embeds: [], components: [] }).catch(() => {});
            setTimeout(async () => {
              try {
                const cUserBot = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
                const resultBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
                  phase: 'result',
                  challengerName: cUserBot?.username || rpsGame.challenger_id,
                  opponentName:   interaction.client.user.username,
                  bet: rpsGame.bet,
                  challengerChoice: choice,
                  opponentChoice:   botChoice,
                  winner: outcome === 'draw' ? 'draw' : outcome === 'a' ? 'challenger' : 'opponent',
                });
                await interaction.editReply({ content: fairness.footer(rpsFair), files: [new AttachmentBuilder(resultBuf, { name: 'rps.png' })], attachments: [], embeds: [], components: [] }).catch(() => {});
              } catch (e) {
                console.error('[RPS] 봇 결과 공개 실패:', e.message);
              }
            }, 3000);
            return;
          }
          // ─────────────────────────────────────────────────

          // 내 선택만 원자적으로 기록 (동시 클릭 시 상대 선택 덮어쓰기/중복 방지)
          const rec = isChallenger
            ? db.prepare("UPDATE rps_games SET challenger_choice = ? WHERE id = ? AND status = 'playing' AND challenger_choice IS NULL").run(choice, gameId)
            : db.prepare("UPDATE rps_games SET opponent_choice = ? WHERE id = ? AND status = 'playing' AND opponent_choice IS NULL").run(choice, gameId);
          if (rec.changes === 0) {
            await interaction.reply({ content: '✅ 이미 선택했습니다. 상대를 기다리는 중...', flags: 64 }).catch(() => {}); return;
          }

          const fresh   = queries.getRPSGame.get(gameId);
          const cChoice = fresh.challenger_choice;
          const oChoice = fresh.opponent_choice;

          // 아직 한 명만 선택 → 메인 메시지는 그대로, 본인에게만 안내 (경쟁 편집 방지)
          if (!cChoice || !oChoice) {
            await interaction.deferUpdate().catch(() => {});
            await interaction.followUp({ content: '✅ 선택 완료! 상대방을 기다리는 중...', flags: 64 }).catch(() => {});
            return;
          }

          // 둘 다 선택 → 공개 권한을 원자적으로 클레임 (단 하나의 핸들러만 정산/공개)
          const claim = db.prepare("UPDATE rps_games SET status = 'revealing' WHERE id = ? AND status = 'playing'").run(gameId);
          if (claim.changes === 0) { await interaction.deferUpdate().catch(() => {}); return; }

          // 즉시 정산 + done 기록 (재시작 안전) — 시각적 공개만 3초 뒤
          const outcome  = rpsWinner(cChoice, oChoice);
          const winnerId = outcome === 'a' ? rpsGame.challenger_id : outcome === 'b' ? rpsGame.opponent_id : null;
          const prize    = rpsGame.bet * 2;
          if (winnerId) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(prize, winnerId);
            chargeGameTax(db, queries, winnerId, rpsGame.bet);
            const wUser = queries.getUser.get(winnerId);
            const loserId = winnerId === rpsGame.challenger_id ? rpsGame.opponent_id : rpsGame.challenger_id;
            const lUser  = queries.getUser.get(loserId);
            if (wUser) queries.logTransaction.run(wUser.id, 'rps_win', rpsGame.bet, wUser.balance, '가위바위보 승리', null);
            if (lUser) queries.logTransaction.run(lUser.id, 'rps_lose', -rpsGame.bet, lUser.balance, '가위바위보 패배', null);
            queries.logGameStat.run(rpsGame.challenger_id, 'rps', winnerId === rpsGame.challenger_id ? 'win' : 'lose', rpsGame.bet, winnerId === rpsGame.challenger_id ? prize : 0);
            queries.logGameStat.run(rpsGame.opponent_id,   'rps', winnerId === rpsGame.opponent_id   ? 'win' : 'lose', rpsGame.bet, winnerId === rpsGame.opponent_id   ? prize : 0);
          } else {
            // 무승부 — 반환
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.opponent_id);
            queries.logGameStat.run(rpsGame.challenger_id, 'rps', 'draw', rpsGame.bet, rpsGame.bet);
            queries.logGameStat.run(rpsGame.opponent_id,   'rps', 'draw', rpsGame.bet, rpsGame.bet);
          }
          db.prepare("UPDATE rps_games SET challenger_choice = ?, opponent_choice = ?, status = 'done', winner_id = ? WHERE id = ?").run(cChoice, oChoice, winnerId, gameId);

          // 3초 서스펜스 후 결과 공개
          await interaction.update({ content: '🥁 가위… 바위… 보! **3초 후 결과 공개** ⏳', embeds: [], components: [] }).catch(() => {});
          setTimeout(async () => {
            try {
              const cUserR2 = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
              const oUserR2 = await interaction.client.users.fetch(rpsGame.opponent_id).catch(() => null);
              const resultBuf = drawRpsCanvas({ bgId: OG.pickBg(rpsGame.challenger_id, rpsGame.opponent_id),
                phase: 'result',
                challengerName: cUserR2?.username || rpsGame.challenger_id,
                opponentName:   oUserR2?.username || rpsGame.opponent_id,
                bet: rpsGame.bet,
                challengerChoice: cChoice,
                opponentChoice:   oChoice,
                winner: outcome === 'draw' ? 'draw' : outcome === 'a' ? 'challenger' : 'opponent',
              });
              await interaction.editReply({ content: '', files: [new AttachmentBuilder(resultBuf, { name: 'rps.png' })], attachments: [], embeds: [], components: [] }).catch(() => {});
            } catch (e) {
              console.error('[RPS] 결과 공개 실패:', e.message);
            }
          }, 3000);
          return;
        }
      }

      // ──────────────────────────────────────────────
      // 대출 승인 / 거절 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('loan_')) {
        const [action, loanIdStr] = customId.split('|');
        const loanId = parseInt(loanIdStr);
        const loan   = queries.getLoan.get(loanId);

        if (!loan) {
          await interaction.reply({ content: '❌ 대출을 찾을 수 없습니다.', flags: 64 }).catch(() => {}); return;
        }
        if (loan.status !== 'pending') {
          await interaction.reply({ content: '❌ 이미 처리된 대출입니다.', flags: 64 }).catch(() => {}); return;
        }

        const userId   = interaction.user.id;
        const isOwner  = (userId === OWNER_ID || userId === '1513191828629884981');
        const isAdmin  = interaction.member?.permissions.has('Administrator');
        const isLender   = loan.lender_id && loan.lender_id === userId;
        const isBorrower = loan.borrower_id === userId;

        if (!isOwner && !isAdmin && !isLender && !isBorrower) {
          const who = loan.lender_id ? `<@${loan.lender_id}>님(대출자) 또는 ` : '';
          await interaction.reply({ content: `❌ ${who}관리자만 승인/거절할 수 있습니다.`, flags: 64 }).catch(() => {}); return;
        }

        try { await interaction.deferUpdate(); } catch { return; }

        if (action === 'loan_approve') {
          // 대출 승인은 대출자(lender)/관리자/오너만 — 신청 본인(borrower)의 자가승인 차단
          if (isBorrower && !isLender && !isAdmin && !isOwner) {
            await interaction.followUp({ content: '❌ 본인이 신청한 대출은 스스로 승인할 수 없습니다. 대출자(빌려주는 쪽) 또는 관리자가 승인해야 합니다.', flags: 64 }).catch(() => {}); return;
          }
          const { ok, msg } = approveLoan(loanId);
          if (!ok) {
            await interaction.followUp({ content: `❌ ${msg}`, flags: 64 }).catch(() => {}); return;
          }
          const embed = new EmbedBuilder()
            .setColor(0x22c55e)
            .setTitle('💳 대출 승인됨')
            .setDescription(`<@${userId}>님이 승인했습니다. <@${loan.borrower_id}>님에게 **${loan.principal.toLocaleString()}P** 지급 완료!`)
            .addFields(
              { name: '대출 ID', value: `#${loanId}`, inline: true },
              { name: '금액',    value: `${loan.principal.toLocaleString()}P`, inline: true },
              { name: '상태',    value: '✅ 승인됨', inline: true },
            ).setTimestamp();
          await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        }

        if (action === 'loan_reject') {
          queries.updateLoanStatus.run('cancelled', loanId);
          const embed = new EmbedBuilder()
            .setColor(0xef4444)
            .setTitle('💳 대출 거절됨')
            .setDescription(`<@${userId}>님이 거절했습니다.`)
            .addFields(
              { name: '대출 ID', value: `#${loanId}`, inline: true },
              { name: '금액',    value: `${loan.principal.toLocaleString()}P`, inline: true },
              { name: '상태',    value: '⛔ 거절됨', inline: true },
            ).setTimestamp();
          await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        }

        // ── 대출 제의 수락 (차용인이 수락) ──
        if (action === 'loan_accept') {
          if (loan.borrower_id !== userId) {
            await interaction.followUp({ content: '❌ 대출 제의를 받은 본인만 수락할 수 있습니다.', flags: 64 }).catch(() => {}); return;
          }
          const { ok, msg, payout, frontFee } = approveLoan(loanId);
          if (!ok) {
            await interaction.followUp({ content: `❌ ${msg}`, flags: 64 }).catch(() => {}); return;
          }
          const actualPayout = payout  ?? loan.principal;
          const actualFee    = frontFee ?? 0;
          const embedFields  = [
            { name: '대출 ID',   value: `#${loanId}`,                              inline: true },
            { name: '대출 원금', value: `${loan.principal.toLocaleString()}P`,      inline: true },
            { name: '상태',      value: '✅ 수락됨',                                inline: true },
          ];
          if (actualFee > 0) {
            embedFields.push({ name: '선이자 (운영기금)', value: `${actualFee.toLocaleString()}P`, inline: true });
            embedFields.push({ name: '실수령액',          value: `**${actualPayout.toLocaleString()}P**`, inline: true });
          }
          const embed = new EmbedBuilder()
            .setColor(0x22c55e)
            .setTitle('💳 대출 제의 수락됨')
            .setDescription(`<@${userId}>님이 수락했습니다. **${actualPayout.toLocaleString()}P** 지급 완료!`)
            .addFields(...embedFields)
            .setTimestamp();
          await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        }

        // ── 대출 제의 거절 (차용인이 거절 → 대출자에게 반환) ──
        if (action === 'loan_decline') {
          const isBorrower = loan.borrower_id === userId;
          if (!isBorrower && !isOwner && !isAdmin) {
            await interaction.followUp({ content: '❌ 제의를 받은 본인 또는 관리자만 거절할 수 있습니다.', flags: 64 }).catch(() => {}); return;
          }
          queries.updateLoanStatus.run('cancelled', loanId);
          // 대출자에게 예치금 반환
          if (loan.lender_id) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(loan.principal, loan.lender_id);
            const lender = queries.getUser.get(loan.lender_id);
            if (lender) queries.logTransaction.run(lender.id, 'loan_offer_refund', loan.principal, lender.balance, `대출 제의 거절 — 반환 (ID:${loanId})`, `loan_${loanId}`);
          }
          const embed = new EmbedBuilder()
            .setColor(0xef4444)
            .setTitle('💳 대출 제의 거절됨')
            .setDescription(`<@${userId}>님이 거절했습니다. 예치금이 반환되었습니다.`)
            .addFields(
              { name: '대출 ID', value: `#${loanId}`, inline: true },
              { name: '금액',    value: `${loan.principal.toLocaleString()}P`, inline: true },
              { name: '상태',    value: '⛔ 거절됨', inline: true },
            ).setTimestamp();
          await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        }
        return;
      }
      // ──────────────────────────────────────────────
      // 로또 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('scratch_reveal|')) {
        const ticketOwnerId = customId.split('|')[1];
        if (interaction.user.id !== ticketOwnerId) {
          await interaction.reply({ content: '❌ 본인 복권만 긁을 수 있습니다.', flags: 64 }).catch(() => {});
          return;
        }
        try { await interaction.deferUpdate(); } catch { return; }

        const scratchCmd = client.commands.get('로또');
        const ticketRow = queries.getScratchTicket.get(ticketOwnerId);

        if (!ticketRow) {
          await interaction.editReply({ content: '⏰ 복권이 만료됐거나 이미 긁었습니다.', components: [], embeds: [] }).catch(() => {});
          return;
        }

        queries.deleteScratchTicket.run(ticketOwnerId);
        const bet = ticketRow.bet;
        const parsed = JSON.parse(ticketRow.symbols);
        // 신규 포맷: 티켓 배열 [[s,s,s],...] / 레거시: 단일 티켓 [s,s,s]
        const tickets = Array.isArray(parsed[0]) ? parsed : [parsed];
        const { calcPrize } = scratchCmd;

        const totalBet = bet * tickets.length;
        let totalPrize = 0;
        let tripleCount = 0;
        const lines = tickets.map(syms => {
          const prize = calcPrize(bet, syms);
          totalPrize += prize;
          const symRow = syms.map(s => s.emoji).join(' ');
          const [a, b, c] = syms;
          if (a.emoji === b.emoji && b.emoji === c.emoji) {
            tripleCount++;
            return `${symRow} → 🎉 **×${a.tripleX}  +${prize.toLocaleString()}P**`;
          }
          if (prize > 0) return `${symRow} → ✨ +${prize.toLocaleString()}P`;
          return `${symRow} → 😢 꽝`;
        });

        if (totalPrize > 0) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(totalPrize, ticketOwnerId);
          const scratchNet = totalPrize - totalBet;
          if (scratchNet > 0) chargeGameTax(db, queries, ticketOwnerId, scratchNet);
        }

        const user = queries.getUser.get(ticketOwnerId);
        if (totalPrize > 0 && user) {
          queries.logTransaction.run(user.id, 'scratch_win', totalPrize, user.balance, `로또 당첨 x${tickets.length}`, null);
        }
        const net = totalPrize - totalBet;

        const summary = tickets.length > 1
          ? `\n**총 상금 ${totalPrize.toLocaleString()}P**${tripleCount > 0 ? ` (3개 일치 ${tripleCount}장! 🎉)` : ''}`
          : '';
        const color = totalPrize > totalBet ? 0x22c55e : totalPrize > 0 ? 0xf59e0b : 0xef4444;

        const embed = new EmbedBuilder()
          .setColor(color)
          .setTitle(`🎟️ 로또 결과${tickets.length > 1 ? ` (${tickets.length}장)` : ''}`)
          .setDescription(lines.join('\n') + summary)
          .addFields(
            { name: '베팅', value: tickets.length > 1 ? `${bet.toLocaleString()}P × ${tickets.length}장 = ${totalBet.toLocaleString()}P` : `${totalBet.toLocaleString()}P`, inline: true },
            { name: '상금', value: `${totalPrize.toLocaleString()}P`,                       inline: true },
            { name: '손익', value: `${net >= 0 ? '+' : ''}${net.toLocaleString()}P`,        inline: true },
            { name: '잔액', value: `${user?.balance?.toLocaleString() ?? '?'}P`,            inline: true },
          )
          .setTimestamp();

        await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
        return;
      }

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
        await handleProgButton(interaction, customId);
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
      // 관리자 패널 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('ap_') || customId.startsWith('lotto_')) {
        const isOwner = (interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981');
        const isAdmin = interaction.member?.permissions.has('Administrator');
        if (!isOwner && !isAdmin) {
          await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
          return;
        }
        await handleAdminPanelButton(interaction, customId);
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
    return;
  }

  // ── 모달 제출 ──
  if (interaction.isModalSubmit()) {
    if (interaction.customId.startsWith('ctpremodal|')) {
      await interaction.deferReply({ flags: 64 }).catch(() => {});
      const [, cppreset, cpgame] = interaction.customId.split('|');
      const cpdid = interaction.user.id;
      const cpamt = parseInt((interaction.fields.getTextInputValue('amount') || '').replace(/[^0-9]/g, ''), 10);
      if (!cpamt || cpamt < 1) return interaction.editReply('❌ 올바른 금액을 입력하세요.');
      const cpuser = queries.getUser.get(cpdid); if (!cpuser) return interaction.editReply('❌ 계정이 없습니다.');
      const cpg = queries.getPragGame.get(cpgame); if (!cpg) return interaction.editReply('❌ 게임을 찾을 수 없습니다.');
      const cpst = crazyPoller.getGameState(cpgame);
      if (!cpst || !cpst.bettingOpen) return interaction.editReply('❌ 베팅이 마감되었습니다.');
      const cprid = cpst.currentRound; if (!cprid) return interaction.editReply('❌ 진행 중인 라운드가 없습니다.');
      if (cpamt < cpg.min_bet) return interaction.editReply('❌ 칸당 최소 베팅 ' + cpg.min_bet.toLocaleString() + 'P');
      if (cpamt > cpg.max_bet) return interaction.editReply('❌ 칸당 최대 베팅 ' + cpg.max_bet.toLocaleString() + 'P');
      const cpspots = cppreset === 'bonus' ? ['coinflip','pachinko','cashhunt','crazytime'] : cppreset === 'num' ? ['1','2','5','10'] : ['5','10','coinflip','pachinko','cashhunt','crazytime'];
      try {
        const cpres = db.transaction(() => {
          let placed = 0, skipped = 0;
          for (const sp of cpspots) {
            if (queries.getBetByType.get(cpgame, cprid, cpdid, sp)) { skipped++; continue; }
            const rr3 = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(cpamt, cpdid, cpamt);
            if (rr3.changes === 0) break;
            const u3 = queries.getUser.get(cpdid);
            queries.logTransaction.run(cpuser.id, 'prag_bet', -cpamt, u3.balance, '크레이지타임 올인베팅 (' + sp + ')', 'prag_' + cprid);
            queries.createBet.run(cpgame, cprid, cpuser.id, cpdid, sp, cpamt);
            placed++;
          }
          return { placed, skipped, bal: queries.getUser.get(cpdid).balance };
        })();
        crazyPoller.emit('bet_placed', { gameId: cpgame, roundId: cprid });
        if (cpres.placed === 0) return interaction.editReply('❌ 베팅 실패 (이미 전부 베팅했거나 잔액 부족)');
        return interaction.editReply('✅ **' + cpres.placed + '칸** 각 ' + cpamt.toLocaleString() + 'P 베팅! (총 ' + (cpres.placed * cpamt).toLocaleString() + 'P' + (cpres.skipped ? ', ' + cpres.skipped + '칸은 이미 베팅함' : '') + ') 잔액 **' + cpres.bal.toLocaleString() + 'P**');
      } catch (e) { return interaction.editReply('❌ ' + e.message); }
    }
    if (interaction.customId.startsWith('ctmodal|')) {
      await interaction.deferReply({ flags: 64 }).catch(() => {});
      const [, cspot, cgame] = interaction.customId.split('|');
      const cdid = interaction.user.id;
      const camt = parseInt((interaction.fields.getTextInputValue('amount') || '').replace(/[^0-9]/g, ''), 10);
      if (!camt || camt < 1) return interaction.editReply('❌ 올바른 금액을 입력하세요.');
      const cu = queries.getUser.get(cdid);
      if (!cu) return interaction.editReply('❌ 계정이 없습니다.');
      const cg = queries.getPragGame.get(cgame);
      if (!cg) return interaction.editReply('❌ 게임을 찾을 수 없습니다.');
      const cst = crazyPoller.getGameState(cgame);
      if (!cst || !cst.bettingOpen) return interaction.editReply('❌ 베팅이 마감되었습니다.');
      const crid = cst.currentRound;
      if (!crid) return interaction.editReply('❌ 진행 중인 라운드가 없습니다.');
      if (camt < cg.min_bet) return interaction.editReply('❌ 최소 베팅 ' + cg.min_bet.toLocaleString() + 'P');
      if (camt > cg.max_bet) return interaction.editReply('❌ 최대 베팅 ' + cg.max_bet.toLocaleString() + 'P');
      if (queries.getBetByType.get(cgame, crid, cdid, cspot)) return interaction.editReply('❌ 이미 해당 칸에 베팅하셨습니다.');
      try {
        const cbal = db.transaction(() => {
          const rr2 = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(camt, cdid, camt);
          if (rr2.changes === 0) throw new Error('포인트가 부족합니다.');
          const u2 = queries.getUser.get(cdid);
          queries.logTransaction.run(cu.id, 'prag_bet', -camt, u2.balance, '크레이지타임 베팅 (' + cspot + ')', 'prag_' + crid);
          queries.createBet.run(cgame, crid, cu.id, cdid, cspot, camt);
          return u2.balance;
        })();
        crazyPoller.emit('bet_placed', { gameId: cgame, roundId: crid });
        return interaction.editReply('✅ **' + cspot + '** 베팅 **' + camt.toLocaleString() + 'P**! 잔액 **' + cbal.toLocaleString() + 'P**');
      } catch (e) { return interaction.editReply('❌ ' + e.message); }
    }
    const id = interaction.customId;

    // 슬롯 베팅 변경 모달
    if (id.startsWith('slot_betmodal')) {
      try { await interaction.client.commands.get('슬롯').handleModal(interaction); }
      catch (e) { console.error('[Bot] 슬롯 모달 오류:', e); }
      return;
    }

    // 공정성 클라이언트 시드 변경 모달
    if (id.startsWith('fair_clientmodal')) {
      try { await interaction.client.commands.get('공정성').handleModal(interaction); }
      catch (e) { console.error('[Bot] 공정성 모달 오류:', e); }
      return;
    }

    // 경마 모달 (베팅 금액 / 설정 / 시작·정지 채널)
    if (id.startsWith('hbet|') || id.startsWith('hcfg|') || id.startsWith('hstart|') || id.startsWith('hstop|')) {
      await horse.handleModal(interaction);
      return;
    }

    // 바카라 배팅 모달
    if (id.startsWith('modal|')) {
      if (!interaction.customId.startsWith('modal|')) return;
      try { await interaction.deferReply({ flags: 64 }); } catch { return; }

      const [, betType, gameId] = id.split('|');
      const discordId = interaction.user.id;
      if (require('./src/freeze').isFrozen(discordId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });
      const amountRaw = interaction.fields.getTextInputValue('amount').replace(/,/g, '').trim();
      const amount    = parseInt(amountRaw);
      if (!Number.isFinite(amount) || amount <= 0) return interaction.editReply('❌ 올바른 금액을 입력하세요.');

      const user = queries.getUser.get(discordId);
      if (!user) return interaction.editReply('❌ 계정이 없습니다. `/register`로 가입하세요.');
      const game  = queries.getPragGame.get(gameId);
      if (!game)  return interaction.editReply('❌ 게임을 찾을 수 없습니다.');
      const state = poller.getGameState(gameId);
      if (!state || !state.bettingOpen) return interaction.editReply('❌ 배팅이 마감되었습니다.');
      const roundId = state.currentRound;
      if (!roundId) return interaction.editReply('❌ 진행 중인 라운드가 없습니다.');
      if (queries.getBetByType.get(gameId, roundId, discordId, betType)) return interaction.editReply('❌ 이미 해당 타입에 배팅하셨습니다.');
      if (betType === 'player' && queries.getBetByType.get(gameId, roundId, discordId, 'banker')) return interaction.editReply('❌ 뱅커에 이미 배팅하여 플레이어 배팅 불가.');
      if (betType === 'banker' && queries.getBetByType.get(gameId, roundId, discordId, 'player')) return interaction.editReply('❌ 플레이어에 이미 배팅하여 뱅커 배팅 불가.');
      if (betType === 'player_pair' || betType === 'banker_pair') {
        const mainBet = queries.getBetByType.get(gameId, roundId, discordId, 'player')
                     || queries.getBetByType.get(gameId, roundId, discordId, 'banker')
                     || queries.getBetByType.get(gameId, roundId, discordId, 'tie');
        if (!mainBet) return interaction.editReply('❌ 페어 배팅은 본배팅 후에만 가능합니다.');
        const maxPair = Math.floor(mainBet.amount * 0.3);
        if (amount > maxPair) return interaction.editReply(`❌ 페어 배팅 한도: 본배팅의 30% (${maxPair.toLocaleString()}P) 이하`);
      }

      // ⚡ 라이트닝 수수료 — 입력=쏘는 총액. 메인베팅(P/B/T)은 배팅=총액÷1.5, 수수료=총액−배팅(=배팅의 50%). 페어는 수수료 없음(입력=배팅)
      const isMainBet = (betType === 'player' || betType === 'banker' || betType === 'tie');
      const total = amount;                                        // 유저 입력 = 총 차감액
      const bet   = isMainBet ? Math.floor(amount / 1.5) : amount; // 실제 배팅(원금, 정산 기준)
      const fee   = total - bet;                                   // 라이트닝 수수료(운영기금)
      if (isMainBet && bet < game.min_bet) return interaction.editReply(`❌ 최소 배팅 ${game.min_bet.toLocaleString()}P — 수수료 포함 **${Math.ceil(game.min_bet * 1.5).toLocaleString()}P** 이상 쏴주세요.`);
      if (bet > game.max_bet) return interaction.editReply(`❌ 최대 배팅: ${game.max_bet.toLocaleString()}P (수수료 포함 ${Math.ceil(game.max_bet * 1.5).toLocaleString()}P)`);
      if (bet < 1) return interaction.editReply('❌ 배팅 금액이 너무 적어요.');
      try {
        const newBalance = db.transaction(() => {
          const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(total, discordId, total);
          if (r.changes === 0) throw new Error(`포인트가 부족합니다. (필요: ${total.toLocaleString()}P)`);
          const u = queries.getUser.get(discordId);
          queries.logTransaction.run(user.id, 'prag_bet', -total, u.balance, `라이트닝 바카라 배팅 (${betType} 배팅${bet}${fee ? ` +⚡수수료${fee}` : ''})`, `prag_${roundId}`);
          queries.createBet.run(gameId, roundId, user.id, discordId, betType, bet);
          if (fee > 0) require('./src/bank').bankDeposit(db, queries, fee, '라이트닝 수수료');
          return u.balance;
        })();
        poller.emit('bet_placed', { gameId, roundId });
        await interaction.editReply(
          `✅ **${BET_TYPE_KO[betType] || betType}** 배팅 **${bet.toLocaleString()}P**!` +
          (fee > 0 ? ` (⚡수수료 ${fee.toLocaleString()}P · 총 ${total.toLocaleString()}P 차감)` : ` (${total.toLocaleString()}P 차감)`) + '\n' +
          `라운드: \`${roundId}\` | 잔액: **${newBalance.toLocaleString()}P**`
        );
      } catch (e) {
        await interaction.editReply(`❌ ${e.message}`);
      }
      return;
    }


    // 셀프 대출 상환 모달
    if (id === 'bankloan_repay_modal') {
      await handleBankLoanRepayModal(interaction);
      return;
    }

    // 프로그레시브 잭팟 모달
    if (id.startsWith('progm_')) {
      await handleProgModal(interaction, id);
      return;
    }

    // 관리자 패널 모달
    if (id.startsWith('apm_')) {
      await handleAdminPanelModal(interaction, id);
      return;
    }

    // 📢 /공지 슬래시 커맨드 모달 (소유자 전용)
    if (id === 'announce_modal') {
      if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
        return interaction.reply({ content: '🔒 봇 소유자 전용입니다.', flags: 64 });
      }
      try { await interaction.deferReply({ flags: 64 }); } catch { return; }

      const title   = interaction.fields.getTextInputValue('announce_title');
      const content = interaction.fields.getTextInputValue('announce_content');
      const chRaw   = (interaction.fields.getTextInputValue('announce_channel') || '').trim();

      // 채널 ID 비우면 현재 채널, 입력하면 해당 채널로 발송
      let target = interaction.channel;
      if (chRaw) {
        target = await interaction.client.channels.fetch(chRaw).catch(() => null);
        if (!target || typeof target.send !== 'function') {
          return interaction.editReply(`❌ 채널 ID \`${chRaw}\` 를 찾을 수 없거나 메시지를 보낼 수 없는 채널입니다.`);
        }
      }

      const annEmbed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle(`📢 ${title}`)
        .setDescription(content)
        .setFooter({ text: `공지 by ${interaction.user.username}` })
        .setTimestamp();

      try {
        await target.send({ embeds: [annEmbed], allowedMentions: { parse: [] } });
      } catch (e) {
        return interaction.editReply(`❌ 발송 실패: ${e.message}`);
      }
      return interaction.editReply(`✅ 공지 발송 완료 → <#${target.id}>`);
    }
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// 프로그레시브 잭팟 버튼/모달 핸들러
// ──────────────────────────────────────────────────────────────────────────────
async function handleProgButton(interaction, customId) {
  const isOwner = (interaction.user.id === OWNER_ID || interaction.user.id === '1513191828629884981');
  const isAdmin = interaction.member?.permissions.has('Administrator');
  if (!isOwner && !isAdmin) {
    await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
    return;
  }

  const gv = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
  const mk = (id, title, fields) => {
    const modal = new ModalBuilder().setCustomId(`progm_${id}`).setTitle(title);
    for (const f of fields) {
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId(f.id).setLabel(f.label).setStyle(f.style || TextInputStyle.Short)
          .setPlaceholder(f.placeholder || '').setRequired(false)
      ));
    }
    return modal;
  };

  if (customId === 'prog_cfg_basic') {
    return interaction.showModal(mk('basic', '⚙️ 프로그레시브 기본 설정', [
      { id: 'days',   label: '기간 (일)',        placeholder: gv('prog_period_days', '7') },
      { id: 'seed',   label: '시작 상금/시드 (P)', placeholder: gv('prog_seed', '100000') },
      { id: 'minBet', label: '최소 베팅 (랭크 자격, P)', placeholder: gv('prog_min_bet', '0') },
    ])).catch(() => {});
  }

  if (customId === 'prog_cfg_rates') {
    return interaction.showModal(mk('rates', '📊 적립률 — 테이블 게임 (%)', [
      { id: 'blackjack', label: '블랙잭 적립률 %',   placeholder: gv('prog_rate_blackjack', '1') },
      { id: 'rps',       label: '가위바위보 적립률 %', placeholder: gv('prog_rate_rps', '1') },
      { id: 'baccarat',  label: '바카라 적립률 %',    placeholder: gv('prog_rate_baccarat', '1') },
    ])).catch(() => {});
  }

  if (customId === 'prog_cfg_rates2') {
    return interaction.showModal(mk('rates2', '🎲 적립률 — 미니게임 (%)', [
      { id: 'lotto',   label: '로또 적립률 %',    placeholder: gv('prog_rate_lotto', '1') },
      { id: 'oddeven', label: '홀짝 적립률 %',    placeholder: gv('prog_rate_oddeven', '1') },
      { id: 'highlow', label: '하이로우 적립률 %', placeholder: gv('prog_rate_highlow', '1') },
      { id: 'slot',    label: '슬롯 적립률 %',    placeholder: gv('prog_rate_slot', '1') },
    ])).catch(() => {});
  }

  if (customId === 'prog_cfg_dist') {
    return interaction.showModal(mk('dist', '🏆 등수 분배 비율', [
      { id: 'dist', label: '분배식 (합 100)', style: TextInputStyle.Paragraph, placeholder: gv('prog_dist', '1-3:50,4-5:25,6-10:25') },
    ])).catch(() => {});
  }

  if (customId === 'prog_adjust') {
    return interaction.showModal(mk('adjust', '⚖️ 상금 풀 수동 조정', [
      { id: 'amount', label: '가감액 (+추가 / -차감)', placeholder: '예: -500000' },
      { id: 'reason', label: '사유 (선택)', placeholder: '인플레 조절' },
    ])).catch(() => {});
  }

  if (customId === 'prog_start') {
    if (progressive.isRunning()) {
      await interaction.reply({ content: '⚠️ 이미 라운드가 진행 중이야. 종료/정산 후 다시 시작해줘.', flags: 64 }).catch(() => {});
      return;
    }
    const no = progressive.startRound();
    await progressive.announceStart(interaction.client, interaction.guildId);
    await interaction.reply({
      content: `▶️ **프로그레시브 라운드 #${no} 시작!**\n기간 **${gv('prog_period_days', '7')}일** · 시드 **${parseInt(gv('prog_seed', '100000')).toLocaleString()}P**\n기간 종료 시 자동 정산돼.\n📢 시작 공지를 채널에 전송했어.`,
      flags: 64,
    }).catch(() => {});
    return;
  }

  if (customId === 'prog_end') {
    if (!isOwner) {
      await interaction.reply({ content: '🔒 즉시 종료/정산은 봇 소유자 전용입니다.', flags: 64 }).catch(() => {});
      return;
    }
    if (!progressive.isRunning()) {
      await interaction.reply({ content: '⚠️ 진행 중인 라운드가 없어.', flags: 64 }).catch(() => {});
      return;
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const s = progressive.settleRound();
    await progressive.announce(interaction.client, s, interaction.guildId);
    await interaction.editReply(
      `✅ 라운드 #${s.roundNo} 정산 완료 — **${s.count}명**에게 **${s.totalPaid.toLocaleString()}P** 지급 (풀 ${s.pool.toLocaleString()}P). 공지 전송됨.`
    );
    return;
  }

  if (customId === 'prog_refresh') {
    return interaction.update({ embeds: [progressive.statusEmbed()] }).catch(() => {});
  }
}

async function handleProgModal(interaction, rawId) {
  try { await interaction.deferReply({ flags: 64 }); } catch { return; }
  const type = rawId.replace('progm_', '');
  const get  = key => { try { return interaction.fields.getTextInputValue(key).trim(); } catch { return ''; } };
  const gv   = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
  const sv   = (k, v) => queries.setSetting.run(k, String(v));
  const num  = s => parseInt(String(s).replace(/,/g, ''));

  if (type === 'basic') {
    const days = num(get('days')), seed = num(get('seed')), minBet = num(get('minBet'));
    if (get('days')   !== '' && Number.isFinite(days)   && days   > 0)  sv('prog_period_days', days);
    if (get('seed')   !== '' && Number.isFinite(seed)   && seed   >= 0) sv('prog_seed', seed);
    if (get('minBet') !== '' && Number.isFinite(minBet) && minBet >= 0) sv('prog_min_bet', minBet);
    return interaction.editReply(
      `✅ 기본 설정 저장됨.\n기간 **${gv('prog_period_days', '7')}일** · 시드 **${parseInt(gv('prog_seed', '100000')).toLocaleString()}P** · 최소베팅 **${parseInt(gv('prog_min_bet', '0')).toLocaleString()}P**`
    );
  }

  if (type === 'rates') {
    for (const g of ['blackjack', 'rps', 'baccarat']) {
      const v = parseFloat(get(g));
      if (get(g) !== '' && Number.isFinite(v) && v >= 0) sv('prog_rate_' + g, v);
    }
    return interaction.editReply(
      `✅ 테이블 게임 적립률 저장됨.\n블랙잭 **${gv('prog_rate_blackjack', '1')}%** · 가위바위보 **${gv('prog_rate_rps', '1')}%** · 바카라 **${gv('prog_rate_baccarat', '1')}%**`
    );
  }

  if (type === 'rates2') {
    for (const g of ['lotto', 'oddeven', 'highlow', 'slot']) {
      const v = parseFloat(get(g));
      if (get(g) !== '' && Number.isFinite(v) && v >= 0) sv('prog_rate_' + g, v);
    }
    return interaction.editReply(
      `✅ 미니게임 적립률 저장됨.\n로또 **${gv('prog_rate_lotto', '1')}%** · 홀짝 **${gv('prog_rate_oddeven', '1')}%** · 하이로우 **${gv('prog_rate_highlow', '1')}%** · 슬롯 **${gv('prog_rate_slot', '1')}%**`
    );
  }

  if (type === 'dist') {
    const d = get('dist');
    if (d === '') return interaction.editReply('❌ 분배식을 입력해줘. 예: `1-3:50,4-5:25,6-10:25`');
    const parsed = progressive.parseDist(d);
    if (!parsed) return interaction.editReply('❌ 형식 오류. 예: `1-3:50,4-5:25,6-10:25` (등수범위:비율, 쉼표로 구분)');
    const sum = progressive.distSum(parsed);
    if (Math.round(sum) !== 100) return interaction.editReply(`❌ 비율 합이 100이 아니야 (현재 ${sum}%). 다시 입력해줘.`);
    sv('prog_dist', d);
    return interaction.editReply(`✅ 등수 분배 저장: \`${d}\` (합계 ${sum}%)`);
  }

  if (type === 'adjust') {
    const amt = num(get('amount'));
    if (get('amount') === '' || !Number.isFinite(amt)) return interaction.editReply('❌ 가감액 숫자를 입력해줘 (예: -500000).');
    const cur = parseInt(gv('prog_adjust', '0')) || 0;
    sv('prog_adjust', cur + amt);
    return interaction.editReply(
      `✅ 상금 **${amt >= 0 ? '+' : ''}${amt.toLocaleString()}P** 조정.\n현재 상금 풀: **${progressive.getPool().toLocaleString()}P** (누적 조정 ${(cur + amt).toLocaleString()}P)`
    );
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// 관리자 패널 버튼 핸들러
// ──────────────────────────────────────────────────────────────────────────────
// ──────────────────────────────────────────────────────────────────────────────
// 운영기금 셀프 대출 버튼 처리 (대출받기 / 상환하기 / 신용도)
// ──────────────────────────────────────────────────────────────────────────────
async function handleBankLoanButton(interaction, customId) {
  const discordId = interaction.user.id;

  // 📊 신용도 조회
  if (customId === 'bankloan_credit') {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const { score, tier, amount, ratePerDay, cfg } = bankLoan.getTerms(discordId);
    const loan = bankLoan.getActiveBankLoan(discordId);

    const fields = [
      { name: '📊 내 신용점수', value: `**${score}점** — ${tier.emoji} **${tier.name}**`, inline: true },
      {
        name: '🏦 내 대출 조건',
        value: tier.limitMult === 0
          ? '🔴 대출 불가 (300점 이상 필요)'
          : `한도 **${amount.toLocaleString()}P** · 일 이자 **${(ratePerDay * 100).toFixed(2)}%**`,
        inline: true,
      },
    ];

    if (loan) {
      const owed = bankLoan.owedOf(loan);
      const daysHeld = Math.floor((Date.now() / 1000 - loan.created_at) / 86400);
      const overdue = bankLoan.isOverdue(discordId);
      fields.push({
        name: overdue ? '🔴 진행 중 대출 (연체!)' : '🟢 진행 중 대출',
        value:
          `원금 **${loan.principal.toLocaleString()}P** · 총 상환액 **${owed.toLocaleString()}P**\n` +
          `경과 **${daysHeld}일** / 권장기한 **${cfg.dueDays}일**` +
          (overdue ? `\n⚠️ 연체 중 — 신용점수 매일 **-${creditSys.OVERDUE_DAILY_PENALTY}** 차감!` : ''),
        inline: false,
      });
    }

    const logs = creditSys.getRecentLog(discordId, 5);
    if (logs.length > 0) {
      fields.push({
        name: '📜 최근 신용 변동',
        value: logs.map(l => `${l.delta >= 0 ? '🟢 +' : '🔴 '}${l.delta} — ${l.reason} <t:${l.created_at}:R>`).join('\n'),
        inline: false,
      });
    }

    fields.push({ name: '📋 신용등급표', value: creditSys.tierTableText(), inline: false });

    const embed = new EmbedBuilder()
      .setColor(tier.grade <= 2 ? 0x22c55e : tier.grade === 3 ? 0x3b82f6 : tier.grade === 4 ? 0xf59e0b : 0xef4444)
      .setTitle(`📊 ${interaction.user.username}님의 신용도`)
      .addFields(fields)
      .setFooter({ text: '출석 +2/일 · 자동상환 +2/회 · 완납 +10~50 (1일↑ 보유·주1회) · 대출실행 -10 · 연체 -10/일' })
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  }

  // 💳 상환하기 → 금액 입력 모달 (모달은 defer 없이 바로)
  if (customId === 'bankloan_repay') {
    if (require('./src/freeze').isFrozen(discordId)) {
      return interaction.reply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 }).catch(() => {});
    }
    const loan = bankLoan.getActiveBankLoan(discordId);
    if (!loan) {
      return interaction.reply({ content: '📭 진행 중인 셀프 대출이 없습니다. **🏦 대출받기** 버튼으로 이용해보세요!', flags: 64 }).catch(() => {});
    }
    const owed = bankLoan.owedOf(loan);
    const modal = new ModalBuilder().setCustomId('bankloan_repay_modal').setTitle('💳 셀프 대출 상환');
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('amount')
        .setLabel(`상환 금액 — 총 상환액 ${owed.toLocaleString()}P`)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('비우면 전액 상환')
        .setRequired(false)
    ));
    return interaction.showModal(modal).catch(() => {});
  }

  // 🏦 대출받기 → 조건/유의사항 확인 화면 (동의 후 실행)
  if (customId === 'bankloan_take') {
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    if (require('./src/freeze').isFrozen(discordId)) {
      return interaction.editReply('🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.');
    }
    const pre = bankLoan.precheckLoan(discordId);
    if (!pre.ok) return interaction.editReply(pre.msg);

    const { cfg, score, tier, amount, ratePerDay } = pre.terms;
    const confirmEmbed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🏦 셀프 대출 신청 확인')
      .setDescription('아래 조건과 유의사항을 확인하고 **동의하고 대출받기**를 눌러주세요.')
      .addFields(
        {
          name: '📋 내 대출 조건',
          value:
            `📊 신용등급 **${tier.emoji} ${tier.name}** (${score}점)\n` +
            `💰 대출금 **${amount.toLocaleString()}P** · 일 이자 **${(ratePerDay * 100).toFixed(2)}%** (단리 누적)\n` +
            `⏰ 상환 권장기한 **${cfg.dueDays}일**`,
          inline: false,
        },
        {
          name: '⚠️ 유의사항',
          value:
            `• 대출 실행 즉시 신용점수 **-10**\n` +
            `• 상환 완료 전까지 잭팟·범프·출석 등 **모든 이벤트 적립의 ${Math.round(cfg.autoRepayRatio * 100)}%**가 자동 상환됩니다\n` +
            `• 권장기한 초과 시 🔴 **연체** — 신용점수 매일 **-${creditSys.OVERDUE_DAILY_PENALTY}** + 뽀찌 하루 3회 제한\n` +
            `• 이자는 매일 계속 쌓입니다 — 오래 끌수록 손해!\n` +
            `• 🚫 **어뷰징 방지**: 완납 신용 보너스는 **1일 이상 보유 + 주 1회**만 지급 — 즉시상환 반복 시 신용점수만 깎입니다\n` +
            `• **1인 1대출** — 완납 전 추가 대출 불가`,
          inline: false,
        },
      )
      .setFooter({ text: '이 화면은 본인에게만 보여요 · 취소해도 불이익 없음' })
      .setTimestamp();

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('bankloan_confirm').setLabel('✅ 동의하고 대출받기').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('bankloan_cancel').setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
    );
    return interaction.editReply({ embeds: [confirmEmbed], components: [confirmRow] });
  }

  // ❌ 대출 신청 취소 (확인 화면)
  if (customId === 'bankloan_cancel') {
    return interaction.update({ content: '❌ 대출 신청을 취소했어요. 필요할 때 언제든 다시 눌러주세요!', embeds: [], components: [] }).catch(() => {});
  }

  // ✅ 동의 → 대출 실행 (확인 화면)
  if (customId === 'bankloan_confirm') {
    try { await interaction.deferUpdate(); } catch { return; }
    if (require('./src/freeze').isFrozen(discordId)) {
      return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', embeds: [], components: [] });
    }
    const res = bankLoan.takeLoan(discordId, interaction.user.username);
    if (!res.ok) return interaction.editReply({ content: res.msg, embeds: [], components: [] });

    const dueTs = Math.floor(Date.now() / 1000) + res.dueDays * 86400;
    const user = queries.getUser.get(discordId);
    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('🏦 셀프 대출 실행 완료!')
      .setDescription(`운영기금에서 **${res.amount.toLocaleString()}P**가 즉시 지급되었습니다.`)
      .addFields(
        { name: '💰 대출금',   value: `${res.amount.toLocaleString()}P`, inline: true },
        { name: '📈 일 이자',  value: `${(res.ratePerDay * 100).toFixed(2)}%/일 (단리)`, inline: true },
        { name: '📊 신용등급', value: `${res.tier.emoji} ${res.tier.name} (${res.score}점, 대출 -10)`, inline: true },
        { name: '⏰ 상환 권장기한', value: `**${res.dueDays}일** — <t:${dueTs}:D>까지\n초과 시 🔴 연체: 신용점수 매일 -${creditSys.OVERDUE_DAILY_PENALTY}`, inline: false },
        {
          name: '⚡ 자동 상환',
          value: `대출 상환 완료 전까지 **채팅 잭팟 · 범프 · 출석체크** 적립의 **${Math.round(res.autoRepayRatio * 100)}%**가 자동으로 상환됩니다.`,
          inline: false,
        },
        { name: '💼 현재 잔액', value: `${user.balance.toLocaleString()}P`, inline: false },
      )
      .setFooter({ text: '💳 상환하기 버튼으로 언제든 조기 상환 가능 — 빨리 갚을수록 신용 보너스 UP! (1일 이상 보유·주 1회)' })
      .setTimestamp();
    return interaction.editReply({ content: '', embeds: [embed], components: [] });
  }
}

// 셀프 대출 상환 모달 제출 처리
async function handleBankLoanRepayModal(interaction) {
  try { await interaction.deferReply({ flags: 64 }); } catch { return; }
  const discordId = interaction.user.id;
  if (require('./src/freeze').isFrozen(discordId)) {
    return interaction.editReply('🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.');
  }

  const loan = bankLoan.getActiveBankLoan(discordId);
  if (!loan) return interaction.editReply('📭 진행 중인 셀프 대출이 없습니다.');

  const owed = bankLoan.owedOf(loan);
  const raw = (interaction.fields.getTextInputValue('amount') || '').replace(/,/g, '').trim();
  const amount = raw === '' ? owed : parseInt(raw);
  if (!Number.isFinite(amount) || amount <= 0) return interaction.editReply('❌ 올바른 금액을 입력하세요.');

  const r = bankLoan.repay(discordId, Math.min(amount, owed), '수동 상환');
  if (!r.ok) return interaction.editReply(`❌ ${r.msg}`);

  const user = queries.getUser.get(discordId);
  const embed = new EmbedBuilder()
    .setColor(r.done ? 0x22c55e : 0x3b82f6)
    .setTitle(r.done ? '🎉 대출 전액 상환 완료!' : '💳 대출 일부 상환 완료')
    .addFields(
      { name: '상환액', value: `${r.paid.toLocaleString()}P`, inline: true },
      { name: r.done ? '상태' : '잔여 상환액', value: r.done ? '✅ 상환 완료' : `${r.owedAfter.toLocaleString()}P`, inline: true },
      { name: '💼 현재 잔액', value: `${user.balance.toLocaleString()}P`, inline: true },
    )
    .setTimestamp();
  if (r.done && r.credit) {
    embed.addFields({
      name: '📊 신용점수 상승!',
      value: `+${r.credit.delta} → **${r.credit.after}점** (${creditSys.tierLabel(r.credit.after)})`,
      inline: false,
    });
  } else if (r.done && r.noBonusReason) {
    const reasonText = r.noBonusReason === 'min_hold'
      ? `당일 상환은 완납 보너스가 없어요 (${creditSys.REPAY_BONUS_MIN_DAYS}일 이상 보유 시 지급)`
      : `최근 ${creditSys.REPAY_BONUS_COOLDOWN_DAYS}일 내 완납 보너스를 이미 받았어요 (주 1회)`;
    embed.addFields({ name: '📊 완납 보너스 미지급', value: reasonText, inline: false });
  }
  return interaction.editReply({ embeds: [embed] });
}

async function handleAdminPanelButton(interaction, customId) {
  const makeModal = (id, title, fields) => {
    const modal = new ModalBuilder().setCustomId(`apm_${id}`).setTitle(title);
    for (const f of fields) {
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId(f.id).setLabel(f.label).setStyle(f.style || TextInputStyle.Short)
          .setPlaceholder(f.placeholder || '').setRequired(f.required !== false)
      ));
    }
    return modal;
  };

  // 통합복권이 1개면 그 번호를 placeholder로 힌트
  const _uni = require('./src/lottery-panel').getUnifiedItems();
  const _defLotto = _uni.length ? String(_uni[0].id) : '현황 #번호';

  const modals = {
    ap_give:         () => makeModal('give',         '💰 포인트 지급',    [{ id: 'userId', label: '유저 ID (Discord ID)', placeholder: '123456789...' }, { id: 'amount', label: '금액 (P)' }]),
    ap_take:         () => makeModal('take',         '💸 포인트 차감',    [{ id: 'userId', label: '유저 ID' }, { id: 'amount', label: '금액 (P)' }]),
    ap_adjust:       () => makeModal('adjust',       '⚖️ 잔액 직접 설정', [{ id: 'userId', label: '유저 ID' }, { id: 'amount', label: '설정 잔액 (P)' }]),
    ap_userinfo:     () => makeModal('userinfo',     '🔍 유저 조회',      [{ id: 'userId', label: '유저 ID' }]),
    ap_addgame:      () => makeModal('addgame',      '🎰 게임 추가',      [{ id: 'gameId', label: '게임 ID' }, { id: 'name', label: '게임 이름' }, { id: 'tableKey', label: 'PP 테이블 키' }]),
    ap_removegame:   () => makeModal('removegame',   '🗑️ 게임 제거',      [{ id: 'gameId', label: '게임 ID' }]),
    ap_commission:   () => makeModal('commission',   '📊 수수료 설정',    [{ id: 'gameId', label: '게임 ID' }, { id: 'rate', label: '수수료 % (예: 5)' }]),
    ap_panel:        () => makeModal('panel',        '📋 배팅패널 생성',  [{ id: 'gameId', label: '게임 ID' }, { id: 'channelId', label: '채널 ID' }]),
    ap_addch:        () => makeModal('addch',        '📣 채널 추가/제외',  [{ id: 'channelId', label: '채널 ID' }, { id: 'type', label: '타입 (chat/voice/both/제외)', placeholder: 'both' }]),
    ap_removech:     () => makeModal('removech',     '🚫 채널 제거',      [{ id: 'channelId', label: '채널 ID' }]),
    ap_setreward:    () => makeModal('setreward',    '⚙️ 보상 설정',      [{ id: 'type', label: '타입 (chat/voice)' }, { id: 'points', label: '포인트 (0=비활성화)' }]),
    ap_loanapprove:  () => makeModal('loanapprove',  '✅ 대출 승인',      [{ id: 'loanId', label: '대출 ID' }]),
    ap_loanreject:   () => makeModal('loanreject',   '❌ 대출 거절',      [{ id: 'loanId', label: '대출 ID' }]),
    ap_forcecollect: () => makeModal('forcecollect', '💪 강제 징수',      [{ id: 'userId', label: '유저 ID' }]),
    ap_adminloan:  () => makeModal('adminloan',  '💳 관리자 대출 제의', [{ id: 'userId', label: '유저 ID 또는 닉네임' }, { id: 'amount', label: '대출 금액 (P)' }, { id: 'rate', label: '이자율 % (기본 5)', placeholder: '5', required: false }, { id: 'days', label: '기간 (일, 미입력=무기한)', placeholder: '무기한', required: false }]),
    ap_itemgive:   () => makeModal('itemgive',   '🎁 아이템 지급', [{ id: 'userId', label: '유저 ID 또는 닉네임' }, { id: 'itemId', label: '아이템 ID (숫자)' }, { id: 'qty', label: '수량 (기본 1)', placeholder: '1', required: false }]),
    ap_itemdelete: () => makeModal('itemdelete', '🧹 인벤토리 삭제', [{ id: 'userId', label: '유저 ID 또는 닉네임' }, { id: 'itemId', label: '아이템 ID (all=전체)', placeholder: 'all' }]),
    ap_reset:        () => makeModal('reset',        '♻️ 경제 초기화',    [{ id: 'keep', label: '지급 시드 잔액 (기본 0)', placeholder: '0' }, { id: 'full', label: '전체초기화 Y (인벤/칭호/과제/역할)', placeholder: 'N — 비우면 잔액만' }, { id: 'confirm', label: '"경제초기화확인" 입력' }]),
    // ── 신규 기능 ──
    ap_air_draw:     () => makeModal('air_draw',     '🎉 에어드랍 추첨 실행', [{ id: 'count', label: '당첨 인원수' }, { id: 'total', label: '분배할 총 포인트 (P)' }]),
    ap_redist:       () => makeModal('redist',       '♻️ 포인트 재분배',  [{ id: 'count', label: '분배받을 당첨 인원수' }]),
    ap_attend_cfg:   () => makeModal('attend_cfg',   '📅 출석 설정',      [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'reward', label: '출석 보상 (P)', placeholder: '15', required: false }]),
    ap_bump_cfg:     () => makeModal('bump_cfg',     '🚀 범프 설정',      [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'reward', label: '범프 보상 (P)', placeholder: '100', required: false }, { id: 'streak_every', label: '연속보너스 기준 횟수 (0=끄기)', placeholder: '5', required: false }, { id: 'streak_bonus', label: '연속보너스 금액 (P)', placeholder: '300', required: false }]),
    ap_attend_rank_cfg:   () => makeModal('attend_rank_cfg',   '🏆 출석 등수보상 설정', [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'rank1', label: '1등 보상 (P)', placeholder: '100', required: false }, { id: 'rank2', label: '2등 보상 (P)', placeholder: '50', required: false }, { id: 'rank3', label: '3등 보상 (P)', placeholder: '30', required: false }]),
    ap_attend_streak_cfg: () => makeModal('attend_streak_cfg', '🔥 연속출석 보너스 설정', [{ id: 'days', label: '기준 연속일수 (0=끄기)', placeholder: '7', required: false }, { id: 'bonus', label: '보너스 금액 (P)', placeholder: '500', required: false }, { id: 'floor', label: '연속 초기화 기준일 (YYYY-MM-DD, 0=해제)', placeholder: '예: 2026-07-07 → 이전 기록 연속 제외', required: false }]),
    ap_payback_cfg:  () => makeModal('payback_cfg',  '💸 페이백 설정',    [{ id: 'enabled', label: '자동지급 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'hour', label: '지급 시각 (KST 0~23시)', placeholder: '10', required: false }, { id: 'cap', label: '페이백 최대 한도 (P)', placeholder: '50000', required: false }]),
    ap_comp_cfg:     () => makeModal('comp_cfg',     '💎 롤링 콤프 설정',  [{ id: 'enabled', label: '자동지급 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'rate', label: '콤프율 % (예: 3)', placeholder: '3', required: false }, { id: 'hour', label: '지급 시각 시 (KST 0~23)', placeholder: '10', required: false }, { id: 'minute', label: '지급 시각 분 (0~59)', placeholder: '30', required: false }]),
    ap_jackpot_cfg:  () => makeModal('jackpot_cfg',  '🎰 채팅 잭팟 설정', [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'chance', label: '당첨 확률 % (예: 2)', placeholder: '2', required: false }, { id: 'min', label: '최소 당첨금 (P)', placeholder: '1', required: false }, { id: 'max', label: '최대 당첨금 (P)', placeholder: '55', required: false }, { id: 'cooldown', label: '쿨다운 (초)', placeholder: '60', required: false }]),
    ap_jackpot_drop: () => makeModal('jackpot_drop', '🎁 잭팟 아이템 드랍', [{ id: 'timeout', label: '탐아권 1분 드랍 확률 % (0=끄기)', placeholder: '예: 10', required: false }, { id: 'defense', label: '방어권 1분 드랍 확률 % (0=끄기)', placeholder: '예: 10', required: false }]),
    ap_lotto_refill: () => makeModal('lotto_refill', '🔄 복권 리필',      [{ id: 'itemId', label: '복권 번호 (🎰 복권관리 참고)', placeholder: _defLotto }, { id: 'qty', label: '리필 수량 (비우면 오늘 판매량 전량 리셋)', placeholder: '예: 50', required: false }]),
    // ── 🎰 통합복권 관리 GUI 모달 ──
    lotto_new:         () => makeModal('lotto_new',         '➕ 통합복권 생성',    [{ id: 'name', label: '복권 이름' }, { id: 'price', label: '1장 가격 (P)', placeholder: '예: 300' }, { id: 'daily', label: '하루 판매 한도 (0=무제한)', placeholder: '0', required: false }]),
    lotto_edit:        () => makeModal('lotto_edit',        '✏️ 복권 이름/가격 수정', [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'name', label: '새 이름 (비우면 유지)', required: false }, { id: 'price', label: '새 가격 P (비우면 유지)', required: false }, { id: 'daily', label: '하루한정 (비우면 유지)', required: false }]),
    lotto_delprize:    () => makeModal('lotto_delprize',    '🗑️ 상품 삭제',       [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'idx', label: '삭제할 상품 번호 (현황의 1,2,3..)', placeholder: '예: 3' }]),
    lotto_delete:      () => makeModal('lotto_delete',      '❌ 복권 삭제',        [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'confirm', label: '"삭제" 입력 시 완전 삭제', placeholder: '삭제' }]),
    lotto_toggle:      () => makeModal('lotto_toggle',      '🔘 활성/비활성 토글',  [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }]),
    lotto_refill_g:    () => makeModal('lotto_refill',      '🔄 복권 리필',        [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'qty', label: '리필 수량 (비우면 전량 리셋)', required: false }]),
    lotto_add_timeout: () => makeModal('lotto_add_timeout', '⏱️ 탐아권 상품 추가',  [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'pct', label: '당첨 확률 % (예: 10)' }, { id: 'prize', label: '지급할 탐아권 아이템 번호', placeholder: '예: 7' }]),
    lotto_add_defense: () => makeModal('lotto_add_defense', '🛡️ 방어권 상품 추가',  [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'pct', label: '당첨 확률 % (예: 10)' }, { id: 'prize', label: '지급할 방어권 아이템 번호', placeholder: '예: 8' }]),
    lotto_add_role:    () => makeModal('lotto_add_role',    '🎭 역할 상품 추가',    [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'pct', label: '당첨 확률 % (예: 5)' }, { id: 'roleId', label: '역할 ID (역할 우클릭→ID 복사)' }, { id: 'days', label: '지속 일수 (기본 7)', required: false }, { id: 'max', label: '정원 (0=무제한)', required: false }]),
    lotto_add_refund:  () => makeModal('lotto_add_refund',  '💰 환급 상품 추가',    [{ id: 'itemId', label: '복권 번호', placeholder: _defLotto }, { id: 'pct', label: '당첨 확률 % (예: 20)' }, { id: 'back', label: '환급 비율 % — 구매액의 (예: 50)' }]),
    ap_boost_cfg:    () => makeModal('boost_cfg',    '⚡ 부스트 설정',     [{ id: 'cost', label: '사용 비용 (P)', placeholder: '100', required: false }, { id: 'mult', label: '적립 배율 (예: 3)', placeholder: '3', required: false }, { id: 'hours', label: '지속 시간 (시간)', placeholder: '24', required: false }]),
    ap_bankloan_cfg: () => makeModal('bankloan_cfg', '🏦 셀프대출 설정',   [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'amount', label: '기본 대출금액 (P, 3등급 기준)', placeholder: '10000', required: false }, { id: 'rate', label: '기본 일이자율 % (예: 1)', placeholder: '1', required: false }, { id: 'autorepay', label: '자동상환 비율 % (잭팟/범프/출석)', placeholder: '50', required: false }, { id: 'duedays', label: '상환 권장기한 (일, 초과 시 연체)', placeholder: '14', required: false }]),
    ap_credit_adjust:() => makeModal('credit_adjust','📊 신용도 조정',     [{ id: 'userId', label: '유저 ID 또는 닉네임' }, { id: 'adjust', label: '조정값 (+50 / -30 / =700 / 삭제)', placeholder: '삭제 입력 시 변동기록 전체 삭제 (점수 유지)' }, { id: 'reason', label: '사유', placeholder: '예: 이벤트 보상', required: false }]),
    ap_slot_rtp:     () => {
      const cur = k => { const r = queries.getSetting.get('slot_rtp_' + k); return (r && r.value) || '92'; };
      return makeModal('slot_rtp', '🎛️ 슬롯 RTP 설정 (80~99%)', [
        { id: 'sugarpop', label: '🍭 슈가팝 보난자 RTP %', placeholder: cur('sugarpop'), required: false },
        { id: 'thunder',  label: '⚡ 갓 오브 썬더 RTP %',  placeholder: cur('thunder'),  required: false },
        { id: 'wolfmoon', label: '🐺 와일드 문 RTP %',     placeholder: cur('wolfmoon'), required: false },
        { id: 'sevens',   label: '🔥 슈퍼 세븐 RTP %',     placeholder: cur('sevens'),   required: false },
        { id: 'gemrush',  label: '💎 젬 러시 RTP %',       placeholder: cur('gemrush'),  required: false },
      ]);
    },
  };

  // ── 신규 이벤트 기능: 봇 소유자 전용 게이트 ──
  if (customId === 'ap_air_start' || customId === 'ap_air_draw' || customId === 'ap_redist') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      await interaction.reply({ content: '🔒 추첨/재분배는 봇 소유자 전용입니다.', flags: 64 }).catch(() => {});
      return;
    }
  }

  // 🎰 ap_prog: 프로그레시브 잭팟 관리 GUI 띄우기
  if (customId === 'ap_prog') {
    const progCmd = interaction.client.commands.get('프로그레시브');
    await interaction.reply({
      embeds: [progressive.statusEmbed()],
      components: progCmd ? progCmd.buildRows() : [],
      flags: 64,
    }).catch(() => {});
    return;
  }

  // 🪂 ap_air_start: 에어드랍 추첨 대상 수집 시작 (모달 없이 즉시)
  if (customId === 'ap_air_start') {
    const res = airdrop.startCollect(interaction.guild);
    const sent = await interaction.channel.send({ embeds: [airdrop.getStatusEmbed()] }).catch(() => null);
    if (sent) airdrop.attachStatusMessage(sent);   // 실시간 인원 갱신
    await interaction.reply({ content: `✅ 추첨 수집 시작 (온라인 ${res.online}명 / 풀 ${res.total}명). 인원은 실시간 갱신돼요. 마감하려면 **🎉 추첨 실행**.`, flags: 64 }).catch(() => {});
    return;
  }

  // 📊 ap_newstatus: 신규 기능 설정값 현황
  if (customId === 'ap_newstatus') {
    const gv = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const onoff = v => (v === '0' ? '🔴 OFF' : '🟢 ON');
    const air = airdrop.getStatus();
    const embed = new EmbedBuilder()
      .setColor(0x8b5cf6)
      .setTitle('📊 신규 기능 현황')
      .addFields(
        { name: '📅 출석체크', value: `${onoff(gv('attendance_enabled', '1'))} | 보상 **${parseInt(gv('attendance_reward', '1000')).toLocaleString()}P**`, inline: false },
        { name: '🏆 출석 등수보상', value: `${onoff(gv('attendance_rank_enabled', '0'))} | 1등 **${parseInt(gv('attend_rank1_reward', '5000')).toLocaleString()}P** · 2등 **${parseInt(gv('attend_rank2_reward', '3000')).toLocaleString()}P** · 3등 **${parseInt(gv('attend_rank3_reward', '2000')).toLocaleString()}P** | 그외 기본보상`, inline: false },
        { name: '🔥 연속출석 보너스', value: `${parseInt(gv('attend_streak_days', '7')) > 0 ? '🟢 ON' : '🔴 OFF'} | **${parseInt(gv('attend_streak_days', '7'))}일** 연속마다 **+${parseInt(gv('attend_streak_bonus', '5000')).toLocaleString()}P**${gv('attend_streak_floor_date', '') ? ` | 기준일 **${gv('attend_streak_floor_date', '')}**` : ''}`, inline: false },
        { name: '🚀 범프', value: `${onoff(gv('bump_enabled', '1'))} | 보상 **${parseInt(gv('bump_reward', '5000')).toLocaleString()}P** | 연속보너스 ${parseInt(gv('bump_streak_every', '5')) > 0 ? `🟢 누적 **${parseInt(gv('bump_streak_every', '5'))}회**마다 **+${parseInt(gv('bump_streak_bonus', '10000')).toLocaleString()}P**` : '🔴 OFF'}`, inline: false },
        { name: '💸 페이백', value: `${onoff(gv('payback_enabled', '1'))} | 매일 KST **${String(parseInt(gv('payback_hour', '10'))).padStart(2, '0')}:${String(parseInt(gv('payback_minute', '0'))).padStart(2, '0')}** 자동지급 | 손실 10% (최대 ${parseInt(gv('payback_max_cap', '5000000')).toLocaleString()}P)`, inline: false },
        { name: '💎 롤링 콤프', value: `${onoff(gv('comp_enabled', '1'))} | 매일 KST **${String(parseInt(gv('comp_hour', '10'))).padStart(2, '0')}:${String(parseInt(gv('comp_minute', '30'))).padStart(2, '0')}** 자동지급 | 베팅 턴오버의 **${+(parseFloat(gv('comp_rate', '0.5'))).toFixed(2)}%**`, inline: false },
        { name: '🎰 채팅 잭팟', value: `${onoff(gv('chat_jackpot_enabled', '1'))} | 확률 **${(parseFloat(gv('chat_jackpot_chance', '0.02')) * 100).toFixed(2)}%** | ${parseInt(gv('chat_jackpot_min', '1')).toLocaleString()}~${parseInt(gv('chat_jackpot_max', '1000')).toLocaleString()}P | 쿨다운 ${Math.round(parseInt(gv('chat_jackpot_cooldown_ms', '60000')) / 1000)}초`, inline: false },
        { name: '♻️ 포인트 재분배', value: `몰수 기준 **${gv('redist_seize_days', '7')}일** 무활동 | 분배 대상 최근 **${gv('redist_active_days', '2')}일** 활동자`, inline: false },
        { name: '🏦 셀프대출', value: `${onoff(gv('bank_loan_enabled', '1'))} | 기본 **${parseInt(gv('bank_loan_amount', '100000')).toLocaleString()}P** · 일이자 **${parseFloat(gv('bank_loan_rate', '1'))}%** | 자동상환 **${parseFloat(gv('bank_loan_autorepay', '50'))}%** | 권장기한 **${parseInt(gv('bank_loan_due_days', '14'))}일**`, inline: false },
        { name: '🪂 에어드랍 수집', value: air.active ? `🟢 수집중 (풀 ${air.size}명)` : '🔴 비활성', inline: false },
        { name: '🎰 슬롯 RTP', value: (() => {
          const se = require('./src/slot-engine');
          return se.GAME_ORDER.map(g => `${se.GAMES[g].emoji} **${gv('slot_rtp_' + g, '92')}%**`).join(' · ') + ' | 🎛️ 슬롯 RTP 버튼으로 변경 (기본 92)';
        })(), inline: false },
      )
      .setTimestamp();
    await interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    return;
  }

  // 버튼 → 정보 표시형 (모달 없이)
  if (customId === 'ap_chlist') {
    const channels = queries.getAllowedChannels.all();
    const typeLabel = { chat: '💬 채팅', voice: '🔊 보이스', both: '🔀 채팅+보이스' };

    const wl = channels.filter(c => c.channel_type !== 'blacklist');
    const bl = channels.filter(c => c.channel_type === 'blacklist');
    const chatChs  = wl.filter(c => c.channel_type === 'chat'  || c.channel_type === 'both');
    const voiceChs = wl.filter(c => c.channel_type === 'voice' || c.channel_type === 'both');

    const wlLines = wl.length
      ? wl.map(c => `${typeLabel[c.channel_type] || '?'} <#${c.channel_id}>`).join('\n')
      : '(없음 → 전체 채널 적립 허용)';
    const blLines = bl.length
      ? bl.map(c => `🚫 <#${c.channel_id}> \`${c.channel_name || c.channel_id}\``).join('\n')
      : '(없음)';

    const text =
      `**[적립 허용 화이트리스트]**\n${wlLines}\n` +
      `💬 채팅: ${chatChs.length === 0 ? '전체 허용' : `${chatChs.length}개만`} · 🔊 보이스: ${voiceChs.length === 0 ? '전체 허용' : `${voiceChs.length}개만`}\n\n` +
      `**[적립 제외 블랙리스트]** (이 채널은 적립 안 됨)\n${blLines}`;

    await interaction.reply({ content: `📋 **채널 목록**\n${text}`, flags: 64 }).catch(() => {});
    return;
  }

  if (customId === 'ap_rewards') {
    const chatRow  = queries.getSetting.get('chat_reward');
    const voiceRow = queries.getSetting.get('voice_reward');
    const text = [
      `💬 채팅 보상: **${chatRow ? chatRow.value : '0'}P** / 분`,
      `🔊 보이스 보상: **${voiceRow ? voiceRow.value : '0'}P** / 분`,
    ].join('\n');
    await interaction.reply({ content: text, flags: 64 }).catch(() => {});
    return;
  }

  if (customId === 'ap_loanlist') {
    const loans = queries.getAllActiveLoans.all();
    const text = loans.length === 0 ? '📭 활성 대출 없음' :
      loans.slice(0, 15).map(l => {
        const owed = l.remaining + calcInterest(l.principal, l.interest_rate, l.created_at, l.due_date, l.lender_id === '1504131193157849118');
        return `**#${l.id}** <@${l.borrower_id}> | ${loanStatusText(l)} | ${owed.toLocaleString()}P`;
      }).join('\n');
    await interaction.reply({ content: text, flags: 64 }).catch(() => {});
    return;
  }

  // 📦 ap_shoplist: 상점 목록
  if (customId === 'ap_shoplist') {
    const items = queries.getAllShopItems.all();
    if (!items.length) { await interaction.reply({ content: '📭 등록된 아이템이 없습니다.', flags: 64 }).catch(() => {}); return; }
    const TYPE_LABEL = { general: '일반', timeout: '⏱️TO', defense: '🛡️방', admin: '🔒관' };
    const itemLines = items.map(i => `\`#${i.id}\` ${i.name} — ${i.price.toLocaleString()}P [${TYPE_LABEL[i.item_type] || i.item_type}]${i.stock === -1 ? '' : ' 재고:' + i.stock}`).join('\n');
    const chunks = []; let cur = '📦 **상점 아이템 목록**\n';
    for (const ln of itemLines.split('\n')) { if (cur.length + ln.length + 1 > 1900) { chunks.push(cur); cur = ''; } cur += ln + '\n'; }
    if (cur.trim()) chunks.push(cur);
    await interaction.reply({ content: chunks[0], flags: 64 }).catch(() => {});
    for (let i = 1; i < chunks.length; i++) await interaction.followUp({ content: chunks[i], flags: 64 }).catch(() => {});
    return;
  }

  // 🎰 ap_lotto_status: 통합복권 관리 GUI (프로그레시브식 버튼 관리)
  if (customId === 'ap_lotto_status') {
    const lp = require('./src/lottery-panel');
    await interaction.reply({ embeds: [lp.statusEmbed(interaction.guild)], components: lp.buildRows(), flags: 64, allowedMentions: { parse: [] } }).catch(() => {});
    return;
  }
  // 🔃 복권관리 새로고침
  if (customId === 'lotto_refresh') {
    const lp = require('./src/lottery-panel');
    await interaction.update({ embeds: [lp.statusEmbed(interaction.guild)], components: lp.buildRows() }).catch(() => {});
    return;
  }

  // 📢 ap_announce: 공지 발송 (소유자 전용)
  if (customId === 'ap_announce') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) {
      await interaction.reply({ content: '🔒 봇 소유자 전용입니다.', flags: 64 }).catch(() => {}); return;
    }
    const annModal = new ModalBuilder().setCustomId('apm_announce').setTitle('📢 공지 발송');
    annModal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('title').setLabel('공지 제목').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('content').setLabel('공지 내용').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(2000)),
    );
    await interaction.showModal(annModal).catch(() => {}); return;
  }

  const modalFn = modals[customId];
  if (modalFn) await interaction.showModal(modalFn()).catch(() => {});
}

// ID(숫자) 또는 닉네임으로 유저 조회
function resolveUser(input) {
  if (!input) return null;
  if (/^\d+$/.test(input.trim())) return queries.getUser.get(input.trim());
  return queries.getUserByName.get(input.trim());
}

// ──────────────────────────────────────────────────────────────────────────────
// 관리자 패널 모달 처리
// ──────────────────────────────────────────────────────────────────────────────
async function handleAdminPanelModal(interaction, rawId) {
  try { await interaction.deferReply({ flags: 64 }); } catch { return; }
  const type = rawId.replace('apm_', '');
  const get  = key => { try { return interaction.fields.getTextInputValue(key).trim(); } catch { return ''; } };

  if (type === 'give') {
    const input = get('userId'), amount = parseInt(get('amount'));
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, user.discord_id);
    const u = queries.getUser.get(user.discord_id);
    queries.logTransaction.run(user.id, 'admin_give', amount, u.balance, '관리자 지급(패널)', null);
    return interaction.editReply(`✅ **${user.username}** 에게 **${amount.toLocaleString()}P** 지급. 잔액: **${u.balance.toLocaleString()}P**`);
  }

  if (type === 'take') {
    const input = get('userId'), amount = parseInt(get('amount'));
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');
    const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(amount, user.discord_id, amount);
    if (r.changes === 0) return interaction.editReply('❌ 잔액 부족');
    const u = queries.getUser.get(user.discord_id);
    queries.logTransaction.run(user.id, 'admin_take', -amount, u.balance, '관리자 차감(패널)', null);
    return interaction.editReply(`✅ **${user.username}** 에서 **${amount.toLocaleString()}P** 차감. 잔액: **${u.balance.toLocaleString()}P**`);
  }

  if (type === 'adjust') {
    const input = get('userId'), amount = parseInt(get('amount'));
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');
    db.prepare('UPDATE users SET balance = ? WHERE discord_id = ?').run(amount, user.discord_id);
    return interaction.editReply(`✅ **${user.username}** 잔액 → **${amount.toLocaleString()}P**`);
  }

  if (type === 'lotto_refill') {
    const itemId = parseInt(get('itemId'));
    if (!Number.isFinite(itemId)) return interaction.editReply('❌ 올바른 복권 번호를 입력하세요.');
    const item = db.prepare('SELECT * FROM shop_items WHERE id = ?').get(itemId);
    if (!item || (item.item_type !== 'lottery' && item.item_type !== 'role_lottery' && item.item_type !== 'unified')) return interaction.editReply(`❌ **#${itemId}**는 복권이 아닙니다. 🎟️ 복권 현황에서 번호를 확인하세요.`);
    const qtyRaw = get('qty');
    const qty = qtyRaw === '' ? null : parseInt(qtyRaw);
    if (qty !== null && (!Number.isFinite(qty) || qty < 1)) return interaction.editReply('❌ 리필 수량은 1 이상이거나 비워주세요(전량 리셋).');
    const res   = lottery.refill(itemId, qty);
    const limit = item.lotto_daily_limit || 0;
    const remainText = limit === 0 ? '무제한' : `${Math.max(0, limit - res.after)}장`;
    return interaction.editReply(
      `🔄 **#${itemId} ${item.name}** 리필 완료!\n` +
      `오늘 판매량 **${res.before} → ${res.after}장**` + (qty === null ? ' (전량 리셋)' : ` (${qty}장 충전)`) +
      `\n현재 구매 가능: **${remainText}**`
    );
  }

  if (type === 'userinfo') {
    const input = get('userId');
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');
    return interaction.editReply(`👤 **${user.username}** (<@${user.discord_id}>) | 잔액: **${user.balance.toLocaleString()}P** | 가입: <t:${user.created_at}:D>`);
  }

  if (type === 'slot_rtp') {
    // 슬롯 게임별 RTP 저장 (80~99%, 빈칸은 유지) — 다음 스핀부터 즉시 적용
    const slotEng = require('./src/slot-engine');
    const changed = [], invalid = [];
    for (const gid of slotEng.GAME_ORDER) {
      const raw = get(gid);
      if (raw === '') continue;
      const v = parseFloat(raw);
      if (!Number.isFinite(v) || v < 80 || v > 99) { invalid.push(`${slotEng.GAMES[gid].name}: "${raw}"`); continue; }
      queries.setSetting.run('slot_rtp_' + gid, String(v));
      changed.push(`${slotEng.GAMES[gid].emoji} ${slotEng.GAMES[gid].name} → **${v}%**`);
    }
    const cur = k => { const r = queries.getSetting.get('slot_rtp_' + k); return (r && r.value) || '92'; };
    const summary = slotEng.GAME_ORDER.map(gid => `${slotEng.GAMES[gid].emoji} ${cur(gid)}%`).join(' · ');
    let msg = changed.length ? `✅ 슬롯 RTP 변경됨 (다음 스핀부터 적용):\n${changed.join('\n')}` : 'ℹ️ 변경된 항목이 없습니다.';
    if (invalid.length) msg += `\n❌ 무시됨 (80~99 범위 밖): ${invalid.join(', ')}`;
    msg += `\n\n현재 설정: ${summary}\n프리스핀 구매는 구매 시점 RTP로 고정 · 배당표에 자동 반영`;
    return interaction.editReply(msg);
  }

  if (type === 'addgame') {
    const gameId = get('gameId'), name = get('name'), tableKey = get('tableKey');
    db.prepare('INSERT OR REPLACE INTO prag_games (game_id, name, table_key) VALUES (?, ?, ?)').run(gameId, name, tableKey);
    poller.addTable(gameId);
    return interaction.editReply(`✅ 게임 추가: **${name}** (\`${gameId}\`)`);
  }

  if (type === 'removegame') {
    const gameId = get('gameId');
    db.prepare('UPDATE prag_games SET is_enabled = 0 WHERE game_id = ?').run(gameId);
    poller.removeTable(gameId);
    return interaction.editReply(`✅ 게임 비활성화: \`${gameId}\``);
  }

  if (type === 'commission') {
    const gameId = get('gameId'), rate = parseFloat(get('rate')) / 100;
    db.prepare('UPDATE prag_games SET commission = ? WHERE game_id = ?').run(rate, gameId);
    return interaction.editReply(`✅ **${gameId}** 수수료: **${(rate * 100).toFixed(1)}%**`);
  }

  if (type === 'panel') {
    const gameId = get('gameId'), channelId = get('channelId');
    const game = queries.getPragGame.get(gameId);
    if (!game) return interaction.editReply('❌ 게임 없음');
    const msg = await panel.create(channelId, gameId, game.name);
    if (!msg) return interaction.editReply('❌ 패널 생성 실패');
    return interaction.editReply(`✅ 패널 생성: <#${channelId}>`);
  }

  if (type === 'addch') {
    const channelId = get('channelId').replace(/[<#>]/g, '').trim();
    if (!channelId) return interaction.editReply('❌ 채널 ID를 입력하세요.');
    let chType = (get('type') || 'both').toLowerCase();
    if (['제외', 'blacklist', 'block', '차단', '잠수'].includes(chType)) chType = 'blacklist';
    if (!['chat', 'voice', 'both', 'blacklist'].includes(chType)) chType = 'both';
    queries.addChannel.run(channelId, channelId, chType);
    const label = chType === 'blacklist' ? '🚫 적립 제외(블랙리스트) 등록' : `포인트 적립 허용 (${chType})`;
    return interaction.editReply(`✅ <#${channelId}> ${label}`);
  }

  if (type === 'removech') {
    const channelId = get('channelId');
    queries.removeChannel.run(channelId);
    return interaction.editReply(`✅ <#${channelId}> 적립 채널 제거`);
  }

  if (type === 'setreward') {
    const rewardType = get('type'), points = parseInt(get('points')) || 0;
    const key = rewardType === 'chat' ? 'chat_reward' : 'voice_reward';
    queries.setSetting.run(key, String(points));
    queries.setSetting.run(`${key}_enabled`, points > 0 ? '1' : '0');
    return interaction.editReply(`✅ ${rewardType === 'chat' ? '💬 채팅' : '🔊 보이스'} 보상: **${points.toLocaleString()}P**/분 ${points > 0 ? '활성화' : '비활성화'}`);
  }

  if (type === 'bankloan_cfg') {
    const enabled  = get('enabled');
    const amount   = parseInt(get('amount').replace(/,/g, ''));
    const rate     = parseFloat(get('rate'));
    const autorep  = parseFloat(get('autorepay'));
    const duedays  = parseInt(get('duedays'));
    if (enabled === '0' || enabled === '1') queries.setSetting.run('bank_loan_enabled', enabled);
    if (Number.isFinite(amount)  && amount  > 0)                  queries.setSetting.run('bank_loan_amount', String(amount));
    if (Number.isFinite(rate)    && rate    >= 0)                 queries.setSetting.run('bank_loan_rate', String(rate));
    if (Number.isFinite(autorep) && autorep >= 0 && autorep <= 100) queries.setSetting.run('bank_loan_autorepay', String(autorep));
    if (Number.isFinite(duedays) && duedays > 0)                  queries.setSetting.run('bank_loan_due_days', String(duedays));
    const cfg = bankLoan.getConfig();
    bankPanel.refresh(); // 패널 안내문 갱신
    return interaction.editReply(
      `✅ 🏦 셀프대출 설정 저장!\n` +
      `${cfg.enabled ? '🟢 활성화' : '🔴 비활성화'} | 기본 대출금 **${cfg.baseAmount.toLocaleString()}P** (3등급 기준)\n` +
      `일 이자율 **${(cfg.baseRate * 100).toFixed(2)}%** | 자동상환 **${Math.round(cfg.autoRepayRatio * 100)}%** | 권장기한 **${cfg.dueDays}일**`
    );
  }

  if (type === 'credit_adjust') {
    const input  = get('userId');
    const adjRaw = get('adjust').replace(/,/g, '').trim();
    const reason = get('reason') || '관리자 조정';
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다. (ID 또는 닉네임 확인)');

    // 변동기록 전체 삭제 (점수는 유지)
    if (adjRaw === '삭제' || adjRaw.toLowerCase() === 'clear') {
      const deleted = creditSys.clearLog(user.discord_id);
      const score = creditSys.getScore(user.discord_id);
      return interaction.editReply(
        `🧹 **${user.username}** 신용 변동기록 **${deleted}건** 삭제 완료 (점수는 **${score}점** 유지)\n` +
        `점수도 초기화하려면 조정값에 \`=500\` 입력`
      );
    }

    let res;
    if (adjRaw.startsWith('=')) {
      const v = parseInt(adjRaw.slice(1));
      if (!Number.isFinite(v)) return interaction.editReply('❌ 조정값 형식: `+50` / `-30` / `=700`');
      res = creditSys.setScore(user.discord_id, v, `관리자 조정: ${reason}`);
    } else {
      const v = parseInt(adjRaw);
      if (!Number.isFinite(v) || v === 0) return interaction.editReply('❌ 조정값 형식: `+50` / `-30` / `=700`');
      res = creditSys.addScore(user.discord_id, v, `관리자 조정: ${reason}`);
    }
    if (!res) return interaction.editReply('❌ 신용점수 조정 실패 (계정 없음)');
    return interaction.editReply(
      `✅ **${user.username}** 신용점수 조정 완료\n` +
      `📊 **${res.before}점 → ${res.after}점** (${res.delta >= 0 ? '+' : ''}${res.delta}) — ${creditSys.tierLabel(res.after)}\n` +
      `사유: ${reason}`
    );
  }

  if (type === 'boost_cfg') {
    const cost = parseInt(get('cost')), mult = parseFloat(get('mult')), hours = parseInt(get('hours'));
    if (Number.isFinite(cost)  && cost  > 0) queries.setSetting.run('boost_cost', String(cost));
    if (Number.isFinite(mult)  && mult  >= 1) queries.setSetting.run('boost_multiplier', String(mult));
    if (Number.isFinite(hours) && hours > 0) queries.setSetting.run('boost_hours', String(hours));
    const gv = (k, d) => { const r = queries.getSetting.get(k); return r && r.value ? r.value : d; };
    return interaction.editReply(`⚡ 부스트 설정 저장!\n비용 **${parseInt(gv('boost_cost', '10000')).toLocaleString()}P** · 배율 **${gv('boost_multiplier', '3')}배** · 지속 **${gv('boost_hours', '24')}시간**`);
  }

  if (type === 'loanapprove') {
    const loanId = parseInt(get('loanId'));
    const { ok, msg } = approveLoan(loanId);
    if (!ok) return interaction.editReply(`❌ ${msg}`);
    const loan = queries.getLoan.get(loanId);
    return interaction.editReply(`✅ 대출 #${loanId} 승인 — <@${loan.borrower_id}>에게 **${loan.principal.toLocaleString()}P** 지급`);
  }

  if (type === 'loanreject') {
    const loanId = parseInt(get('loanId'));
    const loan = queries.getLoan.get(loanId);
    if (!loan || loan.status !== 'pending') return interaction.editReply('❌ 거절 불가');
    queries.updateLoanStatus.run('cancelled', loanId);
    return interaction.editReply(`✅ 대출 #${loanId} 거절됨`);
  }

  if (type === 'forcecollect') {
    const userId = get('userId');
    const { ok, msg, collected } = forceCollect(userId, interaction.user.id);
    if (!ok) return interaction.editReply(`❌ ${msg}`);
    return interaction.editReply(`✅ <@${userId}> 강제 징수: **${collected.toLocaleString()}P**`);
  }

  if (type === 'reset') {
    const keep    = parseInt(get('keep')) || 0;
    const confirm = get('confirm');
    const full    = /^\s*(y|yes|ㅇ|전체)/i.test(get('full') || '');
    if (confirm !== '경제초기화확인') return interaction.editReply('❌ 확인 문자열 틀림. "경제초기화확인" 입력 필수');
    const r = await require('./src/economy-reset').resetEconomy(db, queries, { keep, full, client, by: interaction.user.id });
    bankPanel.refresh();
    let msg = `♻️ 경제 초기화 완료 — **${r.count}명** → **${keep.toLocaleString()}P** (운영기금 유지)\n` +
              `💳 대출 **${r.loanCount}건** 전체 취소 · 📊 신용점수 전원 **500점** 초기화 · 변동기록 삭제`;
    if (r.full) msg += `\n🧹 **전체초기화**: 인벤 ${r.wiped.inventory} · 칭호 ${r.wiped.titles} · 도전과제 ${r.wiped.challenge} · 전적 ${r.wiped.stats} · 출석 ${r.wiped.attend} · 역할기록 ${r.wiped.roles}건 삭제 (디스코드 역할 ${r.rolesRemoved}개 회수)`;
    return interaction.editReply(msg);
  }

  // ── 관리자 대출 ──
  if (type === 'adminloan') {
    const input = get('userId'), amount = parseInt(get('amount'));
    const rate = !isNaN(parseFloat(get('rate'))) ? parseFloat(get('rate')) / 100 : 0.05;
    const daysN = parseInt(get('days'));
    const days = !isNaN(daysN) && daysN > 0 ? daysN : null;
    const dueDate = days ? Math.floor(Date.now() / 1000) + days * 86400 : null;
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
    if (!Number.isFinite(amount) || amount < 100) return interaction.editReply('❌ 금액은 100P 이상이어야 합니다.');
    const info = queries.createLoan.run(user.discord_id, null, amount, amount, rate, 1, dueDate, 'pending', '관리자패널 대출', 0);
    const loanId = info.lastInsertRowid;
    const loanEmbed = new EmbedBuilder()
      .setColor(0xf59e0b).setTitle('💳 관리자 대출 제의')
      .setDescription(`관리자가 <@${user.discord_id}>님에게 대출을 제의했습니다.`)
      .addFields(
        { name: '대출 ID', value: `#${loanId}`, inline: true },
        { name: '금액', value: `${amount.toLocaleString()}P`, inline: true },
        { name: '이자율', value: `${(rate*100).toFixed(1)}%${days ? '(총)' : '/일'}`, inline: true },
        { name: '기간', value: days ? `${days}일` : '무기한', inline: true },
      ).setTimestamp();
    const loanRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`loan_accept|${loanId}`).setLabel('✅ 수락').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`loan_decline|${loanId}`).setLabel('❌ 거절').setStyle(ButtonStyle.Danger),
    );
    await interaction.channel.send({ embeds: [loanEmbed], components: [loanRow] }).catch(() => {});
    return interaction.editReply(`✅ **${user.username}** 님에게 대출 제의 완료 (ID: **#${loanId}**)`);
  }

  // ── 아이템 지급 ──
  if (type === 'itemgive') {
    const input = get('userId'), itemId = parseInt(get('itemId')), qty = Math.max(1, parseInt(get('qty')) || 1);
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
    const item = queries.getShopItem.get(itemId);
    if (!item) return interaction.editReply(`❌ 아이템 ID ${itemId} 를 찾을 수 없습니다. 📦 상점 목록을 확인하세요.`);
    const existing = queries.getInventoryItem.get(user.discord_id, itemId);
    if (existing) {
      db.prepare('UPDATE user_inventory SET quantity = quantity + ? WHERE discord_id = ? AND item_id = ?').run(qty, user.discord_id, itemId);
    } else {
      db.prepare('INSERT INTO user_inventory (discord_id, item_id, quantity) VALUES (?, ?, ?)').run(user.discord_id, itemId, qty);
    }
    return interaction.editReply(`✅ **${user.username}** 에게 **${item.name}** × ${qty}개 지급`);
  }

  // ── 인벤토리 삭제 ──
  if (type === 'itemdelete') {
    const input = get('userId'), itemIdRaw = get('itemId').trim().toLowerCase();
    const user = resolveUser(input);
    if (!user) return interaction.editReply('❌ 유저를 찾을 수 없습니다.');
    if (itemIdRaw === 'all') {
      const r = db.prepare('DELETE FROM user_inventory WHERE discord_id = ?').run(user.discord_id);
      return interaction.editReply(`✅ **${user.username}** 인벤토리 전체 삭제 (${r.changes}개 슬롯)`);
    }
    const itemId = parseInt(itemIdRaw);
    if (isNaN(itemId)) return interaction.editReply('❌ 아이템 ID는 숫자 또는 all 입니다.');
    const item = queries.getShopItem.get(itemId);
    const r = db.prepare('DELETE FROM user_inventory WHERE discord_id = ? AND item_id = ?').run(user.discord_id, itemId);
    if (r.changes === 0) return interaction.editReply('❌ 해당 아이템을 보유하지 않습니다.');
    return interaction.editReply(`✅ **${user.username}** 의 **${item?.name || '아이템 #' + itemId}** 삭제 완료`);
  }

  // ── 공지 발송 ──
  if (type === 'announce') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) return interaction.editReply('🔒 봇 소유자 전용입니다.');
    const annEmbed = new EmbedBuilder()
      .setColor(0xf59e0b).setTitle(`📢 ${get('title')}`)
      .setDescription(get('content'))
      .setFooter({ text: `공지 by ${interaction.user.username}` }).setTimestamp();
    await interaction.channel.send({ embeds: [annEmbed] }).catch(() => {});
    return interaction.editReply('✅ 공지 발송 완료');
  }

  // ── 🎉 에어드랍 추첨 실행 ──
  if (type === 'air_draw') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) return interaction.editReply('🔒 봇 소유자 전용입니다.');
    const n     = parseInt(get('count'));
    const total = parseInt(get('total'));
    if (!Number.isFinite(n) || n < 1)     return interaction.editReply('❌ 인원수는 1 이상이어야 합니다.');
    if (!Number.isFinite(total) || total < 1) return interaction.editReply('❌ 포인트는 1 이상이어야 합니다.');

    const res = airdrop.draw(interaction.client, n, total);
    if (!res.ok) {
      if (res.error === 'empty')     return interaction.editReply('❌ 수집된 대상이 없습니다. 먼저 🪂 추첨 수집시작을 누르세요.');
      if (res.error === 'too_small') return interaction.editReply(`❌ 포인트가 너무 적어요. ${res.actualN}명에게 최소 1P씩 주려면 ${res.actualN}P 이상 필요합니다.`);
      return interaction.editReply('❌ 추첨 중 오류가 발생했습니다.');
    }
    const sorted = res.winners.slice().sort((a, b) => b.amount - a.amount);
    const lines  = sorted.map((w, i) => `${i + 1}. <@${w.id}> — **+${w.amount.toLocaleString()} P**`);
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🎉 에어드랍 추첨 결과!')
      .setDescription(`총 **${res.total.toLocaleString()} P** 를 **${res.actualN}명**에게 랜덤 분배했어요! 🪂\n\n${lines.join('\n')}`)
      .setTimestamp();
    if (res.actualN < res.requested) embed.setFooter({ text: `요청 ${res.requested}명 > 풀 ${res.actualN}명 → 풀 인원만큼만 추첨됨` });
    const airRepayField = bankLoan.autoRepaySummaryField(res.loanRepays);
    if (airRepayField) embed.addFields(airRepayField);
    await interaction.channel.send({ embeds: [embed], allowedMentions: { users: sorted.map(w => w.id) } }).catch(() => {});
    return interaction.editReply(`✅ 추첨 완료 — ${res.actualN}명에게 ${res.total.toLocaleString()}P 분배. 결과를 채널에 공개했어요.`);
  }

  // ── ♻️ 포인트 재분배 (미리보기 → redist_confirm 버튼) ──
  if (type === 'redist') {
    if ((interaction.user.id !== OWNER_ID && interaction.user.id !== '1513191828629884981')) return interaction.editReply('🔒 봇 소유자 전용입니다.');
    const n = parseInt(get('count'));
    if (!Number.isFinite(n) || n < 1) return interaction.editReply('❌ 인원수는 1 이상이어야 합니다.');

    // 현재 길드 멤버 목록 → 서버 탈퇴자 감지용 (실패 시 무활동 기준만)
    let memberIdSet = null;
    try { memberIdSet = await redistribute.fetchMemberIdSet(interaction.guild); }
    catch (e) { console.error('[Redist] panel 멤버조회 실패:', e.message); }

    const p = redistribute.preview(memberIdSet);
    if (p.seizeCount === 0 || p.seizeTotal === 0) {
      return interaction.editReply(`📭 몰수 대상이 없습니다.\n(최근 ${p.seizeDays}일 무활동 & 잔액 보유자 + 탈퇴자 없음)`);
    }
    if (p.candCount === 0) {
      return interaction.editReply(`📭 분배 대상이 없습니다. (최근 ${p.activeDays}일 채팅 활동자 없음)`);
    }
    const actualN = Math.min(n, p.candCount);
    const avg     = Math.floor(p.seizeTotal / actualN);
    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('⚠️ 포인트 재분배 미리보기')
      .setDescription('아래 내용으로 실행할까요? **되돌릴 수 없습니다.**')
      .addFields(
        { name: `🔻 몰수 대상`, value: `**${p.seizeCount}명** / **${p.seizeTotal.toLocaleString()} P**\n_(무활동 ${p.inactiveCount}명 · 서버탈퇴 ${p.leftCount}명)_`, inline: false },
        { name: `🎯 분배 대상 (최근 ${p.activeDays}일 활동)`, value: `${p.candCount}명 중 **${actualN}명** 추첨`, inline: true },
        { name: '👤 1인당 평균', value: `약 ${avg.toLocaleString()} P`, inline: true },
      )
      .setTimestamp();
    if (actualN < n) embed.setFooter({ text: `요청 ${n}명 > 활동자 ${p.candCount}명 → ${actualN}명만 추첨` });
    redistribute.rememberMembers(interaction.user.id, memberIdSet); // 실행 시 동일 스냅샷 사용
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`redist_confirm|${actualN}`).setLabel('✅ 실행').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('redist_cancel').setLabel('❌ 취소').setStyle(ButtonStyle.Secondary),
    );
    return interaction.editReply({ embeds: [embed], components: [row] });
  }

  // ── 📅 출석 설정 ──
  if (type === 'attend_cfg') {
    const en = get('enabled'), rw = get('reward');
    if (en !== '') queries.setSetting.run('attendance_enabled', en === '0' ? '0' : '1');
    const rewardN = parseInt(rw);
    if (rw !== '' && Number.isFinite(rewardN) && rewardN >= 0) queries.setSetting.run('attendance_reward', String(rewardN));
    const cur = queries.getSetting.get('attendance_reward');
    const enCur = queries.getSetting.get('attendance_enabled');
    return interaction.editReply(`✅ 출석 설정 — ${(!enCur || enCur.value !== '0') ? '🟢 ON' : '🔴 OFF'} | 보상 **${parseInt(cur ? cur.value : '1000').toLocaleString()}P**`);
  }

  // ── 🚀 범프 설정 ──
  if (type === 'bump_cfg') {
    const en = get('enabled'), rw = get('reward');
    if (en !== '') queries.setSetting.run('bump_enabled', en === '0' ? '0' : '1');
    const rewardN = parseInt(rw);
    if (rw !== '' && Number.isFinite(rewardN) && rewardN >= 0) queries.setSetting.run('bump_reward', String(rewardN));
    const everyN = parseInt(get('streak_every'));
    if (get('streak_every') !== '' && Number.isFinite(everyN) && everyN >= 0) queries.setSetting.run('bump_streak_every', String(everyN));
    const bonusN = parseInt(get('streak_bonus'));
    if (get('streak_bonus') !== '' && Number.isFinite(bonusN) && bonusN >= 0) queries.setSetting.run('bump_streak_bonus', String(bonusN));
    const g = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const enOn = (g('bump_enabled', '1') !== '0') ? '🟢 ON' : '🔴 OFF';
    const evCur = parseInt(g('bump_streak_every', '5'));
    const streakTxt = evCur > 0 ? `누적 **${evCur}회**마다 **+${parseInt(g('bump_streak_bonus', '10000')).toLocaleString()}P**` : '🔴 OFF';
    return interaction.editReply(`✅ 범프 설정 — ${enOn} | 보상 **${parseInt(g('bump_reward', '5000')).toLocaleString()}P** | 연속보너스 ${streakTxt}`);
  }

  // ── 🏆 출석 등수보상 설정 ──
  if (type === 'attend_rank_cfg') {
    const en = get('enabled');
    if (en !== '') queries.setSetting.run('attendance_rank_enabled', en === '0' ? '0' : '1');
    for (const [field, key] of [['rank1', 'attend_rank1_reward'], ['rank2', 'attend_rank2_reward'], ['rank3', 'attend_rank3_reward']]) {
      const v = parseInt(get(field));
      if (get(field) !== '' && Number.isFinite(v) && v >= 0) queries.setSetting.run(key, String(v));
    }
    const g = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const enOn = (g('attendance_rank_enabled', '0') === '1') ? '🟢 ON' : '🔴 OFF';
    return interaction.editReply(
      `✅ 출석 등수보상 — ${enOn} | 1등 **${parseInt(g('attend_rank1_reward', '5000')).toLocaleString()}P** · ` +
      `2등 **${parseInt(g('attend_rank2_reward', '3000')).toLocaleString()}P** · 3등 **${parseInt(g('attend_rank3_reward', '2000')).toLocaleString()}P** | 그외 기본보상`
    );
  }

  // ── 🔥 연속출석 보너스 설정 ──
  if (type === 'attend_streak_cfg') {
    const daysN = parseInt(get('days'));
    if (get('days') !== '' && Number.isFinite(daysN) && daysN >= 0) queries.setSetting.run('attend_streak_days', String(daysN));
    const bonusN = parseInt(get('bonus'));
    if (get('bonus') !== '' && Number.isFinite(bonusN) && bonusN >= 0) queries.setSetting.run('attend_streak_bonus', String(bonusN));
    const fl = get('floor');
    if (fl === '0') queries.setSetting.run('attend_streak_floor_date', '');
    else if (/^\d{4}-\d{2}-\d{2}$/.test(fl)) queries.setSetting.run('attend_streak_floor_date', fl);
    else if (fl !== '') return interaction.editReply('❌ 기준일 형식 오류 — YYYY-MM-DD 또는 0(해제)으로 입력하세요.');
    const g = (k, d) => { const r = queries.getSetting.get(k); return r && r.value != null ? r.value : d; };
    const dCur = parseInt(g('attend_streak_days', '7'));
    const flCur = g('attend_streak_floor_date', '');
    const flTxt = flCur ? ` | 기준일 **${flCur}** (이전 기록 연속 제외)` : '';
    return interaction.editReply(
      dCur > 0
        ? `✅ 연속출석 보너스 — 🟢 ON | **${dCur}일** 연속마다 **+${parseInt(g('attend_streak_bonus', '5000')).toLocaleString()}P**${flTxt}`
        : `✅ 연속출석 보너스 — 🔴 OFF (기준일수 0)${flTxt}`
    );
  }

  // ── 💸 페이백 설정 (자동 일괄 지급) ──
  if (type === 'payback_cfg') {
    const en = get('enabled');
    if (en !== '') queries.setSetting.run('payback_enabled', en === '0' ? '0' : '1');
    const hourN = parseInt(get('hour'));
    if (get('hour') !== '' && Number.isFinite(hourN) && hourN >= 0 && hourN <= 23) queries.setSetting.run('payback_hour', String(hourN));
    const capN = parseInt(get('cap'));
    if (get('cap') !== '' && Number.isFinite(capN) && capN >= 0) queries.setSetting.run('payback_max_cap', String(capN));
    const g = k => { const r = queries.getSetting.get(k); return r ? r.value : null; };
    const enOn = (g('payback_enabled') !== '0') ? '🟢 ON' : '🔴 OFF';
    return interaction.editReply(
      `✅ 페이백 설정 — ${enOn} | 매일 KST **${String(parseInt(g('payback_hour') || '10')).padStart(2, '0')}:${String(parseInt(g('payback_minute') || '0')).padStart(2, '0')}** 자동지급 | ` +
      `손실 10% | 최대 **${parseInt(g('payback_max_cap') || '5000000').toLocaleString()}P**`
    );
  }

  // ── 💎 롤링 콤프 설정 (자동 일괄 지급) ──
  if (type === 'comp_cfg') {
    const en = get('enabled');
    if (en !== '') queries.setSetting.run('comp_enabled', en === '0' ? '0' : '1');
    const rateN = parseFloat(get('rate'));
    if (get('rate') !== '' && Number.isFinite(rateN) && rateN >= 0) queries.setSetting.run('comp_rate', String(rateN));
    const hourN = parseInt(get('hour'));
    if (get('hour') !== '' && Number.isFinite(hourN) && hourN >= 0 && hourN <= 23) queries.setSetting.run('comp_hour', String(hourN));
    const minN = parseInt(get('minute'));
    if (get('minute') !== '' && Number.isFinite(minN) && minN >= 0 && minN <= 59) queries.setSetting.run('comp_minute', String(minN));
    const g = k => { const r = queries.getSetting.get(k); return r ? r.value : null; };
    const enOn = (g('comp_enabled') !== '0') ? '🟢 ON' : '🔴 OFF';
    return interaction.editReply(
      `✅ 롤링 콤프 설정 — ${enOn} | 매일 KST **${String(parseInt(g('comp_hour') || '10')).padStart(2, '0')}:${String(parseInt(g('comp_minute') || '30')).padStart(2, '0')}** 자동지급 | ` +
      `베팅 턴오버의 **${+(parseFloat(g('comp_rate') || '3')).toFixed(2)}%**`
    );
  }

  // ── 🎰 채팅 잭팟 설정 ──
  if (type === 'jackpot_cfg') {
    const en = get('enabled');
    if (en !== '') queries.setSetting.run('chat_jackpot_enabled', en === '0' ? '0' : '1');
    const chance = parseFloat(get('chance'));
    if (get('chance') !== '' && Number.isFinite(chance) && chance >= 0) queries.setSetting.run('chat_jackpot_chance', String(chance / 100));
    const min = parseInt(get('min'));
    if (get('min') !== '' && Number.isFinite(min) && min >= 0) queries.setSetting.run('chat_jackpot_min', String(min));
    const max = parseInt(get('max'));
    if (get('max') !== '' && Number.isFinite(max) && max >= 0) queries.setSetting.run('chat_jackpot_max', String(max));
    const cd = parseInt(get('cooldown'));
    if (get('cooldown') !== '' && Number.isFinite(cd) && cd >= 0) queries.setSetting.run('chat_jackpot_cooldown_ms', String(cd * 1000));
    const g = k => { const r = queries.getSetting.get(k); return r ? r.value : null; };
    const enOn = (!g('chat_jackpot_enabled') || g('chat_jackpot_enabled') !== '0') ? '🟢 ON' : '🔴 OFF';
    return interaction.editReply(
      `✅ 잭팟 설정 — ${enOn} | 확률 **${(parseFloat(g('chat_jackpot_chance') || '0.02') * 100).toFixed(2)}%** | ` +
      `${parseInt(g('chat_jackpot_min') || '1').toLocaleString()}~${parseInt(g('chat_jackpot_max') || '1000').toLocaleString()}P | ` +
      `쿨다운 ${Math.round(parseInt(g('chat_jackpot_cooldown_ms') || '60000') / 1000)}초`
    );
  }

  // ── 🎁 잭팟 아이템 드랍 설정 ──
  if (type === 'jackpot_drop') {
    const t = parseFloat(get('timeout'));
    if (get('timeout') !== '' && Number.isFinite(t) && t >= 0) queries.setSetting.run('jackpot_timeout_chance', String(t));
    const d = parseFloat(get('defense'));
    if (get('defense') !== '' && Number.isFinite(d) && d >= 0) queries.setSetting.run('jackpot_defense_chance', String(d));
    const g = k => { const r = queries.getSetting.get(k); return r ? r.value : '0'; };
    return interaction.editReply(
      `✅ 잭팟 아이템 드랍 설정 — 잭팟 당첨 시 추가 확률\n` +
      `⏱️ 탐아권 1분 **${parseFloat(g('jackpot_timeout_chance') || '0')}%** · 🛡️ 방어권 1분 **${parseFloat(g('jackpot_defense_chance') || '0')}%**\n` +
      `(각각 독립 판정 · 0%면 꺼짐)`
    );
  }

  // ── 🎰 통합복권 관리 GUI ──
  if (type.startsWith('lotto_')) {
    const lp = require('./src/lottery-panel');
    if (type === 'lotto_new') {
      const name  = get('name');
      const price = parseInt(get('price'));
      const daily = get('daily') === '' ? 0 : parseInt(get('daily'));
      if (!name) return interaction.editReply('❌ 이름을 입력하세요.');
      if (!Number.isFinite(price) || price < 1) return interaction.editReply('❌ 가격은 1 이상이어야 해요.');
      const r = queries.addUnifiedLotteryItem.run(name, '', price, '[]', Number.isFinite(daily) ? daily : 0);
      return interaction.editReply(`✅ 통합복권 생성: **#${r.lastInsertRowid} ${name}** (${price.toLocaleString()}P)\n이제 하단 상품 버튼(⏱️🛡️🎭💰)으로 채워주세요! · 🔃 새로고침`);
    }
    if (type === 'lotto_edit') {
      const id = parseInt(get('itemId'));
      const it = queries.getShopItemAny.get(id);
      if (!it || it.item_type !== 'unified') return interaction.editReply(`❌ #${id}은(는) 통합복권이 아니에요.`);
      const name  = get('name') || it.name;
      const price = get('price') === '' ? it.price : parseInt(get('price'));
      const daily = get('daily') === '' ? it.lotto_daily_limit : parseInt(get('daily'));
      if (!Number.isFinite(price) || price < 1) return interaction.editReply('❌ 가격 오류.');
      db.prepare('UPDATE shop_items SET name = ?, price = ?, lotto_daily_limit = ? WHERE id = ?').run(name, price, Number.isFinite(daily) ? daily : 0, id);
      return interaction.editReply(`✅ **#${id} ${name}** 수정 완료 (${price.toLocaleString()}P · 하루한정 ${(Number.isFinite(daily) ? daily : 0) === 0 ? '무제한' : daily + '장'}) · 🔃 새로고침`);
    }
    if (type === 'lotto_toggle') {
      const id = parseInt(get('itemId'));
      const it = queries.getShopItemAny.get(id);
      if (!it || it.item_type !== 'unified') return interaction.editReply(`❌ #${id}은(는) 통합복권이 아니에요.`);
      const nv = it.is_enabled ? 0 : 1;
      db.prepare('UPDATE shop_items SET is_enabled = ? WHERE id = ?').run(nv, id);
      return interaction.editReply(`✅ **#${id} ${it.name}** → ${nv ? '활성 ✅ (상점 노출)' : '비활성 ❌ (상점 숨김)'} · 🔃 새로고침`);
    }
    if (type === 'lotto_delete') {
      const id = parseInt(get('itemId'));
      if (get('confirm') !== '삭제') return interaction.editReply('❌ 확인란에 "삭제"를 정확히 입력해야 삭제돼요.');
      const it = queries.getShopItemAny.get(id);
      if (!it || it.item_type !== 'unified') return interaction.editReply(`❌ #${id}은(는) 통합복권이 아니에요.`);
      db.transaction(() => { db.prepare('DELETE FROM user_inventory WHERE item_id = ?').run(id); queries.deleteShopItem.run(id); })();
      return interaction.editReply(`✅ **#${id} ${it.name}** 통합복권 삭제 완료. · 🔃 새로고침`);
    }
    if (type === 'lotto_delprize') {
      const id = parseInt(get('itemId'));
      const idx = parseInt(get('idx'));
      const res = lp.removeBand(id, idx);
      if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
      return interaction.editReply(`✅ **#${id} ${res.item.name}**에서 상품 \`${idx}\`번 삭제 완료. · 🔃 새로고침`);
    }
    if (type === 'lotto_add_timeout' || type === 'lotto_add_defense') {
      const id = parseInt(get('itemId'));
      const pct = parseFloat(get('pct'));
      const prize = parseInt(get('prize'));
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return interaction.editReply('❌ 확률은 0~100 사이여야 해요.');
      if (!Number.isFinite(prize)) return interaction.editReply('❌ 지급 아이템 번호를 입력하세요.');
      const res = lp.addBand(id, { t: type === 'lotto_add_timeout' ? 'timeout' : 'defense', item: prize, pct });
      if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
      return interaction.editReply(`✅ ${type === 'lotto_add_timeout' ? '⏱️ 탐아권' : '🛡️ 방어권'} 상품 추가! **${pct}%** → #${prize} · 🔃 새로고침`);
    }
    if (type === 'lotto_add_role') {
      const id = parseInt(get('itemId'));
      const pct = parseFloat(get('pct'));
      const roleId = get('roleId').replace(/[^0-9]/g, '');
      const days = get('days') === '' ? 7 : parseInt(get('days'));
      const max  = get('max') === '' ? 0 : parseInt(get('max'));
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return interaction.editReply('❌ 확률은 0~100 사이여야 해요.');
      if (!roleId) return interaction.editReply('❌ 역할 ID를 입력하세요.');
      const role = interaction.guild && interaction.guild.roles.cache.get(roleId);
      if (!role) return interaction.editReply(`❌ 역할 ID \`${roleId}\`를 이 서버에서 못 찾았어요.`);
      const res = lp.addBand(id, { t: 'role', role: roleId, pct, days: Number.isFinite(days) ? days : 7, max: Number.isFinite(max) ? max : 0 });
      if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
      return interaction.editReply(`✅ 🎭 역할 상품 추가! **${role.name}** ${pct}% (${Number.isFinite(days) ? days : 7}일) · 🔃 새로고침`);
    }
    if (type === 'lotto_add_refund') {
      const id = parseInt(get('itemId'));
      const pct = parseFloat(get('pct'));
      const back = parseFloat(get('back'));
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return interaction.editReply('❌ 확률은 0~100 사이여야 해요.');
      if (!Number.isFinite(back) || back <= 0) return interaction.editReply('❌ 환급 비율을 입력하세요.');
      const res = lp.addBand(id, { t: 'refund', pct, back });
      if (!res.ok) return interaction.editReply(`❌ ${res.error}`);
      return interaction.editReply(`✅ 💰 환급 상품 추가! **${pct}%** (구매액의 ${back}%) · 🔃 새로고침`);
    }
  }

  return interaction.editReply('❌ 알 수 없는 동작');
}

// ─── 에러 핸들러 ───
client.on('error', err => console.error('[Bot] Discord 클라이언트 에러:', err));
process.on('uncaughtException',  err => console.error('[Bot] Uncaught Exception:', err));
process.on('unhandledRejection', err => console.error('[Bot] Unhandled Rejection:', err));

// ─── 프로세스 종료 ───
process.on('SIGINT',  () => { poller.stop(); process.exit(0); });
process.on('SIGTERM', () => { poller.stop(); process.exit(0); });

// ─── 봇 시작 ───
client.login(process.env.BOT_TOKEN);
