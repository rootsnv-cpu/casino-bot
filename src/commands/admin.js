'use strict';

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { db, queries } = require('../database');
const { approveLoan, forceCollect, loanStatusText, calcInterest } = require('../loans');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('admin')
    .setDescription('관리자 커맨드')

    .addSubcommand(s => s
      .setName('give')
      .setDescription('포인트 지급')
      .addUserOption(o => o.setName('user').setDescription('대상 유저').setRequired(true))
      .addIntegerOption(o => o.setName('amount').setDescription('금액 (P)').setRequired(true).setMinValue(1))
    )
    .addSubcommand(s => s
      .setName('take')
      .setDescription('포인트 차감')
      .addUserOption(o => o.setName('user').setDescription('대상 유저').setRequired(true))
      .addIntegerOption(o => o.setName('amount').setDescription('금액 (P)').setRequired(true).setMinValue(1))
    )
    .addSubcommand(s => s
      .setName('addgame')
      .setDescription('프라그마틱 게임 추가')
      .addStringOption(o => o.setName('game_id').setDescription('게임 ID (임의 식별자)').setRequired(true))
      .addStringOption(o => o.setName('name').setDescription('게임 이름').setRequired(true))
      .addStringOption(o => o.setName('table_key').setDescription('PP 테이블 키 (숫자)').setRequired(true))
      .addIntegerOption(o => o.setName('min_bet').setDescription('최소 배팅 (기본 500P)').setRequired(false))
      .addIntegerOption(o => o.setName('max_bet').setDescription('최대 배팅 (기본 5000000P)').setRequired(false))
    )
    .addSubcommand(s => s
      .setName('removegame')
      .setDescription('게임 비활성화')
      .addStringOption(o => o.setName('game_id').setDescription('게임 ID').setRequired(true))
    )
    .addSubcommand(s => s
      .setName('panel')
      .setDescription('배팅 패널 생성 (채널에 고정 메시지)')
      .addStringOption(o => o.setName('game_id').setDescription('게임 ID').setRequired(true))
      .addChannelOption(o => o.setName('channel').setDescription('패널 표시할 채널 (미입력 시 현재 채널)').setRequired(false))
    )
    .addSubcommand(s => s
      .setName('removepanel')
      .setDescription('배팅 패널 제거')
      .addStringOption(o => o.setName('game_id').setDescription('게임 ID').setRequired(true))
    )
    .addSubcommand(s => s
      .setName('userinfo')
      .setDescription('유저 정보 조회')
      .addUserOption(o => o.setName('user').setDescription('대상 유저').setRequired(true))
    )
    .addSubcommand(s => s
      .setName('setreward')
      .setDescription('채팅/보이스 포인트 보상 설정')
      .addStringOption(o => o
        .setName('type')
        .setDescription('보상 타입')
        .setRequired(true)
        .addChoices(
          { name: '💬 채팅 (1분 쿨다운)', value: 'chat' },
          { name: '🔊 보이스 (1분마다)',   value: 'voice' },
        )
      )
      .addIntegerOption(o => o
        .setName('points')
        .setDescription('지급 포인트 (0 = 비활성화)')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(100000)
      )
    )
    .addSubcommand(s => s
      .setName('rewards')
      .setDescription('현재 보상 설정 확인')
    )
    .addSubcommand(s => s
      .setName('잔액조정')
      .setDescription('유저 잔액 직접 설정')
      .addUserOption(o => o.setName('user').setDescription('대상 유저').setRequired(true))
      .addIntegerOption(o => o.setName('amount').setDescription('설정할 잔액 (P)').setRequired(true).setMinValue(0))
    )
    .addSubcommand(s => s
      .setName('수수료설정')
      .setDescription('게임별 뱅커 수수료 설정 (%)')
      .addStringOption(o => o.setName('game_id').setDescription('게임 ID').setRequired(true))
      .addNumberOption(o => o.setName('rate').setDescription('수수료 % (예: 5 = 5%)').setRequired(true).setMinValue(0).setMaxValue(50))
    )
    .addSubcommand(s => s
      .setName('채널추가')
      .setDescription('포인트 적립 허용 채널 추가 (화이트리스트)')
      .addChannelOption(o => o.setName('channel').setDescription('허용할 채널').setRequired(true))
      .addStringOption(o => o
        .setName('type')
        .setDescription('채널 타입')
        .setRequired(false)
        .addChoices(
          { name: '💬 채팅 채널', value: 'chat' },
          { name: '🔊 보이스 채널', value: 'voice' },
          { name: '🔀 둘 다', value: 'both' },
        )
      )
    )
    .addSubcommand(s => s
      .setName('채널제거')
      .setDescription('포인트 적립 허용 채널 제거')
      .addChannelOption(o => o.setName('channel').setDescription('제거할 채널').setRequired(true))
    )
    .addSubcommand(s => s
      .setName('채널목록')
      .setDescription('포인트 적립 허용 채널 전체 목록')
    )
    .addSubcommand(s => s
      .setName('대출승인')
      .setDescription('유저 대출 신청 승인')
      .addIntegerOption(o => o.setName('id').setDescription('대출 ID').setRequired(true).setMinValue(1))
    )
    .addSubcommand(s => s
      .setName('대출거절')
      .setDescription('유저 대출 신청 거절')
      .addIntegerOption(o => o.setName('id').setDescription('대출 ID').setRequired(true).setMinValue(1))
    )
    .addSubcommand(s => s
      .setName('강제징수')
      .setDescription('유저 대출 강제 징수')
      .addUserOption(o => o.setName('user').setDescription('대상 유저').setRequired(true))
    )
    .addSubcommand(s => s
      .setName('대출삭제')
      .setDescription('대출 기록 삭제 (주의: 복구 불가)')
      .addIntegerOption(o => o.setName('id').setDescription('대출 ID').setRequired(true).setMinValue(1))
    )
    .addSubcommand(s => s
      .setName('대출조회')
      .setDescription('전체 활성 대출 목록')
    )
    .addSubcommand(s => s
      .setName('경제초기화')
      .setDescription('전체 유저 잔액 초기화 (주의: 되돌릴 수 없음!)')
      .addStringOption(o => o.setName('confirm').setDescription('확인 문자열 "경제초기화확인" 입력 필수').setRequired(true))
      .addIntegerOption(o => o.setName('keep').setDescription('초기화 후 각 유저에게 줄 P (기본 0)').setRequired(false).setMinValue(0))
    )
    .addSubcommand(s => s
      .setName('송금수수료')
      .setDescription('유저간 송금 수수료 설정')
      .addNumberOption(o => o.setName('rate').setDescription('수수료 % (예: 5 = 5%, 0 = 무료)').setRequired(true).setMinValue(0).setMaxValue(50))
    ),

  async execute(interaction, poller, panel, rewardManager) {
    const isOwner = (interaction.user.id === '1476855845454217399' || interaction.user.id === '1513191828629884981');
    const isAdmin = interaction.member?.permissions.has('Administrator');
    if (!isOwner && !isAdmin) {
      await interaction.reply({ content: '❌ 관리자 전용입니다.', flags: 64 }).catch(() => {});
      return;
    }
    try { await interaction.deferReply({ flags: 64 }); } catch { return; }
    const sub = interaction.options.getSubcommand();

    // 포인트 직접 조작 명령어 — 지정 유저만 허용
    const POINT_WHITELIST = ['1476855845454217399', '1513191828629884981'];
    const POINT_SUBS = ['give', 'take', '잔액조정', '경제초기화'];
    if (POINT_SUBS.includes(sub) && !POINT_WHITELIST.includes(interaction.user.id)) {
      return interaction.editReply('🔒 포인트 관련 명령어는 지정된 관리자만 사용할 수 있습니다.');
    }

    // ─── give ───
    if (sub === 'give') {
      const target = interaction.options.getUser('user');
      const amount = interaction.options.getInteger('amount');
      let user = queries.getUser.get(target.id);
      if (!user) { queries.createUser.run(target.id, target.username); user = queries.getUser.get(target.id); }
      db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(amount, target.id);
      const updated = queries.getUser.get(target.id);
      queries.logTransaction.run(user.id, 'admin_give', amount, updated.balance, '관리자 지급', null);

      const logEmbed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('🎁 포인트 지급')
        .setDescription(`**${interaction.user.username}** 관리자가 <@${target.id}>님에게 포인트를 지급했습니다.`)
        .addFields(
          { name: '지급량',      value: `**${amount.toLocaleString()}P**`,         inline: true },
          { name: '지급 후 잔액', value: `${updated.balance.toLocaleString()}P`,    inline: true },
        )
        .setFooter({ text: `지급자: ${interaction.user.username}` })
        .setTimestamp();
      interaction.channel.send({ embeds: [logEmbed] }).catch(() => {});

      return interaction.editReply(`✅ **${target.username}**에게 **${amount.toLocaleString()}P** 지급 완료.\n잔액: ${updated.balance.toLocaleString()}P`);
    }

    // ─── take ───
    if (sub === 'take') {
      const target = interaction.options.getUser('user');
      const amount = interaction.options.getInteger('amount');
      const user   = queries.getUser.get(target.id);
      if (!user) return interaction.editReply('❌ 대상 계정이 없습니다.');
      const r = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?').run(amount, target.id, amount);
      if (r.changes === 0) return interaction.editReply('❌ 잔액 부족으로 차감 실패.');
      const updated = queries.getUser.get(target.id);
      queries.logTransaction.run(user.id, 'admin_take', -amount, updated.balance, '관리자 차감', null);

      const logEmbed = new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle('🔻 포인트 차감')
        .setDescription(`**${interaction.user.username}** 관리자가 <@${target.id}>님의 포인트를 차감했습니다.`)
        .addFields(
          { name: '차감량',      value: `**${amount.toLocaleString()}P**`,      inline: true },
          { name: '차감 후 잔액', value: `${updated.balance.toLocaleString()}P`, inline: true },
        )
        .setFooter({ text: `차감자: ${interaction.user.username}` })
        .setTimestamp();
      interaction.channel.send({ embeds: [logEmbed] }).catch(() => {});

      return interaction.editReply(`✅ **${target.username}**에게서 **${amount.toLocaleString()}P** 차감.\n잔액: ${updated.balance.toLocaleString()}P`);
    }

    // ─── addgame ───
    if (sub === 'addgame') {
      const gameId   = interaction.options.getString('game_id');
      const name     = interaction.options.getString('name');
      const tableKey = interaction.options.getString('table_key');
      const minBet   = interaction.options.getInteger('min_bet') || 500;
      const maxBet   = interaction.options.getInteger('max_bet') || 5000000;
      db.prepare('INSERT OR REPLACE INTO prag_games (game_id, name, table_key, min_bet, max_bet) VALUES (?, ?, ?, ?, ?)').run(gameId, name, tableKey, minBet, maxBet);
      poller.addTable(gameId);
      return interaction.editReply(`✅ 게임 추가: **${name}**\nID: \`${gameId}\` | 테이블 키: \`${tableKey}\`\n\n다음 단계: \`/admin panel game_id:${gameId}\` 로 패널 생성`);
    }

    // ─── removegame ───
    if (sub === 'removegame') {
      const gameId = interaction.options.getString('game_id');
      db.prepare('UPDATE prag_games SET is_enabled = 0 WHERE game_id = ?').run(gameId);
      poller.removeTable(gameId);
      await panel.remove(gameId);
      return interaction.editReply(`✅ 게임 비활성화 + 패널 제거: \`${gameId}\``);
    }

    // ─── panel ───
    if (sub === 'panel') {
      const gameId  = interaction.options.getString('game_id');
      const channel = interaction.options.getChannel('channel') || interaction.channel;

      const game = queries.getPragGame.get(gameId);
      if (!game) return interaction.editReply(`❌ 게임을 찾을 수 없습니다: \`${gameId}\`\n먼저 \`/admin addgame\` 으로 게임을 추가하세요.`);

      const msg = await panel.create(channel.id, gameId, game.name);
      if (!msg) return interaction.editReply('❌ 패널 생성 실패. 채널 권한을 확인하세요.');

      return interaction.editReply(`✅ 패널 생성 완료!\n채널: <#${channel.id}> | 게임: **${game.name}**\n배팅 오픈 시 버튼이 자동으로 활성화됩니다.`);
    }

    // ─── removepanel ───
    if (sub === 'removepanel') {
      const gameId = interaction.options.getString('game_id');
      await panel.remove(gameId);
      return interaction.editReply(`✅ 패널 제거됨: \`${gameId}\``);
    }

    // ─── setreward ───
    if (sub === 'setreward') {
      const type   = interaction.options.getString('type');
      const points = interaction.options.getInteger('points');
      const key    = type === 'chat' ? 'chat_reward' : 'voice_reward';
      const label  = type === 'chat' ? '💬 채팅' : '🔊 보이스';

      queries.setSetting.run(key, String(points));
      queries.setSetting.run(`${key}_enabled`, points > 0 ? '1' : '0');

      const status = points > 0
        ? `✅ **${label} 보상** 설정 완료: **${points.toLocaleString()}P** / 분`
        : `🚫 **${label} 보상** 비활성화됨`;

      return interaction.editReply(status);
    }

    // ─── rewards ───
    if (sub === 'rewards') {
      const status = rewardManager.getStatus();
      const lines = [
        `💬 **채팅 보상**: ${status.chat.enabled && status.chat.points > 0 ? `${status.chat.points.toLocaleString()}P / 1분 쿨다운` : '비활성화'}`,
        `🔊 **보이스 보상**: ${status.voice.enabled && status.voice.points > 0 ? `${status.voice.points.toLocaleString()}P / 1분마다` : '비활성화'}`,
        `🎙️ **현재 보이스 접속 중**: ${status.voiceActive}명`,
      ];
      return interaction.editReply(lines.join('\n'));
    }

    // ─── userinfo ───
    if (sub === 'userinfo') {

      const target = interaction.options.getUser('user');
      const user   = queries.getUser.get(target.id);
      if (!user) return interaction.editReply('❌ 계정이 없습니다.');

      const recentBets = queries.getUserHistory.all(target.id, 5);
      const BET_TYPE_KO   = { player: '플레이어', banker: '뱅커', tie: '타이', player_pair: 'P 페어', banker_pair: 'B 페어' };
      const RESULT_EMOJI  = { win: '🏆', lose: '💸', push: '↩️', pending: '⏳' };

      const embed = new EmbedBuilder()
        .setColor(0x6366f1)
        .setTitle(`👤 ${target.username}`)
        .addFields(
          { name: '잔액',   value: `${user.balance.toLocaleString()}P`, inline: true },
          { name: '가입일', value: `<t:${user.created_at}:D>`,          inline: true },
        );

      if (recentBets.length > 0) {
        const lines = recentBets.map(b =>
          `${RESULT_EMOJI[b.result] || '❓'} ${BET_TYPE_KO[b.bet_type] || b.bet_type} ${b.amount.toLocaleString()}P`
        );
        embed.addFields({ name: '최근 배팅 (5건)', value: lines.join('\n'), inline: false });
      }

      return interaction.editReply({ embeds: [embed] });
    }

    // ─── 잔액조정 ───
    if (sub === '잔액조정') {
      const target = interaction.options.getUser('user');
      const amount = interaction.options.getInteger('amount');
      const user   = queries.getUser.get(target.id);
      if (!user) { queries.createUser.run(target.id, target.username); }
      const prev = queries.getUser.get(target.id);
      db.prepare('UPDATE users SET balance = ? WHERE discord_id = ?').run(amount, target.id);
      queries.logTransaction.run((prev || queries.getUser.get(target.id)).id, 'admin_adjust', amount - (prev ? prev.balance : 0), amount, '관리자 잔액조정', null);
      return interaction.editReply(`✅ **${target.username}** 잔액 조정 완료: **${amount.toLocaleString()}P**`);
    }

    // ─── 수수료설정 ───
    if (sub === '수수료설정') {
      const gameId = interaction.options.getString('game_id');
      const rate   = interaction.options.getNumber('rate') / 100;
      const game   = queries.getPragGame.get(gameId);
      if (!game) return interaction.editReply(`❌ 게임을 찾을 수 없습니다: \`${gameId}\``);
      db.prepare('UPDATE prag_games SET commission = ? WHERE game_id = ?').run(rate, gameId);
      return interaction.editReply(`✅ **${game.name}** 수수료 설정: **${(rate * 100).toFixed(1)}%**\n뱅커 배당률에 자동 반영됩니다.`);
    }

    // ─── 채널추가 ───
    if (sub === '채널추가') {
      const ch   = interaction.options.getChannel('channel');
      const type = interaction.options.getString('type') || 'both';
      queries.addChannel.run(ch.id, ch.name, type);
      const typeLabel = { chat: '💬 채팅', voice: '🔊 보이스', both: '🔀 채팅+보이스' };
      return interaction.editReply(`✅ <#${ch.id}> 포인트 적립 허용 추가 (${typeLabel[type]})`);
    }

    // ─── 채널제거 ───
    if (sub === '채널제거') {
      const ch = interaction.options.getChannel('channel');
      queries.removeChannel.run(ch.id);
      return interaction.editReply(`✅ <#${ch.id}> 포인트 적립 제거됨`);
    }

    // ─── 채널목록 ───
    if (sub === '채널목록') {
      const channels = queries.getAllowedChannels.all();
      if (channels.length === 0) return interaction.editReply('📭 허용된 채널이 없습니다.\n`/admin 채널추가`로 추가하거나 채널 제한 없이 전체 적립합니다.');
      const typeLabel = { chat: '💬', voice: '🔊', both: '🔀' };
      const lines = channels.map(c => `${typeLabel[c.channel_type] || '?'} <#${c.channel_id}> \`${c.channel_name || c.channel_id}\``);
      return interaction.editReply(`📋 **포인트 적립 허용 채널 (${channels.length}개)**\n${lines.join('\n')}`);
    }

    // ─── 대출승인 ───
    if (sub === '대출승인') {
      const loanId = interaction.options.getInteger('id');
      const { ok, msg } = approveLoan(loanId);
      if (!ok) return interaction.editReply(`❌ ${msg}`);
      const loan = queries.getLoan.get(loanId);
      return interaction.editReply(`✅ 대출 #${loanId} 승인 완료 — <@${loan.borrower_id}>에게 **${loan.principal.toLocaleString()}P** 지급`);
    }

    // ─── 대출거절 ───
    if (sub === '대출거절') {
      const loanId = interaction.options.getInteger('id');
      const loan   = queries.getLoan.get(loanId);
      if (!loan || loan.status !== 'pending') return interaction.editReply('❌ 거절할 수 없는 대출입니다.');
      queries.updateLoanStatus.run('cancelled', loanId);
      return interaction.editReply(`✅ 대출 #${loanId} 거절됨`);
    }

    // ─── 강제징수 ───
    if (sub === '강제징수') {
      const target = interaction.options.getUser('user');
      const { ok, msg, collected } = forceCollect(target.id, interaction.user.id);
      if (!ok) return interaction.editReply(`❌ ${msg}`);
      return interaction.editReply(`✅ **${target.username}** 강제 징수 완료: **${collected.toLocaleString()}P** 회수됨`);
    }

    // ─── 대출삭제 ───
    if (sub === '대출삭제') {
      const loanId = interaction.options.getInteger('id');
      const loan   = queries.getLoan.get(loanId);
      if (!loan) return interaction.editReply('❌ 대출을 찾을 수 없습니다.');
      db.prepare('DELETE FROM loans WHERE id = ?').run(loanId);
      return interaction.editReply(`✅ 대출 #${loanId} 삭제됨 (복구 불가)`);
    }

    // ─── 대출조회 ───
    if (sub === '대출조회') {
      const loans = queries.getAllActiveLoans.all();
      if (loans.length === 0) return interaction.editReply('📭 활성 대출 없음');
      const getTotalPaid = db.prepare('SELECT COALESCE(SUM(amount), 0) as total FROM loan_payments WHERE loan_id = ?');
      const lines = loans.slice(0, 15).map(l => {
        const interest  = calcInterest(l.principal, l.interest_rate, l.created_at, l.due_date);
        const owed      = l.remaining + interest;
        const totalPaid = getTotalPaid.get(l.id).total;
        const frontFee  = l.front_fee || 0;
        const lenderTxt = l.lender_id ? `<@${l.lender_id}>` : '시스템';
        return `**#${l.id}** <@${l.borrower_id}> → ${lenderTxt} | ${loanStatusText(l)}
  └ 원금 **${l.principal.toLocaleString()}P**${frontFee > 0 ? ` (선이자 ${frontFee.toLocaleString()}P)` : ''} | 납부 ${totalPaid.toLocaleString()}P | 잔여 **${owed.toLocaleString()}P**`;
      });
      return interaction.editReply('💳 **활성 대출 목록 (' + loans.length + '건)**\n' + lines.join('\n'));
    }

    // ─── 경제초기화 ───
    if (sub === '경제초기화') {
      // Owner 전용 — 서버 Admin도 차단
      if (!isOwner) return interaction.editReply('🔒 **경제초기화는 봇 소유자 전용입니다.**');

      const confirm = interaction.options.getString('confirm');
      if (confirm !== '경제초기화확인') return interaction.editReply('❌ 확인 문자열이 틀렸습니다. "경제초기화확인"을 정확히 입력하세요.');

      // 72시간 쿨다운 체크
      const COOLDOWN_SECONDS = 72 * 60 * 60;
      const lastReset = db.prepare('SELECT last_reset FROM economy_resets ORDER BY created_at DESC LIMIT 1').get();
      if (lastReset && lastReset.last_reset) {
        const elapsed = Math.floor(Date.now() / 1000) - lastReset.last_reset;
        if (elapsed < COOLDOWN_SECONDS) {
          const remain = COOLDOWN_SECONDS - elapsed;
          const h = Math.floor(remain / 3600);
          const m = Math.floor((remain % 3600) / 60);
          return interaction.editReply('⏳ **쿨다운 중** — 마지막 초기화 후 72시간이 지나야 합니다.' + '\n' + '남은 시간: **' + h + '시간 ' + m + '분**');
        }
      }

      const keep = interaction.options.getInteger('keep') || 0;

      // 현재 서버 멤버 조회 (탈퇴자 구분용)
      await interaction.editReply('⏳ 서버 멤버 목록 조회 중...');
      const { fetchMemberIdSet } = require('../redistribute');
      let memberIdSet = null;
      try {
        memberIdSet = await fetchMemberIdSet(interaction.guild);
      } catch (e) {
        console.error('[Admin] 경제초기화 멤버조회 실패:', e.message);
      }

      let memberCount = 0, leftCount = 0;

      db.transaction(() => {
        const users = db.prepare('SELECT id, discord_id, balance FROM users').all();
        for (const u of users) {
          const isMember = memberIdSet ? memberIdSet.has(u.discord_id) : true;
          const newBal = isMember ? keep : 0;
          db.prepare('UPDATE users SET balance = ? WHERE discord_id = ?').run(newBal, u.discord_id);
          if (u.balance !== newBal) {
            queries.logTransaction.run(u.id, 'economy_reset', newBal - u.balance, newBal,
              isMember ? '경제 초기화' : '경제 초기화 (탈퇴자 0P)', null);
          }
          if (isMember) memberCount++; else leftCount++;
        }
        const now = Math.floor(Date.now() / 1000);
        db.prepare('INSERT INTO economy_resets (reset_type, keep_amount, last_reset, created_by) VALUES (?, ?, ?, ?)')
          .run('manual', keep, now, interaction.user.id);
      })();

      return interaction.editReply(
        '♻️ **경제 초기화 완료**\n' +
        '서버 멤버 **' + memberCount + '명** → **' + keep.toLocaleString() + 'P** 지급\n' +
        '탈퇴자 **' + leftCount + '명** → **0P** 처리\n' +
        '⚠️ 다음 초기화 가능: **72시간 후**'
      );
    }

    // ─── 송금수수료 ───
    if (sub === '송금수수료') {
      const rate = interaction.options.getNumber('rate') / 100;
      queries.setSetting.run('transfer_fee', String(rate));
      return interaction.editReply(`✅ 송금 수수료: **${(rate * 100).toFixed(1)}%** 설정 완료`);
    }

    // 알 수 없는 서브커맨드 — deferReply 후 응답 없으면 타임아웃 걸림
    return interaction.editReply('❌ 알 수 없는 서브커맨드입니다.');
  },
};
