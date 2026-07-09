'use strict';

const {
  SlashCommandBuilder, AttachmentBuilder,
} = require('discord.js');
const { queries } = require('../database');

// 이 명령어를 쓸 수 있는 유저 ID 화이트리스트
const ALLOWED_IDS = [
  '1513191828629884981',
  '1476855845454217399',
];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('수집')
    .setDescription('입장 48시간 이내 멤버 명단 수집 (지정 유저 전용)'),

  async execute(interaction) {
    // 화이트리스트 권한 체크
    if (!ALLOWED_IDS.includes(interaction.user.id)) {
      return interaction.reply({ content: '❌ 이 명령어를 사용할 권한이 없습니다.', flags: 64 }).catch(() => {});
    }

    try { await interaction.deferReply({ flags: 64 }); } catch { return; }

    const now = Date.now();
    const H48 = 48 * 60 * 60 * 1000;

    let members;
    try {
      members = await interaction.guild.members.fetch();
    } catch (e) {
      return interaction.editReply('❌ 멤버 목록을 불러오지 못했습니다: ' + (e.message || e)).catch(() => {});
    }

    // 입장 48h 이내 + 채팅 3회 미만인 멤버 (봇 제외)
    const matched = [...members.values()].filter(m => {
      if (m.user.bot) return false;
      const jt = m.joinedTimestamp;
      if (!jt) return false;
      if ((now - jt) > H48) return false;
      const row = queries.getNewMemberChat.get(m.user.id);
      return !row || row.count < 3;
    });

    // 입장 오래된 순(곧 48h 초과로 빠질 사람부터)
    matched.sort((a, b) => a.joinedTimestamp - b.joinedTimestamp);

    const count = matched.length;
    if (count === 0) {
      return interaction.editReply('📭 입장 48h 이내이면서 채팅 3회 미만인 멤버가 없습니다.').catch(() => {});
    }

    const names  = matched.map(m => m.user.username);
    const body   = names.join('\n');
    const header = `📥 수집 대상 (입장 48h 이내 + 채팅 3회 미만, 총 ${count}명)\n\n`;
    const full   = header + body;

    // 디스코드 메시지 길이 한계 → 넘치면 txt 첨부
    if (full.length <= 1900) {
      return interaction.editReply(full).catch(() => {});
    }

    const file = new AttachmentBuilder(Buffer.from(body, 'utf8'), { name: 'collect_48h.txt' });
    return interaction.editReply({
      content: header.trim() + '\n(명단이 길어 파일로 첨부합니다)',
      files: [file],
    }).catch(() => {});
  },
};
