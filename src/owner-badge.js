// src/owner-badge.js — 봇 소유자(오너)가 친 상호작용 응답에 소유자 표식 자동 주입.
//  · 임베드: 상단 author 에 '👑 봇 소유자' + 아바타
//  · 게임 캔버스(블랙잭/가위바위보): 프사 배경 워터마크 + 우하단 OWNER (owner-watermark 화이트리스트)
// interactionCreate 진입부에서 오너면 applyOwnerBadge(interaction) 1회 호출.
// reply/editReply/followUp/update 를 감싸(몽키패치) 전송 직전 처리. 개별 명령 코드는 무수정.

const { AttachmentBuilder } = require('discord.js');
const { stampOwnerWatermark, WATERMARK_FILES } = require('./owner-watermark');

const OWNER_ID = '1476855845454217399';
const BADGE_NAME = '👑 봇 소유자';

function applyOwnerBadge(interaction) {
  if (!interaction || interaction._ownerBadgeWrapped) return; // 중복 래핑 방지
  interaction._ownerBadgeWrapped = true;

  let avatarURL;
  try { avatarURL = interaction.user.displayAvatarURL({ extension: 'png', size: 128 }); } catch { avatarURL = undefined; }

  // 임베드 author 뱃지 (동기) — 이미 author 있으면 스킵
  const injectEmbeds = (options) => {
    if (!options || typeof options === 'string' || !Array.isArray(options.embeds)) return;
    for (const e of options.embeds) {
      if (!e || typeof e !== 'object') continue;
      if (typeof e.setAuthor === 'function') {
        if (!e.data || !e.data.author) e.setAuthor({ name: BADGE_NAME, iconURL: avatarURL });
      } else if (!e.author) {
        e.author = { name: BADGE_NAME, icon_url: avatarURL };
      }
    }
  };

  // 게임 캔버스 워터마크 (비동기) — 화이트리스트 파일명만, 실패 시 원본 유지
  const injectFiles = async (options) => {
    if (!options || typeof options === 'string' || !Array.isArray(options.files) || !avatarURL) return;
    for (let i = 0; i < options.files.length; i++) {
      const f = options.files[i];
      const name = f && f.name;
      if (!name || !WATERMARK_FILES.has(name)) continue;
      const buf = (f.attachment instanceof Buffer) ? f.attachment : (Buffer.isBuffer(f) ? f : null);
      if (!buf) continue;
      try {
        const stamped = await stampOwnerWatermark(buf, avatarURL);
        options.files[i] = new AttachmentBuilder(stamped, { name });
      } catch (e) { /* 실패 시 원본 그대로 두어 게임이 깨지지 않게 */ }
    }
  };

  for (const m of ['reply', 'editReply', 'followUp', 'update']) {
    const orig = interaction[m];
    if (typeof orig !== 'function') continue;
    interaction[m] = async function (options) {
      try { injectEmbeds(options); await injectFiles(options); } catch (e) { /* 주입 실패해도 응답은 나가게 */ }
      return orig.call(this, options);
    };
  }
}

module.exports = { applyOwnerBadge, OWNER_ID };
