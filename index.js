'use strict';

require('dotenv').config();
const {
  Client, GatewayIntentBits, Collection,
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
const progressive             = require('./src/progressive');
const licenseMiddleware       = require('./src/license-middleware');
const licenseNotifier         = require('./src/license-notifier');
const lottery                 = require('./src/lottery');
const redistribute            = require('./src/redistribute');
const giveaway                = require('./src/giveaway');
const help                    = require('./src/help');
const { approveLoan, repayLoan, forceCollect, loanStatusText, calcInterest } = require('./src/loans');
const {
  makeDeck, handValue, formatHand, isBust, dealerPlay, resolveGame,
} = require('./src/blackjack');
const { CHOICES: RPS_CHOICES, getWinner: rpsWinner } = require('./src/commands/가위바위보');
const { drawBlackjackCanvas } = require('./src/blackjack-canvas');
const { drawRpsCanvas } = require('./src/rps-canvas');
const { startBridge } = require('./src/bridge');

// ─── 봇 소유자 ID (서버 관리자 권한 없어도 항상 접근 가능) ───
const OWNER_ID = '1476855845454217399';

// ─── Discord 클라이언트 ───
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildPresences,
  ],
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
const notifier      = process.env.NOTIFY_CHANNEL_ID
  ? new Notifier(client, process.env.NOTIFY_CHANNEL_ID)
  : null;

if (!notifier) console.warn('[Bot] NOTIFY_CHANNEL_ID 미설정 — 채널 알림 비활성화');

// ─── Poller 이벤트 → Panel ───
poller.on('betting_open',   data => panel.onBettingOpen(data));
poller.on('betting_closed', data => panel.onBettingClosed(data));
poller.on('card_reveal',   data => panel.onCardReveal(data));
poller.on('game_result',    data => panel.onGameResult(data));
poller.on('bet_result',     data => panel.onBetResult(data));
poller.on('bet_placed',     data => panel.onBetPlaced(data));
poller.on('connected',      ()   => console.log('[RNG] 봇 연결됨'));
poller.on('disconnected',   ()   => console.log('[RNG] 연결 끊김'));


// ─── Poller 이벤트 → Notifier ───
if (notifier) {
  poller.on('betting_open', data => notifier.onBettingOpen(data));
  poller.on('game_result',  data => notifier.onGameResult(data));
  console.log(`[Bot] Notifier 활성화 — 채널: ${process.env.NOTIFY_CHANNEL_ID}`);
}

// ─── Discord 준비 ───
client.once('ready', async () => {
  console.log(`[Bot] ${client.user.tag} 온라인!`);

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
  rewardManager.startVoiceTimer();
  attendance.startScheduler(client);
  payback.startScheduler(client); // 매일 KST 지정 시각 자동 페이백
  comp.startScheduler(client);    // 매일 KST 지정 시각 롤링 콤프
  progressive.startScheduler(client); // 프로그레시브 잭팟 라운드 자동 정산
  giveaway.startScheduler(client); // 경품(버튼 추첨) 마감 자동 추첨
  licenseNotifier.startScheduler(client); // 라이센스 만료 D-7/3/1/만료 알림 (KST 10:00)
  adminPanel.resync().catch(() => {}); // 저장된 관리자 패널을 최신 버튼으로 자동 동기화
  startBridge(); // 마인팜 브릿지 HTTP API 기동 (마크 플러그인 ↔ 카지노 경제 연동)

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
  connectVoicePersistent('1513554970304319528', '1513554971222872109');
});

// ─── 서버 신규 입장 → 자동 가입 ───
client.on('guildMemberAdd', member => {
  enterGuild(member.guild?.id);
  if (member.user.bot) return;
  const existing = queries.getUser.get(member.user.id);
  if (!existing) {
    queries.createUser.run(member.user.id, member.user.username);
    console.log(`[Bot] 자동 가입: ${member.user.username}`);
  }
});

