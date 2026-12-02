# 서버 이전 runbook: Sites에서 Cloudflare 직접 배포로

원본 앱·DB를 ChatGPT Sites에서 운영자(사용자 본인)의 Cloudflare 계정(Workers + D1)으로 옮길 때 사람이 하는 순서다. 결정과 이유는 상위 이슈 #20(서버 이전)과 그 "회의 결정 요약"(Q1–Q34)을 따른다. 배포·migrate의 동작과 스크립트 계약은 `README.md` "배포와 마이그레이션"을 본다.

- 데이터는 **[새로 시작]**으로 정했다(2026-12-02 사용자 결정). Sites의 계정·모임은 옮기지 않는다.
- 이 문서의 명령은 운영 계정에 닿는다. 사람이 직접 실행하고, 에이전트는 실행하지 않는다.

## 용어

| 말                 | 뜻                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| 원본               | 앱과 DB가 실제로 도는 서버. 전환 전에는 Sites, 전환 뒤에는 새 Worker와 D1                            |
| 게이트웨이         | 옛 Vercel 주소. 전환 전에는 Sites 프록시, PR 2 병합 뒤에는 새 도메인으로의 307 리디렉션              |
| 빈 스키마 bookmark | 첫 migrate 직후 기록하는 D1 Time Travel bookmark                                                     |
| 정리 뒤 bookmark   | 시험 데이터를 지우고 확인을 마친 뒤 다시 기록하는 bookmark                                           |
| 리디렉션 시작일    | PR 2 병합 뒤 Vercel 배포가 Ready이고 실제 응답 Location이 새 도메인임을 사람이 확인한 날(Q33 기산점) |

## 정해진 값 (비밀 아님)

