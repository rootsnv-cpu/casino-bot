'use strict';

const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  AttachmentBuilder, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { db, queries, runWithGuild, listGuildDbIds, LEGACY_GUILD } = require('../database');
const { chargeGameTax, bankSettle } = require('../bank');
const eng = require('../slot-engine');
const { drawSlotCanvas } = require('../slot-canvas');
const fairness = require('../fairness');

// 로비/정산 화면용: 다음 스핀 시드 예고 한 줄
function nextFairLine(uid) {
  const f = fairness.info(uid);
  return `🔒 Provably Fair · 다음 스핀 서버해시 ${f.serverSeedHash.slice(0, 16)}… · 클라 ${f.clientSeed} · #${f.nonce}`;
}

const MIN_BET = 10;
const MAX_BET = 10000;
const MAX_PAYOUT = 5000000; // 유닛당 지급 상한 500만P
const MAX_MULT = 5000;        // 유닛당 배당 캡 x5000
const IDLE_SEC = 60;          // 스핀 종료 후 무조작 시 세션 자동 종료 (1분)

// 대박 공개 채널 알림 — 배수 x50 이상 AND 순수익 5천P 이상일 때만
const BRAG_CHANNEL_ID = '1543270604201926786';
const BRAG_MIN_MULT   = 50;
const BRAG_MIN_NET    = 5000;

// 진행 중 루프 (스핀/오토/FS) — 유저당 1개
const RUNNING = new Map();
// 재생 모드 — uid → 'fast'(자동) | 'step'(한장씩 ▶) . 재시작 시 fast로 초기화
const PLAYBACK = new Map();
function playbackOf(uid) { return PLAYBACK.get(uid) || 'fast'; }

// 한장씩 모드: ▶ 버튼 대기 (타임아웃 시 자동 진행)
function waitAdvance(flag, ms) {
  return new Promise(res => {
    const t = setTimeout(() => { flag.advance = null; res(false); }, ms);
    flag.advance = () => { clearTimeout(t); flag.advance = null; res(true); };
  });
}

// 당첨 배수 → 배너 (x20+ BIG / x50+ MEGA / x100+ EPIC)
function bigWinOf(winP, bet) {
  const mult = bet ? winP / bet : 0;
  const tier = mult >= 100 ? 'EPIC' : mult >= 50 ? 'MEGA' : mult >= 20 ? 'BIG' : null;
  return tier ? { tier, mult: Math.round(mult * 10) / 10 } : null;
}

const SYMBOL_KO = {
  banana: '바나나 캔디', grape: '포도 캔디', melon: '멜론 캔디', plum: '자두 캔디', apple: '사과 캔디',
  bluejel: '블루 젤리', greenjel: '그린 젤리', purpjel: '퍼플 젤리', heart: '하트', lolly: '롤리팝(스캐터)',
  ring: '반지', chalice: '성배', hglass: '모래시계', bluegem: '블루젬', greengem: '그린젬',
  redgem: '레드젬', helmet: '투구', crown: '왕관', zeus: '번개(스캐터)',
  j: 'J', q: 'Q', k: 'K', a: 'A', cactus: '선인장', eagle: '독수리', horse: '말발굽',
  puma: '퓨마', wolf: '늑대', tepee: '티피(스캐터)',
  cherry: '체리', lemon: '레몬', orange: '오렌지', plum2: '자두', melon2: '수박',
  bell: '종', bar: 'BAR', seven: '세븐', star: '별(스캐터)',
  amber: '앰버', topaz: '토파즈', emerald: '에메랄드', sapphire: '사파이어', ruby: '루비',
  diamond: '다이아', crown2: '크라운', prism: '프리즘(스캐터)',
};

const FEATURE_KO = {
  sugarpop: '6×5 스캐터페이 · 텀블(연쇄) · 한방 특화 페이 · FS 멀티폭탄(x2~x100)',
  thunder: '6×5 스캐터페이 · 텀블 · 멀티 오브(x2~x500) · FS 누적 멀티',
  wolfmoon: '5×3 25라인 · 와일드 · 문 심볼 6개+ → 머니 리스핀 · FS 승리 x2+리트리거',
  sevens: '5×3 10라인 클래식 · FS 승리 x3',
  gemrush: '5×4 20라인 · 확장 와일드 · FS 와일드 증가 · 입문 추천',
};
const VOL_KO = { 2: '잔잔하게 자주', 3: '밸런스형', 4: '한방 노리기', 5: '초고변동 — 화끈함' };

function fmtP(n) { return n.toLocaleString() + 'P'; }
function gv(key, def) {
  const r = queries.getSetting.get(key);
  return r && r.value != null ? r.value : def;
}
// 기본 RTP 92% — 인플레 방지 싱크 구조 (관리자패널 🎛️ 슬롯 RTP에서 게임별 80~99 조절)
function getScale(game) {
  return eng.scaleOf(game, parseFloat(gv('slot_rtp_' + game.id, '92')));
}
function sleep(ms) { return new Promise(res => setTimeout(res, ms)); }
function capWin(bet, rawMult) {
  return Math.min(Math.floor(bet * rawMult), bet * MAX_MULT, MAX_PAYOUT);
}

// ---------- 경제 ----------
function chargeBet(userId, amount, desc) {
  const info = db.prepare('UPDATE users SET balance = balance - ? WHERE discord_id = ? AND balance >= ?')
    .run(amount, userId, amount);
  if (!info.changes) return null;
  const u = queries.getUser.get(userId);
  if (u) queries.logTransaction.run(u.id, 'slot_bet', -amount, u.balance, desc, null);
  return u;
}

