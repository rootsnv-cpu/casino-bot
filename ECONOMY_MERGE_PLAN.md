# 경제 육성 시스템 병합 플랜 (도도봇 → casino-bot 포인트 경제)
생성 2026-11-10

## 스코프 (확정)
핵심 4덩어리 + /파산 + 물음표박스. 베팅 리스킨·암시장·밀항·쿠폰·운세·적금 = 2차 보류.
화폐 = 기존 포인트 재사용(별도 '원' 없음). 숫자 = 기존 Number(재튜닝으로 BigInt 불필요).

## 불변 규칙 (집 아키텍처에 꽂는 법)
- 멀티테넌트: 모든 신규 테이블은 길드별 DB. database.js ensureSchema 경로에 ensureEcoSchema() 끼운다.
- 총량중립: earn 보상(마카롱/알바/땅/박스/유물)은 전부 BANK(운영기금)에서 출금. 돈 새로 안 찍음.
  무기강화 비용/실패손실 = BANK로 환수(소각). 이 시스템 전체 순유입은 소각 쪽으로 기울게.
- 설정 하이브리드: 확률표·레벨커브·무기50·박스표 = src/economy/config/*.json / on·off·채널·스케일 = bot_settings.
- 확률합 검증: 부팅 시 모든 테이블 합=100% 아니면 throw.
- 커맨드 로더/버튼 라우터: 기존 패턴 그대로(src/commands/<한글>.js + index.js switch).
- 동시성: better-sqlite3 동기 트랜잭션. 유저당 액션 1트랜잭션.

## 파일 구조 (신규)
src/economy/
  config/  weapons.json dungeons.json macaron.json alba.json dig.json boxes.json qbox.json general.json
  db.js         ensureEcoSchema(db)  — 길드별 테이블/인덱스
  config.js     로더 + 확률합 검증
  profile.js    eco_profile CRUD, exp→level, 공통 earn/sink 헬퍼(BANK 연동)
  cooldown.js   eco_cooldowns + 일일카운터(KST 자정 리셋)
  inventory.js  eco_inventory(item_code 문자열 키)
  dig.js alba.js macaron.js market.js exp.js weapon.js dungeon.js boxes.js qbox.js bankruptcy.js
  canvas.js     프로필/시세그래프/무기카드 (ui-canvas 재사용 가능분은 재사용)
src/commands/  땅파기.js 알바.js 마카롱.js 경험치.js 강화.js 공격.js 강화판매.js 물음표박스.js 파산.js
scripts/sim/   sim-dig.js sim-alba.js sim-macaron.js sim-weapon.js sim-dungeon.js sim-boxes.js (각 10만회)

## DB 스키마 (전부 길드별 DB, discord_id 키)
eco_profile(discord_id PK, weapon_level INT DEFAULT 0, weapon_dur INT, weapon_maxdur INT DEFAULT 100,
            weapon_shards INT DEFAULT 0, macaron_exp INT, macaron_lv INT DEFAULT 1,
            alba_exp INT, alba_lv INT DEFAULT 1, dig_exp INT, dig_lv INT DEFAULT 1,
            created_at INT)
eco_macarons(discord_id, grade TEXT, qty INT, PRIMARY KEY(discord_id,grade))
eco_market(grade TEXT PRIMARY KEY, price INT, updated_at INT)
eco_market_history(id PK, grade TEXT, price INT, ts INT)        -- 24h 시세그래프
eco_inventory(discord_id, item_code TEXT, qty INT, PRIMARY KEY(discord_id,item_code))
eco_daily(discord_id, ymd TEXT, macaron_cnt INT, alba_cnt INT, dig_cnt INT,
          sugo_box_given INT DEFAULT 0, PRIMARY KEY(discord_id,ymd))
eco_cooldowns(discord_id, key TEXT, last_ts INT, PRIMARY KEY(discord_id,key))
-- 물음표박스: 인메모리 Map(하이로우식) + 재시작 시 refundAll. 영구테이블 불필요.

## Phase 순서 (각 Phase 끝 → 테스트법 보고 후 멈춤)
Phase 0  기반: economy/ scaffold, ensureEcoSchema 배선, config 로더+합검증, cooldown/daily 유틸,
         profile.js의 earnFromBank/sinkToBank 헬퍼. 테스트: 재시작→스키마생성·validator통과.
Phase 1  땅파기 + /경험치 (가장 단순 earn, 유물등급/막대기 버튼). sim-dig.
Phase 2  알바 + 알바패스권 (결과테이블/아이템드랍).
Phase 3  마카롱 + 시세 market + 랜덤워크 스케줄러 + 시세그래프 canvas. sim-macaron.
         (여기서 마카롱→알바→땅 해금 게이팅 config ON)
Phase 4  무기 강화 + 강화판매 (50단계 곡선, 10/20/30/40 바닥). sim-weapon.
Phase 5  던전 /공격 (4던전, 1일1회, 보상=판매가%). sim-dungeon.
Phase 6  랜덤박스 소/대 + 특별상자 + 수고박스 + 상점연동 + 제작(종이/막대기). sim-boxes.
Phase 7  물음표박스 (단계 캐시아웃, 1분 미조작 파괴).
Phase 8  /파산 (아래 스펙).
Phase 9  시뮬 전수 튜닝 pass + 기존 도전과제/칭호/순위에 이벤트 연동(최고무기레벨·유물수집·마카롱등급 등 challenge key 추가).

## /파산 스펙 (확정)
- 조건: 잔액 < 0 (빚) 일 때만. 빚 없으면 거절.
- 효과: 빚 전액 탕감 → 잔액 0 (탕감분은 BANK 흡수 로그).
- 대가: credit_score → 100(바닥) + 24h 네이티브 member.timeout(방어권 무시) + 메인채팅 공개 임베드.
- 쿨타임: 주 1회 (eco_cooldowns key=bankrupt).
- 공지채널: bot_settings.bankrupt_channel → 없으면 announce 폴백.
- 로그: transactions type=bankrupt_wipe.

## 스케줄러 배선 (index.js ready 블록, 기존 길드순회 패턴)
- KST 자정: eco_daily 카운터 리셋(ymd 전환으로 자동) + 수고박스 플래그 리셋.
- 시세 랜덤워크: setInterval ~30분, 길드 DB 순회(rng-poller/comp 패턴). 큰 이벤트 가끔.

## 밸런스 가드 (general.json)
- 도도봇 원본 금액 금지. 우리 스케일(1/100 리디노미 이후, 신규길드 chat~1P) 기준 재튜닝.
  모든 금액 config 상수. 시뮬으로 "일 earn 상한 < 기존 faucet"로 캘리브.
- 해금: 마카롱 일일소진 → 알바 → 땅파기 (config 임계). 구현순서(땅→알바→마카롱)와 무관, 게이팅은 Phase3에서 ON.
