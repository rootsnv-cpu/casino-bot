'use strict';
// /음성 — 임시 음성채널 주인용 명령어. 전부 ephemeral, 반말.
// 로직은 src/voice/actions.js 에 있고 여기선 옵션 뽑아서 호출만 한다.
const { SlashCommandBuilder, MessageFlags, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const common  = require('../voice/common');
const actions = require('../voice/actions');
const vdb     = require('../voice/db');

const EPHE = { flags: MessageFlags.Ephemeral };

const REGIONS = [
  { name: '자동', value: 'auto' },
  { name: '일본', value: 'japan' },
  { name: '한국', value: 'south-korea' },
  { name: '홍콩', value: 'hongkong' },
  { name: '싱가포르', value: 'singapore' },
  { name: '인도', value: 'india' },
  { name: '미국 서부', value: 'us-west' },
  { name: '미국 동부', value: 'us-east' },
  { name: '미국 중부', value: 'us-central' },
  { name: '유럽(로테르담)', value: 'rotterdam' },
  { name: '시드니', value: 'sydney' },
  { name: '브라질', value: 'brazil' },
];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('음성')
    .setDescription('임시 음성채널 설정 (채널 주인용)')
    .setDMPermission(false)
    .addSubcommand(s => s.setName('이름').setDescription('채널 이름 변경')
      .addStringOption(o => o.setName('이름').setDescription('새 채널 이름').setRequired(true).setMaxLength(100)))
    .addSubcommand(s => s.setName('인원').setDescription('인원 제한 (0=무제한)')
      .addIntegerOption(o => o.setName('숫자').setDescription('0~99').setRequired(true).setMinValue(0).setMaxValue(99)))
    .addSubcommand(s => s.setName('잠금').setDescription('아무나 못 들어오게 잠그기'))
    .addSubcommand(s => s.setName('잠금해제').setDescription('잠금 풀기'))
    .addSubcommand(s => s.setName('허용').setDescription('특정 유저/역할 입장 허용')
      .addMentionableOption(o => o.setName('대상').setDescription('유저 또는 역할').setRequired(true)))
    .addSubcommand(s => s.setName('차단').setDescription('특정 유저/역할 입장 금지 (+내보내기)')
      .addMentionableOption(o => o.setName('대상').setDescription('유저 또는 역할').setRequired(true)))
    .addSubcommand(s => s.setName('가져오기').setDescription('주인이 없을 때 주인 자리 가져가기'))
    .addSubcommand(s => s.setName('상태').setDescription('음성채널 상태 메시지 설정 (비우면 지움)')
      .addStringOption(o => o.setName('문구').setDescription('최대 200자 (비우면 해제)').setRequired(false).setMaxLength(200)))
    .addSubcommand(s => s.setName('구인').setDescription('구인 채널에 같이 할 사람 구함 글 올리기'))
    .addSubcommand(s => s.setName('텍스트').setDescription('이 음성채널 사람만 보이는 임시 텍스트채널 생성'))
    .addSubcommand(s => s.setName('비트레이트').setDescription('음질(kbps) 설정')
      .addIntegerOption(o => o.setName('kbps').setDescription('8~384').setRequired(true).setMinValue(8).setMaxValue(384)))
    .addSubcommand(s => s.setName('숨기기').setDescription('채널 안 보이게 숨기기'))
    .addSubcommand(s => s.setName('보이기').setDescription('다시 보이게'))
    .addSubcommand(s => s.setName('초대').setDescription('유저 허용 + 초대 DM 보내기')
      .addUserOption(o => o.setName('유저').setDescription('초대할 사람').setRequired(true))
      .addStringOption(o => o.setName('메시지').setDescription('같이 보낼 메시지').setRequired(false).setMaxLength(200)))
    .addSubcommand(s => s.setName('nsfw').setDescription('연령제한 켜기/끄기')
      .addBooleanOption(o => o.setName('설정').setDescription('켜기=true').setRequired(true)))
    .addSubcommand(s => s.setName('넘기기').setDescription('채널에 있는 다른 사람한테 주인 넘기기')
      .addUserOption(o => o.setName('유저').setDescription('새 주인').setRequired(true)))
    .addSubcommand(s => s.setName('지역').setDescription('음성 서버 지역 변경')
      .addStringOption(o => o.setName('지역').setDescription('지역 선택').setRequired(true).addChoices(...REGIONS)))
    .addSubcommand(s => s.setName('요청').setDescription('잠긴 임시채널 주인한테 입장 요청')
      .addChannelOption(o => o.setName('음성채널').setDescription('들어가고 싶은 채널').setRequired(true))),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    // 요청은 다른 채널 대상이라 별도 흐름.
    if (sub === '요청') return doRequest(interaction);

    const featureMap = {
      이름: '이름', 인원: '인원', 잠금: '잠금', 잠금해제: '잠금', 허용: '허용', 차단: '허용',
      가져오기: '가져오기', 상태: '상태', 구인: '구인', 텍스트: '텍스트', 비트레이트: '비트레이트',
      숨기기: '숨기기', 보이기: '숨기기', 초대: '초대', nsfw: 'nsfw', 넘기기: '넘기기', 지역: '지역',
    };
    const ctx = common.resolveCtx(interaction, {
      requireOwner: sub !== '가져오기',
      feature: featureMap[sub],
    });
    if (ctx.error) return interaction.reply({ content: ctx.error, ...EPHE });

    await interaction.deferReply(EPHE);
    try {
      let msg;
      switch (sub) {
        case '이름':     msg = await actions.rename(ctx, interaction.options.getString('이름')); break;
        case '인원':     msg = await actions.limit(ctx, interaction.options.getInteger('숫자')); break;
        case '잠금':     msg = await actions.lock(ctx); break;
        case '잠금해제': msg = await actions.unlock(ctx); break;
        case '허용': {
          const t = interaction.options.getMentionable('대상');
          msg = await actions.permit(ctx, t.id, ctx.guild.roles.cache.has(t.id));
          break;
        }
        case '차단': {
          const t = interaction.options.getMentionable('대상');
          msg = await actions.reject(ctx, t.id, ctx.guild.roles.cache.has(t.id));
          break;
        }
        case '가져오기': msg = await actions.claim(ctx); break;
        case '상태':     msg = await actions.status(ctx, interaction.options.getString('문구') || ''); break;
        case '구인':     msg = await actions.lfm(ctx); break;
        case '텍스트':   msg = await actions.text(ctx); break;
        case '비트레이트': msg = await actions.bitrate(ctx, interaction.options.getInteger('kbps')); break;
        case '숨기기':   msg = await actions.ghost(ctx); break;
        case '보이기':   msg = await actions.unghost(ctx); break;
        case '초대':     msg = await actions.invite(ctx, interaction.options.getUser('유저').id, interaction.options.getString('메시지')); break;
        case 'nsfw':     msg = await actions.nsfw(ctx, interaction.options.getBoolean('설정')); break;
        case '넘기기':   msg = await actions.transfer(ctx, interaction.options.getUser('유저').id); break;
        case '지역': {
          const v = interaction.options.getString('지역');
          msg = await actions.region(ctx, v === 'auto' ? null : v);
          break;
        }
        default: msg = '모르는 명령이다.';
      }
      try { require('../voice/log').command(ctx.guild, ctx.member, sub, ctx.channel); } catch (_) {}
      await interaction.editReply(msg);
    } catch (e) {
      await interaction.editReply('안 됐다: ' + e.message);
    }
  },
};

