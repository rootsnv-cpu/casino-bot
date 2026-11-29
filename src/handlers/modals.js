'use strict';
// 모달 제출 라우팅(크레이지타임/바카라/공지 등 + 하단 admin/bankloan/prog 위임) — index.js에서 추출
const { EmbedBuilder, ModalBuilder, ActionRowBuilder, TextInputBuilder, TextInputStyle, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db, queries } = require('../database');
const { BET_TYPE_KO } = require('../panel');
const OWNER_ID = '1476855845454217399';
module.exports.handle = async (interaction, ctx) => {
  const { crazyPoller, poller, horse } = ctx;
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

    // 스티키 설정 모달 (범용 채널별 스티키)
    if (id.startsWith('sticky_set|')) {
      try { await interaction.client.commands.get('스티키').handleModal(interaction); }
      catch (e) { console.error('[Bot] 스티키 모달 오류:', e); }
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
      if (require('../freeze').isFrozen(discordId)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.', flags: 64 });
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
          if (fee > 0) require('../bank').bankDeposit(db, queries, fee, '라이트닝 수수료');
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
      await require('../handlers/admin').handleBankLoanRepayModal(interaction);
      return;
    }

    // 프로그레시브 잭팟 모달
    if (id.startsWith('progm_')) {
      await require('../handlers/admin').handleProgModal(interaction, id);
      return;
    }

    // 관리자 패널 모달
    if (id.startsWith('apm_')) {
      await require('../handlers/admin').handleAdminPanelModal(interaction, id);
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
};
