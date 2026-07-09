'use strict';

const { EmbedBuilder } = require('discord.js');

const STICKY_CHANNEL_ID = '1513554970992181345';
const COOLDOWN_MS = 5000;

let lastStickyId = null;
let lastPostedAt = 0;

function buildStickyEmbed() {
  return new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle('💸 포인트가 부족하다면?')
    .addFields(
      {
        name: '🪙 /뽀찌',
        value: '하루 최대 **5회** · 회당 **30,000P** 무료 지급!',
        inline: false,
      },
      {
        name: '💳 /대출',
        value: '유저 간 대출로 포인트를 빌리세요!',
        inline: false,
      },
      {
        name: '🏦 대출은?',
        value: '<#1523149889515552769> — 버튼 한 번으로 즉시 셀프 대출! (신용등급별 한도·이자)',
        inline: false,
      },
      {
        name: '🏦 관리자 대출 문의',
        value: '유저 대출이 후달린다면 관리자에게 문의!\n운영기금으로 직접 대출해드립니다.',
        inline: false,
      },
      {
        name: '─────────────────────',
        value: '**💰 포인트 사용처**',
        inline: false,
      },
      {
        name: '📤 /송금',
        value: '다른 유저에게 포인트 송금',
        inline: true,
      },
      {
        name: '🛒 /상점',
        value: '탐아권 · 방어권 · 복권 구매',
        inline: true,
      },
      {
        name: '⚡ /부스트',
        value: '24h 적립률 3배 부스트',
        inline: true,
      },
      {
        name: '🃏 /블랙잭',
        value: '블랙잭 베팅',
        inline: true,
      },
      {
        name: '✂️ /가위바위보',
        value: '가위바위보 베팅',
        inline: true,
      },
    )
    .setFooter({ text: '자동 공지 | 채팅 시 갱신됩니다' })
    .setTimestamp();
}

async function initSticky(client) {
  try {
    const channel = await client.channels.fetch(STICKY_CHANNEL_ID);
    if (!channel) return;
    const messages = await channel.messages.fetch({ limit: 10 });
    const botSticky = messages.find(m =>
      m.author.id === client.user.id &&
      m.embeds.length > 0 &&
      m.embeds[0]?.data?.title === '💸 포인트가 부족하다면?'
    );
    if (botSticky) {
      // 내용이 바뀌었으니 기존 삭제 후 새로 전송
      await botSticky.delete().catch(() => {});
      const sent = await channel.send({ embeds: [buildStickyEmbed()] });
      lastStickyId = sent.id;
      lastPostedAt = Date.now();
      console.log('[Sticky] 내용 갱신 재전송:', sent.id);
    } else {
      const sent = await channel.send({ embeds: [buildStickyEmbed()] });
      lastStickyId = sent.id;
      lastPostedAt = Date.now();
      console.log('[Sticky] 초기 전송:', sent.id);
    }
  } catch (e) {
    console.error('[Sticky] init error:', e);
  }
}

async function handleStickyMessage(msg) {
  if (msg.channelId !== STICKY_CHANNEL_ID) return;
  // 스티키 자기 자신만 스킵 (봇 전체 스킵 X — 게임결과/잭팟 등도 갱신 트리거)
  if (msg.embeds?.[0]?.data?.title === '💸 포인트가 부족하다면?') return;

  const now = Date.now();
  if (now - lastPostedAt < COOLDOWN_MS) return;

  try {
    if (lastStickyId) {
      const old = await msg.channel.messages.fetch(lastStickyId).catch(() => null);
      if (old) await old.delete().catch(() => {});
    }
    const sent = await msg.channel.send({ embeds: [buildStickyEmbed()] });
    lastStickyId = sent.id;
    lastPostedAt = Date.now();
    console.log('[Sticky] 갱신:', sent.id, '← 트리거:', msg.author.username);
  } catch (e) {
    console.error('[Sticky] handle error:', e);
  }
}

module.exports = { initSticky, handleStickyMessage };