// 유닛 정산: 지급 + 세금(순익 5%) + 운영기금 총량중립 정산 + 전적
function settleUnit(userId, staked, payoutP, desc) {
  payoutP = require('../bank').applyPayoutBonus(db, userId, payoutP, staked); // 칭호 게임 배당 보너스
  if (payoutP > 0) {
    db.prepare('UPDATE users SET balance = balance + ? WHERE discord_id = ?').run(payoutP, userId);
    const u = queries.getUser.get(userId);
    if (u) queries.logTransaction.run(u.id, 'slot_win', payoutP, u.balance, desc, null);
  }
  const net = payoutP - staked;
  if (net > 0) chargeGameTax(db, queries, userId, net);
  bankSettle(db, queries, net, '슬롯 정산'); // 승리=상금 부담, 손실=베팅 회수 (완전 총량중립)
  queries.logGameStat.run(userId, 'slot', payoutP >= staked ? 'win' : 'lose', staked, payoutP);
}

// ---------- 렌더 ----------
function filesOf(game, frame, hud, opts = {}) {
  const buf = drawSlotCanvas({ pink: (game && game.discord_id)==='1412364934347624491', bgId: (game && game.discord_id) || null,  game, frame, hud, spinning: opts.spinning, bigWin: opts.bigWin });
  return [new AttachmentBuilder(buf, { name: 'slot.png' })];
}

// hud 전달 시 베팅/잔액/스캐터를 임베드 필드로 표시 (캔버스 겹침 방지)
// fairLine 전달 시 푸터에 공정성 한 줄 추가
function gameEmbed(game, desc, hud, fairLine, uid) {
  let gl = '';
  if (uid) { try { gl = require('../bank').titleGameLabel(db, uid); } catch (_) {} }
  const baseFoot = (gl ? gl + ' · ' : '') + `순익 5% 세금 · 프리스핀 구매 x${game.buyCost} · 지급 상한 x${MAX_MULT.toLocaleString()}/5억P · ${IDLE_SEC}초 무조작 시 자동 종료`;
  const e = new EmbedBuilder()
    .setColor(game.color)
    .setTitle(`${game.emoji} ${game.name}`)
    .setDescription(desc)
    .setImage('attachment://slot.png')
    .setFooter({ text: fairLine ? `${baseFoot}\n${fairLine}` : baseFoot })
    .setTimestamp();
  if (hud) {
    const fields = [
      { name: '💰 베팅', value: `**${fmtP(hud.bet || 0)}**`, inline: true },
      { name: '💳 잔액', value: `**${fmtP(hud.balance || 0)}**`, inline: true },
    ];
    if (hud.scatterNeed && hud.scatters != null) {
      const hit = hud.scatters >= hud.scatterNeed;
      const near = !hit && hud.scatters === hud.scatterNeed - 1;
      fields.push({
        name: '🎟 스캐터',
        value: `**${hud.scatters} / ${hud.scatterNeed}**${hit ? ' 🎉' : near ? ' 🔥 1개만 더!' : ''}`,
        inline: true,
      });
    }
    e.addFields(fields);
  }
  return e;
}

function lobbyRows(uid, game) {
  const step = playbackOf(uid) === 'step';
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`slot_spin|${uid}`).setLabel('🎰 스핀').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`slot_auto|${uid}|10`).setLabel('⏩ 오토 10회').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`slot_auto|${uid}|100`).setLabel('⏩ 오토 100회').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`slot_speed|${uid}`)
        .setLabel(step ? '🎬 한장씩 보기 ON' : '⚡ 빠른 재생').setStyle(step ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('fair_what').setLabel('🔒 이건 뭔가요?').setStyle(ButtonStyle.Secondary),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`slot_betchg|${uid}`).setLabel('💰 베팅 변경').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`slot_buy|${uid}`).setLabel(`🛒 프리스핀 x${game.buyCost}`).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`slot_pay|${uid}`).setLabel('📋 배당표').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`slot_game|${uid}`).setLabel('🔄 게임 변경').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`slot_exit|${uid}`).setLabel('❌ 종료').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

function stopRow(uid) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`slot_stop|${uid}`).setLabel('⏹ 오토 중지').setStyle(ButtonStyle.Danger),
  )];
}

// 한장씩 모드 진행 버튼 (▶ 다음 / ⏩ 자동재생 전환)
function nextRow(uid, label, withAuto) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`slot_next|${uid}`).setLabel(label || '▶ 다음').setStyle(ButtonStyle.Success),
  );
  if (withAuto) {
    row.addComponents(new ButtonBuilder().setCustomId(`slot_autofs|${uid}`)
      .setLabel('⏩ 나머지 자동재생').setStyle(ButtonStyle.Secondary));
  }
  return [row];
}

function pickRow(uid, bet) {
  const sel = new StringSelectMenuBuilder()
    .setCustomId(`slot_pick|${uid}|${bet}`)
    .setPlaceholder('플레이할 슬롯을 선택하세요')
    .addOptions(eng.GAME_ORDER.map(gid => {
      const g = eng.GAMES[gid];
      return {
        label: `${g.name} — 변동성 ⚡${g.vol}`,
        value: gid,
        description: FEATURE_KO[gid].slice(0, 100),
        emoji: g.emoji,
      };
    }));
  return [new ActionRowBuilder().addComponents(sel)];
}

function idleFrame(gameId, scale) {
  // 로비 장식용 그리드 (정산 없음)
  const r = eng.playSpin(gameId, { scale });
  const f = r.frames[0];
  f.wins = []; // 하이라이트 제거
  return f;
}

