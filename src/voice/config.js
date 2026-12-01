'use strict';
// ─────────────────────────────────────────────────────────────
//  임시 음성채널(JTC) 설정값. 환경/운영 숫자는 전부 여기 — 코드 하드코딩 금지.
//  값 교정은 이 파일 편집 + 봇 재시작이면 끝(재빌드 불필요).
// ─────────────────────────────────────────────────────────────
module.exports = {
  // 서버 부스트 레벨별 최대 비트레이트(bps). 기본값/유저 지정값 모두 이 한도로 클램프.
  BITRATE_TIERS: { 0: 96000, 1: 128000, 2: 256000, 3: 384000 },
  DEFAULT_BITRATE: 96000,      // /음성설정 비트레이트 미지정 시 기본
  BITRATE_MIN: 8000,
  BITRATE_MAX: 384000,

  CREATE_COOLDOWN_SEC: 15,     // 유저당 임시채널 재생성 쿨타임(연속 입퇴장 도배 방지)
  EMPTY_DELETE_DELAY_SEC: 5,   // 빈 채널 삭제 전 유예(순간 0명 깜빡임 방지)

  NAME_MAX_LEN: 100,           // 디스코드 채널명 길이 제한
  RENAME_LIMIT: 2,             // 채널 리네임 레이트리밋: 창 안 허용 횟수
  RENAME_WINDOW_SEC: 600,      // 리네임 창 길이(10분)
  CATEGORY_CHILD_MAX: 50,      // 카테고리당 채널 수 상한

  DYNAMIC_KEEP_EMPTY: 1,       // 다이나믹 셋업: 항상 유지할 빈 방 수(Phase 5)
  PANEL_IN_VC_CHAT: true,      // 임시채널 생성 시 VC 내장 채팅에 컨트롤 패널 자동 전송(Phase 4)
  INVITE_MAX_AGE_SEC: 86400,   // /음성 초대 DM 링크 만료(초)
  INVITE_MAX_USES: 0,          // 0 = 무제한

  DEFAULT_USER_LIMIT: 0,       // 0 = 무제한
};
