'use strict';

// ─────────────────────────────────────────────────────────────
//  봇 신규 서버 온보딩 (임대 / 라이센스 구조)
//  - 봇이 새 서버에 초대되면 호출 (index.js guildCreate)
//  - guild_id 자동수집은 index.js enterGuild()가 담당(길드 DB 준비)
//  - 여기서는 라이센스 상태를 판정해, 미등록/만료면 공개 채널에 안내 발송
// ─────────────────────────────────────────────────────────────

const { EmbedBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const license = require('./license');
const { getGuildBundle } = require('./database');

// 새 서버에 칭호 강화권/리롤권 가격 레코드 준비(없을 때만).
// /칭호강화·/칭호리롤 의 priceOf(title-ops.js)가 이 shop_items.price 를 읽는다(없으면 fallback 5000/3000).
// is_enabled=0 이라 판매목록엔 안 뜨지만 exe 상점탭엔 '비활성'으로 떠서 서버별 가격 조정 가능.
function ensureTitleOpItems(guildId) {
  try {
    const { db } = getGuildBundle(guildId);
    const cnt = db.prepare("SELECT COUNT(*) c FROM shop_items WHERE item_type IN ('title_enhance','title_reroll')").get().c;
    if (cnt > 0) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const ins = db.prepare("INSERT INTO shop_items (name,description,price,item_type,is_enabled,created_at) VALUES (?,?,?,?,0,?)");
    ins.run('칭호 강화권', '보유한 커스텀 칭호에 능력을 1종 추가합니다 (확률 강화 · 최대 3종)', 5000, 'title_enhance', nowSec);
    ins.run('칭호 리롤권', '커스텀 칭호의 배지·능력을 통째로 다시 굴립니다 (전설 노리기!)', 3000, 'title_reroll', nowSec);
    console.log(`[GuildJoin] ${guildId} 칭호 강화/리롤 가격 레코드 생성`);
  } catch (e) {
    console.error('[GuildJoin] 칭호템 준비 실패:', e.message);
  }
}

// 안내를 보낼 채널 선정: 시스템 채널 우선 → 봇이 보낼 수 있는 첫 텍스트 채널
function pickChannel(guild) {
  const me = guild.members.me;
  if (!me) return null;
  const canSend = (ch) => !!ch
    && ch.type === ChannelType.GuildText
    && ch.viewable
    && ch.permissionsFor(me)?.has(PermissionFlagsBits.SendMessages);

  if (guild.systemChannel && canSend(guild.systemChannel)) return guild.systemChannel;
  return guild.channels.cache
    .filter((c) => canSend(c))
    .sort((a, b) => a.rawPosition - b.rawPosition)
    .first() || null;
}

function buildGuideEmbed(guild) {
  return new EmbedBuilder()
    .setColor(0xf1c40f)
    .setTitle('🎰 봇을 초대해 주셔서 감사합니다')
    .setDescription([
      '이 서버는 아직 **라이센스가 등록되지 않았습니다.**',
      '라이센스를 등록해야 카지노·경제 기능을 사용할 수 있습니다.',
      '',
      '**등록 방법**',
      '> 서버 관리자가 `/라이센스 등록 코드:<발급코드>` 를 실행하세요.',
      '',
      '라이센스 코드가 없다면 관리자에게 문의해 발급받아 주세요.',
    ].join('\n'))
    .addFields(
      { name: '📋 서버 ID', value: `\`${guild.id}\``, inline: true },
      { name: '🔑 상태', value: '⚠️ 미등록', inline: true },
    )
    .setFooter({ text: '라이센스 등록 후 모든 기능이 활성화됩니다' })
    .setTimestamp();
}

async function onGuildCreate(guild) {
  try {
    console.log(`[GuildJoin] 봇 초대됨: ${guild.name} (${guild.id}) 멤버 ${guild.memberCount ?? '?'}`);

    // 칭호 강화/리롤 가격 레코드 준비 (라이센스 여부와 무관하게 미리 세팅)
    ensureTitleOpItems(guild.id);

    // 이미 사용 가능(화이트리스트/활성 라이센스)이면 안내 불필요
    let ev;
    try { ev = license.evaluate(guild.id); }
    catch (e) { console.error('[GuildJoin] 라이센스 판정 실패:', e.message); ev = { allowed: false }; }
    if (ev.allowed) {
      console.log(`[GuildJoin] ${guild.id} 이미 사용가능(${ev.reason}) → 안내 생략`);
      return;
    }

    const channel = pickChannel(guild);
    if (!channel) {
      console.log(`[GuildJoin] ${guild.id} 안내 보낼 채널 없음(권한 부족)`);
      return;
    }
    await channel.send({ embeds: [buildGuideEmbed(guild)] })
      .then(() => console.log(`[GuildJoin] ${guild.id} 미등록 안내 전송 → #${channel.name}`))
      .catch((e) => console.error('[GuildJoin] 안내 전송 실패:', e.message));
  } catch (e) {
    console.error('[GuildJoin] onGuildCreate 오류:', e.message);
  }
}

module.exports = { onGuildCreate };