// ---------- 배당표 ----------
function paytableEmbed(game, scale) {
  const lines = [];
  for (const s of game.symbols) {
    const name = SYMBOL_KO[s.id] || s.id;
    if (game.payType === 'cluster') {
      const parts = [...s.pays].reverse().map(([min, pay]) => `${min}+ x${eng.displayPay(pay, scale)}`);
      lines.push(`**${name}** — ${parts.join(' · ')}`);
    } else {
      const parts = [3, 4, 5].filter(k => s.pays[k]).map(k => `${k}개 x${eng.displayPay(s.pays[k], scale)}`);
      lines.push(`**${name}** — ${parts.join(' · ')}`);
    }
  }
  if (game.scatter) {
    const sc = Object.entries(game.scatter.pays).map(([k, v]) => `${k}개 x${eng.displayPay(v, scale)}`).join(' · ');
    let scLine = `**${SYMBOL_KO[game.scatter.id] || '스캐터'}** — ${sc} · ${game.scatter.trigger}개+ 프리스핀 ${game.scatter.freespins}회`;
    if (game.scatter.retrigger > 0) scLine += ` · FS 중 ${game.scatter.retriggerAt || game.scatter.trigger}개+ → **+${game.scatter.retrigger}회 추가!**`;
    lines.push(scLine);
  }
  if (game.moon) lines.push(`**문 심볼** — 금액 부착, ${game.moon.trigger}개+ 머니 리스핀 (풀그리드 +x${eng.displayPay(game.moon.fullGridBonus, scale)})`);
  const fsTbl = game.scatter && game.scatter.freespinsBy
    ? Object.entries(game.scatter.freespinsBy).map(([k, v]) => `${k}개=${v}회`).join(' · ')
    : null;
  if (fsTbl) lines.push(`**프리스핀 횟수** — 스캐터 ${fsTbl}`);
  return new EmbedBuilder()
    .setColor(game.color)
    .setTitle(`${game.emoji} ${game.name} — 배당표 (총 베팅 배수)`)
    .setDescription(`변동성 **⚡${game.vol}/5** (${VOL_KO[game.vol]})\n${FEATURE_KO[game.id]}\n\n${lines.join('\n')}`)
    .setFooter({ text: `프리스핀 구매: 베팅 x${game.buyCost} (진입 스캐터 추첨 88/10/2%)` });
}

// ---------- 프리스핀 루프 ----------
// staked: 이 FS 유닛에 걸린 금액 (구매 비용 / 자연진입 0)
// spinsInit: 시작 스핀수 (스캐터 개수별 차등/구매 추첨 결과)
// fair: 이 프리스핀 세션의 공정성 시드(1 nonce로 세션 전체 파생). 구매는 rollBuyScatters와 rng 공유.
async function runFsLoop(msg, uid, row, game, scale, staked, spinsInit, fair) {
  const sess = eng.createFsSession(game.id, { scale, spins: spinsInit, rng: fair ? fair.rng : undefined });
  queries.startSlotFs.run(sess.left, sess.total, scale, staked, uid);
  const fairLine = fair ? fairness.footer(fair) : null;
  let totalP = 0;
  const balance = () => { const u = queries.getUser.get(uid); return u ? u.balance : 0; };
  const retrigAt = game.scatter.retriggerAt || game.scatter.trigger;

  while (!sess.done) {
    const r = sess.spin();
    if (!r) break;
    const winP = capWin(row.bet, r.totalWin);
    totalP = Math.min(totalP + winP, MAX_PAYOUT);
    queries.updateSlotFs.run(sess.left, sess.total, totalP, sess.accum, uid);
    const frame = r.frames[r.frames.length - 1];
    const flag = RUNNING.get(uid);
    const manual = playbackOf(uid) === 'step' && flag && !flag.autoFs && !sess.done;
    const hudFs = {
      bet: row.bet, balance: balance(), win: winP, totalWin: totalP, winMult: winP / row.bet,
      scatters: r.scatters, scatterNeed: game.scatter.retrigger > 0 ? retrigAt : null,
      fsLeft: sess.left, fsTotal: sess.total, accum: Math.round(sess.accum * 100) / 100, mode: 'fs',
    };
    await msg.edit({
      embeds: [gameEmbed(game, `🎁 **프리스핀 진행 중** — ${sess.played}/${sess.total}회${r.fsRetrigger ? ` · 🎉 **+${r.fsExtra}회 추가!**` : ''}`, hudFs, fairLine)],
      components: manual ? nextRow(uid, `▶ 다음 스핀 (${sess.played}/${sess.total})`, true) : [],
      files: filesOf(game, frame, hudFs, { bigWin: bigWinOf(winP, row.bet), retrigger: r.fsRetrigger ? r.fsExtra : 0 }),
    }).catch(() => {});
    if (!sess.done) {
      if (manual) await waitAdvance(flag, 60000); // ▶ 대기 (60초 무응답 시 자동 진행)
      else await sleep(r.fsRetrigger ? 1900 : 1250); // 리트리거 배너는 잠깐 더 보여줌
    }
  }
  queries.clearSlotFs.run(uid);
  return totalP;
}

// 크래시/재시작 복구: 남은 프리스핀 헤드리스 정산
// 재시작으로 시드 rng를 잃었으므로 이 복구 스핀만 신규 시드에서 파생 (해당 nonce들 소비 기록)
function headlessFinishFs(row) {
  const game = eng.GAMES[row.game_id];
  if (!game) { queries.deleteSlot.run(row.discord_id); return 0; }
  let left = row.fs_left, total = row.fs_total, played = total - left;
  let accum = row.fs_accum || 0, totalP = row.fs_win || 0;
  const fair = fairness.draw(row.discord_id);
  while (left > 0 && played < 100) {
    left--; played++;
    const r = eng.playSpin(row.game_id, { fs: true, accum, rng: fair.rng, scale: row.fs_scale || 1 });
    accum += r.accumAdd || 0;
    if (r.fsRetrigger && played < 100) { left += r.fsExtra; total += r.fsExtra; }
    totalP = Math.min(totalP + capWin(row.bet, r.totalWin), MAX_PAYOUT);
  }
  settleUnit(row.discord_id, row.fs_paid || 0, totalP, `슬롯 프리스핀 복구 정산 (${game.name})`);
  queries.deleteSlot.run(row.discord_id);
  return totalP;
}