| 항목            | 값                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------ |
| 도메인          | `whenmeet.net`(Cloudflare Registrar, 커스텀 도메인). `*.workers.dev`는 끔                                    |
| Worker          | `when-shall-we-meet`                                                                                         |
| D1              | `whenwemeet-db`, ID `dcff7023-4458-4814-b7a3-42581b6c0ade`, 위치 `apac`, 바인딩 `DB`                         |
| R2 백업 버킷    | `whenwemeet-backup`(비공개, 수명 규칙 90일)                                                                  |
| Actions secrets | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`(저장소 단위, environment 없음). 값은 문서·이슈에 쓰지 않는다 |

## 명령을 실행하기 전 준비

로컬에서 운영 명령을 칠 때는 저장소 루트에서 다음을 먼저 한다. 모든 `wrangler` 명령은 이 빌드 설정(`dist/server/wrangler.json`)을 쓴다.

```sh
git switch main
git pull
npm ci
npm run build
npx wrangler login
```

`wrangler login`은 본인 Cloudflare 계정(2단계 인증)으로 한다. API 토큰 원본은 비밀번호 관리자에만 두고 셸 기록·파일에 남기지 않는다.

## 사람 작업 순서

1. **현재 관리자에게 지금 부탁할 것**(Q25): 기존 GA4 속성의 관리자 권한 추가, 저장소 협업자 권한 유지. D1 내보내기 미리 시험은 적용 안 함: [새로 시작]으로 정함(2026-12-02).
2. **1단계 준비**(PR 1의 입력): Cloudflare 계정 2단계 인증, Workers Paid, 도메인 구입, D1·R2 비공개 버킷 만들기, 권한을 Workers·D1·R2 편집으로 제한한 API 토큰, 저장소 secrets 두 개, 계정 예산 알림(사용량 $1, 차단 없이 메일만, Q28).
3. **PR 1 병합**. `main` push의 `Tests`가 돈다.
4. **첫 자동 배포의 예상된 멈춤**을 확인한다(아래 "첫 배포의 예상된 멈춤과 CI 실패 구별"). 이 첫 자동 배포에서 `Deploy`가 `workflow_run`으로 성공한 `Tests` 실행의 SHA를 얻어 그 SHA로 checkout하는지도 본다: `target` job의 `release: target <SHA>`와 `deploy` job의 checkout 커밋이 그 `Tests` 실행의 커밋과 같아야 한다. 다르면 멈추고 보고한다(첫 단계 실측).
5. **Migrate 실행**: GitHub → Actions → `Migrate` → Run workflow, 브랜치 `main`. 빈 DB를 백업하고 0000–0002를 적용한 뒤 배포한다. 로그에서 `release: backup whenwemeet-backup/migrate/… bytes confirmed`, `migration-status: none`, `release: deployed <SHA>`를 확인한다. 멈추면 "멈춘 위치와 다시 시작"을 본다.
6. **빈 스키마 bookmark** 기록(아래 "공개 전 시험과 정리" 1).
7. **사용자 시험**과 rollback 한 번 시험(같은 절 2–3).
8. **정리**와 **정리 뒤 bookmark**(같은 절 4–6).
9. **【갈림】[새로 시작] 절차**(아래)로 공개, 안내, 45일째 PR 2 병합, 리디렉션 시작일 확인.
10. **사람 확인 ①–⑥과 주소 이동 흐름 b·c**(아래 "사람 확인")를 마치고 결과를 `VALIDATION.md`에 별도 절로 남긴다.

커스텀 도메인 배포에 영역(zone) 권한이 더 필요하다는 오류가 나면 토큰 권한을 넓히지 말고 멈춘다. Q21(Workers·D1·R2 편집)과 어긋나므로 사용자가 다시 정한다.

## 첫 배포의 예상된 멈춤과 CI 실패 구별

PR 1을 병합한 직후 운영 D1은 비어 있어서 자동 배포가 멈춘다. 이것은 예상된 멈춤이고 CI 실패가 아니다.

| 보이는 것                                                                                                                                                                                                                                                                                                            | 뜻                                           | 할 일                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------- |
| `Tests` 성공, `Deploy`의 `deploy` job 실패. 로그 끝이 `migration-status: pending 0000_shared_rooms.sql 0001_account_profiles.sql 0002_push_subscriptions.sql` 다음 줄 `release: stopped: migrations pending (0000_shared_rooms.sql 0001_account_profiles.sql 0002_push_subscriptions.sql); run the migrate workflow` | 예상된 멈춤. 운영에는 아무것도 바뀌지 않았다 | `Migrate`를 실행한다       |
| `Tests` 실패. `Deploy`는 `target` job의 `release: skip: tests did not succeed`로 성공 표시, `deploy` job은 건너뜀                                                                                                                                                                                                    | CI 실패. 원격에 닿지 않았다                  | 코드를 고쳐 다시 병합한다  |
| `Deploy`의 `deploy` job이 다른 `release: stopped: …` 줄로 실패                                                                                                                                                                                                                                                       | 예상하지 않은 멈춤                           | 아래 표에서 그 줄을 찾는다 |

이후에도 마이그레이션이 든 PR을 병합하면 같은 모양(`pending <새 파일>`)으로 멈춘다. 그때도 `Migrate`를 실행한다.

## 멈춘 위치와 다시 시작

로그의 마지막 `release: stopped: …` 줄로 찾는다. 판정 줄(`migration-status: …`)과 Wrangler 오류는 그 바로 위에 있다. 다시 실행은 Actions 화면의 Re-run(같은 대상 커밋) 또는 `Migrate`의 새 Run workflow다.

| 멈춘 곳 (`release: stopped:` 뒤)                                                                                                                  | 운영 상태                                                                    | 다시 시작                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `migrations pending (…); run the migrate workflow` (Deploy)                                                                                       | 변화 없음, 이전 Worker                                                       | `Migrate` 실행                                                                                                                                                                                         |
| `migration status is unknown` — 위에 백업·적용 줄이 **없음**                                                                                      | 변화 없음                                                                    | 위의 `migration-status: unknown <이유>`와 Wrangler 오류로 원인(토큰·통신)을 고친 뒤 같은 workflow를 다시 실행                                                                                          |
| `cannot read main`                                                                                                                                | 변화 없음                                                                    | 같은 workflow를 다시 실행                                                                                                                                                                              |
| `main has moved past the target; the newer commit deploys itself`                                                                                 | 변화 없음                                                                    | 할 일 없음. 더 새 커밋의 `Deploy`를 본다(그것도 마이그레이션 때문에 멈추면 `Migrate`)                                                                                                                  |
| `backup export failed (exit N)` / `backup export is empty`                                                                                        | 변화 없음                                                                    | `Migrate`를 다시 실행(새 백업을 만든다)                                                                                                                                                                |
| `backup upload failed (exit N)` / `backup upload could not be confirmed`                                                                          | D1 변화 없음. R2에 확인되지 않은 객체가 남을 수 있다                         | `Migrate`를 다시 실행(새 키로 새 백업). 남은 객체는 수명 규칙으로 90일 뒤 지워진다                                                                                                                     |
| `migrations apply failed (exit N)`                                                                                                                | 실패한 파일은 되돌려지고 앞선 파일은 적용된 채 남음. 이전 Worker가 계속 응답 | 바로 위 `migrations apply` 출력으로 어디까지 적용됐는지 본다. 원인을 고친 PR을 병합한 뒤 `Migrate`를 다시 실행                                                                                         |
| `migrations still pending after apply`                                                                                                            | 적용은 끝났다고 했지만 판정에 남은 파일이 있음. 이전 Worker                  | 위 `migrations apply` 출력과 `migration-status: pending …` 줄을 비교해 원인을 찾은 뒤 `Migrate`를 다시 실행                                                                                            |
| `migration status is unknown` — 위에 `release: backup … confirmed`와 `migrations apply` 출력이 **있음**                                           | 적용 뒤 판정 불가. 운영 상태는 **적용됨 + 이전 Worker**로 본다               | 판정 줄로는 적용 여부를 알 수 없다. 바로 위 `migrations apply` 출력으로 적용 여부를 확인하고, 판정 원인(토큰·통신)을 고친 뒤 `Migrate`를 다시 실행한다. 이미 적용됐으면 판정이 none이 되어 배포만 한다 |
| `deploy failed (exit N)`                                                                                                                          | 적용 뒤라면 새 스키마 + 이전 Worker, 배포만 하던 중이면 변화 없음            | `Migrate` 또는 `Deploy`를 다시 실행(남은 것 없음이면 배포만 한다)                                                                                                                                      |
| `migrate runs only on main` (Migrate `target`)                                                                                                    | 변화 없음                                                                    | Run workflow에서 브랜치 `main`을 골라 다시 실행                                                                                                                                                        |
| `tests have not passed for main` (Migrate `target`)                                                                                               | 변화 없음                                                                    | `main` 최신 커밋의 push `Tests`가 성공한 뒤 다시 실행                                                                                                                                                  |
| `cannot read tests runs` (Migrate `target`)                                                                                                       | 변화 없음                                                                    | 다시 실행                                                                                                                                                                                              |
| `cannot read GITHUB_EVENT_PATH` / `GITHUB_OUTPUT is not set` / `GITHUB_REPOSITORY is not set` / `target sha is invalid` / `repository is invalid` | 변화 없음                                                                    | workflow·스크립트 결함이다. 다시 실행하지 말고 이슈로 남긴다                                                                                                                                           |

적용과 배포 사이의 상태(새 스키마 + 이전 Worker)가 안전한 것은 마이그레이션이 추가만 하기 때문이다(`README.md` "마이그레이션 호환 조건").

## 공개 전 시험과 정리

새 도메인은 공개 전이라 친구들은 모른다. 시험은 사용자 기기로만 한다(별도 스테이징 없음, Q16).

1. 첫 migrate가 끝나면 **빈 스키마 bookmark**를 기록한다. 출력의 bookmark를 사람 작업 이슈에 적는다.

   ```sh
   npx wrangler d1 time-travel info DB --config dist/server/wrangler.json
   ```

2. 사용자 기기로 새 도메인을 시험한다(가입·모임·알림 등, 아래 "사람 확인"의 ①–③이 기준). 가입·로그인에서 Workers Paid에서도 1102(CPU 한도) 오류가 나지 않는지 본다. 1102가 나면 멈추고 보고한다(첫 단계 실측).
3. 두 번째 배포가 생긴 뒤(시험 기간 중 아무 PR 병합) `wrangler rollback`을 한 번 시험한다. 되돌린 뒤에는 최신 `main`의 `Deploy` 실행을 Re-run해 최신 버전으로 돌려놓는다.

   ```sh
   npx wrangler deployments list --config dist/server/wrangler.json
   npx wrangler rollback --config dist/server/wrangler.json --message "rollback 시험"
   ```

4. **시험 끝 정리**: 모든 시험 기기에서 로그아웃, 시험 탭 닫기, 시험용 홈 화면 앱과 알림 권한 지우기. 로그인된 시험 탭이 남아 있으면 GET만으로도 만료 정리가 돌고 알림 키가 다시 만들어질 수 있다(`app/api/meeting/route.ts` GET, `docs/adr/0001-vapid-key-in-d1.md`).
5. 빈 스키마 bookmark로 되돌리고 확인한다.

   ```sh
   npx wrangler d1 time-travel restore DB --config dist/server/wrangler.json --bookmark <빈 스키마 bookmark>
   npx wrangler d1 execute DB --remote --config dist/server/wrangler.json --command "SELECT name FROM d1_migrations ORDER BY id"
   npx wrangler d1 execute DB --remote --config dist/server/wrangler.json --command "SELECT (SELECT COUNT(*) FROM accounts) AS accounts, (SELECT COUNT(*) FROM account_profiles) AS account_profiles, (SELECT COUNT(*) FROM rooms) AS rooms, (SELECT COUNT(*) FROM sessions) AS sessions, (SELECT COUNT(*) FROM attempts) AS attempts, (SELECT COUNT(*) FROM push_subscriptions) AS push_subscriptions, (SELECT COUNT(*) FROM push_vapid_keys) AS push_vapid_keys"
   ```

   통과 조건: `d1_migrations`에 `0000_shared_rooms.sql`·`0001_account_profiles.sql`·`0002_push_subscriptions.sql` 세 줄, 앱 테이블 7개(`accounts`·`account_profiles`·`rooms`·`sessions`·`attempts`·`push_subscriptions`·`push_vapid_keys`)가 모두 0. 두 번째 명령은 행 수만 출력하고 값은 출력하지 않는다.

6. 확인이 끝나면 다시 `npx wrangler d1 time-travel info DB --config dist/server/wrangler.json`으로 **정리 뒤 bookmark**를 기록한다.

[새로 시작]은 공개 직전에 5의 행 수 확인을 한 번 더 한다.

## 전환 순서와 실패 시 복구 (Q16·Q17·Q26·Q29)

공통 순서는 위 "사람 작업 순서" 1–8이다. 그 뒤는 아래 "【갈림】[새로 시작] 절차"를 따른다.

- **새 도메인 공개 전(시험 단계)에 문제가 생기면**: Sites가 원본이다. PR 2를 병합하지 않고 옛 주소를 그대로 둔다. 새 DB는 정리 뒤 bookmark로 비우고(`npx wrangler d1 time-travel restore DB --config dist/server/wrangler.json --bookmark <정리 뒤 bookmark>`) 연기를 공지한다(Q29). 새 DB 비우기는 이 단계에서만 한다.
- **첫 배포의 되돌리기**: 되돌릴 이전 Worker 버전이 없다. 복구는 "PR 2를 병합하지 않고 옛 주소 유지"다.
- **새 도메인 공개 뒤에 문제가 생기면(PR 2 병합 전후와 관계없이)**: 새 DB가 원본이다. 새 DB를 비우지 않고, Sites로 돌아가지 않는다(Q29, [새로 시작]에서는 공개 뒤 PR 2 병합까지 최대 45일 동안 새 DB에 친구들의 모임이 쌓이므로 2026-12-02 사용자 결정으로 공개 뒤 전체에 적용).
  - 코드: `npx wrangler rollback --config dist/server/wrangler.json --message "<이유>"`로 이전 버전으로 되돌린 뒤 revert PR을 병합한다.
  - DB: 되돌리기 직전에 `npx wrangler d1 time-travel info DB --config dist/server/wrangler.json`으로 지금 bookmark를 먼저 기록해 손실 범위를 남긴다. 그다음 Time Travel(최근 30일)로 `npx wrangler d1 time-travel restore DB --config dist/server/wrangler.json --bookmark <bookmark>` 또는 `--timestamp <RFC3339 시각>`.
  - R2 백업은 migrate 직전의 전체 덤프(스키마 포함)다. `npx wrangler r2 object get whenwemeet-backup/migrate/<UTC 시각>-<SHA>.sql --remote --file <임시 폴더>/backup.sql`로 받을 수 있지만, 운영 D1에 그대로 넣으면 기존 테이블과 겹친다. Time Travel 기간을 넘겨 이 백업이 필요하면 넣는 방법을 그때 따로 정하고, 받은 파일은 끝나면 지운다.
- **PR 2 revert**는 리디렉션 동작 자체가 잘못됐을 때만 쓴다. 병합 뒤에는 Sites로 돌아가지 않으므로 revert로 원본을 바꾸지 않는다.

## 백업·자료 보관 (Q20·Q30)

| 자료                                      | 내용                                                | 보관 위치                                       | 열람                     | 보관 기간·폐기                                                     |
| ----------------------------------------- | --------------------------------------------------- | ----------------------------------------------- | ------------------------ | ------------------------------------------------------------------ |
| 운영 백업(migrate 직전)                   | 새 D1 전체(계정·PIN 해시·세션·구독·VAPID 비공개 키) | R2 비공개 버킷 `whenwemeet-backup`의 `migrate/` | 사용자 Cloudflare 계정만 | 최근 90일. 버킷 수명 규칙(90일)이 지운다                           |
| workflow 임시 파일                        | 백업 사본                                           | runner                                          | —                        | 성공·실패와 관계없이 그 실행에서 지움. 로그·artifact에 남기지 않음 |
| Sites 이전 자료(【갈림】[이전]만)         | Sites 덤프                                          | —                                               | —                        | 적용 안 함: [새로 시작]으로 정함(2026-12-02)                       |
| 데이터만 뽑은 적재 파일(【갈림】[이전]만) | 계정·프로필·모임 행                                 | —                                               | —                        | 적용 안 함: [새로 시작]으로 정함(2026-12-02)                       |

복구 시험은 운영 자료가 아니라 합성 데이터로 한다. 임시 D1 내보내기 → 다른 임시 D1에 다시 넣기 → 행 수 비교까지 하고, 값은 출력하지 않는다. 로컬에서 받은 R2 백업이나 Time Travel 확인 결과의 값은 로그·이슈에 붙이지 않는다.

## 【갈림】[이전] 데이터 넣기

적용 안 함: [새로 시작]으로 정함(2026-12-02).

## 【갈림】[새로 시작] 절차

1. "공개 전 시험과 정리"를 마치고, 공개 직전에 앱 테이블 7개가 모두 0행인지 한 번 더 확인한다.
2. 새 도메인 `https://whenmeet.net`을 공개한다.
3. 카톡으로 공지한다(Q18·Q26): "새 모임은 새 주소에서 만들어 주세요. 옛 주소는 공개 뒤 45일째(<날짜>)에 새 주소로 넘어갑니다. 그사이 옛 주소에서 새로 만든 모임은 옮겨지지 않습니다." 새 주소에서는 다시 가입하고, 홈 화면 앱은 새로 추가하고, 알림은 다시 켜야 한다는 것도 알린다.
4. 병행 기간에 Vercel은 Sites 프록시 그대로다. 동일 출처 검사·요청 크기 20000자·`wwm_session`만 전달·`no-store`를 그대로 유지한다. GA4 태그는 옛 주소에는 게이트웨이가, 새 주소에는 앱이 넣는다(`README.md` "GA4").
5. 공개 뒤 45일째에 PR 2(Vercel 리디렉션)를 병합한다. 그 전에 친구들에게 물어 진행 중인 모임이 없다고 확인되면 앞당긴다.
6. Vercel 배포가 Ready인지, 옛 주소의 실제 응답 Location이 `https://whenmeet.net/…`인지 확인한다. 이 날이 **리디렉션 시작일**이다. 사람 작업 이슈에 날짜를 적는다.
7. 리디렉션 시작일부터 2개월 뒤 현재 관리자에게 Vercel 프로젝트와 Sites 삭제를 요청한다(Q15·Q25·Q33).

