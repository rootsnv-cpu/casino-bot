'use strict';

// ─────────────────────────────────────────────────────────────
//  서버별 브랜딩 (화이트라벨)
//  - 봇 아바타는 디스코드 제약상 글로벌 1개뿐 → 서버별 불가.
//  - 대신 서버별: 봇 닉네임 + 임베드 author(이름/로고) + 소개문.
//  - 설정값은 각 서버 bot_settings(길드별 DB)에 저장 → 현재 컨텍스트 기준 자동 적용.
// ─────────────────────────────────────────────────────────────

const { queries } = require('./database');

function gv(key) {
  const r = queries.getSetting.get(key);
  return (r && r.value != null) ? r.value : '';
}

// 현재 컨텍스트(길드)의 브랜딩 설정
function getBrand() {
  return {
    name: gv('brand_name'),
    logo: gv('brand_logo'),
    desc: gv('brand_desc'),
  };
}

function setBrand({ name, logo, desc }) {
  if (name !== undefined && name !== null) queries.setSetting.run('brand_name', String(name));
  if (logo !== undefined && logo !== null) queries.setSetting.run('brand_logo', String(logo));
  if (desc !== undefined && desc !== null) queries.setSetting.run('brand_desc', String(desc));
}

function clearBrand() {
  queries.setSetting.run('brand_name', '');
  queries.setSetting.run('brand_logo', '');
  queries.setSetting.run('brand_desc', '');
}

// 임베드에 브랜드 author(이름+로고) 적용. 기존 title/footer는 건드리지 않음.
function applyBrand(embed) {
  try {
    const b = getBrand();
    if (b.name || b.logo) {
      const author = { name: b.name || '🎰 카지노' };
      if (b.logo && /^https?:\/\//.test(b.logo)) author.iconURL = b.logo;
      embed.setAuthor(author);
    }
  } catch (_) { /* 브랜딩 실패는 본문에 영향 없음 */ }
  return embed;
}

module.exports = { getBrand, setBrand, clearBrand, applyBrand };