// ---------- 스핀 1회 (수동) ----------
async function doSpin(msg, uid, row, game) {
  const scale = getScale(game);
  const balance = () => { const u = queries.getUser.get(uid); return u ? u.balance : 0; };
  const scNeed = game.scatter ? game.scatter.trigger : null;

  // 스핀 중 프레임
  const hudSpin = { bet: row.bet, balance: balance(), mode: 'spin' };
  await msg.edit({
    embeds: [gameEmbed(game, '🌀 **진행 중...**', hudSpin)],
    components: [],
    files: filesOf(game, null, hudSpin, { spinning: true }),
  }).catch(() => {});
  await sleep(900);

  const fair = fairness.draw(uid);          // 이 스핀의 공정성 시드 (nonce 소비)
  const fairLine = fairness.footer(fair);
  const r = eng.playSpin(game.id, { scale, rng: fair.rng });
  const spinWinP = capWin(row.bet, r.totalWin);
  const flag = RUNNING.get(uid);
  const manual = playbackOf(uid) === 'step' && flag;

  // 텀블/확장 체인 중간 프레임 — 한장씩 모드는 전 프레임 ▶로, 빠른 모드는 최대 4장 자동
  if (r.frames.length > 1) {
    const mids = manual ? r.frames.slice(0, -1) : r.frames.slice(0, -1).slice(0, 4);
    for (let i = 0; i < mids.length; i++) {
      const f = mids[i];
      const stepWinP = Math.floor(row.bet * (f.chainWin != null ? f.chainWin : f.stepWin || 0)); // 표시용 (chainWin은 scale 반영됨)
      const hudMid = {
        bet: row.bet, balance: balance(), win: stepWinP, winMult: stepWinP / row.bet,
        scatters: r.scatters, scatterNeed: scNeed, mode: 'spin',
      };
      await msg.edit({
        embeds: [gameEmbed(game, game.payType === 'cluster'
          ? `💥 **텀블 체인 ${i + 1}/${r.frames.length - 1}** — 연쇄 진행 중...`
          : '🃏 **와일드 확장!**', hudMid, fairLine)],
        components: manual ? nextRow(uid, `▶ 다음 (${i + 1}/${r.frames.length - 1})`) : [],
        files: filesOf(game, f, hudMid),
      }).catch(() => {});
      if (manual) await waitAdvance(flag, 60000);
      else await sleep(1050);
    }
  }

  // 자연 프리스핀 진입 → 스핀 유닛 먼저 정산 후 FS는 별도 유닛
  settleUnit(uid, row.bet, spinWinP, `슬롯 당첨 (${game.name})${r.fsTriggered ? ' + 프리스핀 진입' : ''}`);

  let fsP = 0;
  if (r.fsTriggered) {
    // 진입 안내 프레임
    const hudEnter = {
      bet: row.bet, balance: balance(), win: spinWinP, winMult: spinWinP / row.bet,
      scatters: r.scatters, scatterNeed: scNeed, mode: 'idle',
    };
    await msg.edit({
      embeds: [gameEmbed(game, `🎉 **스캐터 ${r.scatters}개! 프리스핀 ${r.fsCount}회 진입!**${r.scatters > game.scatter.trigger ? ` (기본보다 +${r.fsCount - eng.spinsForScatters(game, game.scatter.trigger)}회!)` : ''}`, hudEnter, fairLine)],
      components: manual ? nextRow(uid, '▶ 프리스핀 시작') : [],
      files: filesOf(game, r.frames[r.frames.length - 1], hudEnter),
    }).catch(() => {});
    if (manual) await waitAdvance(flag, 60000);
    else await sleep(1500);
    const fsFair = fairness.draw(uid);      // 프리스핀 세션 별도 시드
    fsP = await runFsLoop(msg, uid, row, game, scale, 0, r.fsCount, fsFair);
    settleUnit(uid, 0, fsP, `슬롯 프리스핀 완료 (${game.name})`);
  }

  const totalP = spinWinP + fsP;
  const mult = totalP / row.bet;
  const desc = r.fsTriggered
    ? `🎁 프리스핀 종료! 총 **+${fmtP(totalP)}** (스핀 ${fmtP(spinWinP)} + 프리스핀 ${fmtP(fsP)})`
    : totalP > 0 ? `✨ **+${fmtP(totalP)}** 당첨! (x${mult.toFixed(2)})` : '😢 꽝! 다시 도전하세요.';

  queries.updateSlotMode.run('idle', uid);
  const hudEnd = {
    bet: row.bet, balance: balance(), win: totalP, winMult: mult,
    scatters: r.scatters, scatterNeed: scNeed, mode: 'idle',
  };
  await msg.edit({
    embeds: [gameEmbed(game, desc, hudEnd, nextFairLine(uid), totalP > 0 ? uid : null)],
    components: lobbyRows(uid, game),
    files: filesOf(game, r.frames[r.frames.length - 1], hudEnd, { bigWin: bigWinOf(totalP, row.bet) }),
  }).catch(() => {});
  await bragBigWin(msg.client, msg.guildId, uid, game, row.bet, totalP, r.frames[r.frames.length - 1], hudEnd, bigWinOf(totalP, row.bet));
  return totalP;
}

