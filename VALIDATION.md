# API·브라우저 자동 테스트 검증 기록

## 2026-12-04 알림 등록 규칙을 module로(lib/push-registration.ts): hook 껍질·node 단위 테스트·e2e 정리

이슈 #28(티켓 ①–③과 최종 검수 반영, PR 하나). 브랜치 `refactor/push-registration`의 마지막 코드 커밋은 `d41b1a3`이고, macOS, Node 24.3.0, Playwright 1.63.0, Wrangler 4.166.0에서 확인했습니다. 이 절을 더한 커밋은 문서만 바꿨고, 아래 전체 검증은 코드가 같은 `d41b1a3`의 결과입니다. 동작 비교의 기준 커밋은 main 분기점 `94876d2`입니다. 티켓별 기록과 로그는 `.utmp/ticket-28-1-summary.md`–`.utmp/ticket-28-3-summary.md`와 `.utmp/final-fix-28-summary.md`에 있습니다(커밋하지 않음). 표는 로컬 테스트 서버(`127.0.0.1:4317`)와 실행별 임시 D1, 모의 Push의 결과입니다. push-ui 줄 번호(702·746·1075 등)는 `94876d2` 기준입니다.

### 실행한 검사

| 조건                                  | 명령                                                                                                     | 결과                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 전체 검증(최종)                    | `npm run typecheck` → `npm run lint:all` → `npm run test:all` (`verify.py`, `d41b1a3`, 작업 트리 깨끗함) | `VERIFY result=PASS scope=all checks=3 failed=0`. 단위 356개 통과(실패·건너뜀 0), Playwright 259개 통과(4.7분). 모든 단계가 head `d41b1a3`, dirty 없음, exit 0. 실행 `20261204T180212-77e51310d0cd`. 두 계정·세션은 이 안의 API(세션 분리, 다른 계정의 구독 등록, logout이 그 세션 구독만 지움)와 e2e(다른 탭 계정 전환 뒤 새 계정 재등록, 로그아웃 순서, 별도 세션 로그아웃) 통과로 확인. 그 앞 `caf8591`에서도 같은 수로 PASS(실행 `20261204T174313-6e85e161db8b`) |
| 2. 기준 실측(`94876d2` 임시 worktree) | `tests/e2e/push-ui.spec.ts`(360·430), `npm run test:all`, `crypto.subtle.importKey` 관측                 | push-ui 60 passed. 단위 326개·Playwright 285개 통과. 유효 P-256 키 수용, 영 바이트 키는 `DataError`                                                                                                                                                                                                                                                                                                                                                                  |
| 3. 티켓별 전체 검증                   | 1과 같은 명령                                                                                            | ① `ec17678`: 단위 326개·Playwright 285개. ② `1ae0b75`: 단위 354개(새 28개)·Playwright 285개. ③(`6f01141`·`5e34cdc`)은 전체 검증 없이 push-ui 부분 검사 34 passed. 모두 PASS                                                                                                                                                                                                                                                                                          |
| 4. ① 1075 실패와 사후 비교            | push-ui 360·430                                                                                          | `55d5a32` 작업 중 1075 두 갈래 × 두 폭 4건 실패(56 passed, `pushSubscribe` 1건 기대에 2건). 원인은 로그아웃 해지 뒤 조회보다 다시 판정이 먼저 돈 순서였고, hook과 같은 순서로 고친 뒤 60 passed. 시작 커밋 `d912b9b` 비교는 고친 뒤에 한 사후 비교(60 passed, 기준·수정 후와 이름·결과 차이 0)이며, 사용자 결정으로 `55d5a32`를 유지                                                                                                                                 |
| 5. ② 변형 실험                        | 제품 파일을 잠시 바꾼 뒤 `npm test`, 되돌리고 `git diff --exit-code`                                     | V1 702(+A7), V2a 1112, V2b 1048, V3 A2(+702) 지정 실패. V4는 지정 746과 같은 비차단 로그아웃 동작을 보는 728·1075 두 갈래·A8 동반 실패(조율 결정으로 인정). 최초 V4는 테스트 A9가 상한 없이 기다려 TERM으로 끊었고(exit 130, 원본 보존), A9만 고친 `1567738`의 승인 재실행은 자연 종료 exit 1(354 중 349 통과). `1ae0b75`에서 다섯 변형 모두 같은 지정·동반 실패, 복원 diff 0                                                                                        |
| 6. 최종 검수 회귀 두 건               | `tests/push-notifications-hook.test.ts`(실제 hook을 react-dom `createRoot`로 commit·재렌더)              | 같은 계정 재렌더에서 권한 거절→허용 뒤 다시 맞추기, 탭 복귀의 거절된 다시 맞추기를 같은 복귀에서 다시 보내지 않음(즉시·20ms 지연 거절). 같은 테스트 파일로 기준 `94876d2` 2/2, 수정 전 `5e34cdc` 0/2(제품 회귀 단언에서 실패), 수정 후 2/2. 키 검증을 늦춘 변형에서는 세 제품 모두 전제 대기 실패로 끝나 조기 통과하지 않음                                                                                                                                          |
| 7. 테스트 러너                        | `scripts/test.mjs`                                                                                       | 새 hook 테스트가 react를 쓰므로 `node --test` 자식에만 저장소 `node_modules`를 `NODE_PATH`에 더함(기존 값 보존, tsc와 부모 환경은 그대로). 고치기 전 `npm test`는 `MODULE_NOT_FOUND`로 1건 실패                                                                                                                                                                                                                                                                      |
| 8. 화면 변화 없음(Q7)                 | M1 `results.json` 60행과 1의 `test-all.log` push-ui 34행을 (폭, 이름, 결과)로 대조                       | 남은 17건 × 두 폭 = 34행이 모두 passed로 M1과 같음. M1에만 있는 26행은 node로 옮겨 지운 13건 × 두 폭(대응표 "지움")과 정확히 같고, 다른 차이 0. 남은 시험 본문은 지우기 전과 글자 그대로 같음                                                                                                                                                                                                                                                                        |
| 9. 공백                               | `git diff --check`                                                                                       | 통과                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### 원격 CI

PR #29의 `940bf26`에서 GitHub Actions `Tests / test`가 성공했습니다. Node 단위 테스트 356개와 Playwright 테스트 259개가 통과했습니다. [실행 기록](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/47306095161)

### 사용자 결정으로 받아들인 점

- 같은 세대에서 endpoint A의 다시 맞추기를 붙잡은 사이 B를 먼저 등록하면 늦게 성공한 A가 등록 표시를 덮어 B를 한 번 더 보냅니다(요청 A→B→B, 최종 켜짐). 기준 `94876d2`에도 있던 동작이라 그대로 두고 `README.md`에 적었습니다.
- 검수 모델: ① Gemini 4 Neon high. ②는 Gemini가 한도로 멈춰 그 검수 작업을 중단(worker-stop)한 뒤 같은 지시문으로 Codex gpt-6.2-astra high. ③·최종 검수·재검수는 Codex gpt-6.2-astra high.
- ① 첫 실패 때 시작 커밋 비교를 고치기 전에 하지 않은 점은 사후 비교(조건 4)로 갈음했습니다.

### 미검증

- 화면 촬영은 하지 않았습니다(회의 Q7). 조건 8의 push-ui 대조로 갈음했습니다.
- 실기기(iPhone 홈 화면 앱)와 실제 Push 서비스 전송·권한 변경은 확인하지 않았습니다. 배포 뒤 켜기·끄기·로그아웃을 한 번 해 보는 참고 항목입니다.
- 운영 D1·Cloudflare·배포는 확인하지 않았습니다.

## 2026-12-04 서버 이전 실제 배포 확인(#21)

이슈 #21(사람 작업, 상위 이슈 #20). PR 1(#24) 병합 뒤 운영 `whenmeet.net`에서 사람이 한 확인과 GitHub Actions 실행 기록을 모은 절입니다. 데이터는 [새로 시작](2026-12-02 사용자 결정)이라 runbook의 [이전] 데이터 넣기는 하지 않았습니다. 이 절을 쓴 에이전트는 운영 Cloudflare·D1·R2·GA4·`whenmeet.net`을 조회하거나 workflow를 실행하지 않았고, GitHub 실행 기록만 `gh run view`로 읽었습니다. 아래 "사용자 확인"은 사용자가 조율에게 알린 결과이고, 에이전트가 다시 보지 않았습니다. Time Travel bookmark 값은 #21 댓글에만 있고 여기에 옮기지 않습니다.

### 사람 확인 ①–⑥ (`docs/runbook/server-migration.md` "사람 확인")

