'use strict';
// vc_* 인터랙션 라우터. index.js 영속 인터랙션 블록에서 호출(재시작해도 동작).
// 주의: 요청 수락/거절 버튼은 주인 DM에서 눌릴 수 있어 interaction.guild가 null일 수 있다.
//       → 항상 채널ID로 길드를 명시 해석하고, vdb는 명시 guildId로 접근(컨텍스트 비의존).
const { MessageFlags } = require('discord.js');
const vdb   = require('../voice/db');
const perms = require('../voice/permissions');

const EPHE = { flags: MessageFlags.Ephemeral };

async function fetchVoice(client, channelId) {
  let ch = client.channels.cache.get(channelId);
  if (!ch) ch = await client.channels.fetch(channelId).catch(() => null);
  return ch;
}

async function handle(interaction, ctxOrHandlerCtx) {
  const id = interaction.customId || '';

  // ── /음성설정 텍스트 안내문 모달 제출 ──
  if (id === 'vc_cfgtext_modal' && interaction.isModalSubmit()) {
    const val = interaction.fields.getTextInputValue('tpl');
    vdb.setSetting(interaction.guild.id, 'voice_text_template', val);
    return interaction.reply({ content: '텍스트채널 안내문 저장했다.', ...EPHE });
  }

  // ── 패널(채널설정/채널권한) — panel.js 로 위임 ──
  if (id.startsWith('vc_panel') || id.startsWith('vc_set_') || id.startsWith('vc_perm_')
      || id.startsWith('vc_modal_') || id.startsWith('vc_pick_')) {
    return require('../voice/panel').handle(interaction);
  }

  // ── LFM 입장 버튼: vc_join_<channelId> ──
  if (id.startsWith('vc_join_')) {
    const channelId = id.slice('vc_join_'.length);
    const ch = await fetchVoice(interaction.client, channelId);
    if (!ch) return interaction.reply({ content: '그 채널은 이제 없다.', ...EPHE });
    const temp = vdb.stmts(ch.guild.id).getTemp.get(ch.id);
    if (!temp) return interaction.reply({ content: '그 채널은 이제 임시채널이 아니다.', ...EPHE });
    try {
      await perms.permit(ch, interaction.user.id, false);
      vdb.stmts(ch.guild.id).setPerm.run(ch.id, interaction.user.id, 'user', 'permit');
    } catch (_) {}
    // 이미 다른 음성채널에 있으면 바로 이동 시도
    let moved = false;
    try {
      const gm = await ch.guild.members.fetch(interaction.user.id);
      if (gm.voice && gm.voice.channelId) { await gm.voice.setChannel(ch); moved = true; }
    } catch (_) {}
    return interaction.reply({ content: moved ? ('🔊 옮겨줬다 → <#' + ch.id + '>') : ('입장 허용했다. 들어와라 → <#' + ch.id + '>'), ...EPHE });
  }

  // ── 요청 수락: vc_reqok_<channelId>_<requesterId> ──
  if (id.startsWith('vc_reqok_') || id.startsWith('vc_reqno_')) {
    const ok = id.startsWith('vc_reqok_');
    const rest = id.slice((ok ? 'vc_reqok_' : 'vc_reqno_').length);
    const us = rest.lastIndexOf('_');
    const channelId   = rest.slice(0, us);
    const requesterId = rest.slice(us + 1);
    const ch = await fetchVoice(interaction.client, channelId);
    if (!ch) return interaction.update({ content: '그 채널은 이제 없다.', embeds: [], components: [] }).catch(() => interaction.reply({ content: '그 채널은 이제 없다.', ...EPHE }));
    const s = vdb.stmts(ch.guild.id);
    const temp = s.getTemp.get(ch.id);
    if (!temp) return interaction.update({ content: '그 채널은 이제 임시채널이 아니다.', embeds: [], components: [] }).catch(() => {});

    // 누른 사람이 주인인지 확인(관리자도 허용)
    const clicker = interaction.user.id;
    let isAdmin = false;
    try { const gm = await ch.guild.members.fetch(clicker); isAdmin = gm.permissions.has('ManageGuild'); } catch (_) {}
    if (temp.owner_id !== clicker && !isAdmin)
      return interaction.reply({ content: '이 채널 주인만 처리할 수 있다.', ...EPHE });

    if (ok) {
      try {
        await perms.permit(ch, requesterId, false);
        s.setPerm.run(ch.id, requesterId, 'user', 'permit');
      } catch (_) {}
      try { const u = await interaction.client.users.fetch(requesterId); await u.send('✅ <#' + ch.id + '> 입장 수락됐다. 들어와라.'); } catch (_) {}
      await interaction.update({ content: '✅ <@' + requesterId + '> 수락함.', embeds: [], components: [] }).catch(() => {});
    } else {
      try { const u = await interaction.client.users.fetch(requesterId); await u.send('❌ <#' + ch.id + '> 입장 요청이 거절됐다.'); } catch (_) {}
      await interaction.update({ content: '❌ <@' + requesterId + '> 거절함.', embeds: [], components: [] }).catch(() => {});
    }
    return;
  }

  return interaction.reply({ content: '모르는 버튼이다.', ...EPHE }).catch(() => {});
}

module.exports = { handle };