// ---------- 오토스핀 ----------
async function runAuto(msg, uid, row, game, count) {
  const scale = getScale(game);
  const flag = RUNNING.get(uid);
  let netTotal = 0, spins = 0;
  const balance = () => { const u = queries.getUser.get(uid); return u ? u.balance : 0; };

  for (let i = 0; i < count; i++) {
    if (!flag || flag.stop) break;
    if (require('../freeze').isFrozen(uid)) break;
    if (!chargeBet(uid, row.bet, `슬롯 베팅 (${game.name}/오토)`)) break;
    spins++;

    const fair = fairness.draw(uid);        // 오토 각 스핀도 개별 nonce
    const r = eng.playSpin(game.id, { scale, rng: fair.rng });
    const spinWinP = capWin(row.bet, r.totalWin);
    settleUnit(uid, row.bet, spinWinP, `슬롯 당첨 (${game.name}/오토)${r.fsTriggered ? ' + 프리스핀 진입' : ''}`);
    netTotal += spinWinP - row.bet;

    let fsP = 0;
    if (r.fsTriggered) {
      const fsFair = fairness.draw(uid);
      fsP = await runFsLoop(msg, uid, row, game, scale, 0, r.fsCount, fsFair);
      settleUnit(uid, 0, fsP, `슬롯 프리스핀 완료 (${game.name}/오토)`);
      netTotal += fsP;
      queries.updateSlotMode.run('auto', uid);
    }

    const winP = spinWinP + fsP;
    const hudAuto = {
      bet: row.bet, balance: balance(), win: winP, totalWin: netTotal, winMult: winP / row.bet,
      scatters: r.scatters, scatterNeed: game.scatter ? game.scatter.trigger : null,
      autoLeft: count - i - 1, mode: 'auto',
    };
    await msg.edit({
      embeds: [gameEmbed(game, `⏩ **오토스핀** ${i + 1}/${count}회${fsP ? ` · 프리스핀 +${fmtP(fsP)}!` : ''}`, hudAuto, fairness.footer(fair))],
      components: stopRow(uid),
      files: filesOf(game, r.frames[r.frames.length - 1], hudAuto, { bigWin: bigWinOf(winP, row.bet) }),
    }).catch(() => {});
    await bragBigWin(msg.client, msg.guildId, uid, game, row.bet, winP, r.frames[r.frames.length - 1], hudAuto, bigWinOf(winP, row.bet));
    queries.updateSlotMode.run('auto', uid); // updated_at 갱신 (스위퍼 오인 방지)
    if (i < count - 1 && !flag.stop) await sleep(1150);
  }

  queries.updateSlotMode.run('idle', uid);
  const u = queries.getUser.get(uid);
  const hudDone = { bet: row.bet, balance: u ? u.balance : 0, win: 0, mode: 'idle' };
  await msg.edit({
    embeds: [gameEmbed(game,
      `⏹ **오토스핀 종료** — ${spins}회 실행, 순손익 **${netTotal >= 0 ? '+' : ''}${fmtP(netTotal)}**` +
      (spins < count ? '\n(중지/잔액 부족/제한으로 조기 종료)' : ''), hudDone, nextFairLine(uid), netTotal > 0 ? uid : null)],
    components: lobbyRows(uid, game),
    files: filesOf(game, idleFrame(game.id, scale), hudDone),
  }).catch(() => {});
}

