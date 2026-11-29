'use strict';

// 상점 패널 (멀티테넌트, 자동 갱신)
//  - 채널에 고정되는 상점 안내 메시지. 현재 판매 품목과 현황(오늘 남은 장수/재고)을 표시.
//  - 통합복권(쿠지)은 이름/가격/남은 장수만 노출 — 내부 확률표(prize_config)는 미공개.
//  - [🛒 상점 열기] 버튼은 index.js 의 영속 핸들러(shop_open)가 처리 → 누른 사람에게만 구매 메뉴.
//  - bank-panel.js 패턴을 그대로 따름(길드별 채널/메시지 ID 를 bot_settings 에 저장).

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { queries, runWithGuild, currentGuild, listGuildDbIds } = require('./database');
const lottery = require('./lottery');

const CHANNEL_KEY = 'shop_panel_channel';     // 길드별: 상점 패널 채널 ID
const MSG_KEY     = 'shop_panel_message_id';  // 길드별: 상점 패널 메시지 ID
const REFRESH_MS  = 60_000;                   // 현황(하루한정 남은 장수)만 변해서 60초면 충분

const TYPE_LABEL = { general: '일반', timeout: '⏱️ 타임아웃', defense: '🛡️ 방어', lottery: '🎟️ 복권', role_lottery: '🎭 역할복권', unified: '🎰 복권', title_enhance: '⚔️ 칭호 강화권', title_reroll: '🎲 칭호 리롤권' };
const LOTTERY_TYPES = new Set(['lottery', 'role_lottery', 'unified']);

let _client = null;
let _timer  = null;
const _messages  = new Map(); // guildId → message
const _debounces = new Map(); // guildId → timer

// ── 현재 컨텍스트(길드) 기준 상점 임베드 ──
function buildEmbed() {
  const disabledRow = queries.getSetting.get('shop_enabled');
  const disabled    = disabledRow && disabledRow.value === '0';

  const items = queries.getShopItems.all().filter(i => i.item_type !== 'admin');

  const lines = items.map(item => {
    const typeLabel = TYPE_LABEL[item.item_type] || item.item_type;
    if (LOTTERY_TYPES.has(item.item_type)) {
      const rem     = lottery.remainingToday(item);
      const remText = rem === Infinity ? '무제한' : `오늘 ${rem.toLocaleString()}장 남음`;
      let holders = '';
      if ((item.item_type === 'role_lottery' || item.item_type === 'unified') && item.role_id && (parseInt(item.role_max_holders) || 0) > 0) {
        holders = ` · 👥 ${lottery.countRoleHolders(item.role_id)}/${item.role_max_holders}명`;
      }
      return `**${item.name}** — ${typeLabel} · **${item.price.toLocaleString()}P** · ${remText}${holders}`;
    }
    const durText   = item.item_type === 'timeout' && item.duration_minutes ? ` (${item.duration_minutes}분)` : '';
    const stockText = item.stock === -1 ? '무제한' : `재고 ${item.stock}개`;
    return `**${item.name}**${durText} — ${typeLabel} · **${item.price.toLocaleString()}P** · ${stockText}`;
  });

  // 태그 보너스 안내
  const tagEnabled = queries.getSetting.get('tag_bonus_enabled');
  const tagMult    = queries.getSetting.get('tag_bonus_multiplier');
  const tagText    = (tagEnabled && tagEnabled.value === '1')
    ? `\n\n🏷️ 서버 태그 보유 시 포인트 **${tagMult && tagMult.value ? tagMult.value : '1.5'}배** 적립!`
    : '';

  const header = disabled
    ? '🔒 상점이 현재 **비활성화** 상태예요.'
    : '아래 **🛒 상점 열기** 버튼을 누르면 나만 보이는 구매 메뉴가 떠요.';

  const body = lines.length
    ? `${header}\n\n**📦 판매 중인 품목**\n${lines.join('\n')}${tagText}`
    : `${header}\n\n📭 현재 판매 중인 품목이 없어요.`;

  return new EmbedBuilder()
    .setColor(0xFEE75C)
    .setTitle('🛒 상점')
    .setDescription(body)
    .setFooter({ text: '현황은 1분마다 자동 갱신돼요' })
    .setTimestamp();
}

