'use strict';
// 타임아웃권 사용 로그: DB 기록 + 설정된 로그채널로 임베드 전송
// - DB: 현재 길드 게임 DB의 timeout_log 테이블 (queries.logTimeout)
// - 채널: bot_settings.timeout_log_channel 에 채널ID가 있으면 그 채널로 전송
const { queries } = require('./database');
const { EmbedBuilder } = require('discord.js');

const COLOR = { timeout: 0xed4245, defended: 0x5865f2, partial: 0xff9900, failed: 0x808080 };
const RESULT_LABEL = { timeout: '⏱️ 타임아웃 적용', defended: '🛡️ 방어됨', partial: '😱 부분방어', failed: '❌ 실패' };

// DB에만 한 건 기록
function recordDB(interaction, { executor, target, type, result, duration, detail }) {
  try {
    queries.logTimeout.run(
      interaction.channelId || null,
      executor.id, executor.username || executor.tag || '',
      target.id, target.username || target.tag || '',
      type, result || 'timeout', duration || '', detail || '', Date.now(),
    );
  } catch (e) { console.error('[timeout-log] DB 기록 실패:', e.message); }
}

// 설정된 로그채널로 임베드 전송 (없으면 조용히 스킵)
async function sendToLogChannel(interaction, embed) {
  try {
    const row = queries.getSetting.get('timeout_log_channel');
    const chId = row && row.value;
    if (!chId) return;
    const ch = await interaction.client.channels.fetch(chId).catch(() => null);
    if (!ch || typeof ch.send !== 'function') return;
    await ch.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
  } catch (e) { console.error('[timeout-log] 채널 전송 실패:', e.message); }
}

// 단건(갈): DB 기록 + 채널 임베드
async function logTimeout(interaction, info) {
  const { executor, target, type, result, duration, detail } = info;
  recordDB(interaction, info);
  const embed = new EmbedBuilder()
    .setColor(COLOR[result] ?? 0x2b2d31)
    .setAuthor({ name: '타임아웃권 사용 로그' })
    .setDescription(
      `**실행자:** <@${executor.id}> \`${executor.username || executor.id}\`\n` +
      `**대상:** <@${target.id}> \`${target.username || target.id}\`\n` +
      `**종류:** ${type}\n` +
      `**결과:** ${RESULT_LABEL[result] || result}${duration ? ` (${duration})` : ''}\n` +
      `**사용 채널:** <#${interaction.channelId}>` +
      (detail ? `\n**비고:** ${detail}` : ''),
    )
    .setFooter({ text: `실행자 ${executor.id} · 대상 ${target.id}` })
    .setTimestamp(Date.now());
  await sendToLogChannel(interaction, embed);
}

// 난사: victim별 DB 기록 + 요약 임베드 1건 채널 전송
async function logNansa(interaction, { executor, ammoLabel, victims }) {
  // victims: [{ id, username, result('timeout'|'defended'|'failed'), duration }]
  for (const v of victims) {
    recordDB(interaction, {
      executor,
      target: { id: v.id, username: v.username },
      type: '난사',
      result: v.result,
      duration: v.duration || '',
      detail: `탄약 ${ammoLabel}`,
    });
  }
  const hit = victims.filter(v => v.result === 'timeout');
  const blocked = victims.filter(v => v.result === 'defended');
  const failed = victims.filter(v => v.result === 'failed');
  const list = victims.map(v => {
    const mark = v.result === 'timeout' ? '⏱️' : v.result === 'defended' ? '🛡️' : '❌';
    return `${mark} <@${v.id}> \`${v.username || v.id}\``;
  }).join('\n');
  const embed = new EmbedBuilder()
    .setColor(0xed4245)
    .setAuthor({ name: '타임아웃권 사용 로그 (난사)' })
    .setDescription(
      `**실행자:** <@${executor.id}> \`${executor.username || executor.id}\`\n` +
      `**사용 채널:** <#${interaction.channelId}>\n` +
      `**결과:** 명중 ${hit.length} · 방어 ${blocked.length}${failed.length ? ` · 실패 ${failed.length}` : ''} (탄약 ${ammoLabel})\n\n` +
      list.slice(0, 3500),
    )
    .setFooter({ text: `실행자 ${executor.id}` })
    .setTimestamp(Date.now());
  await sendToLogChannel(interaction, embed);
}

module.exports = { logTimeout, logNansa };