| 항목                                             | 결과             | 근거                                                            |
| ------------------------------------------------ | ---------------- | --------------------------------------------------------------- |
| ① 새 도메인에서 새로 가입한 계정 로그인          | 통과(2026-12-04) | 사용자 확인. 가입·로그인에서 1102(CPU 한도) 오류 없음           |
| ② 서로 다른 두 계정으로 모임 생성·참가·일정 제출 | 통과(2026-12-04) | 사용자 확인("두 계정 시험이랑 아이폰 알림 다 됐어")             |
| ③ 알림 켜기·받기(iPhone 홈 화면 앱)              | 통과(2026-12-04) | 사용자 확인(②와 같은 답). 잠금 화면 알림 수신, 눌러서 모임 열림 |
| ④ GA4 실시간 방문·이벤트                         | 통과(2026-12-04) | 사용자 확인("GA4 실시간에 방문 찍혔어", "이벤트도 찍혔어")      |
| ⑤ Vercel 주소가 `?join=`을 유지해 이동           | 미확인           | PR 2(#23, 2027-01-16 병합 예정) 뒤에 확인                       |
| ⑥ 예산 알림 설정                                 | 통과             | 사용자 확인. 계정 예산 알림 $1                                  |

### 배포·마이그레이션 실행 기록 (GitHub Actions)

| 실행                                                                                                                                     | 시각(UTC)        | 대상 SHA  | 결과                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Deploy` [46827382319](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/46827382319) (`workflow_run`, PR 1 병합 뒤 첫 자동 배포) | 2026-12-02 06:47 | `0a53e39` | 예상된 멈춤(실행 결론 failure). `migration-status: pending 0000_shared_rooms.sql 0001_account_profiles.sql 0002_push_subscriptions.sql`, `release: stopped: migrations pending (…); run the migrate workflow` |
| `Migrate` [46827892260](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/46827892260) (`workflow_dispatch`, 실행자 `leegusrb`)   | 2026-12-02 06:51 | `0a53e39` | 성공. `release: backup whenwemeet-backup/migrate/…-0a53e39….sql 240 bytes confirmed` → 0000–0002 적용 → `migration-status: none` → 배포, `whenmeet.net (custom domain)`, `release: deployed`                  |
| `Migrate` [46830391584](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/46830391584) (`workflow_dispatch`, `leegusrb`)          | 2026-12-02 07:09 | `0a53e39` | 성공. `migration-status: none`이라 백업·적용 없이 배포만, `release: deployed`                                                                                                                                 |
| `Migrate` [46830720864](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/46830720864) (`workflow_dispatch`, `leegusrb`)          | 2026-12-02 07:12 | `0a53e39` | 성공. 위와 같이 배포만                                                                                                                                                                                        |
| `Deploy` [47048900989](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/47048900989) (`workflow_run`, PR #26 병합 뒤)            | 2026-12-03 06:17 | `94876d2` | 성공. `migration-status: none` → 배포, `whenmeet.net (custom domain)`, `release: deployed 94876d2…`                                                                                                           |

### 첫 단계 실측

- 협업자 실행: 저장소 소유자가 아닌 협업자 `leegusrb`가 `Migrate`를 `workflow_dispatch`로 실행해 성공했습니다(GitHub 실행 기록).
- R2 백업: 빈 DB 백업 업로드와 다시 받은 크기 확인이 240바이트로 통과했습니다(실행 46827892260 로그). 로컬 관측(PR 1 절 "일회 실측" T3)의 239바이트와 1바이트 다릅니다.
- 토큰 권한: Workers·D1·R2 편집만 준 토큰(Zone 권한 없음)으로 커스텀 도메인 배포가 됐습니다. 배포 성공은 GitHub 실행 기록, 토큰 범위는 사용자 확인입니다.
- 자동 배포 대상: PR #26 병합 뒤 `Deploy`가 `workflow_run`으로 병합 커밋 `94876d2`를 대상으로 잡아 배포했습니다(실행 47048900989).
- 1102: 가입·로그인에서 나지 않았습니다(사용자 확인, ①).

### 시험 정리 (사용자 확인, #21 체크·댓글)

- 빈 스키마 bookmark를 첫 Migrate 직후 기록했습니다(#21 댓글 2026-12-02T06:58Z).
- 두 번째 버전을 만든 뒤 `wrangler rollback`을 한 번 시험했습니다. rollback 명령은 GitHub 밖에서 실행해 그 출력은 이 절의 근거에 없습니다. 같은 SHA로 다시 배포한 `Migrate` 2회(07:09·07:12)가 실행 기록에 있습니다.
- 시험 기기 로그아웃·홈 화면 앱·알림 권한 지우기, 빈 스키마 bookmark로 복원, `d1_migrations` 0000–0002와 앱 테이블 7개 0행 확인 뒤 정리 뒤 bookmark를 기록했습니다(#21 댓글 2026-12-02T07:14Z).

### PR 1 절 "미검증"에서 풀린 것

운영 배포(첫 자동 배포의 멈춤, Migrate의 백업·적용·판정, 커스텀 도메인 연결), `workflow_run` 실물, 협업자 `workflow_dispatch`, 토큰 권한, 운영 Host의 GA4 수신(④), 새 도메인 알림 수신(③), runbook의 Time Travel `info`·`restore`·`rollback`·원격 `d1 execute`(사용자 실행).

### 미확인

- ⑤와 주소 이동 흐름 a(옛 초대 링크 → 새 주소 → "찾을 수 없는 코드" 안내)·b(열어 둔 옛 탭의 연결 오류와 저장 거절 문구)·c(옛 홈 화면 아이콘 → 새 주소): PR 2(#23) 병합·Vercel Ready 뒤에 확인합니다.
- [새로 시작] 절차의 공개 직전 앱 테이블 0행 재확인과 카톡 공지: 이 절의 근거에 기록이 없습니다.
- `*.workers.dev` 꺼짐, `concurrency` 줄 서기, 명령 하나가 10분 제한을 넘는 경우, `main`이 아닌 브랜치에서 `Migrate`를 실행할 때의 거절: 실행 기록이 없습니다.
- rollback 시험의 명령 출력과 되돌린 버전, 정리 뒤 행 수 확인의 출력: 사용자 확인만 있고 에이전트가 보지 않았습니다.

## 2026-12-03 모임 규칙을 한 곳으로(lib/room-rules.ts): 화면·서버 판정과 실패 문구 맞추기

이슈 #25(용어집 → 티켓 ①–③, PR 하나). 브랜치 `refactor/room-rules`의 마지막 코드 커밋 `af607b2`(티켓 ③ 검수 반영)를 macOS, Node 24.3.0, Playwright 1.63.0, Wrangler 4.166.0에서 확인했습니다. 이 절을 더한 커밋은 문서만 바꿨고, 아래 전체 검증은 코드가 같은 `af607b2`의 결과입니다. 동작 비교의 기준 커밋은 main `0a53e39`입니다. 티켓별 기록과 로그는 `.utmp/ticket-25-1-summary.md`–`.utmp/ticket-25-3-summary.md`에 있습니다(커밋하지 않음). 아래 표는 로컬 테스트 서버(`127.0.0.1:4317`)와 실행별 임시 D1에서 확인한 결과입니다.

### 실행한 검사

| 조건                                | 명령                                                                                                                                                                                                     | 결과                                                                                                                                                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 전체 검증                        | `npm run typecheck` → `npm run lint:all` → `npm run test:all` (`verify.py`, `af607b2`, 작업 트리 깨끗함)                                                                                                 | `VERIFY result=PASS scope=all checks=3 failed=0`. 단위 326개 통과(실패·건너뜀 0), Playwright 285개 통과(api 73, chromium-360 106, chromium-430 106, 7.5분). 실행 `20261203T022239-babbd94dda4e`         |
| 2. 동작 고정 테스트(티켓 ①)         | `tests/room-action-rules.test.ts`(node, `applyAction`), `tests/api/rule-messages.spec.ts`(API, `POST /api/meeting`), `tests/meeting-view-rules.test.ts`(node, 화면 함수)                                 | 앱 코드를 바꾸기 전 `0a53e39` 임시 worktree에서 node 207/207, API 6 passed. 미확인 행 A6·A15·A21·A26·S16의 실측값이 스펙 표와 같았습니다(A15 workerd 문구 `Invalid URL string.`)                        |
| 3. 기준 커밋 비교 ② 뒤              | `0a53e39` detached worktree에 서버 고정 테스트 두 파일을 복사하고 `npm ci` 뒤, 기준·브랜치에서 `node scripts/test.mjs`와 `npx playwright test --project=api tests/api/rule-messages.spec.ts`를 따로 실행 | 기준 node 173 중 실패 1 = A6(D6), 기준 API 7 passed. 브랜치(`a1ce20d`) node 266/266, API 7 passed. 차이는 D6의 A6뿐                                                                                     |
| 4. 기준 커밋 비교 ③ 뒤              | 3과 같은 방법(`af607b2`)                                                                                                                                                                                 | 기준 node 173 중 실패 8 = A6·A7·A9·A11·A12·A15·A16·A23, 기준 API 7 중 실패 2 = A15·A16. 브랜치 node 326/326, API 7 passed. 임시 worktree 제거 확인                                                      |
| 5. 변형 실험 `applyAction` 갈래     | 파일을 복사해 두고 잠시 바꾼 뒤 `npm test`, 복사본으로 되돌리고 `git diff --exit-code`                                                                                                                   | room-rules 후보 중복 문구 변경 → A11 등 3건 실패. 링크 문구 변경 → node 10건(A15·A16 포함), API A15·A16 실패. `applyAction`의 `addRegionError` 호출 제거 → A7–A12·A23·A24 8건 실패. 모두 복원 뒤 diff 0 |
| 6. 변형 실험 `route.ts` create 갈래 | `createRoomError` 결과의 실패 처리 줄을 지우고 API `rule-messages.spec.ts`                                                                                                                               | A19·A20·A22·A26 4건 실패, 복원 뒤 diff 0                                                                                                                                                                |
| 7. 두 계정 API                      | `tests/api/meeting.spec.ts` "두 구성원이 같은 후보를 차례로 넣으면…"                                                                                                                                     | 방장이 넣은 뒤 이전 모임으로 같은 후보를 보낸 구성원이 400과 "이미 있는 지역이에요."를 받고, 후보는 한 번만 저장됨. 변경 전 코드에서는 기본 문구로 실패(red 확인)                                       |
| 8. 규칙 단위 테스트                 | `tests/room-rules.test.ts`                                                                                                                                                                               | 만료·날짜 범위·투표·후보·링크·생성 조건(정원 1·2·10·11·2.5·`'3'`, 기간 6·7·31·32일, 타입이 틀린 값) 포함, 1의 단위 326개 안에서 통과                                                                    |
| 9. 정의 한 곳                       | 제품 코드(`app components hooks lib`) grep                                                                                                                                                               | `koreanToday`·만료일 계산·`round > 1 ? 1 : 2`·정원/기간 숫자 정의가 `lib/room-rules.ts`에만 있음. 같은 검사가 `0a53e39`에서는 다섯 항목 모두 잡음                                                       |
| 10. 공백                            | `git diff --check`                                                                                                                                                                                       | 통과                                                                                                                                                                                                    |

PR #26의 원격 `Tests`도 HEAD `5d376a9`에서 통과했습니다. Node 단위 테스트 326개와 Playwright 285개가 통과했습니다. [GitHub Actions 실행 기록](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/47032399681)

### 사용자 결정으로 받아들인 점

- 서버 문구 변화(경쟁 상황·직접 API 호출에서만 보임): A7 후보 추가 단계 문구, A9 빈 이름, A11 중복 후보, A15 잘못된 링크 주소(`Invalid URL string.` 대신), A16 http(s)가 아닌 주소, A23 공백 26자(D11 순서).
- A12(단계가 아니면서 빈 이름·중복)는 A7과 같은 단계 문구 상수를 단언해 함께 바뀝니다. 스펙 표의 A12 "새 단계 문구(A7)"와 같고, 감독이 승인했습니다(본문·이름은 그대로).
- D6: 재투표인데 동률 후보가 없는 모임의 투표가 JS 예외 대신 기본 문구로 거절됩니다(A6, 정상 흐름에서 생기지 않는 모임).
- D12: 화면 투표 판정에 배열이 아닌 선택이 들어오면 예외 대신 "투표할 수 없음"입니다(S16, 화면은 항상 배열을 넘김).
- 화면 문구 변화 S4·S5(D5): 후보 시트를 연 채 1차 투표가 마감되면, 입력이 중복이거나 비어 있어도 "1차 지역 투표가 마감되어 추가할 수 없어요."가 먼저 나옵니다.

### 미검증

- 화면 촬영과 실제 화면 확인은 하지 않았습니다(회의 Q10). chromium-360·430 e2e 통과로 갈음했습니다.
- 자동 검증 공백: `app/page.tsx`의 `addRegion`·`addLink`가 module 문구를 바텀시트 오류 줄에 보이는 연결(S1–S7, 특히 변화 S4·S5)과 `expired`·`final-view.tsx`의 만료일 연결은 이 문구를 직접 단언하는 e2e가 없습니다. module 판정은 `tests/room-rules.test.ts`가 덮고, 화면 연결은 코드 diff로만 확인했습니다.
- 운영 D1·Cloudflare·배포는 실행하지 않았습니다.

## 2026-12-02 Cloudflare 직접 배포(PR 1): Workers 설정·마이그레이션 판정·배포 workflow·GA4·문서

이슈 #22(상위 이슈 #20, 티켓 T1–T5, PR 하나). 시작 커밋 `d920eb6`에서 만든 `chore/cloudflare-deploy` 브랜치의 마지막 코드 커밋 `3c12d49`(최종 리뷰 반영)을 macOS, Node 24.3.0, Playwright 1.63.0, Wrangler 4.166.0에서 확인했습니다(아래 표 11). T5는 문서(`README.md`·`AGENTS.md`·`VERCEL.md`·`docs/runbook/server-migration.md`·이 절)만 바꿨고, 그 시점 검증은 코드가 같은 `e1f49a3`의 결과입니다. 티켓별 기록과 로그는 `.utmp/ticket-22-T1-summary.md`–`.utmp/ticket-22-T5-summary.md`에 있습니다(커밋하지 않음). 표 12를 뺀 나머지는 로컬 결과이며 운영 Cloudflare(D1·R2·Worker)·커스텀 도메인·GA4 수신·실제 배포 검증이 아닙니다. 운영 Cloudflare 계정·원격 D1·R2에 닿는 명령은 실행하지 않았습니다.

### 실행한 검사

| 조건                                    | 명령                                                                                                                                                                                                                                  | 결과                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 전체 검증(티켓마다)                  | `npm run typecheck` → `npm run lint:all` → `npm run test:all` (`verify.py`)                                                                                                                                                           | 모두 `VERIFY result=PASS scope=all checks=3 failed=0`. T1 `fcb0966`: 단위 144개·Playwright 255개 통과. T2 `b6addcf`: 144개·259개. T3 `35e30a5`: 144개·274개. T4 `e1f49a3`(최종 코드): 단위 152개·Playwright 277개 통과(7.6분), 실패·건너뜀 0                                                                                                                                                                                                                                                                                                                                                                         |
| 2. Workers 설정(T1, 시험 지점 6)        | `tests/api/build-config.spec.ts`                                                                                                                                                                                                      | 빌드한 `dist/server/wrangler.json`에 D1 `DB`/`whenwemeet-db`/ID, `migrations_dir`(상대 경로), route `whenmeet.net` 커스텀 도메인, `workers_dev: false`, `account_id` 없음, `dist/.openai` 없음. 변형(`workers_dev` 줄 삭제·값 변경, `account_id` 추가, `migrations_dir` 절대 경로) 모두 exit 1                                                                                                                                                                                                                                                                                                                       |
| 3. 마이그레이션 판정(T2, 시험 지점 2·3) | `tests/api/migration-status.spec.ts`                                                                                                                                                                                                  | 실측 출력 3종(남음 전부·마지막 하나·없음)과 이상 입력이 계약대로 none/pending/unknown. 진입점을 임시 로컬 D1에서 0개 → 일부 → 전부 → 재실행으로 불러 `pending …`(2) → `pending 0002_…`(2) → `none`(0) → `none`(0). 판정의 표 검사를 끈 변형·틀린 진입 인자 exit 1                                                                                                                                                                                                                                                                                                                                                    |
| 4. 배포 순서(T3, 시험 지점 4)           | `tests/api/release.spec.ts`(가짜 명령 실행기 15개)                                                                                                                                                                                    | 정상 migrate 순서·업로드 확인 실패 → 적용·배포 0회·적용 실패 → 배포 0회·자동 배포의 "남음" 멈춤·대상 판정(PR·다른 브랜치·취소·실패·다른 저장소 건너뜀). 첫 커밋 변형 4개 모두 exit 1, 리뷰 반영 변형 16회(r01–r16) 중 15회 exit 1. 살아남은 r02는 시험 오류였고 고친 뒤 같은 변형 r16이 exit 1                                                                                                                                                                                                                                                                                                                       |
| 5. workflow YAML(T3)                    | `actionlint .github/workflows/deploy.yml .github/workflows/migrate.yml .github/workflows/test.yml`                                                                                                                                    | exit 0. 틀린 YAML(`needs: targets`) exit 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 6. GA4(T4)                              | `tests/analytics.test.ts`, `tests/api/analytics.spec.ts`                                                                                                                                                                              | 운영 호스트 판정 21건, 이벤트 7종·값 미전송·응답 본문 보존, 테스트 서버 HTML 태그 0개, `--local-upstream whenmeet.net` 로컬 Wrangler의 실제 `/` 문서 머리에 로더·설정 각 1개. 변형(workers.dev 허용, 설정 두 번, 원본 본문 읽기, 테스트 서버 `--local-upstream` 삭제, 값 누출, `error` 조건 삭제, 주소에 쿼리, layout 4종 등) 모두 exit 1                                                                                                                                                                                                                                                                            |
| 7. 문서 대조(T5)                        | `python3 .utmp/ticket-22-T5/check_docs.py --added-from e1f49a3 README.md AGENTS.md VERCEL.md docs/runbook/server-migration.md`                                                                                                        | exit 0. 새로 쓴 줄의 파일 경로·npm 스크립트·`node scripts/…` 명령·`npx wrangler` 하위 명령과 옵션(로컬 `--help`로 확인)·`release:`/`migration-status:` 로그 줄·workflow 이름·앱 테이블 7개 목록을 실제 파일과 대조. 틀린 경로 하나(`app/api/meeting/routes.ts`) exit 1, 틀린 옵션·로그 줄·테이블 이름·마이그레이션 파일 이름·`~` 두 개 변형도 각각 exit 1                                                                                                                                                                                                                                                            |
| 8. runbook 확인 SQL(T5)                 | runbook의 `d1_migrations` 조회와 앱 테이블 7개 행 수 조회를 `--remote` 대신 임시 로컬 D1로 실행                                                                                                                                       | 마이그레이션 적용 뒤 `0000`–`0002` 세 이름, 7개 모두 0. 대조로 `accounts`에 1행을 넣으면 `accounts` 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 9. 공백                                 | `git diff --check`, 새 파일은 stage 뒤 `git diff --cached --check`                                                                                                                                                                    | 모두 통과                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 10. 검수 반영(T5)                       | `python3 .utmp/ticket-22-T5/check_docs.py --added-from e1f49a3 README.md AGENTS.md VERCEL.md docs/runbook/server-migration.md`, 변형 다시 실행                                                                                        | 검수 지적 6건(계정 표기, runbook 사전 요청·SHA checkout·1102·주소 이동 흐름 b·c·복구 시험 기준, R2 키 표기, 실행 계약 범위·접두어, `python3`) 반영 뒤 187개 항목 0건. 틀린 경로 exit 1, 다른 변형 5개 모두 exit 1, 접두어 줄의 설정 경로를 바꾼 변형 exit 1. 코드는 `e1f49a3`과 같아 전체 검증은 다시 돌리지 않음                                                                                                                                                                                                                                                                                                    |
| 11. 최종 리뷰 반영                      | `npm run typecheck` → `npm run lint:all` → `npm run test:all` (`3c12d49`, `verify.py`), `actionlint` 세 workflow, `tests/api/release.spec.ts`·`tests/api/migration-status.spec.ts`·`tests/api/analytics.spec.ts`, 문서 대조 다시 실행 | `VERIFY result=PASS scope=all checks=3 failed=0`: 단위 152개·Playwright 277개 통과(7.4분), 실패·건너뜀 0. 반영: `Migrate`의 `target` job을 `ref: main`으로 checkout(실행 때 고른 브랜치의 코드가 대상 SHA를 고르지 못하게), `release.mjs`·`migration-status.mjs`와 같은 패턴의 테스트에서 Wrangler 로그 파일 끄기(`WRANGLER_WRITE_LOGS=false`), GA4 운영 흉내 서버 정리(ESRCH·SIGKILL·임시 폴더, `CLOUDFLARE_*` 제거), `release.mjs` 머리 주석, 이 표 번호. `actionlint` exit 0, 세 spec 22개 통과, 문서 대조 188개 항목 0건. 판정 진입점을 임시 로컬 D1로 돌려 로그 폴더의 파일 수 0(로그 끄기를 뺀 변형 1, exit 1) |
| 12. PR CI                               | `Tests` workflow (PR #24, head `b3b16b1`)                                                                                                                                                                                             | 성공. run [46793615251](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/46793615251): 단위 152개·Playwright 277개 통과, 실패·건너뜀 0 (2026-12-02T02:15:17Z에서 02:23:54Z). 이 줄을 더한 문서 커밋의 CI는 PR에서 다시 확인                                                                                                                                                                                                                                                                                                                                                                                  |

### 일회 실측

- T1: 빌드 설정 위치는 `dist/server/wrangler.json`이고, `@cloudflare/vite-plugin` 1.70.1이 `migrations_dir`를 `../../drizzle`로 다시 씁니다. Sites 플러그인을 빼자 `dist/.openai`가 사라졌습니다.
- T2: Wrangler 4.166.0의 `d1 migrations list`는 남음이면 `Migrations to be applied:`와 `Name` 표, 없음이면 `✅ No migrations to apply!` 한 줄이었고, 재실행 출력은 바이트까지 같았습니다. `FORCE_COLOR`가 켜진 환경에서는 표가 색 코드로 감싸져서 진입점이 `FORCE_COLOR=0`을 줍니다.
- T3: 실행기만 로컬로 바꾼 실제 Wrangler 관측에서 빈 D1 자동 배포는 `release: stopped: migrations pending (…); run the migrate workflow`로 멈췄고, migrate는 239바이트 백업 → 업로드 크기 확인 → `--force` 적용 → `migration-status: none` → `--dry-run` 배포 순서였습니다. 재실행은 배포만 했습니다.
- T4: 커스텀 도메인 route 때문에 로컬 Wrangler가 Worker 안의 Host와 요청 URL을 늘 `whenmeet.net`으로 바꿨습니다. `--local-upstream`을 주면 로컬 주소가 유지되어, 테스트 서버와 `npm run start`에 넣었습니다(감독 결정 2026-12-02).

### 받아들인 점

- GA4 태그는 루트 layout에 있어 운영 호스트의 404 HTML에도 들어갑니다(옛 게이트웨이는 GET `/` 성공 응답에만). `README.md` "GA4"에 적었습니다.
- 데이터는 [새로 시작]으로 정해(2026-12-02 사용자 결정) runbook의 [이전] 데이터 넣기 절차를 쓰지 않았습니다.

### 미검증

- 운영 배포: 첫 자동 배포의 예상된 멈춤, Migrate 실행(원격 `d1 export`·R2 업로드·다시 받기 확인·원격 적용·`--remote` 판정), 커스텀 도메인 연결과 `*.workers.dev` 꺼짐.
- `workflow_run` 실물: 병합 직후 첫 자동 배포가 성공한 `Tests` 실행의 SHA로 checkout하는지. `gh api` 응답 실물(branches·runs).
- `concurrency` 실물: 두 workflow의 줄 서기·대기 실행 대체, `workflow_dispatch` 협업자 실행.
- 토큰 권한: Workers·D1·R2 편집만 가진 토큰으로 커스텀 도메인 배포가 되는지.
- 운영 Host: 운영 Worker가 보는 Host가 `whenmeet.net`이라 GA4 태그가 들어가는지, GA4 실시간 수신.
- 알림 수신: 새 도메인에서의 구독·잠금 화면 알림.
- runbook의 운영 명령(Time Travel `info`·`restore`, `rollback`, `deployments list`, 원격 `d1 execute`, `r2 object get`): 로컬 `--help`로 하위 명령·옵션만 확인했고 실행하지 않았습니다.
- 명령 하나가 10분 제한을 넘는 경우의 `release.mjs` 동작.
- GA4 운영 흉내 서버 정리의 `ESRCH`·`SIGKILL` 갈래: 테스트에서는 정상 종료 경로만 지났습니다.
- `Migrate`의 `target` job이 `main`이 아닌 브랜치에서 실행될 때 `ref: main` checkout으로 `release: stopped: migrate runs only on main`이 나는지(실제 workflow 실행 필요).
- 사람 확인 ①–⑥(`docs/runbook/server-migration.md` "사람 확인")은 이전 작업 뒤 별도 절로 남깁니다.

## 2026-11-21 알림(Web Push): 내 차례 알림·구독 저장·service worker·알림 화면

이슈 #14(티켓 T1–T5, PR 하나). 시작 커밋 `2643cce`에서 만든 `feature/push-notifications` 브랜치의 마지막 코드 커밋 `3bc8af8`(최종 리뷰 반영 `6bb055d`·`221f2f1`, 재검수 반영 `3bc8af8`)을 macOS, Node 24.3.0, Playwright 1.63.0, Chromium 153.0.8010.12에서 확인했습니다. 티켓별 기록과 로그는 `.utmp/ticket-14-T1-summary.md`–`.utmp/ticket-14-T5-summary.md`에 있습니다(커밋하지 않음). 모두 로컬 결과이며 원격 CI·Vercel 게이트웨이·실제 배포·실제 푸시 수신 검증이 아닙니다.

### 실행한 검사

| 조건              | 명령                                                                                                                                                                                          | 결과                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 전체 검증      | `npm run typecheck` → `npm run lint:all` → `npm run test:all` (`3bc8af8`, `verify.py`)                                                                                                        | `VERIFY result=PASS scope=all checks=3 failed=0`. 단위 136개 통과, Playwright 252개 통과(7.7분), 실패·flaky 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 1. 새 테스트      | 위 `test:all` 출력                                                                                                                                                                            | 검사 지점 1–2: `tests/web-push.test.ts`·`push-notices.test.ts`·`push-store.test.ts`·`push-dispatch.test.ts`, 3: `tests/api/push.spec.ts`·`push-dispatch.spec.ts`·`service-worker.spec.ts`, 4: `tests/api/gateway.spec.ts`의 `/sw.js` 5개, 5: `tests/e2e/push-ui.spec.ts`(30개 × 360·430)·`service-worker.spec.ts`·`room-entry.spec.ts`(단계별 필수값·링크 주소·달력 날짜 9개 포함) 모두 통과. 최종 리뷰 회귀: `tests/web-push.test.ts`의 구독별 10초 결과 1개                                                                                                                                                                                                                                                                                                                                        |
| 1. 외부 발송 0회  | `awk '$0 == "WEB_PUSH_SEND_BLOCKED_AT_START" { start = 1 } /WEB_PUSH_NETWORK_ATTEMPT/ { network++ } END { exit !(start && network == 0) }' test-artifacts/server.log` (위와 같은 실행의 로그) | exit 0. 차단 시작 줄 1, 실제 네트워크 시도 줄 0, 차단된 시도 1(R9 양성 대조), 발송 완료 1. 거짓 통과 검사: 시작 줄을 뺀 로그·네트워크 줄을 더한 로그에서 각각 exit 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 1. 로그인 시도 수 | 같은 실행의 임시 D1을 읽기 전용으로 1초마다 복사해 `attempts` 표를 읽음                                                                                                                       | 같은 IP 로그인·회원가입 합계 44회(서버 한도 50, 한도·검사는 바꾸지 않음)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 1. PR CI          | `Tests` workflow                                                                                                                                                                              | 성공. 첫 실행 run [44913397386](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/44913397386)(head `3891840`, 코드 최종) 단위 136개·Playwright 252개 통과, 건너뜀 0, CDP 합성 push 테스트도 Linux에서 두 폭 통과. 문서만 바꾼 `0f50e90`의 run [44915267730](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/44915267730) 1차 시도는 `tests/api/push.spec.ts` "세션이 없으면 401, 다른 Origin이면 403이다" 1건이 실패(해지 요청 200 기대, 503 받음, 단언 실패), 251개 통과. 서버 로그는 바로 앞 다른 Origin 403 뒤 `POST /api/meeting 503 Service Unavailable (2ms)`이고 원인 줄은 없어 이슈 #13과 같은 모양입니다(원인 미확인). 로컬에서 이 테스트만 5번 반복해 5번 통과(`.utmp/ci-15c-isolated/run.log`), 같은 run 2차 시도(전체 재실행)는 단위 136개·Playwright 252개 통과로 성공 |
| 2. 게이트웨이     | `node --check api/gateway.js && node scripts/build-vercel.mjs` (`3bc8af8`)                                                                                                                    | exit 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 4. 공백           | `git diff --check 2643cce...HEAD`, 새 파일은 stage 뒤 `git diff --cached --check`                                                                                                             | 모두 통과                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### 일회 실측(검사 지점 6)

- T2 로컬 D1: `PRAGMA foreign_keys` = 1이고, 없는 세션을 가리키는 구독 INSERT는 `FOREIGN KEY constraint failed`, 세션 하나를 지우면 그 세션의 구독만 사라졌습니다. 0000·0001만 적용한 D1에서 비로그인 GET 200 `{"user":"","rooms":[]}`, 회원가입·로그인 POST 200과 쿠키(`pushPublicKey` 없음), 로그인 GET 200(기존 방 목록, 키 없음), logout 200 `{}`. 0002까지 적용한 빈 D1에서 병렬 GET 6개가 모두 같은 키(65바이트, 첫 바이트 0x04)를 냈고 키 행은 1개, 서버를 다시 띄워도 같은 키였습니다. 실측 스크립트에 일부러 틀린 조건(0000·0001 쪽에도 0002 적용)을 넣으면 exit 1이었습니다.
- T3 로컬 workerd: 3초 늦춘 `waitUntil` 작업을 넣은 GET이 5ms에 200을 돌려줬고 그때 작업은 끝나지 않았으며, 작업 끝 줄은 응답 3006ms 뒤에 남았습니다. 지연 0ms로 바꾼 거짓 통과 검사는 exit 1이었습니다.
- T5 저장소 앱(`26f6d4e`, T5 화면이 들어가기 전, 테스트 서버, 로그인하지 않은 일반 데스크톱 문맥): Chromium은 권한 미부여·`notifications` 부여 두 문맥 모두 `Notification.permission` `denied`, service worker 준비 완료(등록 scope `/`, `/sw.js`), `getSubscription()` `null`이었습니다. WebKit 26.6은 `default`, service worker 준비 완료, 등록 `/sw.js`였고, 직접 관측한 것은 **`getSubscription()`이 10초 안에 끝나지 않은 것**입니다(처음 실행은 한 evaluate가 6분 넘게 멈춰 중단). 사용자 결정 "A. 그대로 구현, 기록만"에 따라 상태 표는 바꾸지 않았습니다. 필요한 API가 있고 유효한 공개 키를 받은 로그인 상태라면 이 경우 알림 줄은 "준비 중"(누를 수 없는 "알림 켜기")에 머무를 것으로 코드상 예상하지만, 그 화면을 이 실측으로 본 것은 아닙니다. 감독의 촬영 준비 실행(dry2)에서 로그인한 모바일 WebKit 문맥의 실제 계정 시트는 미지원 안내를 보였습니다. 로그아웃은 기기 해지를 기다리지 않으므로(최종 리뷰 뒤 사용자 결정 "A. 기다리지 않고 바로 로그아웃") 이 경우에도 멈추지 않습니다.

### 바뀌는 기존 테스트와 "예상" 행 확인

- 허용 표의 기대값 변경은 T2의 세 곳(`tests/support/fixtures.ts`의 회원가입 응답·`listRooms()` 키 목록에 `pushPublicKey`, `tests/api/signup.spec.ts`의 `pushPublicKey: expect.any(String)`)뿐이고, 그 밖의 기존 테스트 기대값·이름·fixture는 바꾸지 않았습니다.
- "예상" 행 첫 확인(`4b30f38` 작업본, 360·430): `meeting-entry.spec.ts`(화면으로 모임 만들기), `meeting.spec.ts`(화면으로 참가 뒤 바로 제출), `initial-connection.spec.ts`(참가 실패·성공), "내 계정" 시트를 여는 `sheet-focus-mocked.spec.ts`·`sheet-focus.spec.ts`·`meeting-sync.spec.ts`, 모의 GET e2e(`*-mocked`, `meeting-sync`, `timing`, `meeting-schedule-sync`, `signup`) 11파일 106개가 모두 통과했습니다. 헤드리스 Chromium은 권한이 거절 상태라 성공 직후 바텀시트가 뜨지 않습니다(S2). 모의 GET e2e는 T4에서도 service worker 등록이 더해진 뒤 82개가 통과했습니다.
- 허용 표의 나머지("그 밖의 단위·API·e2e", 키 없는 GET 대역을 쓰는 `room-entry.spec.ts` 포함)는 위 전체 검증 1회(252개 통과)로 확인했습니다. 기존 테스트의 실패와 재실행은 없었습니다.

### 변형 실험

절차는 완료 조건 3입니다. 기준 커밋에서 시작 전과 되돌린 뒤 모두 `test -z "$(git status --porcelain --untracked-files=all)"`가 성공했고, 변형은 한 번에 하나씩 적용했습니다. 해당 새 테스트만 돌렸고(Playwright 테스트 서버는 실행마다 새로 빌드), 되돌린 뒤 같은 명령은 모두 exit 0이었습니다. 빌드·서버 실패로 끝난 변형은 없습니다. 각 티켓은 자기 항목을 돌렸고, T5 끝에서는 그 뒤 대상 파일이 바뀐 항목만 `012dd51`에서 다시 돌렸고, 최종 리뷰 반영 `6bb055d`가 바꾼 파일(`app/page.tsx`·`hooks/use-push-notifications.ts`·`lib/web-push.ts`·`tests/web-push.test.ts`)의 항목은 한 번 더 돌렸습니다: T4 `/?room=` 목록 확인과 T5 3개는 `6bb055d`, T1 단위 17개는 `221f2f1`. 재검수 반영 `3bc8af8`이 바꾼 `app/page.tsx`·`hooks/use-push-notifications.ts`의 항목(T4 `/?room=` 목록 확인, T5 3개)은 `3bc8af8`에서 다시 돌렸습니다. `6bb055d`의 T1 재실행에서 "한 구독의 예외를 다른 구독까지 전파"가 잡히지 않아(exit 0) 원인(기한 경쟁에서 예외를 그 자리에서 삼켜 기존 처리가 가려짐)을 `221f2f1`에서 고쳤고, 그 뒤 17개를 다시 돌렸습니다.

| 티켓                   | 기준                                                                          | 항목                                                                                                                                                                                                                          | 결과                                                                                                                                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1 발송 모듈           | `0aa20d0`, `012dd51`·`221f2f1` 재실행                                         | 목록 13개 + 검수 추가 6개(HKDF info, `aud`, `TTL`, `redirect: 'manual'`, 404·410 분류, 예외 전파, 허용 호스트 네 개를 하나씩, 호스트 "포함" 비교, 차단 인자 삭제·값 0, 기한 확인, 키 검사, 주소 표기, 레코드 경계, 차단 위치) | 모두 `npm test` 또는 API 검사에서 exit 1. `lib/web-push.ts`·`lib/push-subscription.ts`·`tests/web-push.test.ts`가 T2·T3에서 바뀌어 단위 17개를 다시 돌렸고 모두 exit 1. 차단 인자 2개는 `scripts/test-server.mjs`가 그대로라 다시 돌리지 않음 |
| T2 구독 저장           | `03c34a3`, `012dd51` 재실행                                                   | 해지의 계정 조건, 이동 조건의 auth·p256dh 비교, 세션 연쇄 삭제, 등록의 세션 유효 조건, 로그인 GET 공개 키 + 검수 추가 2개                                                                                                     | 모두 잡힘. `lib/push-store.ts`·`app/api/meeting/route.ts`가 T3에서 바뀌어 7개를 다시 돌렸고 모두 단위 또는 API exit 1. 연쇄 삭제는 마이그레이션·테스트가 그대로라 다시 돌리지 않음                                                            |
| T3 발송 연결           | `a4d505a`                                                                     | 행동한 계정 빼기, `region` 시작 받는 사람, 제목의 닉네임, 동률 날짜, 페이로드 주소, 발송 예약 삭제·위치, 404·410 세대 비교, 발송 대상 세션 조건, 같은 단계 빈 목록, 발송 연결 + 검수 추가 3개                                 | 15개 중 14개 exit 1. 대상 파일이 그 뒤 바뀌지 않아 다시 돌리지 않음                                                                                                                                                                           |
| T4 service worker·진입 | `cd068a3`·`617f285`·`1b21b12`·`26f6d4e`, `012dd51`·`6bb055d`·`3bc8af8` 재실행 | 게이트웨이 `/sw.js`, `/?room=` 목록 확인, `notificationclick` 열린 창 재사용, 페이로드 주소                                                                                                                                   | 모두 exit 1. `app/page.tsx`가 T5에서 바뀌어 `/?room=` 목록 확인을 다시 돌렸고 exit 1("나간·종료된·없는 모임이면 홈과 기존 토스트" 360·430, `Expected substring: "우리 언제 만날까요?" Received string: "종료된 약속이에요"`)                  |
| T5 화면                | `012dd51`, `6bb055d`·`3bc8af8` 재실행                                         | 아래 표                                                                                                                                                                                                                       | 3개 모두 exit 1                                                                                                                                                                                                                               |

| T5 변형                                 | 명령                                                                                                               | 실패한 테스트와 메시지                                                                                                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "나중에" 기록을 지움                    | `npx playwright test --project=chromium-360 --project=chromium-430 tests/e2e/push-ui.spec.ts -g '"나중에" 뒤에는'` | "모임 만들기·참가 직후 꺼짐이면 바텀시트가 한 번 뜨고 "나중에" 뒤에는 그 기기에서 뜨지 않는다"(360·430): `expect(locator).toHaveCount(expected) failed Expected: 0 Received: 1`                                                       |
| 로그아웃 순서에서 기기 해지 시도를 지움 | 같은 명령, `-g '로그아웃은 상태와 관계없이'`                                                                       | "로그아웃은 상태와 관계없이 기기 구독 해지를 시도한 뒤 logout을 보낸다"(360·430): `expect(received).toEqual(expected) // deep equality - Expected - 3 + Received + 1`(logout 때 기기 기록에 해지가 없음)                              |
| 다시 맞추기를 폴링마다 보내게 바꿈      | 같은 명령, `-g '다시 맞추기는 폴링 중 한 번만'`                                                                    | "다시 맞추기는 폴링 중 한 번만 보내고, 실패하면 꺼짐으로 보인 뒤 탭 복귀 때 다시 보낸다"(360·430): `expect(locator).toBeEnabled() failed … element(s) not found`(실패한 첫 등록 뒤 곧바로 다시 보내 켜짐이 되어 "꺼짐"이 보이지 않음) |

결정으로 바뀐 변형 기대와 잡히지 않은 변형:

- "등록의 세션 유효 조건을 지움"은 구독 저장 단위 테스트(`node:sqlite` D1 대역)가 잡습니다(재실행에서도 단위 exit 1). HTTP 검사(검사 지점 3)는 앞선 `currentUser` 검사와 `initialize()`의 만료 세션 정리 때문에 이 변형을 결정적으로 잡지 못해 exit 0입니다(감독 판단, 이슈 정정 1행).
- "발송 대상 선택에서 세션 유효 조건을 지움"은 대상 선택과 보내기 직전 확인 양쪽에서 지울 때 검사 지점 2가 잡습니다. 대상 선택에서만 지우면 보내기 직전 확인(T3 검수 반영)이 같은 조건을 다시 봐서 동작이 그대로라 exit 0입니다. 이중 방어라 결함으로 보지 않았습니다(이슈 정정 2행).
- "`notificationclick`에서 열린 창 재사용을 지움"은 사용자 결정 "A. 그 창을 모임 주소로 이동 (추천)"에 따라 "열린 창을 앞으로 가져와 그 주소로 이동"을 지우는 변형으로 돌렸습니다.

### 사용자 결정으로 받아들인 점

- 알림 클릭은 열린 같은 출처 창을 `/?room=<id>`(또는 `/`)로 이동시킵니다. 그 창에서 진행 중이던 저장 요청이 끊길 수 있습니다(사용자 결정 "A. 그 창을 모임 주소로 이동 (추천)").
- 열린 창이 아직 service worker의 제어를 받지 않아(처음 연 탭, 새로고침 전) 이동이 거절되면 같은 주소를 새 창으로 엽니다. 이 경우만 창이 하나 더 생깁니다(사용자 결정 "① 거절되면 새 창 (추천)"). service worker는 `clients.claim()` 없이 push·notificationclick만 처리합니다.
- Playwright WebKit의 `getSubscription()` 멈춤은 상태 표를 바꾸지 않고 기록만 합니다(사용자 결정 "A. 그대로 구현, 기록만 (감독 추천)").
- 로그아웃 때 기기 해지는 기다리지 않습니다. 진행 중인 저장이 없으면 바로, 있으면 그 저장이 끝난 뒤 로그아웃을 한 번 요청하고, 로그아웃 중에는 알림 켜기를 시작하지 않습니다. 이미 호출한 기기 해지가 끝날 때까지 그 기기는 "준비 중"으로 보고(다시 맞추기·켜짐 없음), 끝나면 그때 로그인한 세션이 실제 구독을 다시 읽습니다. 늦게 끝난 기기 해지 결과를 새 세션에 쓰지 않고, 해지 전에 다른 로그인이 있으면 해지하지 않습니다(사용자 결정 "A. 기다리지 않고 바로 로그아웃 (추천)").

### 화면 확인

감독이 같은 Playwright 촬영 스크립트(커밋하지 않음)로 변경 전은 시작 커밋 `32e6929`(`2643cce` + ADR 문서)의 임시 워크트리, 변경 후는 `ba86206`(마지막 코드 커밋 `3bc8af8`, 이후는 문서만)에서 찍었습니다. 전·후 각 10개 실행이 모두 통과했습니다.

- 조건: Chromium 153.0.8010.12·WebKit 26.6(Playwright webkit 2359), isMobile·hasTouch, ko-KR·Asia/Seoul. 크기는 360×900, 430×900, 360×640, 화면 확대 150%(CSS 240×600·287×600). 닉네임 20자 계정과 25자 방 이름(가장 긴 경우). 이미지 로딩 완료를 기다린 뒤 찍었습니다.
- 상태: 홈, "내 계정" 시트(실제 브라우저 상태), 화면으로 모임 만들기, 만들기 직후, 실제 모임 화면(성공 직후 시트가 있으면 닫은 뒤), "내 계정" 시트의 알림 꺼짐·켜짐·거절·미지원·준비 중, 만들기 직후 바텀시트(꺼짐·미지원). 알림 상태는 `tests/e2e/push-ui.spec.ts`와 같은 브라우저 API 모의를 페이지 시작 전에 넣었고, 찍기 전에 상태별 문구·버튼 활성 여부·시트 유무를 단언했습니다(변경 전은 알림 줄과 성공 직후 시트가 없어야 함).
- 촬영 도구 우회: Playwright WebKit의 모바일 에뮬레이션에는 `Notification`·`PushManager`·`navigator.serviceWorker`가 없어 모의가 적용되지 않습니다. 촬영 스크립트에서만 미지원이 아닌 상태에 빈 대역을 먼저 정의했습니다(앱·테스트 코드는 그대로). 그래서 WebKit의 실제 브라우저 상태 장면은 미지원 안내를 보입니다.
- 측정(두 엔진·다섯 크기 모두): 모든 장면의 가로 넘침(`scrollWidth − innerWidth`)과 시트 안쪽 가로 넘침 0. "내 계정" 시트는 아래 끝 간격 0으로 화면 아래에 붙은 채 위로 자랐고, 로그아웃 버튼의 화면 좌표는 전·후 같았습니다(예: 360×900 y=810, 360×640 y=550, 150% y=510). 시트 높이는 360×900 Chromium 기준 223.5px → 상태별 285–304px입니다. 모든 상태에서 로그아웃 버튼이 찍을 때 화면 안에 있었고 스크롤로도 닿았습니다. 만들기 직후 바텀시트는 변경 전 0개, 변경 후 꺼짐·미지원에서 1개였고, 버튼 네 변이 모두 화면 안이었습니다(360×640·150% 포함). 모임 화면의 하단 고정 버튼 위치는 전·후 같았습니다.
- 이미지(커밋하지 않음): 폭별 전·후 비교 `.utmp/screens/compare-360.png`, `.utmp/screens/compare-430.png`(PR에는 이 두 장만 첨부). 상태별 `.utmp/screens/before/`, `.utmp/screens/after/`(`<엔진>-<크기>-<장면>.png`, 측정 `<엔진>-<크기>-metrics.json`, 요약 `.utmp/screens/metrics-summary.txt`).
- 실제 잠금 화면·알림 센터의 알림은 헤드리스가 표시하지 않아 사람 확인(Q17)·배포 후 확인(Q18)으로 넘깁니다.
- 사용자 승인: 2026-11-21 PR을 열기 전에 사용자가 폭별 전·후 비교 이미지(`compare-360.png`·`compare-430.png`)로 화면을 판정했고 결과는 "통과"입니다.

### 사람 확인(회의 Q17, 참고 확인)

2026-11-21 PR #15를 연 뒤 사용자가 이 Mac의 Chrome 두 계정(A 기본 프로필, B 다른 프로필·시크릿 창)으로 확인했습니다. 감독이 이슈 R8 절차대로 `npm run build` → 로컬 D1에 `0000`·`0001`·`0002` 적용(모두 exit 0) → `npx wrangler dev --config dist/server/wrangler.json --port 8787`(발송 차단 설정 없음, 실제 푸시 서비스로 발송)을 띄웠고, macOS 26.6.2입니다. 로컬 D1만 썼습니다.

| 항목                                                                              | 결과 |
| --------------------------------------------------------------------------------- | ---- |
| 1. 켜기: 모임 만든 직후 바텀시트 [알림 켜기] → 권한 허용 → "알림 켜짐"            | 통과 |
| 2. 양성: A 먼저 제출 → B 참가·마지막 제출 → A가 일정 마감 알림(제목 방 이름) 수신 | 통과 |
| 3. 열기: 알림을 눌러 A의 창에서 그 모임 열림                                      | 통과 |
| 4. 음성: A 끄기 → 새 모임에서 같은 순서 → A 미수신                                | 통과 |

- 사용자 답 원문: "모두 잘 돼". Chrome 158.0.8127.36 (공식 빌드) (arm64). 항목별 세부 화면은 기록되지 않았습니다.

### 미검증

- 실제 푸시 서비스로의 발송과 기기의 실제 수신·잠금 화면 표시·알림 클릭: 자동 테스트는 발송 차단 설정으로 서명·암호화까지만 거칩니다. Mac Chrome localhost의 실제 수신은 아래 "사람 확인"에서 사용자가 확인했습니다. 배포 후 확인(회의 Q18, iPhone 13 홈 화면 앱·Vercel `/sw.js`·0002 적용)은 아직 하지 않았습니다.
- 남은 위험: 실제 iPhone Safari도 Playwright WebKit처럼 `getSubscription()`이 끝나지 않으면 배포 뒤 "준비 중"에서 멈출 수 있습니다. 배포 후 확인 Q18 5번에서 확인하고, 같으면 후속으로 고칩니다.
- 이벤트 합성의 한계: push는 CDP `ServiceWorker.deliverPushMessage`로 등록된 리스너 경로까지 확인했고(표시만 대역), `notificationclick`은 합성하지 않고 이름 있는 처리기를 가짜 이벤트·`clients`(실제 `self.clients` 포함)로 직접 불러 확인했습니다. 실제 OS 알림 클릭의 사용자 활성화(창 초점 허용)는 확인하지 못했습니다. CDP 합성 push는 PR CI(Linux headless)에서도 통과했습니다.
- 알림 화면 e2e는 브라우저 API(`Notification.permission`·`PushManager`·service worker 준비)를 페이지 시작 전 스크립트로 바꾼 결과입니다. 계정이 바뀌는 경쟁 시나리오 4개와 저장 중 로그아웃 시나리오 1개는 다른 계정의 로그인·로그아웃 응답을 라우터가 대신했습니다(구독 저장은 실제 API/D1).
- 구독 저장 단위 테스트의 `node:sqlite` 대역은 Workers isolate 사이의 동시성, D1 `batch()`의 트랜잭션 의미, 오류 문구를 재현하지 않습니다. 실제 D1 동시 실행은 하지 않았습니다.
- Android Chrome 실기기는 없어 확인하지 못했습니다.
- 남은 위험(기존 동작): logout은 그때의 쿠키로 나가므로, 다른 탭이 먼저 다른 계정으로 로그인해 공유 쿠키가 바뀐 뒤 이 탭에서 로그아웃하면 그 다른 계정의 세션이 끝납니다. `32e6929`부터 있던 동작이고, 최종 리뷰 뒤 로그아웃 전의 기기 조회·해지 대기(최대 3초)를 없애, 그 대기로 넓어졌던 틈을 없앴습니다. 진행 중인 저장이 끝나기를 기다리는 동안의 틈은 남습니다. 막으려면 logout 계약 변경이 필요해 이 PR 범위 밖입니다.

### 범위 밖 발견

- 첫 조회·폴링의 방 목록은 얕게만 검사합니다. `/?room=` 진입 대상에만 방 화면이 읽는 필드와 단계별 필수값·중첩 자료형·링크 주소(절대 http(s))·달력 날짜 검사를 더했고, 같은 손상 목록이면 홈 목록 렌더링이 먼저 실패할 수 있습니다. 목록 전체 검증 강화는 이 PR 범위 밖으로 남깁니다(T4).
- 전체 Playwright 실행의 로그인·회원가입 합계(44)가 테스트 서버 IP 제한(50)에 가깝습니다. 실패로 워커가 다시 시작되면 공유 계정 3개를 다시 가입시켜 한도에 걸릴 수 있습니다.

### 문서 대조

| 항목                                                   | 위치                                |
| ------------------------------------------------------ | ----------------------------------- |
| 고친 service worker 문장                               | `README.md` 45행                    |
| 고친 "푸시 알림 미포함" 문장(기준 README에는 이 한 곳) | `README.md` 212행                   |
| "실제 서비스와의 차이"의 알림 범위 문장                | `README.md` 83행                    |
| 알림 동작: 받는 순간·받는 사람                         | `README.md` 47–58행                 |
| 알림 동작: 기기별 켜기·끄기, 켜는 곳                   | `README.md` 62–63행                 |
| 알림 동작: 로그아웃·로그인 만료 시 꺼짐                | `README.md` 64행                    |
| 알림 동작: iPhone은 홈 화면 앱만                       | `README.md` 65행                    |
| 알림 클릭(열린 창 이동, 거절되면 새 창)                | `README.md` 66행                    |
| 알림 동작: 예약 알림 없음                              | `README.md` 67행                    |
| 로컬 D1 준비의 `0002` 명령과 확인점                    | `README.md` 199행, 204행, 207–210행 |
| "코드 위치"의 새 파일                                  | `README.md` 110–111행, 116–123행    |
| 알림 검사·발송 차단·브라우저 API 모의                  | `README.md` 175행                   |
| 게이트웨이가 넘기는 `/sw.js`                           | `VERCEL.md` 46행                    |
| 원본 재배포 뒤에야 응답                                | `VERCEL.md` 47행                    |

## 2026-11-22 wrangler 4.166.0 업그레이드

이슈 #16. 시작 커밋 `649a8fd`에서 만든 `chore/upgrade-wrangler` 브랜치의 `453156a`(의존성 업그레이드)와 `b68d9f3`(배포 설정 고정)을 macOS, Node 24.3.0, npm 11.4.2, Playwright 1.63.0에서 확인했습니다. 모두 로컬 결과이며 원격 CI·Vercel 게이트웨이·운영 Workers·실제 배포 검증이 아닙니다. 아래 "설정 변경 작업 트리"는 `453156a`에 `vite.config.ts` 변경(커밋 전, 뒤에 `b68d9f3`으로 커밋)을 얹은 상태입니다. 전체 검증만 `b68d9f3` 깨끗한 트리에서 돌렸습니다.

### 바꾼 것

| 패키지                      | 전           | 후           |
| --------------------------- | ------------ | ------------ |
| `wrangler`                  | 4.92.0       | 4.166.0      |
| `@cloudflare/workers-types` | 4.20260515.1 | 5.20261121.1 |
| `@cloudflare/vite-plugin`   | 1.37.1       | 1.70.1       |

- `wrangler` 4.166.0은 `@cloudflare/workers-types` ^5를 peer로 요구합니다. 4.x를 두면 npm이 설치를 거절합니다(ERESOLVE).
- 플러그인을 1.37.1로 두고 위 둘만 올리는 조합도 시험했습니다. 설치·타입 검사·빌드는 되고 빌드 산출물도 `649a8fd`와 같았습니다. 하지만 플러그인 1.37.1이 `dist/server/wrangler.json`에 쓰는 `legacy_env: true`를 `wrangler` 4.166.0이 `The "legacy_env" field is no longer supported` 오류로 거절해, 테스트 서버의 `wrangler d1 execute`와 `npm run start`가 뜨지 않았습니다. 공식 릴리스 기준으로 `legacy_env` 제거는 [`wrangler` 4.111.0](https://github.com/cloudflare/workers-sdk/releases/tag/wrangler@4.111.0), 끊긴 GET·HEAD 자동 재시도는 [4.129.1](https://github.com/cloudflare/workers-sdk/releases/tag/wrangler@4.129.1)입니다. [4.114.0](https://github.com/cloudflare/workers-sdk/releases/tag/wrangler@4.114.0)부터 자동 리다이렉트로 읽은 설정에는 예외가 있지만, 이 저장소는 `--config dist/server/wrangler.json`으로 설정을 명시하므로 이 경로에서는 둘을 같이 만족하는 버전이 없습니다. 패키지 문구 조사(npm 배포본 표본)로는 거절 문구가 4.110.0에 없고 4.115.0에 있었고, 재시도 코드는 4.125.0에 없고 4.130.0에 있었습니다. 실제로 실행한 버전은 4.92.0과 4.166.0뿐입니다.
- 플러그인 1.70.1은 지정이 없으면 `compatibility_date`를 자기 기본값(2026-11-17)으로, `upload_source_maps`를 true로 내보내고 서버 소스맵을 만듭니다. `vite.config.ts`의 `localBindingConfig`에 `compatibility_date: '2026-05-15'`와 `upload_source_maps: false`를 적어 이전 값을 고정했습니다. 앱 코드·테스트는 바꾸지 않았습니다.

### 실행한 검사

| 조건             | 명령                                                                                                                              | 결과                                                                                                                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 전체 검증        | `npm run typecheck` → `npm run lint:all` → `npm run test:all` (`b68d9f3`)                                                         | 셋 다 exit 0. 단위 50개 통과, Playwright 136개 통과(2.2분)                                                                                                                                             |
| 빌드 산출물 비교 | `649a8fd` 임시 워크트리(`npm ci`)와 설정 변경 작업 트리에서 각각 `npm run build`, `dist/server/wrangler.json`·서버 `.map` 수 비교 | 아래 표의 차이만 있음. 변형(차이를 하나도 허용하지 않는 비교, 같은 작업 트리)은 exit 1                                                                                                                 |
| 로컬 실행        | 설정 변경 작업 트리에서 `npm run build` → `npm run start` 뒤 `GET /`·`/api/meeting`·`/sw.js`                                      | 2초 안에 응답. `/` 200, `/api/meeting` 200(`{"user":"","rooms":[]}`), `/sw.js` 404(`649a8fd`에 파일 없음). `.openai/hosting.json` `d1`은 `DB`, `vite.config.ts`의 `binding: d1`, 산출물 D1 바인딩 `DB` |
| 공백             | `git diff --check origin/main...HEAD`                                                                                             | 통과                                                                                                                                                                                                   |

빌드 산출물(`dist/server/wrangler.json`) 차이:

| 항목                                                                                | `649a8fd` 빌드 | 설정 변경 작업 트리 빌드 |
| ----------------------------------------------------------------------------------- | -------------- | ------------------------ |
| `compatibility_date`                                                                | 2026-05-15     | 2026-05-15               |
| `compatibility_flags`, `main`, `assets`, D1 `binding`·`database_name`·`database_id` |                | 같음                     |
| 서버 `.map` 파일                                                                    | 0개            | 0개                      |
| `upload_source_maps`                                                                | 없음           | `false`                  |
| D1 `migrations_dir`                                                                 | 없음           | `../../migrations`       |
| `legacy_env`                                                                        | `true`         | 없음                     |
| `agent_memory`, `connect`, `k2` / `exports`                                         | 없음           | 빈 배열 / 빈 객체        |

### 업그레이드 전·후 재현

`scripts/test-server.mjs`(4317 포트, 임시 D1)를 띄우고, 다른 출처 POST(70000B, #13의 64KiB 상한을 넘김) 뒤 정적 청크(`layout-segment-context-*.js`)를 GET했습니다. 2.5초 안에 끝나지 않으면 "멈춤"으로 세고 다른 요청을 하나 보냈습니다. 같은 POST 뒤 같은 출처 POST(빈 닉네임 로그인, 정상이면 400)의 상태도 셌습니다. 각 20회입니다. 전은 `649a8fd` 임시 워크트리, 후는 설정 변경 작업 트리입니다.

| 측정                | 전 (4.92.0)                                      | 후 (4.166.0)           |
| ------------------- | ------------------------------------------------ | ---------------------- |
| 청크 GET 멈춤       | 20/20 (2510–2523ms, 다른 요청 뒤에야 200)        | 0/20 (2–5ms, 모두 200) |
| 다음 같은 출처 POST | 503 20/20 ("Your worker restarted mid-request…") | 400 20/20              |

판정 변형(멈춤 기준 1ms)은 더 이른 상태(`649a8fd`에 `package.json`·`package-lock.json` 업그레이드만 얹은 작업 트리, 4.166.0)에서 돌렸고 5/5를 멈춤으로 세어 exit 1이었습니다.

### npm audit

| lock                                 | 결과                               |
| ------------------------------------ | ---------------------------------- |
| `649a8fd`                            | 17건(낮음 1·중간 3·높음 10·치명 3) |
| 플러그인 1.37.1 유지 조합(쓰지 않음) | 17건(낮음 1·중간 5·높음 8·치명 3)  |
| `b68d9f3`                            | 10건(중간 3·높음 4·치명 3)         |

남은 10건은 vite, react-server-dom-webpack, tinypool 등 이번 범위 밖 패키지입니다.

### 미검증과 남은 위험

- 원격 PR CI(Linux)와 Linux에서의 재현율은 확인하지 않았습니다.
- 산출물에 새로 생긴 D1 `migrations_dir`, 명시된 `upload_source_maps: false`, 빈 필드가 Sites 배포에 영향이 없는지는 실제 배포로 확인하지 않았습니다. 운영·Vercel 게이트웨이도 보지 않았습니다.
- 업그레이드 후 재현에서 연결이 끊겼다가 재시도로 풀린 것인지, 처음부터 끊기지 않은 것인지는 계측하지 않아 구분하지 못했습니다.
- 4.92.0에서 관찰된 "연결이 끊긴 직후 `/` GET이면 wrangler 종료"는 다시 재지 않았습니다.
- 플러그인 안에 `wrangler` 4.164.0이 따로 설치됩니다. Vite 플러그인은 내부 4.164.0을 쓰고(빌드와 `npm run dev`의 Vite 개발 서버), `npm run start`·테스트 서버 CLI는 루트 4.166.0을 실행합니다.

## 2026-11-22 다른 출처 POST 거절 전 요청 본문 비우기

이슈 #13. 시작 커밋 `2643cce`에서 만든 `fix/cross-origin-body-drain` 브랜치에서 `6eee327`(첫 구현), `8ae779d`(검수 반영: 상한 스트림 읽기), `ec668ff`(재검수 반영: BYOB 정확 상한·reader 해제), `dc26cc5`(상한 테스트 보강)를 macOS, Node 24.3.0, Playwright 1.63.0에서 확인했습니다. 모두 로컬 결과이며 원격 CI·Vercel 게이트웨이·운영 Workers 검증이 아닙니다. 아래 "작업 트리"는 표시한 커밋에 커밋 전 변경을 얹은 상태입니다.

### 실행한 검사

| 조건                               | 명령                                                                                                                     | 결과                                                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 전체 검증                          | `npm run typecheck` → `npm run lint:all` → `npm run test:all` (`dc26cc5`, 이 문서 수정만 커밋 전)                        | 셋 다 exit 0. 단위 50개 통과, Playwright 136개 통과(2.2분). `ec668ff`에서도 같은 결과                                                                    |
| 회귀 테스트 수정 전 실패           | `npx playwright test --project=api tests/api/auth.spec.ts -g '본문이 큰 다른 출처'` (`2643cce` 작업 트리, 테스트만 추가) | exit 1. 첫 회차에서 `Expected: 413`, `Received: 503`                                                                                                     |
| 상한 단위 테스트 수정 전 실패(1차) | `npm test` (`6eee327` 작업 트리, `discardBody`가 `arrayBuffer()` 동작)                                                   | 바이트 상한·시간 상한 테스트 2개가 5초 시간 초과로 실패                                                                                                  |
| 상한 단위 테스트 수정 전 실패(2차) | `npm test` (`f866de0` 작업 트리, 새 테스트와 `8ae779d`의 기본 reader 구현)                                               | 7개 중 6개 실패: 이미 잠긴 본문에서 `TypeError: ReadableStream is locked`, 읽기 오류 뒤 `locked` true, 바이트 소스에 BYOB 요청이 오지 않아 읽은 바이트 0 |
| 공백                               | `git diff --check origin/main...HEAD`, 새 파일은 stage 뒤 `git diff --cached --check`                                    | 통과                                                                                                                                                     |

새 테스트는 `tests/api/auth.spec.ts` "본문이 큰 다른 출처 요청을 거절한 뒤에도 다음 요청이 처리된다"(5000B 패딩을 넣은 5030B JSON 다른 출처 403 직후 20001자 POST가 413인지 20쌍)와 `tests/discard-body.test.ts` 8개(본문 없음, 상한 아래 EOF, 정확히 64KiB 뒤 멈춤, 1MiB 본문, 1B 뒤 멈춤, 읽기 오류, 이미 잠긴 본문, 바이트 스트림 아님)입니다. 단위 테스트는 각 경우에 읽은 바이트 수, 취소 여부, 끝난 뒤 `body.locked`를 단언합니다. 기존 테스트의 기대값·이름·fixture는 바꾸지 않았습니다.

### 비우는 방법 비교

진단 재현 루프(다른 출처 POST 바로 다음 같은 출처 POST, Node `fetch`, 본문은 지정 바이트의 JSON)로 다음 요청의 503 수를 셌습니다.

| 방법 (측정 상태)                                                 | 403 본문 0B·300B | 403 본문 5000B·20001B | 그 밖                                                    |
| ---------------------------------------------------------------- | ---------------- | --------------------- | -------------------------------------------------------- |
| 수정 없음 (`2643cce` 작업 트리)                                  | 0/200            | 199/200               |                                                          |
| `req.body?.cancel()` (`2643cce` 작업 트리)                       | 0/400            | 399/400               |                                                          |
| `req.arrayBuffer()` (`2643cce` 작업 트리, `6eee327`과 같은 코드) | 0/400            | 0/400                 |                                                          |
| 청크 단위 상한 (`6eee327` 작업 트리, `8ae779d`와 같은 코드)      |                  | 0/400                 | 60000B·65536B 각 0/200, 70000B·131072B 각 200/200        |
| BYOB 정확 상한 (`f866de0` 작업 트리, `ec668ff`와 같은 코드)      |                  | 0/400                 | 60000B·65536B·65537B 각 0/200, 70000B 200/200            |
| 같은 코드, 403 응답도 셈                                         |                  |                       | 65535B·65536B·65537B 각 403 200/200, 다음 요청 503 0/200 |

`cancel()`은 효과가 없었습니다. 첫 검수에서 `arrayBuffer()`가 거절할 본문을 상한 없이 모으고 멈춘 요청의 403을 미룬다는 지적을 받아 64KiB(진단 크기 20001B와 20000자 본문 최대 60000B를 덮음)·1초 상한을 두었습니다. 재검수에서 상한 뒤에도 다음 청크를 통째로 읽고, 이미 잠긴 본문에서 400이 되고, reader를 해제하지 않는다는 지적을 받았습니다. 그래서 BYOB reader로 남은 예산만큼만 읽고, 획득 실패·바이트 스트림 아님은 건드리지 않고 403으로 돌아가며, 직접 잡은 reader는 항상 해제하도록 바꿨습니다. 로컬 workerd의 요청 본문도 BYOB 읽기를 지원합니다. 지원하지 않았다면 본문을 읽지 않고 돌아가 5000B에서 503이 났을 것입니다.

### 변형 실험

변형을 하나씩 적용했습니다. 변형 전과 되돌린 뒤 모두 `test -z "$(git status --porcelain --untracked-files=all)"`가 성공했습니다. 상한 변형은 `93cf835`(코드는 `ec668ff`와 같음)에서 돌렸고, 남은 예산 관련 두 변형은 `dc26cc5`의 테스트를 얹은 작업 트리에서 돌렸습니다.

| 변형 (`lib/discard-body.ts`)                                     | `npm test` 결과                                                                                           |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 바이트 계산 제거(`left -=` 삭제)                                 | exit 1. "상한보다 큰 본문" 1048576B 읽음, "정확히 상한만큼" 1002ms로 시간 초과까지 기다림                 |
| 남은 예산 무시(항상 16KiB 버퍼 전체 읽기)                        | exit 1. "상한보다 큰 본문" 66000B 읽음                                                                    |
| 시간 상한 제거(타이머가 끝내지 않음)                             | exit 1. "멈춘 본문" 5초 시간 초과                                                                         |
| `releaseLock()` 제거                                             | exit 1. 잠금 단언 5개 실패                                                                                |
| `cancel()` 제거                                                  | exit 1. 멈춤·상한 초과·정확히 상한 3개 실패                                                               |
| `while (left > 0)`을 `while (true)` 또는 `while (left >= 0)`으로 | exit 0. 예산이 0이면 길이 0의 BYOB 읽기가 TypeError로 바로 거절되어 같은 취소 경로로 가는 등가 변형입니다 |
| (보강 전 테스트) 남은 예산 무시                                  | 1KiB 단위 테스트 소스에서는 통과해, 큰 본문 테스트를 1000B 조각으로 보내도록 고쳤습니다(`dc26cc5`)        |

본문 비우기 제거(`await discardBody(req)` 삭제, `8ae779d` 작업 트리) 변형은 회귀 테스트가 항상 잡지는 못했습니다.

- 단독 실행(`-g`, 3회): 3/3 실패. 진단 재현 루프: 200/200 503.
- `auth.spec.ts` 파일 전체 실행: 첫 1회는 통과했고, 4회 반복에서는 4회 중 3회 실패했습니다.
- 커밋하지 않은 시험: 100쌍으로 늘리면 10회 중 9회, Node `fetch`로 바꾸면 6회 중 5회 실패했습니다.
- 서버 로그로 보면 회차 단위로 걸리거나 안 걸립니다. 실패 회차는 3–7쌍 만에 503이 났고, 통과 회차는 모든 쌍이 정상이었습니다. 반복 횟수를 늘려도 해결되지 않아 커밋한 20쌍을 유지했습니다. 원인은 진단하지 않았습니다.

### 미검증과 남은 위험

- 64KiB를 넘는 다른 출처 본문 뒤에는 로컬 `wrangler dev`에서 다음 요청이 여전히 503입니다(`8ae779d` 코드: 70000B·131072B 각 200/200, `ec668ff` 코드: 70000B 200/200, 65537B 이하 0). 운영 영향 근거는 없고(ProxyWorker는 `wrangler dev`에만 있음), 근본 수정은 #16(wrangler 업그레이드) 범위입니다.
- 상한 초과와 보내다 멈춘 본문은 실제 HTTP 테스트 대신 `tests/discard-body.test.ts` 단위 테스트로 확인했습니다. 상한 2배(128KiB) 본문을 API 테스트로 보내면 위 503 때문에 다음 테스트가 깨지고, 1바이트 뒤 멈춘 chunked 요청은 로컬 테스트 서버에서 5초 안에 응답이 오지 않았습니다(원인은 보지 않음).
- 라우트의 403은 `discardBody`가 어떤 경우에도 던지지 않는다는 단위 테스트에 기대며, 이미 잠긴 본문·읽기 오류를 실제 HTTP 요청으로 만들어 확인하지는 않았습니다.
- Vercel 게이트웨이(`api/gateway.js:84`)도 본문을 읽기 전에 403을 돌려줍니다. 이 PR 범위 밖이라 바꾸지 않았고 Vercel 런타임 동작은 확인하지 않았습니다.
- 운영 Workers·원격 CI는 확인하지 않았습니다.

## 2026-11-21 홈 화면 앱 정보·아이콘과 viewport-fit

이슈 #11. 시작 커밋 `0820b95`에서 만든 `feature/webapp-shape` 브랜치의 `c208fb8`(구현)·`6e7b438`(검수 반영)을 macOS, Node 24.3.0, Playwright 1.63.0, Chromium 153.0.8010.12에서 확인했습니다. 모두 로컬 결과이며 원격 CI·Vercel 게이트웨이·실제 배포 검증이 아닙니다.

### 실행한 검사

| 조건          | 명령                                                                                          | 결과                                                                                                                                                                                                                                                                                                                                               |
| ------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 전체 검증  | `npm run typecheck` → `npm run lint:all` → `npm run test:all` (`6e7b438`)                     | 셋 다 exit 0. 단위 42개 통과, Playwright 135개 통과(2.1분)                                                                                                                                                                                                                                                                                         |
| 1. 새 테스트  | 위 `test:all` 출력                                                                            | `tests/api/webapp.spec.ts` "홈 화면 앱 메타·앱 정보·아이콘이 HTML과 응답에서 일치한다", `tests/api/gateway.spec.ts`의 "vercel.json은 앱 정보·아이콘 경로를 정확한 게이트웨이 경로로 넘긴다"·"게이트웨이는 앱 정보·아이콘 경로를 고정 원본에 no-store로 넘기고 POST를 막는다"·"게이트웨이는 비슷하지만 허용하지 않은 경로를 404로 막는다" 모두 통과 |
| 2. 게이트웨이 | `node --check api/gateway.js && node scripts/build-vercel.mjs` (`6e7b438`)                    | exit 0                                                                                                                                                                                                                                                                                                                                             |
| 4. 공백       | `git diff --check 0820b95...HEAD` (`6e7b438`), 새 파일은 stage 뒤 `git diff --cached --check` | 모두 통과                                                                                                                                                                                                                                                                                                                                          |

기존 테스트의 기대값·이름·fixture는 바꾸지 않았고, 기존 테스트 실패는 없었습니다.

### 변형 실험

`6e7b438`을 기준으로 변형을 하나씩 적용하고 해당 새 spec만 `npx playwright test --project=api <spec>`로 돌렸습니다(테스트 서버는 실행마다 새로 빌드, 떠 있는 서버 재사용 없음). 변형 전과 되돌린 뒤 모두 `test -z "$(git status --porcelain --untracked-files=all)"`가 성공했고, 되돌린 뒤 같은 명령은 모두 exit 0이었습니다.

| 변형                                                                    | exit | 실패한 테스트와 메시지                                                                                                                |
| ----------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------- |
| manifest `display`를 "browser"로                                        | 1    | webapp.spec.ts: `toMatchObject`에서 `"display": "standalone"` 기대, `"browser"` 받음                                                  |
| `public/icons/icon-512.png` 삭제                                        | 1    | webapp.spec.ts: `/icons/icon-512.png status` Expected 200, Received 404                                                               |
| HTML manifest `href`만 `/manifest-other.webmanifest`로                  | 1    | webapp.spec.ts: Expected `.../manifest.webmanifest`, Received `.../manifest-other.webmanifest`                                        |
| `vercel.json` icon-512 rewrite의 destination 파일명을 `icon-512x.png`로 | 1    | gateway.spec.ts "vercel.json은…": destination 문자열 차이, "게이트웨이는…no-store…": `/icons/icon-512.png` Expected 200, Received 404 |
| 게이트웨이 허용 목록에서 `/manifest.webmanifest` 삭제                   | 1    | gateway.spec.ts "게이트웨이는…no-store…": `/manifest.webmanifest` Expected 200, Received 404                                          |
| (검수) 받은 HTML의 manifest 링크를 주석으로 감쌈                        | 1    | webapp.spec.ts: `Expected one tag with rel="manifest".`                                                                               |
| (검수) 받은 HTML의 manifest 링크 속성을 작은따옴표로                    | 0    | 브라우저와 같이 링크를 찾아 통과(기대대로)                                                                                            |
| (검수) manifest의 maskable `src`를 `/icons/icon-512.png`로              | 1    | webapp.spec.ts: `maskable 512x512` Expected `.../icon-maskable-512.png`, Received `.../icon-512.png`                                  |
| (검수) 192 아이콘의 선언 `type`을 `text/plain`으로                      | 1    | webapp.spec.ts: `any 192x192` Expected `image/png`, Received `text/plain`                                                             |

이슈의 변형 5개는 `c208fb8`에서도 같은 결과(모두 exit 1, 되돌린 뒤 exit 0)였습니다. 검수 반영 전 검사는 정규식으로 HTML을 읽어 주석 처리된 링크를 통과시키고, 같은 크기의 다른 아이콘 파일과 다른 선언 type도 통과시켰습니다. 반영 뒤 검사는 받은 HTML을 Chromium의 `DOMParser`로 해석하고, 아이콘 용도·크기별 고정 URL과 선언 type, apple-touch-icon 고정 URL을 대조합니다.

### 화면 확인

감독이 같은 Playwright 촬영 스크립트(커밋하지 않음)로 변경 전은 시작 커밋 `0820b95`의 임시 워크트리, 변경 후는 `6e7b438`(이후 커밋은 문서만)에서 찍었습니다.

- 조건: Chromium 153.0.8010.12·WebKit 26.6(Playwright webkit 2359), 폭 360·430 × 높이 900, isMobile·hasTouch. 이미지 로딩 완료를 기다린 뒤 찍었고, 전·후 각 4개 실행이 모두 통과했습니다.
- 상태: 로그인 화면(새 세션 `/`), 홈(API로 만든 테스트 계정 쿠키, 하단 "새 모임 만들기"), 바텀시트(홈 헤더 "설정"의 "내 계정" 시트).
- 측정(두 엔진·두 폭 모두 전·후 같음): 하단 고정 버튼 `padding-bottom` 22px, 바텀시트 `padding-bottom` 27px, 세 상태 모두 가로 넘침(`scrollWidth − innerWidth`) 0, 시트 아래 끝 간격 0. viewport 메타는 전 `width=device-width, initial-scale=1`, 후 `width=device-width, initial-scale=1, viewport-fit=cover`입니다.
- 픽셀 비교: 로그인 화면은 chromium-360·webkit-360·webkit-430에서 차이 0입니다. chromium-430만 상단 브랜드 로고 영역(33×34px)에서 채널 최대 13 차이가 있습니다. 같은 `app-logo.png`의 축소 렌더 차이이며 눈으로 보면 같습니다. 홈·시트의 차이는 실행마다 바뀌는 테스트 계정 이름 글자 영역뿐입니다.
- 첫 촬영에서 WebKit 360 로그인 화면이 로고 이미지 로딩 전에 찍혀, 이미지 로딩 대기를 더한 같은 스크립트로 전·후를 다시 찍었습니다.
- 이미지(커밋하지 않음): 폭별 전·후 비교 `.utmp/screens/compare-360.png`, `.utmp/screens/compare-430.png`(PR에는 이 두 장만 첨부). 상태별 `.utmp/screens/before/`, `.utmp/screens/after/`(`<엔진>-<폭>-{1-login,2-home,3-sheet}.png`, 측정 `<엔진>-<폭>-metrics.json`). 아이콘 미리보기 `.utmp/ticket-11/icon-preview/icon-preview.png`.
- 아이콘 미리보기는 2026-11-21 PR을 열기 전에 사용자가 승인했습니다.
- standalone의 실제 여백은 Playwright가 safe area·standalone을 재현하지 못해 사람 확인 4·5번으로 넘깁니다.

### 아이콘

- `public/icons/`의 PNG 네 개는 `public/app-logo.png`(1254×1254)의 흰 여백을 잘라 낸 1143px 정사각형에서 만들었습니다. 바깥 모서리는 로고 가장자리 안쪽 파란색의 평균 `#318afd`(49,138,253)로 채웠습니다. 생성 스크립트는 커밋하지 않았습니다.
- maskable 512는 시계 파란 테두리·그림자를 포함한 그림 경계(채움색과 RGB 거리가 10을 넘는 가장 큰 연결 영역)를 기준으로 0.7951배 줄였습니다. 같은 방식으로 잰 최대 반지름은 202.6px(거리 8 기준 204.3px)이고, 안전 원 반지름 204.8px 안에 있습니다. 반영 전 파일은 같은 기준으로 246.5px였습니다.
- 마스크 미리보기(iOS 둥근 사각형, Android 원, maskable을 지름 80% 원으로 실제 잘라 낸 모습)는 PR을 열기 전에 사용자가 승인했습니다.

### 미검증

- 검사 지점 3(Chromium 설치 가능 판정)은 테스트로 넣지 않았습니다. headless Chromium 153.0.8010.12에서 CDP `Page.getInstallabilityErrors`가 오류 없이 빈 목록을 돌려주지만, manifest가 없는 시작 커밋에서도 똑같이 빈 목록이라 판정할 수 없습니다.
  - 시작 커밋 상태: `{"installabilityErrors": []}`, `Page.getAppManifest`는 `{"url": "", "errors": [], "data": "", "manifest": {"display": "kUndefined", ...}}`
  - 구현 뒤: `{"installabilityErrors": []}`, `Page.getAppManifest`의 `url`은 `http://127.0.0.1:4317/manifest.webmanifest`, `errors`는 `[]`, `display`는 `kStandalone`
- iPhone 13 Safari 사람 확인 1–5(홈 화면에 추가 화면의 이름·아이콘, standalone 열림과 상태 표시줄, 첫 실행 로그인 상태, 하단 고정 버튼 아래 여백 `max(22px, inset)`, 바텀시트 아래 여백 `max(27px, inset)`)은 아직 하지 않았습니다.
- 배포 후 확인: 원본 Sites 재배포 뒤 실제 Vercel 주소의 새 다섯 경로(200, Content-Type, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`)와 같은 경로 POST 403, https에서의 iPhone 홈 화면 추가·standalone·첫 실행 로그인·하단 여백, Android Chrome "앱 설치" 표시는 이 PR 범위 밖이라 확인하지 않았습니다.
- 게이트웨이 검사는 전역 `fetch`를 가짜로 바꾼 함수 호출입니다. 실제 Vercel rewrite 동작과 원본 응답을 대신하지 않습니다.

### 문서 대조

| 항목                                                 | 위치                |
| ---------------------------------------------------- | ------------------- |
| 설치 방법: Android Chrome "앱 설치"                  | `README.md` 38행    |
| 설치 방법: iPhone Safari 공유 → 홈 화면에 추가       | `README.md` 39행    |
| 제약: 기기·OS 버전에 따라 다시 로그인해야 할 수 있음 | `README.md` 43행    |
| 제약: 초대 링크는 브라우저로 열림                    | `README.md` 44행    |
| 제약: 오프라인 불가                                  | `README.md` 45행    |
| 고친 `app-logo.png` 문장                             | `README.md` 162행   |
| "코드 위치"의 새 파일                                | `README.md` 95–96행 |
| 게이트웨이가 넘기는 새 다섯 경로                     | `VERCEL.md` 44행    |
| 원본 재배포 뒤에야 응답                              | `VERCEL.md` 45행    |

## 2026-11-20 에이전트 지침 AGENTS.md와 이슈 문서 추가

이슈 #9. `d4d9ec5`에서 만든 `docs/agent-guidelines` 브랜치의 문서 변경(`AGENTS.md`, `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, README 범위 표기 세 줄)을 macOS에서 확인했습니다. 앱 코드·테스트·설정은 바꾸지 않았습니다.

### 실행한 검사

이슈의 완료 조건 1–7을 리뷰 반영 커밋 `537892b`에서 다시 실행했고 모두 통과했습니다.

| 조건                                              | 결과                                                                                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. `AGENTS.md` 줄 수 60–80                        | 77줄                                                                                                                                                    |
| 2. 명령·경로 대조                                 | `npm run` 이름 5개가 `package.json` `scripts`에 있음. 백틱 안 경로 19개와 명령 안 경로 2개가 모두 존재. 나머지 백틱 항목은 식별자로 분류했고 미분류 0개 |
| 3. 초안 처리 표의 "남김" 항목                     | 실행 도구·검증 명령·계약 세 절·UI 원칙·커밋·브랜치 규칙이 모두 있음                                                                                     |
| 4. Clipback 원본과 비교                           | 원본에서 저장소 이름만 바꾼 사본과 `issue-tracker.md`가 같음(바뀐 줄은 3·5행), `triage-labels.md`는 원본과 같음                                         |
| 5. 코드 블록 밖 `~`                               | 0건                                                                                                                                                     |
| 6. GitHub 렌더(`gh api /markdown`, gfm)의 `<del>` | 네 파일 모두 렌더 성공, `<del>` 0개                                                                                                                     |
| 7. 공백 검사                                      | `git diff --check d4d9ec5...HEAD`, `git diff --check`, `git diff --cached --check` 모두 통과                                                            |

검사 2·4·6은 일부러 틀린 입력(없는 스크립트 이름과 파일, 저장소 이름을 바꾸지 않은 원본, 실패하는 GitHub 요청)을 넣으면 실패하는 것도 확인했습니다.

### 미검증

- 앱 검사(`npm run typecheck`, `npm run lint:all`, `npm run test:all`)는 로컬에서 실행하지 않았습니다. 문서만 바꾸는 변경이라 이슈의 검사 계획에 따라 PR CI(`Tests` workflow)로 확인합니다.
- 화면 확인은 하지 않았습니다. 앱 화면을 바꾸지 않습니다.

## 2026-10-21 초기 연결 재시도와 초대 코드 보존

최신 main `e290a52`에서 만든 `fix/initial-connection-retry` 브랜치의 로컬 변경을 macOS, Node 24.3.0, npm 11.4.2, Playwright 1.63.0 및 Chromium 360px·430px에서 검증했습니다.

- 초기 GET 실패 시 전용 오류 화면과 수동 재시도를 제공하고, 최초 조회와 각 재시도에 30초 제한을 적용했습니다. 중복 요청을 막고 취소·만료된 요청의 늦은 성공과 실패를 무시합니다.
- 최초 초대 코드를 재시도와 URL 변경 후에도 보관하며, 기존 세션·로그인·회원가입 성공 후 원래 코드로 참가할 수 있습니다. 참가 실패 시 코드·URL을 유지하고 성공 후 URL을 정리합니다.
- 초기 성공 전에는 폴링·POST를 차단합니다. 기존 4초 폴링과 저장의 동시성 보호는 유지하고, 일반 폴링 응답과 POST가 30초 이상 지연돼도 초기 조회의 제한을 적용하지 않는지 검사했습니다.
- 오류 화면 제목, 키보드 재시도 버튼과 복구 후 화면 제목의 포커스를 확인했습니다. 오류·재시도 화면의 가로 넘침 및 버튼의 화면 내 배치, 실제 참가와 새로고침 뒤 D1 저장도 확인했습니다.

### 최종 로컬 검사

`npm run typecheck`, `npm run lint`, `npm run lint:tests`, `npm run lint:all`, `npm run test:all`을 통과했습니다. 마지막 전체 검사는 검사 동안만 자동 절전을 일시 방지하도록 `caffeinate -di npm run test:all`로 실행했습니다. 제품 코드와 테스트 제한은 이 환경 조치 때문에 변경하지 않았습니다.

| 검사                  | 결과        |
| --------------------- | ----------- |
| Node 단위 테스트      | 42/42       |
| 실제 로컬 API·D1      | 21/21       |
| 실제 화면·D1          | 34/34       |
| 명시적 모의 응답 화면 | 76/76       |
| 합계                  | **173/173** |

기존 145개에 실제 화면·D1 6개와 모의 응답 화면 22개를 추가했습니다. 기존 지연 POST 검사도 31초로 늘려 초기 조회의 시간 제한이 저장에 적용되지 않는지 확인했습니다. Playwright 131개는 빌드 포함 약 137.3초에 완료됐고 최종 실행의 실패·건너뜀·자동 재시도는 0입니다. 앱 빌드는 해당 전체 실행에서 한 번 수행했습니다. 실행기가 만든 임시 D1 삭제와 전용 서버 종료를 확인했습니다. `git diff --check` 및 신규 소스·테스트의 공백 검사도 통과했습니다.

### 중간 실패와 재검사

- 최초 집중 검사에서는 24/26이 통과했습니다. 참가 오류 문구가 본문과 토스트에 함께 있어 두 검사의 선택자가 중복됐으며, 본문의 오류 문구로 범위를 좁혔습니다.
- 첫 전체 실행은 단위 42개와 Playwright 126개가 통과하고 기존 화면 검사 5개가 시간 초과로 실패했습니다. 해당 시각의 Mac Sleep/DarkWake 기록과 45초 제한을 크게 넘긴 검사 실행 시간이 일치했습니다. 실패 자료와 전원 이벤트를 `outputs/verification/initial-connection-retry/first-full-run/`에 보관했습니다.
- 제품 코드나 테스트의 시간 제한을 바꾸지 않고 자동 절전을 일시 방지한 뒤, 실패한 흐름을 두 화면 크기에서 수동으로 다시 실행해 10/10 통과했습니다. 이어 같은 조건의 최종 전체 검사에서 위 173/173을 통과했습니다. 이 수동 재검사는 테스트 러너의 자동 재시도와 구분합니다.

### 캡처와 검증 범위

`outputs/verification/initial-connection-retry/`에 360px·430px 각각의 `error`, `retrying`, `invite-preserved` PNG 6개와 실제 Playwright 보고서 캡처 `test-report.png`, 결과 요약 `summary.json`을 보관합니다. 화면 PNG는 Playwright 보고서에도 첨부합니다. 보고서 화면의 131개는 API·브라우저 검사 수이며 Node 단위 42개는 별도입니다.

오류·재시도 화면은 명시적 모의 응답으로 촬영했습니다. 초대 참가 화면과 참가 저장은 첫 조회 실패만 주입한 뒤 실제 로컬 Workers/D1에서 확인했습니다. 운영 계정·운영 DB는 사용하지 않았고 미추적 `AGENTS.md`는 보존했습니다. 서버 API·DB 스키마·게이트웨이·의존성 변경은 없습니다. 원격 CI·배포·GA4·실제 iPhone/Safari 및 OS 백그라운드 타이머 제한은 이번 검증 범위에 포함하지 않습니다.

## 2026-10-06 미사용 UI 코드와 린트 범위 정리

PR #5가 병합된 최신 `origin/main`의 `e054cfd`에서 `chore/unused-ui-lint` 브랜치를 만들었습니다. macOS, Node 24.3.0, npm 11.4.2, Playwright 1.63.0 및 Chromium 360px·430px에서 확인했습니다.

- 참조를 재검사한 뒤 미사용 `components/ui/` 60개와 전용 훅·유틸·생성 설정을 합쳐 **63개 파일**, 전용 직접 의존성 **14개**를 제거했습니다. 남은 소스에 끊어진 import는 없습니다.
- npm으로 잠금 파일을 갱신했습니다. 루트를 포함한 package 항목은 **702→352**, 추가 경로는 0개이며 남은 패키지의 version·resolved·integrity·의존성 정의는 동일합니다. 개발/peer 분류 플래그 변경만 있으며 일괄 업그레이드는 하지 않았습니다.
- 앱·게이트웨이·컴포넌트·훅·공통 로직은 `lint`, 테스트는 `lint:tests`, 스크립트와 루트 설정까지 모두 포함하는 검사는 `lint:all`로 정리했습니다. CI도 `lint:all`을 실행합니다.
- 기존 전체 린트 오류 19개는 제거 대상에 있었으며 삭제 후 모두 해소됐습니다. 생성물 제외 경로만 보완하고 기존 규칙과 실사용 시트의 자동 포커스 예외는 유지했습니다.
- 원본 CSS·실사용 화면·API·DB·테스트·빌드 설정은 변경하지 않았습니다. 미추적 `AGENTS.md`와 원본 CSS의 SHA-256은 작업 전후 동일하며 AGENTS와 산출물은 커밋에서 제외합니다.

### 로컬 검사

`npm ci --no-audit --no-fund`는 잠금 파일로 351개 패키지를 설치하고 종료 코드 0으로 완료했습니다. `npm run typecheck`, `npm run lint`, `npm run lint:tests`, `npm run lint:all`, `npm run test:all`도 모두 통과했습니다. 타입 계약 검사와 기존 런타임 **140개를 그대로 유지**했으며 건너뜀·실패·자동 재시도는 없습니다.

| 검사                  | 결과        |
| --------------------- | ----------- |
| Node 단위 테스트      | 41/41       |
| 실제 API·D1           | 19/19       |
| 실제 화면·D1          | 28/28       |
| 명시적 모의 응답 화면 | 52/52       |
| 합계                  | **140/140** |

Playwright 99개는 빌드를 포함해 약 128.2초였고 해당 실행에서 앱을 한 번 빌드했습니다. 자동 검사 서버의 4317 포트 해제와 생성한 임시 D1 삭제를 확인했습니다. 화면 비교용 변경 전 빌드는 이 자동 검사와 별도입니다.

### 화면 비교와 직접 조작 미리보기

별도 로컬 Workers/D1의 공개 API로 임시 계정 3개와 일정·지역·최종 단계의 모임 3개를 준비했습니다. 동일 DB·데이터·쿠키와 고정한 한국 시간으로 홈·일정·지역 투표·최종 링크·설정 시트를 360px·430px에서 각각 캡처했습니다.

**변경 전후 PNG 10쌍의 SHA-256이 모두 일치**했습니다. 문서 높이·가로 폭·dialog 개수도 동일하고 가로 넘침·페이지 오류·캡처 중 UI POST는 각각 0입니다. 캡처 직전 공개 API의 모임 스냅샷도 일치했습니다. 원본 CSS가 같다는 사실만으로 판단하지 않고 Tailwind가 생성한 CSS를 실제 화면으로 비교했습니다. 이 캡처 비교는 위 140개 테스트 수에 포함하지 않습니다.

`http://127.0.0.1:4318/`의 인앱 브라우저에는 임시 테스트 계정으로 로그인한 홈을 열어 직접 조작할 수 있게 했습니다. 이 미리보기만 사용자 확인용으로 유지하며, 별도 실행기는 SIGTERM 종료 시 자신이 만든 서버와 임시 D1을 정리합니다. 인증이나 요청 제한은 해제하지 않았고 기존 개발 서버·개발 DB를 정리하지 않았습니다. 화면을 제공한 사실과 사용자가 직접 검증했다는 사실은 구분합니다.

실행 로그·전후 캡처·비교 메타데이터·미리보기 실행 정보는 `outputs/verification/unused-ui-lint/`에 보관하고 Git에서 제외합니다. 임시 PIN·쿠키·토큰은 출력하지 않았습니다. diff 공백 검사도 통과했습니다.

이 문서는 해당 커밋의 로컬 검증 기록입니다. 원격 CI 결과는 PR Checks와 PR 본문에서 별도로 확인합니다. 실제 Safari/iOS·Firefox·휴대폰·운영 DB·게이트웨이 프록시 동작·GA4는 검증하지 않았으며 병합·수동 배포는 수행하지 않습니다. 초기 연결 실패 복구와 강퇴 직후 열린 시트의 포커스 문제는 기존 제한으로 남아 있습니다.

## 2026-10-05 모임 화면과 상태 동기화 분리

선행 PR #4 병합을 확인하고 최신 `origin/main`의 `6929f48`에서 `refactor/meeting-view-sync` 브랜치를 만들었습니다. macOS, Node 24.3.0, npm 11.4.2, Playwright 1.63.0 및 Chromium 360px·430px에서 검증했습니다.

- `lib/meeting-api.ts`에 공통 요청·응답 계약 기반 HTTP 통신을, `hooks/use-meeting-sync.ts`에 초기 조회·4초 폴링·저장과 `pending`/`generation` 검사를 옮겼습니다. 페이지는 입력 초안·화면 이동·명시적 액션·오류/토스트·시트 포커스를 유지합니다.
- `components/meeting/`에 진입 화면 4개, 공통 모임 영역과 단계별 화면 6개, 공통 표시 요소, 여섯 종류의 시트를 분리했습니다. 필요한 값과 동작 콜백으로 연결하며 서버 상태를 별도로 복제하지 않습니다.
- 기존 CSS·API·DB·공통 계약·의존성·기존 테스트는 변경하지 않았습니다. `AGENTS.md`와 `app/globals.css`의 작업 전후 SHA-256이 일치합니다. 미추적 `AGENTS.md`는 커밋에서 제외합니다.
- 기본 린트에 새 모듈·훅·컴포넌트를 포함했습니다. 시트 입력의 기존 `autoFocus`를 보존하기 위한 `no-autofocus` 예외는 해당 시트 파일에만 적용했습니다.

`npm run typecheck`, `npm run lint`, `npm run lint:tests`와 최종 `npm run test:all`이 모두 종료 코드 0으로 통과했습니다. 타입 계약 검사도 유지했으며 아래 런타임 검사 수에는 포함하지 않습니다.

| 검사             | 결과        | 검증 범위                                                                  |
| ---------------- | ----------- | -------------------------------------------------------------------------- |
| Node 단위 테스트 | 41/41       | 기존 상태 전환·집계·화면 계산                                              |
| API·D1           | 19/19       | 기존 인증·권한·요청 검증·동시 저장                                         |
| 실제 화면·D1     | 28/28       | 기존 26개 + 생성 화면 왕복 후 작성값 유지·UI 생성·GET 재조회, 두 화면 크기 |
| 모의 응답 화면   | 52/52       | 기존 42개 + 동기화 회귀 5개, 두 화면 크기                                  |
| 합계             | **140/140** | 기존 128개 유지, 회귀 12개 추가                                            |

새 동기화 검사는 페이지 로딩 전에 고정한 시계와 명시적인 API 스냅샷으로 다음을 확인했습니다. 모의 서버는 제품 상태 전환 함수를 사용하지 않으며 D1 저장 검증과 구분합니다.

- 입력 재렌더 중 초기 GET은 한 번만 실행되고 4초 폴링 주기가 미뤄지지 않음.
- 지연 POST 중 추가 POST와 주기 GET이 억제되고, 저장 실패 후 다시 제출하고 폴링을 재개할 수 있음.
- 로그인·로그아웃 실패는 입력·세션·화면을 유지하며 성공한 응답에만 세션을 교체함.
- 인증된 초대 진입에서 초기 요청 시작 시 캡처한 코드를 사용함. 로그인 후 참가 화면 선택은 기존 실제 D1 흐름으로 확인함.
- 일정 결과 화면이 폴링으로 갱신된 후 수정에 진입하면 최신 서버 제출값을 가져오고, 수정 중인 초안은 다음 폴링에도 유지됨.

기존 지역 초안·회차/revision 변경·늦은 GET 방어·같은 참석 응답 재제출 검사도 통과했습니다. 시트 종료·내부 전환·제목 fallback·자동 포커스·Tab 범위·스크롤 복구·가로 넘침 검사를 유지했습니다. 원본 JSX와 분리한 모임 컴포넌트의 대표 상태 31개는 메모리에서 정적 렌더해 HTML 문자열이 같음을 별도로 대조했으며, 이 비교는 위 런타임 수치에 더하지 않았습니다.

첫 전체 실행은 138/138 통과했습니다. 이후 일정 초안 검사 2개와 시트 텍스트 공백 원복을 포함한 최종 실행은 **140/140 통과**, 건너뛴 검사·실패·자동 재시도 없이 완료했습니다. 최종 Playwright 99개는 빌드를 포함해 약 115.1초였으며, 앱 빌드 1회·전용 포트 4317 해제·생성한 임시 D1 삭제를 확인했습니다. 기존 개발 서버나 개발 DB를 정리하지 않았습니다.

`git diff --check`, 새 파일 공백·마지막 개행 검사와 변경 코드 포맷 검사를 통과했습니다. 최종 전체 로그는 `outputs/verification/meeting-view-sync-test-all.log`, 첫 실행 자료는 `outputs/verification/meeting-view-sync-first-pass/`, 마지막 JSON·서버 로그·HTML 보고서는 기존 테스트 산출물 경로에 있습니다. 모두 Git에서 제외합니다.

초기 연결 실패 복구와 강퇴 직후 열린 시트의 포커스 문제는 이번 구조 변경에서 수정하지 않았습니다. 기존 강퇴 검사는 저장·시트 유지와 이후 Tab 조작을 확인하며 즉시 포커스 복원이 해결된 것으로 해석하지 않습니다. 이번 결과는 로컬 검증이며 원격 GitHub CI·Safari/iOS·Firefox·실제 기기·운영 DB·Vercel 게이트웨이·GA4·배포는 검증하지 않았습니다. 이번 작업은 로컬 커밋까지이며 푸시·PR 생성·배포는 수행하지 않습니다.

## 2026-10-05 모임 API 요청·응답 타입과 명시적 액션 호출

macOS, Node 24.3.0, npm 11.4.2, Playwright 1.63.0 및 Chromium 360px·430px에서 검증했습니다. API 경로·JSON 형식·DB 스키마·권한·서버 검증 순서·의존성은 유지했습니다.

- 공유 `MeetingRequest`와 요청별 `MeetingResponse`를 화면·서버 응답·정상 테스트 fixture에 적용했습니다. 서버 입력은 검증 전 `UnvalidatedAction`으로 구분하며, 잘못된 요청 검사는 `postRawAction()`을 사용합니다.
- 화면의 `update()`와 객체 차이 비교를 제거하고 9곳을 명시적인 액션으로 전환했습니다. 임시 참석자·단계 계산, 클라이언트 추첨과 링크 ID 생성도 제거했습니다.
- `npm run typecheck`, `npm run lint`, `npm run lint:tests` 통과. 요청 필드 누락·잘못된 값·응답 형태·탈퇴 응답의 null 허용을 확인하는 타입 계약 검사는 `typecheck`에 포함되며 아래 런타임 테스트 수에는 포함하지 않습니다.
- `git diff --check`, 새 파일의 `git diff --no-index --check` 및 줄 끝 공백·마지막 개행 검사 통과. 기존 미추적 `AGENTS.md`는 수정하지 않았습니다.

최종 `npm run test:all`은 종료 코드 0, 자동 재시도·건너뛴 검사 없이 **128/128 통과**했습니다.

| 검사             | 결과  | 검증 범위                                                   |
| ---------------- | ----- | ----------------------------------------------------------- |
| Node 단위 테스트 | 41/41 | 기존 상태 전환·집계·화면 계산 유지                          |
| API·D1           | 19/19 | 기존 16개 + 잘못된 입력·revision 생략/null 호환성 3개       |
| 실제 화면·D1     | 26/26 | 기존 흐름 보강 + 서버 추첨·강퇴 각각 두 화면 크기           |
| 모의 응답 화면   | 42/42 | 기존 36개 + 날짜 저장·링크 추가·삭제 실패 각각 두 화면 크기 |

Playwright 87개는 빌드를 포함해 약 114.2초였습니다. 앱 빌드 1회, 전용 포트 4317 해제, 생성한 임시 D1 디렉터리 삭제를 확인했습니다. 기존 개발 서버를 종료하거나 개발 `.wrangler`를 초기화하지 않았습니다.

실제 HTTP에서는 잘못된 JSON·최상위 null/배열·알 수 없는 액션·필수 필드 누락·잘못된 필드 타입을 거절하고 저장 상태가 유지되는지 확인했습니다. 참석 확인·투표의 revision 생략/null은 0으로 처리하고 재선택 후에는 거절합니다. 로그아웃의 빈 객체, 본인 탈퇴의 `{ room: null }`, 링크 이름의 빈 문자열 허용·생략 거절도 확인했습니다.

화면에서는 일반·수동 날짜 선택의 `manual`, 추첨 요청, 링크 추가·삭제, 본인 탈퇴·타인 강퇴의 정확한 payload와 D1 재조회 결과를 검사했습니다. 명시적인 400 응답에서는 날짜·링크 입력과 포커스, 링크 추가 시트, 삭제 실패 시 기존 링크를 유지합니다. 기존 동일 참석 응답 재제출·늦은 GET 방어·폴링·바텀시트 종료 후 포커스 검사도 유지했습니다.

### 최초 실패와 비교 검사

- 첫 시도는 단위 41개 통과 후 샌드박스의 로컬 listen 제한 `EPERM`으로 서버 시작이 중단됐습니다. 4317 포트를 사용하는 프로세스는 없었으며 로컬 서버 실행 권한을 받아 재실행했습니다.
- 첫 전체 실행은 Playwright 81개 통과·6개 실패였습니다. 날짜·링크 삭제 오류를 `alert`에서 찾던 새 검사 4개는 기존 화면의 토스트 `status`를 확인하도록 수정했습니다.
- 나머지 2개는 **강퇴로 포커스된 멤버 행이 사라졌을 때 열린 관리 시트 안으로 즉시 포커스가 돌아오지 않는 문제**였습니다. 수정 전 커밋 `d7db190`을 별도 임시 폴더에서 빌드하고 동일 검사를 실행해 360px·430px 모두 같은 실패를 확인했습니다. 포커스 effect와 의존성도 이번 변경 전후 동일합니다.
- 이 기존 포커스 문제는 별도 수정 대상으로 남깁니다. 신규 강퇴 회귀 검사는 요청·저장 결과·시트 유지와 이후 Tab으로 시트 조작을 계속할 수 있는지를 확인합니다. 즉시 포커스 복원은 해결된 것으로 기록하지 않으며, 기존 포커스 테스트를 제외하거나 건너뛰지 않았습니다.

최종 실행 로그는 `outputs/verification/meeting-api-actions-test-all.log`, 첫 실패 자료는 `outputs/verification/meeting-api-actions-initial-failure/`, 수정 전 비교 자료는 `outputs/verification/meeting-api-actions-baseline-focus/`와 같은 이름의 `.log`에 보관했습니다. 비교용 임시 소스 폴더와 각 실행의 임시 D1은 정리했습니다. 자료는 모두 Git에서 제외됩니다.

위 구현·로컬 검증 단계에서는 원격 GitHub CI·Safari/iOS·Firefox·운영 DB·배포를 검증하지 않았습니다. 원격 CI 결과는 PR Checks에서 별도로 확인하며, 배포는 수행하지 않았습니다.

## 2026-10-04 바텀시트 포커스 복원

macOS, Node 24.3.0, npm 11.4.2, Playwright 1.63.0 및 Chromium 360px·430px에서 검증했습니다. 제품 API·DB 스키마·인증·요청 제한·의존성은 변경하지 않았습니다.

- 닫기·Escape·저장 성공·방장 이전 후 최초 호출 버튼으로 복원합니다. 참여 인원/설정에서 초대로 전환해도 최초 버튼을 유지합니다.
- 모임 종료·탈퇴·로그아웃·폴링 중 방 제거·세션 소실로 화면이 바뀌면 새 화면 제목으로 이동합니다. 같은 모임의 revision만 바뀌면 남아 있는 호출 버튼을 사용하며, 버튼이 사라졌거나 숨김·비활성이면 제목으로 이동합니다.
- 지역·링크 입력의 초기 포커스, 일반 폴링과 저장 실패 시 포커스 유지, 빠른 닫기/재열기, 스크롤 복구를 확인했습니다. 복원은 실제 닫힘 커밋에서 동기적으로 처리하며 타이머를 사용하지 않습니다.
- 기존 모바일 테스트의 닫기·Escape 후 설정 버튼 `toBeFocused()` 검증을 복원했습니다. 별도 집중 검사 명령 `npx playwright test tests/e2e/sheet-focus --project=chromium-360 --project=chromium-430`은 **36/36 통과**했습니다.
- 새 검사는 실제 Workers/D1 사용자 흐름 6개 × 두 화면 크기와 명시적 모의 응답 12개 × 두 화면 크기로 구성합니다. 실제 저장 검사는 GET 재조회까지 확인하며, 로그아웃은 별도 로그인 세션을 사용합니다.
- `npm run typecheck`, `npm run lint`, `npm run lint:tests` 통과. 재사용 인증 상태나 테스트 결과물은 커밋하지 않습니다.

전체 `npm run test:all`도 종료 코드 0으로 완료했습니다. 재시도·건너뛴 검사 없이 **115/115 통과**했습니다.

| 검사             | 결과  | 검증 범위                                            |
| ---------------- | ----- | ---------------------------------------------------- |
| Node 단위 테스트 | 41/41 | 기존 상태 전환·집계·화면 상태 계산                   |
| API·D1           | 16/16 | 실제 로컬 HTTP·Workers/D1                            |
| 실제 화면·D1     | 22/22 | 기존 흐름 5개 + 포커스 흐름 6개 × 두 화면 크기       |
| 모의 응답 화면   | 36/36 | 기존 시계/응답 순서 6개 + 포커스 12개 × 두 화면 크기 |

Playwright 74개는 약 104.6초가 걸렸습니다. 실행별 앱 빌드 1회, 테스트 종료 후 전용 포트 4317 해제와 임시 D1 디렉터리 삭제를 확인했습니다. 전체 실행 로그는 `outputs/verification/bottom-sheet-focus-test-all.log`, JSON·서버 로그는 `test-artifacts/`에 있으며 Git에서 제외됩니다.

첫 집중 검사에서 입력 초기 포커스가 실패해, 숨겨진 dialog에서 실행되는 React `autoFocus`를 보완하도록 `showModal()` 직후 입력을 포커스했습니다. 실패 자료는 Git 제외 경로 `outputs/verification/bottom-sheet-focus-initial-failure/`에 보관했습니다.

Tab 경계 검사는 최소 네이티브 dialog HTML과 비교했습니다. Chromium은 마지막/첫 컨트롤에서 브라우저 툴바를 거칠 수 있어, `activeElement === body`이면서 `document.hasFocus() === false`인 경우만 한 번 더 같은 키를 누르게 했습니다. 배경 페이지 요소로의 이동은 허용하지 않고 다음 시트 내부 대상의 포커스를 반드시 확인합니다. 사용자 정의 Tab 트랩은 추가하지 않았습니다.

위 항목은 이 수정의 로컬 실행 결과입니다. 원격 CI 결과는 PR의 Checks와 별도로 기록하며, 실제 Safari·iOS·Firefox·운영 DB·배포 검증으로 간주하지 않습니다.

## 2026-10-02 자동 테스트 구축 기록

검증일: 2026-10-02 (Asia/Seoul). macOS, Node 24.3.0, npm 11.4.2, Playwright 1.63.0 및 Chromium에서 확인했습니다. 제품 API·DB 스키마·인증·요청 제한은 변경하지 않았습니다.

## 설치와 정적 검사

- 고정된 `package-lock.json`으로 `npm ci` 재설치 성공.
- `npx playwright install chromium` 성공.
- `npm run typecheck`, `npm run lint`, `npm run lint:tests` 통과.
- `git diff --check` 및 신규 파일 공백 검사 통과.
- 기존 단위 테스트 41개와 `scripts/test.mjs` 유지. 검사 중 `tsconfig.tsbuildinfo` 내용 변경 없음. 후속 Git 정리에서 `*.tsbuildinfo`·`.dev.vars*` 제외 규칙을 추가하고 빌드 캐시는 로컬 파일을 유지한 채 추적에서 제외했습니다.

## 전체 검사 연속 두 번 실행

`npm run test:all`을 연속 두 번 실행했습니다. 각 실행의 종료 코드는 0이며 자동 재시도·건너뛴 테스트는 없습니다.

| 검사             | 1회차          | 2회차          | 검증 범위                               |
| ---------------- | -------------- | -------------- | --------------------------------------- |
| Node 단위 테스트 | 41/41 통과     | 41/41 통과     | 순수 상태 전환·집계·화면 상태 계산      |
| API·D1           | 16/16 통과     | 16/16 통과     | 실제 로컬 HTTP와 Workers/D1             |
| 실제 화면·D1     | 10/10 통과     | 10/10 통과     | 사용자 흐름 5개 × Chromium 360px·430px  |
| 시계·응답 순서   | 12/12 통과     | 12/12 통과     | 명시적 API 모의 응답 6개 × 두 화면 크기 |
| 합계             | **79/79 통과** | **79/79 통과** | 실제 저장 검사와 UI 모의 검사를 구분    |

Playwright 구간은 각각 약 78.5초, 75.0초였습니다. 서버 로그에서 실행별 `vinext build`가 정확히 한 번 수행됐음을 확인했습니다. 두 실행은 다른 임시 D1 디렉터리를 사용했고 재실행 시 로그인 제한·데이터 누적·잔여 서버로 인한 실패가 없었습니다.

실행 원본 로그·JSON·서버 로그는 Git 제외 경로 `outputs/verification/test-all-{1,2}*`에 보관했습니다. 마지막 HTML 보고서는 `playwright-report/index.html`이며 `npx playwright show-report`로 열 수 있습니다.

## 실제 API·D1에서 확인한 동작

- 로그인·잘못된 PIN·재접속·별도 세션 로그아웃·미인증·다른 방 접근 거절.
- 동일 출처·요청 크기·모임 입력 검증, 초대 참가·정원 제한.
- 동시 일정 제출 보존, 빈 일정 제출, 정원 전원 제출 후 단계 전환.
- 참석 0명·1명에서 방장 날짜 재선택, 비방장 거절, 기존 응답·후보 보존.
- 마지막 미응답자 제거·탈퇴 후 즉시 지역 투표 진입, 방장 위임·탈퇴 권한.
- 날짜 재선택 전 revision·이전 투표 회차·결선의 잘못된 선택 거절.
- 동시 `A+C / A+B / B` 투표 보존, A/B 동률·재투표·최종 확정.
- `constructor`·`__proto__`·`toString` 정상 확정, 특수 지역 동률과 방장 추첨.
- 비참석 방장 투표 거절, 링크 저장·중복·작성자/방장 삭제 권한.

## 브라우저에서 확인한 동작

실제 D1에 연결한 서로 다른 세션에서 다음을 두 화면 크기로 검사했습니다.

- UI 로그인·초대 참가·일정 제출·날짜/지역 확정·새로고침 후 저장 결과 유지.
- 참석 부족 안내, 날짜 재선택 확인창 취소 시 상태 유지·승인 시 날짜 선택으로 복귀.
- 후보 추가·다른 참여자 제출의 실제 폴링 중 A+C 선택 유지, 새로고침 없이 A/B 결선 선택·제출.
- 지난 후보 제외, 미래 7개 후보에서 더보기로 전체 표시, 과거 수동 날짜 버튼 비활성화.
- 가로 넘침 없음, 하단 제출 버튼 접근, 바텀시트 닫기·Escape 이후 모달 제거·스크롤 복원·버튼 사용 가능.

시계·응답 순서 검사는 실제 화면에 고정 API 응답을 연결했습니다. 생산 `applyAction()`을 모의 서버로 재사용하지 않았습니다.

- 로딩 전 시계 설치 후 한국 자정 경과에 후보·입력 최소값·지난 슬롯 비활성화 갱신, 작성 중 응답 보존.
- 타이머를 실행하지 않는 시각 변경 후 `focus`·`visibilitychange` 이벤트로 기준일 갱신.
- 저장 후 뒤늦게 도착한 이전 GET이 최신 화면을 덮어쓰지 않음.
- 같은 참석 응답 재제출에도 현재 `regionRevision`을 포함한 POST 전송.

## 서버 격리·종료와 실패 자료

- 테스트가 만든 점유 서버로 4317 포트 충돌을 재현: 빌드 전에 종료 코드 1로 실패하고 점유 서버 유지.
- 빌드 중 SIGINT: 종료 코드 130, 생성한 임시 디렉터리 정리.
- 준비 완료 후 SIGTERM: 종료 코드 0, 생성한 서버 종료·4317 포트 해제·임시 D1 정리.
- 전체 검사 두 번 모두 Wrangler PID 종료와 임시 디렉터리 삭제를 별도로 확인.
- 기존 3000 개발 서버 PID 65161 유지. 작업 전후 개발 D1 파일 4개(SQLite·메타데이터·WAL·SHM)의 SHA 체크섬 일치.
- 처음 브라우저 검증에서 포커스 복귀 assertion이 실패했을 때 종료 코드 1, 스크린샷·trace·HTML·서버 로그가 실제 생성됐습니다. 해당 자료는 `outputs/verification/automation-first-failure/`에 보관했습니다.

프로젝트별 테스트 계정 3개를 재사용하며 재사용용 `storageState` 파일은 생성하지 않습니다. 실패 trace에는 임시 PIN·쿠키가 포함될 수 있지만 해당 계정·세션은 테스트 D1 정리 시 함께 삭제됩니다. 보고서와 인증 관련 산출물은 Git에서 제외했습니다.

## 후속 수정과 미검증 범위

- 구축 당시 발견한 **Escape 후 설정 버튼 포커스 미복귀 문제는 2026-10-04 후속 수정에서 해결**했습니다. 위 포커스 복원 항목에 실제 통과한 검사와 범위를 기록했습니다. 2026-10-02의 79개 검사에는 포커스 복귀 검증이 포함되지 않았습니다.
- 합성한 복귀 이벤트는 실제 OS 백그라운드 제한이나 실제 기기 동작의 검증이 아닙니다. WebKit·Firefox·실제 휴대폰은 검사하지 않았습니다.
- 구축 당시에는 원격 CI를 실행하지 않았습니다. 이후 기존 `main` 커밋 `9d9e698`의 [GitHub Actions 실행](https://github.com/just-stopyoon/WhenWeMeet/actions/runs/36988155432)이 성공한 것을 2026-10-04에 조회했습니다. 이 결과는 바텀시트 후속 수정의 원격 CI 결과와 별개입니다.
- 운영 DB·Sites/Cloudflare 배포·Vercel 게이트웨이·GA4는 검증에서 제외했습니다. 위 2026-10-02 로컬 구축 단계에서는 푸시·배포를 실행하지 않았습니다.

## 이전 검증 기록과의 관계

진행 막힘 수정 직후의 기존 단위 테스트 41개와 수동 로컬 HTTP 검증 157개는 앞선 작업의 결과였습니다. 이번 수치는 그 결과를 재사용하지 않고 새 임시 D1에서 자동 테스트를 실행한 결과입니다. 당시 미검증이었던 기본 확인창 승인, 재투표 전환, 폴링 중 선택 유지, 430px 모임 상호작용, 자정·복귀 이벤트는 위 자동 검사로 확인했습니다.