function buildButtons() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('shop_open').setLabel('🛒 상점 열기').setStyle(ButtonStyle.Primary),
    ),
  ];
}

function panelChannelId() { const r = queries.getSetting.get(CHANNEL_KEY); return r && r.value ? r.value : null; }

async function _sendOrFetch(gid) {
  const channelId = runWithGuild(gid, panelChannelId);
  if (!channelId) return;
  let fetchErr = null;
  const ch = await _client.channels.fetch(channelId).catch((e) => { fetchErr = e; return null; });
  if (!ch) {
    if (fetchErr && [10003 /*Unknown Channel*/, 50001 /*Missing Access*/].includes(fetchErr.code)) {
      console.error(`[ShopPanel] ${gid} 죽은 채널 자동 해제: ${channelId} (${fetchErr.message})`);
      runWithGuild(gid, () => { try { queries.setSetting.run(CHANNEL_KEY, ''); queries.setSetting.run(MSG_KEY, ''); } catch (_) {} });
      _messages.delete(gid);
    } else {
      console.error(`[ShopPanel] ${gid} 채널 못찾음: ${channelId}${fetchErr ? ': ' + fetchErr.message : ''}`);
    }
    return;
  }

  const savedId = runWithGuild(gid, () => { const r = queries.getSetting.get(MSG_KEY); return r && r.value ? r.value : null; });
  if (savedId) {
    const msg = await ch.messages.fetch(savedId).catch(() => null);
    if (msg && msg.author.id === _client.user.id) { _messages.set(gid, msg); return; }
  }
  const payload = runWithGuild(gid, () => ({ embeds: [buildEmbed()], components: buildButtons() }));
  const msg = await ch.send(payload);
  _messages.set(gid, msg);
  runWithGuild(gid, () => queries.setSetting.run(MSG_KEY, msg.id));
  console.log(`[ShopPanel] ${gid} 패널 신규 생성: ${msg.id}`);
}

async function _edit(gid) {
  const msg = _messages.get(gid);
  if (!msg) return;
  try {
    const payload = runWithGuild(gid, () => ({ content: '', embeds: [buildEmbed()], components: buildButtons() }));
    await msg.edit(payload);
  } catch (e) { console.error(`[ShopPanel] ${gid} 편집 실패:`, e.message); _messages.delete(gid); }
}

function _activeGuilds() {
  const out = [];
  for (const gid of listGuildDbIds()) {
    try { if (runWithGuild(gid, panelChannelId)) out.push(gid); } catch (_) {}
  }
  return out;
}

async function _cycle() {
  for (const gid of _activeGuilds()) {
    if (!_messages.get(gid)) await _sendOrFetch(gid);
    await _edit(gid);
  }
}

async function init(client) {
  _client = client;
  await _cycle();
  _timer = setInterval(() => { _cycle().catch(() => {}); }, REFRESH_MS);
  console.log('[ShopPanel] 상점 패널 시작 (멀티테넌트, 60초 자동 갱신)');
}

// 이벤트 발생 길드(현재 컨텍스트)의 패널만 debounce 갱신 (구매 등으로 현황 즉시 반영)
function refresh() {
  const gid = currentGuild();
  if (!gid || _debounces.get(gid)) return;
  _debounces.set(gid, setTimeout(async () => {
    _debounces.delete(gid);
    try {
      if (!_messages.get(gid)) await _sendOrFetch(gid);
      await _edit(gid);
    } catch (_) {}
  }, 3000));
}

// 패널 채널 지정 (현재 컨텍스트 길드)
async function setChannel(guildId, channelId) {
  runWithGuild(guildId, () => queries.setSetting.run(CHANNEL_KEY, String(channelId)));
  _messages.delete(guildId);
  if (_client) { await _sendOrFetch(guildId); await _edit(guildId); }
  return true;
}

function stop() {
  if (_timer) { clearInterval(_timer); _timer = null; }
  for (const t of _debounces.values()) clearTimeout(t);
  _debounces.clear();
}

module.exports = { init, stop, refresh, setChannel };