// 잠긴 임시채널 주인한테 입장 요청 — 주인에게 DM(수락/거절 버튼).
async function doRequest(interaction) {
  const guild = interaction.guild;
  if (!common.featureEnabled(guild.id, '요청'))
    return interaction.reply({ content: '이 기능은 지금 꺼져 있다.', ...EPHE });
  const ch = interaction.options.getChannel('음성채널');
  const s = vdb.stmts(guild.id);
  const temp = ch ? s.getTemp.get(ch.id) : null;
  if (!temp) return interaction.reply({ content: '그건 임시 음성채널이 아니다.', ...EPHE });
  if (temp.owner_id === interaction.user.id) return interaction.reply({ content: '네 방이잖아.', ...EPHE });
  if (!temp.locked && !temp.hidden) return interaction.reply({ content: '그 채널 잠겨있지 않다. 그냥 들어가라.', ...EPHE });

  await interaction.deferReply(EPHE);
  const embed = new EmbedBuilder()
    .setTitle('🔔 입장 요청')
    .setDescription('<@' + interaction.user.id + '> 님이 **' + ch.name + '** 에 들어오고 싶어한다.')
    .setColor(0xD8C79B);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('vc_reqok_' + ch.id + '_' + interaction.user.id).setLabel('수락').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('vc_reqno_' + ch.id + '_' + interaction.user.id).setLabel('거절').setStyle(ButtonStyle.Danger),
  );
  let delivered = false;
  try {
    const owner = await interaction.client.users.fetch(temp.owner_id);
    await owner.send({ embeds: [embed], components: [row] });
    delivered = true;
  } catch (_) { /* DM 막힘 → 채널 폴백 */ }
  if (!delivered) {
    try { await ch.send({ content: '<@' + temp.owner_id + '>', embeds: [embed], components: [row] }); delivered = true; } catch (_) {}
  }
  await interaction.editReply(delivered ? '요청 보냈다. 주인이 수락하면 들어올 수 있다.' : '주인한테 요청을 못 전했다(DM·채널 둘 다 막힘).');
}