## 사람 확인 (Q24)

| 항목                                                                        | 통과 증거                                                                                    |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| ① 새 도메인에서 새로 가입한 계정으로 로그인                                 | 로그인 성공, 닉네임 표시                                                                     |
| ② 서로 다른 두 계정으로 모임 생성·참가·일정 제출                            | 두 세션에서 같은 모임·제출 상태가 보임                                                       |
| ③ 알림 켜기·받기(iPhone 홈 화면 앱 포함, 새 도메인에서 새로 설치)           | 잠금 화면 알림 수신, 눌러서 그 모임이 열림                                                   |
| ④ GA4 실시간 방문·이벤트(GA4 관리자 권한을 받은 뒤)                         | 실시간 보고서에 새 도메인 방문과 이벤트 하나 이상                                            |
| ⑤ Vercel 주소가 `?join=`을 유지해 새 주소로 이동(PR 2 병합·Vercel Ready 뒤) | 주소창이 새 도메인 + 같은 `?join=` 값. [새로 시작]이라 그 뒤는 기존 "찾을 수 없는 코드" 안내 |
| ⑥ 예산 알림 설정                                                            | 대시보드에 $1 예산 알림이 보임                                                               |

**주소 이동 흐름 b·c**(PR 2 병합·Vercel Ready 뒤, ⑤와 함께 확인):

- b. 옛 탭 복귀: 열어 둔 옛 주소 탭이 보이게 되면 폴링이 실패해 연결 오류를 보이고, 저장하면 "주소가 바뀌었어요. 새 주소에서 다시 열어 주세요."를 보인다(Q31). 대기 중이던 저장을 자동으로 다시 보내지 않는다. 사용자가 새 주소를 직접 연다.
- c. 옛 홈 화면 아이콘: 옛 주소 → 새 주소로 이동한다. 새 주소에서 홈 화면에 다시 추가, 다시 로그인, 알림 다시 허용(옛 구독은 없음).