// ---------- 로비 렌더 ----------
async function showLobby(msgOrIx, uid, row, game, note, viaEdit) {
  const scale = getScale(game);
  const u = queries.getUser.get(uid);
  const hudLobby = { bet: row.bet, balance: u ? u.balance : 0, mode: 'lobby' };
  const payload = {
    embeds: [gameEmbed(game, note || `변동성 **⚡${game.vol}/5** (${VOL_KO[game.vol]})\n${FEATURE_KO[game.id]}\n버튼으로 스핀하세요!`, hudLobby, nextFairLine(uid))],
    components: lobbyRows(uid, game),
    files: filesOf(game, idleFrame(game.id, scale), hudLobby),
  };
  if (viaEdit) return msgOrIx.edit(payload).catch(() => {});
  return msgOrIx.editReply(payload).catch(() => {});
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('슬롯')
    .setDescription('프라그마틱 스타일 슬롯 5종! 오토스핀·프리스핀 구매 지원')
    .addIntegerOption(o =>
      o.setName('금액').setDescription(`베팅 금액 (${MIN_BET}~${MAX_BET.toLocaleString()}P, 기본 10P)`)
        .setRequired(false).setMinValue(MIN_BET).setMaxValue(MAX_BET)
    ),

  async execute(interaction) {
    try { await interaction.deferReply(); } catch { return; }
    const uid = interaction.user.id;
    if (require('../freeze').isFrozen(uid)) return interaction.editReply({ content: '🔒 **통묶** 상태입니다. 잠시 후 자동 해제됩니다.' });
    const bet = interaction.options.getInteger('금액') || 10;

    const user = queries.getUser.get(uid);
    if (!user) return interaction.editReply({ content: '❌ 계정이 없습니다. `/register`로 가입하세요.' });

    // 미완료 프리스핀 복구
    let note = '';
    const prev = queries.getSlot.get(uid);
    if (prev && prev.fs_left > 0 && !RUNNING.has(uid)) {
      const got = headlessFinishFs(prev);
      note = `\n♻️ 이전 프리스핀 자동 정산: **+${fmtP(got)}**`;
    } else if (prev && !RUNNING.has(uid)) {
      queries.deleteSlot.run(uid);
    }
    if (RUNNING.has(uid)) return interaction.editReply({ content: '⚠️ 이미 진행 중인 슬롯 세션이 있습니다. 기존 세션이 끝난 뒤 다시 시도하세요.' });

    if (user.balance < bet) return interaction.editReply({ content: `❌ 잔액 부족. 필요: ${fmtP(bet)} | 현재: ${fmtP(user.balance)}${note}` });

    const embed = new EmbedBuilder()
      .setColor(0xf59e0b)
      .setTitle('🎰 슬롯 — 게임 선택')
      .setDescription(
        eng.GAME_ORDER.map(gid => {
          const g = eng.GAMES[gid];
          return `${g.emoji} **${g.name}** ⚡${g.vol} — ${FEATURE_KO[gid]}`;
        }).join('\n') +
        `\n\n💰 베팅: **${fmtP(bet)}** (선택 후 변경 가능)${note}`)
      .setFooter({ text: '아래 메뉴에서 게임을 선택하세요' });
    await interaction.editReply({ embeds: [embed], components: pickRow(uid, bet) });
  },

  // ── 셀렉트: slot_pick|uid|bet ──
  async handleSelect(interaction) {
    const [tag, ownerId, betStr] = interaction.customId.split('|');
    if (tag !== 'slot_pick') return;
    if (interaction.user.id !== ownerId) {
      return interaction.reply({ content: '❌ 본인 세션만 조작할 수 있습니다. `/슬롯`으로 직접 시작하세요!', flags: 64 }).catch(() => {});
    }
    try { await interaction.deferUpdate(); } catch { return; }
    const uid = ownerId;
    const gameId = interaction.values[0];
    const game = eng.GAMES[gameId];
    if (!game) return;
    const prev = queries.getSlot.get(uid);
    const bet = Math.max(MIN_BET, Math.min(MAX_BET, prev ? prev.bet : (parseInt(betStr, 10) || 10)));

    queries.setSlot.run(uid, gameId, bet, 'idle', interaction.channelId, interaction.message.id);
    const row = queries.getSlot.get(uid);
    await showLobby(interaction, uid, row, game, null, false);
  },

  // ── 버튼: slot_xxx|uid[|arg] ──
  async handleButton(interaction, customId) {
    const [tag, ownerId, arg] = customId.split('|');
    if (interaction.user.id !== ownerId) {
      return interaction.reply({ content: '❌ 본인 세션만 조작할 수 있습니다. `/슬롯`으로 직접 시작하세요!', flags: 64 }).catch(() => {});
    }
    const uid = ownerId;

    // 베팅 변경 → 모달 (defer 전에 열어야 함)
    if (tag === 'slot_betchg') {
      if (RUNNING.has(uid)) return interaction.reply({ content: '⚠️ 진행 중에는 변경할 수 없습니다.', flags: 64 }).catch(() => {});
      const st = queries.getSlot.get(uid);
      if (!st) return interaction.reply({ content: '⏰ 세션이 만료됐습니다. `/슬롯`으로 새로 시작!', flags: 64 }).catch(() => {});
      const modal = new ModalBuilder()
        .setCustomId(`slot_betmodal|${uid}`)
        .setTitle('슬롯 베팅 변경')
        .addComponents(new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('amount')
            .setLabel(`베팅 금액 (${MIN_BET}~${MAX_BET.toLocaleString()}P)`)
            .setStyle(TextInputStyle.Short).setPlaceholder(String(st.bet)).setRequired(true),
        ));
      return interaction.showModal(modal).catch(() => {});
    }

    // 오토 중지 (러닝 상태에서만)
    if (tag === 'slot_stop') {
      const flag = RUNNING.get(uid);
      if (flag) flag.stop = true;
      return interaction.deferUpdate().catch(() => {});
    }

    // ▶ 다음 (한장씩 모드 진행) / ⏩ 나머지 자동재생 전환
    if (tag === 'slot_next' || tag === 'slot_autofs') {
      const flag = RUNNING.get(uid);
      if (flag) {
        if (tag === 'slot_autofs') flag.autoFs = true;
        if (flag.advance) flag.advance();
      }
      return interaction.deferUpdate().catch(() => {});
    }

    // 배당표 (조회는 러닝 중에도 OK, ephemeral)
    if (tag === 'slot_pay') {
      const st = queries.getSlot.get(uid);
      if (!st) return interaction.reply({ content: '⏰ 세션이 만료됐습니다.', flags: 64 }).catch(() => {});
      const game = eng.GAMES[st.game_id];
      return interaction.reply({ embeds: [paytableEmbed(game, getScale(game))], flags: 64 }).catch(() => {});
    }

    try { await interaction.deferUpdate(); } catch { return; }
    const st = queries.getSlot.get(uid);
    if (!st) {
      await interaction.editReply({ components: [] }).catch(() => {});
      return interaction.followUp({ content: '⏰ 세션이 만료됐습니다. `/슬롯`으로 새로 시작!', flags: 64 }).catch(() => {});
    }
    const game = eng.GAMES[st.game_id];
    if (!game) return;

    // 종료
    if (tag === 'slot_exit') {
      if (RUNNING.has(uid)) return interaction.followUp({ content: '⚠️ 진행 중에는 종료할 수 없습니다. 오토는 ⏹ 중지 후 종료하세요.', flags: 64 }).catch(() => {});
      queries.deleteSlot.run(uid);
      const embed = new EmbedBuilder().setColor(0x94a3b8).setTitle(`${game.emoji} ${game.name}`)
        .setDescription('👋 세션이 종료됐습니다. `/슬롯`으로 언제든 다시!').setTimestamp();
      return interaction.editReply({ embeds: [embed], components: [], files: [] }).catch(() => {});
    }

    // 🎬/⚡ 재생 모드 토글
    if (tag === 'slot_speed') {
      const next = playbackOf(uid) === 'step' ? 'fast' : 'step';
      PLAYBACK.set(uid, next);
      if (RUNNING.has(uid)) {
        return interaction.followUp({
          content: next === 'step' ? '🎬 **한장씩 보기** — 다음 스핀부터 적용됩니다.' : '⚡ **빠른 재생** — 다음 스핀부터 적용됩니다.',
          flags: 64,
        }).catch(() => {});
      }
      return showLobby(interaction, uid, st, game,
        next === 'step'
          ? '🎬 **한장씩 보기** 모드! 텀블 연쇄·프리스핀을 ▶ 버튼으로 직접 넘깁니다. (60초 무응답 시 자동 진행)'
          : '⚡ **빠른 재생** 모드로 전환했습니다.', false);
    }

    // 게임 변경
    if (tag === 'slot_game') {
      if (RUNNING.has(uid)) return interaction.followUp({ content: '⚠️ 진행 중에는 변경할 수 없습니다.', flags: 64 }).catch(() => {});
      const embed = new EmbedBuilder().setColor(0xf59e0b).setTitle('🎰 슬롯 — 게임 선택')
        .setDescription(`현재 베팅: **${fmtP(st.bet)}**`);
      return interaction.editReply({ embeds: [embed], components: pickRow(uid, st.bet), files: [] }).catch(() => {});
    }

    // ── 이하 스핀류: 공통 가드 ──
    if (RUNNING.has(uid)) {
      return interaction.followUp({ content: '⚠️ 이미 스핀이 진행 중입니다.', flags: 64 }).catch(() => {});
    }
    if (require('../freeze').isFrozen(uid)) {
      return interaction.followUp({ content: '🔒 **통묶** 상태입니다.', flags: 64 }).catch(() => {});
    }
    const msg = interaction.message;
    queries.touchSlotMsg.run(interaction.channelId, msg.id, uid);

    // 단일 스핀
    if (tag === 'slot_spin') {
      if (!chargeBet(uid, st.bet, `슬롯 베팅 (${game.name})`)) {
        const u = queries.getUser.get(uid);
        return interaction.followUp({ content: `❌ 잔액 부족. 필요: ${fmtP(st.bet)} | 현재: ${fmtP(u ? u.balance : 0)}`, flags: 64 }).catch(() => {});
      }
      RUNNING.set(uid, { stop: false });
      queries.updateSlotMode.run('spin', uid);
      try { await doSpin(msg, uid, st, game); }
      catch (e) { console.error('[Slot] 스핀 오류:', e); queries.updateSlotMode.run('idle', uid); }
      finally { RUNNING.delete(uid); }
      return;
    }

    // 오토스핀
    if (tag === 'slot_auto') {
      const count = parseInt(arg, 10) === 100 ? 100 : 10;
      const u = queries.getUser.get(uid);
      if (!u || u.balance < st.bet) {
        return interaction.followUp({ content: `❌ 잔액 부족. 최소 1회분(${fmtP(st.bet)})이 필요합니다.`, flags: 64 }).catch(() => {});
      }
      RUNNING.set(uid, { stop: false });
      queries.updateSlotMode.run('auto', uid);
      try { await runAuto(msg, uid, st, game, count); }
      catch (e) { console.error('[Slot] 오토 오류:', e); queries.updateSlotMode.run('idle', uid); }
      finally { RUNNING.delete(uid); }
      return;
    }

    // 프리스핀 구매 — 진입 스캐터 추첨 (88% 기본 / 10% +1개 / 2% +2개 → 스핀 보너스)
    if (tag === 'slot_buy') {
      let _sbd = 0; try { _sbd = require('../title-badge').effval(db, uid, 'slot_buy_discount') || 0; } catch (_) {} // 칭호 슬롯 프리스핀 할인
      const cost = Math.floor(st.bet * game.buyCost * (1 - Math.min(1, _sbd))); // buyCost 소수 지원 (정수 차감 보장)
      if (!chargeBet(uid, cost, `슬롯 프리스핀 구매 (${game.name}) x${game.buyCost}`)) {
        const u = queries.getUser.get(uid);
        return interaction.followUp({ content: `❌ 잔액 부족. 프리스핀 구매가: **${fmtP(cost)}** | 현재: ${fmtP(u ? u.balance : 0)}`, flags: 64 }).catch(() => {});
      }
      RUNNING.set(uid, { stop: false });
      try {
        const scale = getScale(game);
        // 구매 1 nonce: 진입 스캐터 추첨 + FS 세션이 같은 rng 시퀀스를 이어서 소비 (전체 재현 가능)
        const buyFair = fairness.draw(uid);
        const fairLine = fairness.footer(buyFair);
        const roll = eng.rollBuyScatters(game.id, buyFair.rng);
        const hudBuy = { bet: st.bet, balance: (queries.getUser.get(uid) || {}).balance || 0, mode: 'spin' };
        await msg.edit({
          embeds: [gameEmbed(game, `🛒 프리스핀 구매! (-${fmtP(cost)})\n진입 스캐터 추첨 중... 🎟`, hudBuy, fairLine)],
          components: [],
          files: filesOf(game, null, hudBuy, { spinning: true }),
        }).catch(() => {});
        await sleep(1100);
        if (roll.bonus > 0) {
          // 보너스 스캐터! 배너로 강조
          await msg.edit({
            embeds: [gameEmbed(game,
              `🎉 **스캐터 ${roll.scatters}개 진입!** 기본 ${roll.spins - roll.bonus}회 → **${roll.spins}회 (+${roll.bonus}회 보너스!)**`, hudBuy, fairLine)],
            components: [],
            files: filesOf(game, idleFrame(game.id, scale), hudBuy, { retrigger: roll.bonus }),
          }).catch(() => {});
          await sleep(1800);
        }
        const fsP = await runFsLoop(msg, uid, st, game, scale, cost, roll.spins, buyFair);
        settleUnit(uid, cost, fsP, `슬롯 프리스핀 구매 완료 (${game.name})`);
        const net = fsP - cost;
        const u = queries.getUser.get(uid);
        queries.updateSlotMode.run('idle', uid);
        const hudBuyEnd = { bet: st.bet, balance: u ? u.balance : 0, win: fsP, winMult: fsP / st.bet, mode: 'idle' };
        const buyEndFrame = idleFrame(game.id, scale);
        await msg.edit({
          embeds: [gameEmbed(game,
            `🎁 **프리스핀 종료!** (스캐터 ${roll.scatters}개 · ${roll.spins}회 시작) 총 당첨 **+${fmtP(fsP)}** · 구매가 ${fmtP(cost)} → 순손익 **${net >= 0 ? '+' : ''}${fmtP(net)}**`, hudBuyEnd, nextFairLine(uid))],
          components: lobbyRows(uid, game),
          files: filesOf(game, buyEndFrame, hudBuyEnd, { bigWin: bigWinOf(fsP, st.bet) }),
        }).catch(() => {});
        await bragBigWin(msg.client, msg.guildId, uid, game, cost, fsP, buyEndFrame, hudBuyEnd, bigWinOf(fsP, st.bet));
      } catch (e) { console.error('[Slot] 프리스핀 구매 오류:', e); queries.updateSlotMode.run('idle', uid); }
      finally { RUNNING.delete(uid); }
      return;
    }
  },

  // ── 모달: slot_betmodal|uid ──
  async handleModal(interaction) {
    const [tag, ownerId] = interaction.customId.split('|');
    if (tag !== 'slot_betmodal') return;
    if (interaction.user.id !== ownerId) return interaction.reply({ content: '❌ 본인 세션만 조작 가능합니다.', flags: 64 }).catch(() => {});
    try { await interaction.deferUpdate(); } catch { return; }
    const uid = ownerId;
    const st = queries.getSlot.get(uid);
    if (!st) return interaction.followUp({ content: '⏰ 세션이 만료됐습니다.', flags: 64 }).catch(() => {});
    const raw = interaction.fields.getTextInputValue('amount').replace(/[^0-9]/g, '');
    const amount = parseInt(raw, 10);
    if (!Number.isFinite(amount) || amount < MIN_BET || amount > MAX_BET) {
      return interaction.followUp({ content: `❌ ${MIN_BET}~${MAX_BET.toLocaleString()}P 사이로 입력하세요.`, flags: 64 }).catch(() => {});
    }
    queries.updateSlotBet.run(amount, uid);
    const row = queries.getSlot.get(uid);
    const game = eng.GAMES[row.game_id];
    await showLobby(interaction, uid, row, game, `💰 베팅이 **${fmtP(amount)}**(으)로 변경됐습니다.`, false);
  },

  // ── 방치/죽은 세션 스위퍼 (20초 주기, 전 길드) ──
  // 스핀/오토/FS 종료 시 updated_at 갱신 → 그 후 IDLE_SEC(60초) 무조작이면 자동 종료
  startSweeper(client) {
    setInterval(async () => {
      for (const gid of listGuildDbIds()) {
        await runWithGuild(gid, async () => {
          try {
            const now = Math.floor(Date.now() / 1000);
            const stale = queries.getStaleSlot.all(now - IDLE_SEC);
            for (const st of stale) {
              if (RUNNING.has(st.discord_id)) continue; // 살아있는 루프 (오토/FS는 스핀마다 갱신됨)
              if (st.fs_left > 0) {
                // 죽은 프리스핀 (크래시/재시작) → 헤드리스 정산
                const got = headlessFinishFs(st);
                console.log(`[Slot] 프리스핀 복구 정산: ${st.discord_id} +${got.toLocaleString()}P (${gid})`);
                await notifyExpired(client, st, `⏰ 중단된 프리스핀을 자동 정산했습니다: **+${got.toLocaleString()}P**`);
              } else if (st.mode !== 'idle') {
                queries.updateSlotMode.run('idle', st.discord_id); // 죽은 루프 → idle 복귀 (60초 뒤 종료 수순)
              } else {
                queries.deleteSlot.run(st.discord_id); // 1분 무조작 → 세션 자동 종료
                await notifyExpired(client, st, '⏰ 1분 동안 조작이 없어 세션이 자동 종료됐습니다. `/슬롯`으로 다시 시작!');
              }
            }
          } catch (e) { console.error('[Slot] 스위퍼 오류:', e.message); }
        });
      }
    }, 20000);
    console.log('[Slot] 세션 스위퍼 시작 (20초 주기, 무조작 ' + IDLE_SEC + '초 자동 종료)');
  },

  headlessFinishFs, // 테스트/외부 노출
};

