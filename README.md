# casino-bot

서버 내 가상 포인트(P)로 돌아가는 **올인원 디스코드 커뮤니티 봇**입니다.
경제 시스템, 미니게임, 레벨/출석, 음성채널 관리, 서버 보안·관리 기능을 봇 하나로 묶었습니다.

> An all-in-one Discord community bot (Korean UI) with a virtual-point economy, canvas-rendered mini-games, leveling, temporary voice channels and moderation tools. Currently running on about 14 servers with 1,000+ users.

- 현재 약 14개 서버, 1,000명 이상이 사용 중
- 포인트는 서버 안에서만 쓰는 가상 재화입니다
- 1인 개발·운영 프로젝트

## 주요 기능

| 분류 | 내용 |
| --- | --- |
| 경제 | 잔액·송금·교환, 대출/상환·파산, 상점·가방(아이템), 경매, 경품 추첨, 로또, 포인트 재분배 |
| 미니게임 | 블랙잭, 바카라, 홀덤, 슬롯, 하이로우, 홀짝, 가위바위보, 러시안룰렛, 크레이지타임, 퀴즈 |
| 성장 | 레벨·경험치, 출석체크, 알바/땅파기/마카롱, 무기 강화·던전, 칭호, 도전과제, 랭킹·리더보드 |
| 꾸미기 | 캔버스로 그린 프로필/게임 화면, 커스텀 프로필 배경, 개인역할 |
| 음성·음악 | 임시 음성채널(Join-to-Create) 패널, 음악 재생(Lavalink) |
| 서버 관리 | 경고·격리·타임아웃·추방·차단, 신규계정(깡계) 자동강퇴, 테러방지(anti-nuke), 자동 모더레이션, 티켓, 환영 메시지, 스티키 메시지, 채널 정리 |
| 운영 | 관리자 패널(버튼 UI), 서버 로그, 공정성(Provably Fair) 시드 공개, 서버별 라이센스 관리 |

전체 명령어는 디스코드에서 `/도움말`, 관리자 명령어는 `/관리자도움말`로 확인할 수 있습니다.

## 기술 스택

- Node.js + [discord.js](https://discord.js.org/) v14 (슬래시 커맨드)
- SQLite ([better-sqlite3](https://github.com/WiseLibs/better-sqlite3))
- [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) 로 게임/프로필 이미지 렌더링
- @discordjs/voice, lavalink-client (음성·음악)
- pm2 로 운영 (`ecosystem.config.js`)

## 폴더 구조

```
index.js              봇 진입점
deploy-commands.js    슬래시 커맨드 등록 스크립트
ecosystem.config.js   pm2 실행 설정
src/
  commands/           슬래시 커맨드 (명령어 1개 = 파일 1개)
  economy/            경제 시스템 로직과 밸런스 설정(config/*.json)
  voice/              임시 음성채널 기능
  handlers/           버튼·인터랙션 핸들러
  *-canvas.js         게임/프로필 이미지 렌더링
scripts/              밸런스 시뮬레이션, 회귀 테스트 스크립트
assets/               이미지 리소스
```

## 직접 실행하기

1. Node.js 18 이상을 설치합니다.
2. 저장소를 받고 의존성을 설치합니다.
   ```bash
   git clone https://github.com/rootsnv-cpu/casino-bot.git
   cd casino-bot
   npm install
   ```
3. 루트에 `.env` 파일을 만듭니다. (이 파일은 절대 커밋하지 마세요. `.gitignore`에 포함돼 있습니다)
   ```env
   BOT_TOKEN=디스코드_봇_토큰
   CLIENT_ID=봇_애플리케이션_ID
   GUILD_ID=테스트할_서버_ID
   NOTIFY_CHANNEL_ID=알림_받을_채널_ID
   ```
4. 슬래시 커맨드를 등록하고 봇을 실행합니다.
   ```bash
   npm run deploy
   npm start
   ```
5. 서버에서 상시 운영할 때는 pm2 를 권장합니다.
   ```bash
   pm2 start ecosystem.config.js
   ```

데이터는 SQLite 파일에 저장되며 DB 파일도 `.gitignore`로 제외돼 있습니다.

## 운영 메모

- `@napi-rs/canvas` 네이티브 메모리 파편화 문제로 jemalloc preload 와 `--expose-gc` 를 사용합니다. 자세한 설정은 `ecosystem.config.js` 주석을 참고하세요.
- 경제 밸런스는 `src/economy/config/*.json` 에서 조정하고, `scripts/sim/` 의 시뮬레이션으로 확인합니다.

## 문의 · 기여

버그 제보나 제안은 [Issues](https://github.com/rootsnv-cpu/casino-bot/issues) 에 남겨주세요. Pull Request 도 환영합니다.