// ─── 채팅 보상 + 범프 보상 ───
client.on('messageCreate', msg => {
  enterGuild(msg.guild?.id);
  rewardManager.onMessage(msg);
  handleBumpMessage(client, msg);
  airdrop.addActivity(msg);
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

  // ── 자동완성 ──
  if (interaction.isAutocomplete()) {
    const cmd = client.commands.get(interaction.commandName);
    if (cmd?.autocomplete) {
      await cmd.autocomplete(interaction).catch(() => {});
    }
    return;
  }

  // ── 슬래시 커맨드 ──
  if (interaction.isChatInputCommand()) {
    const cmd = client.commands.get(interaction.commandName);
    if (!cmd) return;
    // ── 라이센스 게이트 (만료/미등록 시 차단. exempt·owner·화이트리스트는 예외) ──
    const gate = licenseMiddleware.check(interaction, cmd);
    if (!gate.allowed) {
      return interaction.reply({ embeds: [gate.embed], flags: 64 }).catch(() => {});
    }
    try {
      await cmd.execute(interaction, poller, panel, rewardManager, adminPanel);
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
      if (customId.startsWith('bet_')) {
        const [action, gameId] = customId.split('|');
        if (!gameId || gameId === 'idle') return;
        const betType = action.replace('bet_', '');
        const state   = poller.getGameState(gameId);
        if (!state || !state.bettingOpen) { await interaction.reply({ content: '❌ 배팅이 마감되었습니다.', flags: 64 }).catch(() => {}); return; }
        const user = queries.getUser.get(interaction.user.id);
        if (!user) { await interaction.reply({ content: '❌ 계정이 없습니다. `/register`로 먼저 가입하세요.', flags: 64 }).catch(() => {}); return; }
        const game   = queries.getPragGame.get(gameId);
        const minBet = game ? game.min_bet : 1000;
        const maxBet = game ? game.max_bet : 5000000;
        const modal = new ModalBuilder()
          .setCustomId(`modal|${betType}|${gameId}`)
          .setTitle(`${BET_TYPE_KO[betType] || betType} 배팅`)
          .addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('amount')
              .setLabel(`배팅 금액 (P) — 잔액: ${user.balance.toLocaleString()}P`)
              .setStyle(TextInputStyle.Short)
              .setPlaceholder(`${minBet.toLocaleString()} ~ ${maxBet.toLocaleString()}`)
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
          if (r1.payout > 0) db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(r1.payout, game.discord_id);
          if (r2.payout > 0) db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(r2.payout, game.discord_id);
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
          const resBuf = drawBlackjackCanvas({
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
          const sBuf = drawBlackjackCanvas({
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
                const b = drawBlackjackCanvas({
                  phase: 'playing', playerHand, dealerHand,
                  playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
                  bet, balance: cu ? cu.balance : 0,
                  splitHand: sh, splitScore: handValue(sh), activeHand: 1,
                });
                await interaction.editReply({ files: [new AttachmentBuilder(b, { name: 'blackjack.png' })], embeds: [], components: splitBtns() }).catch(() => {});
              } else {
                queries.updateBJGameSplit.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), 'playing', game.message_id, JSON.stringify(sh), 0, gameId);
                const cu = queries.getUser.get(game.discord_id);
                const b = drawBlackjackCanvas({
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
              const b = drawBlackjackCanvas({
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
            if (user) queries.logTransaction.run(user.id, 'blackjack_bust', -bet, user.balance, '블랙잭 버스트', null);
            queries.logGameStat.run(game.discord_id, 'blackjack', 'bust', bet, 0);
            {
              const bustBuf = drawBlackjackCanvas({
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
            const playBuf = drawBlackjackCanvas({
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
              const b = drawBlackjackCanvas({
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
          if (payout > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payout, game.discord_id);
          }
          const finalUser = queries.getUser.get(game.discord_id);
          if (finalUser) {
            const netChange = payout - (action === 'bj_double' ? bet : game.bet);
            queries.logTransaction.run(finalUser.id, 'blackjack_' + result, netChange, finalUser.balance, text, null);
          }
          queries.logGameStat.run(game.discord_id, 'blackjack', result, game.bet, payout);
          queries.updateBJGame.run(JSON.stringify(playerHand), JSON.stringify(dealerHand), JSON.stringify(deck), result, game.message_id, gameId);
          {
            const resBuf = drawBlackjackCanvas({
              phase: result === 'bust' ? 'bust' : 'result',
              playerHand, dealerHand,
              playerScore: handValue(playerHand), dealerScore: handValue(dealerHand),
              bet: action === 'bj_double' ? bet : game.bet,
              balance: finalUser ? finalUser.balance : 0,
              result, resultText: text,
            });
            await interaction.editReply({ files: [new AttachmentBuilder(resBuf, { name: 'blackjack.png' })], embeds: [], components: [] }).catch(() => {});
          }
          return;
        }
      }

      // ──────────────────────────────────────────────
      // 가위바위보 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('rps_')) {
        const [action, gameIdStr] = customId.split('|');
        const gameId = parseInt(gameIdStr);
        const rpsGame = queries.getRPSGame.get(gameId);
        if (!rpsGame) { await interaction.reply({ content: '❌ 게임을 찾을 수 없습니다.', flags: 64 }).catch(() => {}); return; }

        // 수락/거절
        if (action === 'rps_accept' || action === 'rps_reject') {
          if (interaction.user.id !== rpsGame.opponent_id) {
            await interaction.reply({ content: '❌ 도전 대상이 아닙니다.', flags: 64 }).catch(() => {}); return;
          }
          if (rpsGame.status !== 'pending') { await interaction.reply({ content: '❌ 이미 처리된 게임입니다.', flags: 64 }).catch(() => {}); return; }

          if (action === 'rps_reject') {
            queries.updateRPSGame.run(null, null, 'cancelled', null, rpsGame.message_id, gameId);
            db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(rpsGame.bet, rpsGame.challenger_id);
            {
              const cUserR = await interaction.client.users.fetch(rpsGame.challenger_id).catch(() => null);
              const rejectBuf = drawRpsCanvas({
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
            const playBuf = drawRpsCanvas({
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
              const resultBuf = drawRpsCanvas({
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
        const isOwner  = userId === OWNER_ID;
        const isAdmin  = interaction.member?.permissions.has('Administrator');
        const isLender = loan.lender_id && loan.lender_id === userId;

        if (!isOwner && !isAdmin && !isLender) {
          const who = loan.lender_id ? `<@${loan.lender_id}>님(대출자) 또는 ` : '';
          await interaction.reply({ content: `❌ ${who}관리자만 승인/거절할 수 있습니다.`, flags: 64 }).catch(() => {}); return;
        }

        try { await interaction.deferUpdate(); } catch { return; }

        if (action === 'loan_approve') {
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
          const { ok, msg } = approveLoan(loanId);
          if (!ok) {
            await interaction.followUp({ content: `❌ ${msg}`, flags: 64 }).catch(() => {}); return;
          }
          const embed = new EmbedBuilder()
            .setColor(0x22c55e)
            .setTitle('💳 대출 제의 수락됨')
            .setDescription(`<@${userId}>님이 수락했습니다. **${loan.principal.toLocaleString()}P** 지급 완료!`)
            .addFields(
              { name: '대출 ID', value: `#${loanId}`, inline: true },
              { name: '금액',    value: `${loan.principal.toLocaleString()}P`, inline: true },
              { name: '상태',    value: '✅ 수락됨', inline: true },
            ).setTimestamp();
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
        const symbols = JSON.parse(ticketRow.symbols);
        const { calcPrize } = scratchCmd;
        const prize = calcPrize(bet, symbols);

        if (prize > 0) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(prize, ticketOwnerId);
        }

        const user = queries.getUser.get(ticketOwnerId);
        if (prize > 0 && user) {
          queries.logTransaction.run(user.id, 'scratch_win', prize, user.balance, '로또 당첨', null);
        }
        const net  = prize - bet;
        const symRow = symbols.map(s => s.emoji).join('  ');

        const [a, b, c] = symbols;
        let resultText;
        if (a.emoji === b.emoji && b.emoji === c.emoji) {
          resultText = `🎉 **3개 일치! ×${a.tripleX}** → **+${prize.toLocaleString()}P**`;
        } else if (prize > 0) {
          resultText = `✨ **2개 일치!** → **+${prize.toLocaleString()}P**`;
        } else {
          resultText = '😢 꽝!';
        }

        const color = prize > bet ? 0x22c55e : prize > 0 ? 0xf59e0b : 0xef4444;

        const embed = new EmbedBuilder()
          .setColor(color)
          .setTitle('🎟️ 로또 결과')
          .setDescription(`${symRow}\n\n${resultText}`)
          .addFields(
            { name: '베팅', value: `${bet.toLocaleString()}P`,                             inline: true },
            { name: '상금', value: `${prize.toLocaleString()}P`,                            inline: true },
            { name: '손익', value: `${net >= 0 ? '+' : ''}${net.toLocaleString()}P`,        inline: true },
            { name: '잔액', value: `${user?.balance?.toLocaleString() ?? '?'}P`,            inline: true },
          )
          .setTimestamp();

        await interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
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
      // 관리자 패널 버튼
      // ──────────────────────────────────────────────
      if (customId.startsWith('ap_')) {
        const isOwner = interaction.user.id === OWNER_ID;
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


  // ── 모달 제출 ──
  if (interaction.isModalSubmit()) {
    const id = interaction.customId;

    // 바카라 배팅 모달
    if (id.startsWith('modal|')) {
      if (!interaction.customId.startsWith('modal|')) return;
      try { await interaction.deferReply({ flags: 64 }); } catch { return; }

      const [, betType, gameId] = id.split('|');
      const discordId = interaction.user.id;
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
      if (amount < game.min_bet) return interaction.editReply(`❌ 최소 배팅: ${game.min_bet.toLocaleString()}P`);
      if (amount > game.max_bet) return interaction.editReply(`❌ 최대 배팅: ${game.max_bet.toLocaleString()}P`);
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

      try {
        const newBalance = db.transaction(() => {
          const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(amount, discordId, amount);
          if (r.changes === 0) throw new Error('포인트가 부족합니다.');
          const u = queries.getUser.get(discordId);
          queries.logTransaction.run(user.id, 'prag_bet', -amount, u.balance, `바카라 배팅 (${betType})`, `prag_${roundId}`);
          queries.createBet.run(gameId, roundId, user.id, discordId, betType, amount);
          return u.balance;
        })();
        poller.emit('bet_placed', { gameId, roundId });
        await interaction.editReply(
          `✅ **${BET_TYPE_KO[betType] || betType}** ${amount.toLocaleString()}P 배팅 완료!\n` +
          `라운드: \`${roundId}\` | 잔액: **${newBalance.toLocaleString()}P**`
        );
      } catch (e) {
        await interaction.editReply(`❌ ${e.message}`);
      }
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
      if (interaction.user.id !== OWNER_ID) {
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
  const isOwner = interaction.user.id === OWNER_ID;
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
    return interaction.showModal(mk('rates', '📊 게임별 적립률 (%)', [
      { id: 'blackjack', label: '블랙잭 적립률 %',   placeholder: gv('prog_rate_blackjack', '1') },
      { id: 'rps',       label: '가위바위보 적립률 %', placeholder: gv('prog_rate_rps', '1') },
      { id: 'baccarat',  label: '바카라 적립률 %',    placeholder: gv('prog_rate_baccarat', '1') },
      { id: 'lotto',     label: '로또 적립률 %',      placeholder: gv('prog_rate_lotto', '1') },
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
    await interaction.reply({
      content: `▶️ **프로그레시브 라운드 #${no} 시작!**\n기간 **${gv('prog_period_days', '7')}일** · 시드 **${parseInt(gv('prog_seed', '100000')).toLocaleString()}P**\n기간 종료 시 자동 정산돼.`,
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
    await progressive.announce(interaction.client, s);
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
    for (const g of ['blackjack', 'rps', 'baccarat', 'lotto']) {
      const v = parseFloat(get(g));
      if (get(g) !== '' && Number.isFinite(v) && v >= 0) sv('prog_rate_' + g, v);
    }
    return interaction.editReply(
      `✅ 게임별 적립률 저장됨.\n블랙잭 **${gv('prog_rate_blackjack', '1')}%** · 가위바위보 **${gv('prog_rate_rps', '1')}%** · 바카라 **${gv('prog_rate_baccarat', '1')}%** · 로또 **${gv('prog_rate_lotto', '1')}%**`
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
    ap_reset:        () => makeModal('reset',        '♻️ 경제 초기화',    [{ id: 'keep', label: '유지 잔액 (기본 0)', placeholder: '0' }, { id: 'confirm', label: '"경제초기화확인" 입력' }]),
    // ── 신규 기능 ──
    ap_air_draw:     () => makeModal('air_draw',     '🎉 에어드랍 추첨 실행', [{ id: 'count', label: '당첨 인원수' }, { id: 'total', label: '분배할 총 포인트 (P)' }]),
    ap_redist:       () => makeModal('redist',       '♻️ 포인트 재분배',  [{ id: 'count', label: '분배받을 당첨 인원수' }]),
    ap_attend_cfg:   () => makeModal('attend_cfg',   '📅 출석 설정',      [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'reward', label: '출석 보상 (P)', placeholder: '1000', required: false }]),
    ap_bump_cfg:     () => makeModal('bump_cfg',     '🚀 범프 설정',      [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'reward', label: '범프 보상 (P)', placeholder: '5000', required: false }]),
    ap_payback_cfg:  () => makeModal('payback_cfg',  '💸 페이백 설정',    [{ id: 'enabled', label: '자동지급 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'hour', label: '지급 시각 (KST 0~23시)', placeholder: '10', required: false }, { id: 'cap', label: '페이백 최대 한도 (P)', placeholder: '5000000', required: false }]),
    ap_comp_cfg:     () => makeModal('comp_cfg',     '💎 롤링 콤프 설정',  [{ id: 'enabled', label: '자동지급 (1=켜기 / 0=끄기)', placeholder: '1', required: false }, { id: 'rate', label: '콤프율 % (예: 3)', placeholder: '3', required: false }, { id: 'hour', label: '지급 시각 시 (KST 0~23)', placeholder: '10', required: false }, { id: 'minute', label: '지급 시각 분 (0~59)', placeholder: '30', required: false }]),
    ap_jackpot_cfg:  () => makeModal('jackpot_cfg',  '🎰 채팅 잭팟 설정', [{ id: 'enabled', label: '활성화 (1=켜기 / 0=끄기)', placeholder: '1' }, { id: 'chance', label: '당첨 확률 % (예: 2)', placeholder: '2', required: false }, { id: 'min', label: '최소 당첨금 (P)', placeholder: '1', required: false }, { id: 'max', label: '최대 당첨금 (P)', placeholder: '1000', required: false }, { id: 'cooldown', label: '쿨다운 (초)', placeholder: '60', required: false }]),
    ap_lotto_refill: () => makeModal('lotto_refill', '🔄 복권 리필',      [{ id: 'itemId', label: '복권 번호 (🎟️ 복권 현황 참고)', placeholder: '예: 18' }, { id: 'qty', label: '리필 수량 (비우면 오늘 판매량 전량 리셋)', placeholder: '예: 50', required: false }]),
    ap_boost_cfg:    () => makeModal('boost_cfg',    '⚡ 부스트 설정',     [{ id: 'cost', label: '사용 비용 (P)', placeholder: '10000', required: false }, { id: 'mult', label: '적립 배율 (예: 3)', placeholder: '3', required: false }, { id: 'hours', label: '지속 시간 (시간)', placeholder: '24', required: false }]),
  };

  // ── 신규 이벤트 기능: 봇 소유자 전용 게이트 ──
  if (customId === 'ap_air_start' || customId === 'ap_air_draw' || customId === 'ap_redist') {
    if (interaction.user.id !== OWNER_ID) {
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
        { name: '🚀 범프', value: `${onoff(gv('bump_enabled', '1'))} | 보상 **${parseInt(gv('bump_reward', '5000')).toLocaleString()}P**`, inline: false },
        { name: '💸 페이백', value: `${onoff(gv('payback_enabled', '1'))} | 매일 KST **${String(parseInt(gv('payback_hour', '10'))).padStart(2, '0')}:${String(parseInt(gv('payback_minute', '0'))).padStart(2, '0')}** 자동지급 | 손실 10% (최대 ${parseInt(gv('payback_max_cap', '5000000')).toLocaleString()}P)`, inline: false },
        { name: '💎 롤링 콤프', value: `${onoff(gv('comp_enabled', '1'))} | 매일 KST **${String(parseInt(gv('comp_hour', '10'))).padStart(2, '0')}:${String(parseInt(gv('comp_minute', '30'))).padStart(2, '0')}** 자동지급 | 베팅 턴오버의 **${+(parseFloat(gv('comp_rate', '0.5'))).toFixed(2)}%**`, inline: false },
        { name: '🎰 채팅 잭팟', value: `${onoff(gv('chat_jackpot_enabled', '1'))} | 확률 **${(parseFloat(gv('chat_jackpot_chance', '0.02')) * 100).toFixed(2)}%** | ${parseInt(gv('chat_jackpot_min', '1')).toLocaleString()}~${parseInt(gv('chat_jackpot_max', '1000')).toLocaleString()}P | 쿨다운 ${Math.round(parseInt(gv('chat_jackpot_cooldown_ms', '60000')) / 1000)}초`, inline: false },
        { name: '♻️ 포인트 재분배', value: `몰수 기준 **${gv('redist_seize_days', '7')}일** 무활동 | 분배 대상 최근 **${gv('redist_active_days', '2')}일** 활동자`, inline: false },
        { name: '🪂 에어드랍 수집', value: air.active ? `🟢 수집중 (풀 ${air.size}명)` : '🔴 비활성', inline: false },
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
        const owed = l.remaining + calcInterest(l.principal, l.interest_rate, l.created_at, l.due_date);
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

  // 🎟️ ap_lotto_status: 복권 현황 (읽기 전용) — 일반 복권 + 역할 복권
  if (customId === 'ap_lotto_status') {
    const lottos     = queries.getLotteryItems.all();
    const roleLottos = queries.getRoleLotteryItems.all();
    if (!lottos.length && !roleLottos.length) {
      await interaction.reply({ content: '🎟️ 등록된 복권이 없습니다. `/상점수정 추가 복권` 또는 `추가 역할복권`으로 추가하세요.', flags: 64 }).catch(() => {});
      return;
    }
    const nameOf = (id) => { if (!id) return '미설정'; const r = queries.getShopItem.get(id); return r ? r.name : `#${id}(없음)`; };
    const dailyText = (it) => { const sold = lottery.getSoldToday(it.id); const lim = it.lotto_daily_limit || 0; return lim === 0 ? `오늘 ${sold}장 (무제한)` : `오늘 ${sold}/${lim}장`; };

    const lottoLines = lottos.map(it =>
      `${it.is_enabled ? '✅' : '❌'} **#${it.id} ${it.name}** — ${it.price.toLocaleString()}P\n` +
      `  └ ⏱️ ${it.lotto_timeout_chance}% → ${nameOf(it.lotto_timeout_item)} · 🛡️ ${it.lotto_defense_chance}% → ${nameOf(it.lotto_defense_item)}\n` +
      `  └ 📅 ${dailyText(it)}`);
    const roleLines = roleLottos.map(it =>
      `${it.is_enabled ? '✅' : '❌'} **#${it.id} ${it.name}** — ${it.price.toLocaleString()}P\n` +
      `  └ 🎭 <@&${it.role_id}> · 당첨 ${it.role_win_chance}% · ${it.role_days}일 · 최대 ${it.role_max_stack}회\n` +
      `  └ 📅 ${dailyText(it)}`);

    const desc = [
      lottoLines.length ? `**[🎟️ 일반 복권]**\n${lottoLines.join('\n\n')}` : '',
      roleLines.length  ? `**[🎭 역할 복권]**\n${roleLines.join('\n\n')}`  : '',
    ].filter(Boolean).join('\n\n');

    const embed = new EmbedBuilder()
      .setColor(0xa855f7)
      .setTitle('🎟️ 복권 현황')
      .setDescription(desc)
      .setFooter({ text: '추가/수정: /상점수정 추가 복권·역할복권 / 복권수정·역할복권수정 · 리필: 🔄' })
      .setTimestamp();
    await interaction.reply({ embeds: [embed], flags: 64, allowedMentions: { parse: [] } }).catch(() => {});
    return;
  }

  // 📢 ap_announce: 공지 발송 (소유자 전용)
  if (customId === 'ap_announce') {
    if (interaction.user.id !== OWNER_ID) {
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
    if (!item || (item.item_type !== 'lottery' && item.item_type !== 'role_lottery')) return interaction.editReply(`❌ **#${itemId}**는 복권이 아닙니다. 🎟️ 복권 현황에서 번호를 확인하세요.`);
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
    if (confirm !== '경제초기화확인') return interaction.editReply('❌ 확인 문자열 틀림. "경제초기화확인" 입력 필수');
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get();
    const count = countRow ? countRow.cnt : 0;
    db.transaction(() => {
      db.prepare('UPDATE users SET balance = ?').run(keep);
      queries.createReset.run('manual', keep, null, interaction.user.id);
    })();
    return interaction.editReply(`♻️ 경제 초기화 완료 — **${count}명** → **${keep.toLocaleString()}P**`);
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
    const info = queries.createLoan.run(user.discord_id, null, amount, amount, rate, 1, dueDate, 'pending', '관리자패널 대출');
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
    if (interaction.user.id !== OWNER_ID) return interaction.editReply('🔒 봇 소유자 전용입니다.');
    const annEmbed = new EmbedBuilder()
      .setColor(0xf59e0b).setTitle(`📢 ${get('title')}`)
      .setDescription(get('content'))
      .setFooter({ text: `공지 by ${interaction.user.username}` }).setTimestamp();
    await interaction.channel.send({ embeds: [annEmbed] }).catch(() => {});
    return interaction.editReply('✅ 공지 발송 완료');
  }

  // ── 🎉 에어드랍 추첨 실행 ──
  if (type === 'air_draw') {
    if (interaction.user.id !== OWNER_ID) return interaction.editReply('🔒 봇 소유자 전용입니다.');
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
    await interaction.channel.send({ embeds: [embed], allowedMentions: { users: sorted.map(w => w.id) } }).catch(() => {});
    return interaction.editReply(`✅ 추첨 완료 — ${res.actualN}명에게 ${res.total.toLocaleString()}P 분배. 결과를 채널에 공개했어요.`);
  }

  // ── ♻️ 포인트 재분배 (미리보기 → redist_confirm 버튼) ──
  if (type === 'redist') {
    if (interaction.user.id !== OWNER_ID) return interaction.editReply('🔒 봇 소유자 전용입니다.');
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
    const cur = queries.getSetting.get('bump_reward');
    const enCur = queries.getSetting.get('bump_enabled');
    return interaction.editReply(`✅ 범프 설정 — ${(!enCur || enCur.value !== '0') ? '🟢 ON' : '🔴 OFF'} | 보상 **${parseInt(cur ? cur.value : '5000').toLocaleString()}P**`);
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