async function notifyExpired(client, st, text) {
  if (!st.channel_id || !st.message_id) return;
  const ch = await client.channels.fetch(st.channel_id).catch(() => null);
  const m = ch ? await ch.messages.fetch(st.message_id).catch(() => null) : null;
  if (m) {
    const embed = new EmbedBuilder().setColor(0x94a3b8).setTitle('🎰 슬롯').setDescription(text).setTimestamp();
    await m.edit({ embeds: [embed], components: [], files: [] }).catch(() => {});
  }
}

// 대박 공개 알림: 배수 x50↑ & 순수익 5천P↑ 이면 지정 채널에 캔버스(최종 결과 그대로)+임베드 전송
// stake=실제 지출(스핀/오토=bet, 프리스핀 구매=cost), payoutP=획득, frame/hud/bigWin=유저가 본 최종 화면 그대로
// 대박 공지 채널 해석 (길드별 brag_channel, LEGACY만 상수 폴백/그 외 시스템채널)
async function resolveBragChannel(client, guildId) {
  const chId = runWithGuild(guildId, () => {
    const r = queries.getSetting.get('brag_channel');
    return (r && r.value) ? r.value : (guildId === LEGACY_GUILD ? BRAG_CHANNEL_ID : '');
  });
  let ch = chId ? await client.channels.fetch(chId).catch(() => null) : null;
  if (!ch && guildId) {
    const g = await client.guilds.fetch(guildId).catch(() => null);
    if (g) {
      ch = (g.systemChannel && g.systemChannel.permissionsFor(g.members.me)?.has('SendMessages'))
        ? g.systemChannel
        : g.channels.cache.find(c => c.type === 0 && c.permissionsFor(g.members.me)?.has('SendMessages'));
    }
  }
  return ch || null;
}

