'use strict';

// ─── 오너 탐아권(타임아웃권) 면제 ───
// 지정 계정은 설정된 만료시각(owner_timeout_immune_until, epoch秒)까지
// 잭팟/복권에서 타임아웃권 당첨 대상에서 제외. 만료 후 자동 원복(설정만 만료).
const { queries } = require('./database');

const OWNER_ID = '1476855845454217399';

function ownerTimeoutImmune(discordId) {
  if (discordId !== OWNER_ID) return false;
  const row = queries.getSetting.get('owner_timeout_immune_until');
  if (!row || !row.value) return false;
  return parseInt(row.value, 10) > Math.floor(Date.now() / 1000);
}

module.exports = { ownerTimeoutImmune, OWNER_ID };