async function bragBigWin(client, guildId, uid, game, stake, payoutP, frame, hud, bigWin) {
  try {
    if (!stake || payoutP <= 0) return;
    const mult = payoutP / stake;
    const net  = payoutP - stake;
    if (mult < BRAG_MIN_MULT || net < BRAG_MIN_NET) return;
    const ch = await resolveBragChannel(client, guildId);
    if (!ch || typeof ch.send !== 'function') return;
    const buf  = drawSlotCanvas({ pink: (game && game.discord_id)==='1412364934347624491', bgId: (game && game.discord_id) || null,  game, frame, hud, spinning: false, bigWin });
    const file = new AttachmentBuilder(buf, { name: 'slot.png' });
    const tier = mult >= 100 ? '🌈 EPIC WIN' : '🟡 MEGA WIN';
    const multTxt = mult >= 10 ? Math.round(mult).toLocaleString() : mult.toFixed(1);
    const embed = new EmbedBuilder()
      .setColor(mult >= 100 ? 0xf472b6 : 0xfbbf24)
      .setTitle(`🎰 슬롯 대박 터짐! ${tier}`)
      .setDescription(`<@${uid}> 님이 **${game.emoji} ${game.name}**에서 크게 먹었어요! 🎉`)
      .addFields(
        { name: '💸 베팅', value: fmtP(stake), inline: true },
        { name: '🎁 획득', value: `**${fmtP(payoutP)}**`, inline: true },
        { name: '📈 배수', value: `**x${multTxt}**`, inline: true },
        { name: '💰 순수익', value: `**+${fmtP(net)}**`, inline: true },
      )
      .setImage('attachment://slot.png')
      .setFooter({ text: '/슬롯 으로 도전!' })
      .setTimestamp();
    await ch.send({ embeds: [embed], files: [file], allowedMentions: { parse: [] } })
      .catch(e => console.error('[Slot] 대박 공지 전송 실패:', e.message));
  } catch (e) {
    console.error('[Slot] 대박 공지 실패:', e.message);
  }
}
