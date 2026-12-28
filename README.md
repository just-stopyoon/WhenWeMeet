# 언제 만날래 — 모바일 React 프로토타입

친구들의 가능한 날짜와 시간대(아침·점심·저녁)를 모으고, 지역을 투표한 뒤 음식점·카페 링크를 저장하는 모바일 웹입니다. 계정과 방은 서버의 Cloudflare D1에 저장됩니다.

## 실행

Node.js 22.13 이상이 설치된 환경:

```sh
npm install
npm run dev
```

기본 주소: http://localhost:3000

이 PC에서는 `start-local.ps1`로도 실행할 수 있습니다. 실행 중인 서버가 있으면 기존 주소를 사용하세요.

빌드한 Worker를 로컬 Wrangler로 띄우려면 다음을 실행합니다. 배포가 아니며 로컬 D1(`.wrangler` 아래)을 씁니다. 로컬 D1 준비는 아래 "계정과 디자인 변경"의 마이그레이션 명령을 봅니다.

```sh
npm run build
npm run start
```

기본 주소: http://127.0.0.1:8787

`npm run start`는 `wrangler dev --config dist/server/wrangler.json --local-upstream 127.0.0.1:8787`입니다. 빌드 설정에 운영 도메인 `whenmeet.net`의 커스텀 도메인 route가 있어서, 이 옵션이 없으면 로컬 Wrangler가 요청의 Host를 `whenmeet.net`으로 바꿉니다. 그러면 로컬 방문도 운영으로 판정되어 GA4 태그가 들어갑니다(아래 "GA4"). 테스트 서버도 같은 이유로 `--local-upstream`을 씁니다(아래 "자동 테스트").

## 체험 순서

1. 회원가입에서 고유한 아이디, 닉네임(중복 가능), 숫자 4자리 비밀번호를 입력합니다. 이후에는 아이디와 비밀번호로 로그인합니다.
2. 모임 이름, 고정 정원(2–10명), 7–31일의 기간, 시간대(아침·점심·저녁 중 하나 이상, 처음에는 점심·저녁)를 정합니다.
3. 친구 초대에서 링크를 복사해 전달합니다. 친구는 자신의 기기에서 로그인 후 참가합니다.
4. 각자 달력에서 모임의 시간대를 선택해 제출합니다. 설정 인원 전원 제출 시 마감됩니다.
5. 방장이 날짜·시간대를 확정하고 참석자들이 지역에 투표합니다.
6. 동률이면 방장이 재투표 또는 무작위 선정을 선택합니다.
7. 최종 화면에서 음식점·카페 링크를 함께 모읍니다.

화면은 4초마다 서버 상태를 확인합니다. 같은 계정으로 다른 기기에 로그인하면 기존 모임과 제출 기록을 볼 수 있습니다. 이전 localStorage 체험 계정과 샘플 방은 서버로 이관하지 않습니다.

첫 연결에 실패하면 로그인 화면 대신 연결 오류 화면에서 **다시 연결하기**를 누를 수 있습니다. 최초 조회와 각 수동 재시도는 30초까지만 기다리고, 연결 중에는 중복 재시도와 로그인·모임 저장을 막습니다. 자동 재시도는 하지 않으며 연결 성공 뒤의 일반 조회·저장 동작은 기존 방식을 유지합니다.

초대 링크의 코드는 최초 조회 전에 한 번 보관합니다. 연결 실패·재시도와 로그인/회원가입 전환 후에도 원래 코드가 참가 화면에 표시됩니다. 로그인된 사용자는 바로 참가 화면으로, 로그인되지 않은 사용자는 인증 후 참가 화면으로 이동합니다. 실제 참가는 버튼으로 제출하며, 실패하면 코드와 URL을 유지하고 성공했을 때 URL을 정리합니다. 코드는 현재 페이지에서 보관하고 새로고침하면 URL에 남아 있는 코드를 다시 읽습니다.

## 홈 화면에 추가

Android Chrome·Samsung Internet·Edge에서는 로그인한 홈 화면에만 제목 아래 설치 안내 배너가 보입니다. **설치하기**를 누르면 브라우저의 설치 창이 뜹니다. X로 닫거나 설치 창에서 거절하면 그 기기·브라우저에서 14일 동안 보이지 않습니다. 이미 홈 화면 앱으로 연 화면, 인앱 브라우저(카카오톡 등), 데스크톱, 브라우저가 설치 이벤트를 주지 않은 경우에는 배너가 없고 아래 브라우저 기본 설치 기능을 씁니다. 배너는 홈에 들어올 때 정해지므로, 홈을 보는 중에 브라우저가 설치 이벤트를 주면 다음에 홈에 들어올 때 보입니다.

iPhone Safari·Chrome에서는 같은 자리에 "홈 화면에 추가하면 앱처럼 쓸 수 있어요" 배너가 "공유 메뉴에서 ‘홈 화면에 추가’를 눌러 주세요."라는 안내와 함께 보입니다. 버튼은 없고, X로 닫으면 Android와 같이 14일 동안 보이지 않습니다. iPhone Edge·Firefox, iPad, 인앱 브라우저, 이미 홈 화면 앱으로 연 화면에서는 보이지 않습니다.

- Android Chrome: 주소창이나 메뉴의 "앱 설치"를 누릅니다.
- iPhone Safari: 공유 메뉴에서 ‘홈 화면에 추가’를 누릅니다.

홈 화면 아이콘을 누르면 주소창 없는 화면(standalone)으로 열립니다. 알려진 제약은 다음과 같습니다.

- 기기·OS 버전에 따라 홈 화면 앱에서 다시 로그인해야 할 수 있습니다.
- 카카오톡 등에서 누른 초대 링크는 설치된 앱이 아니라 브라우저로 열립니다.
- 오프라인에서는 쓸 수 없습니다. service worker(`/sw.js`)는 알림 표시와 알림 클릭만 처리하고 요청 가로채기·오프라인 캐시를 하지 않으므로, 데이터는 늘 서버에서 가져옵니다.

## 알림

기기마다 알림을 켤 수 있습니다(Web Push). 켜 두면 자기 차례가 왔을 때와 약속 장소가 확정됐을 때 기기 알림을 받습니다. 행동한 본인은 받지 않습니다.

| 순간                                                            | 받는 사람      |
| --------------------------------------------------------------- | -------------- |
| 일정 마감(모두 제출해 날짜 정하기로 넘어감)                     | 방장           |
| 참석 확인 요청(방장이 후보 밖 날짜를 직접 고름)                 | 방장 외 구성원 |
| 지역 투표 시작(날짜가 정해지거나 참석 확인이 끝남)              | 참석자         |
| 동률(지역 투표가 동률로 끝남)                                   | 방장           |
| 재투표 시작                                                     | 참석자         |
| 장소 확정(투표·추첨·나가기·강퇴·회원 탈퇴로 최종 지역이 정해짐) | 구성원 전원    |

- 날짜 다시 고르기, 링크 추가·삭제, 참가, 방장 넘기기, 모임 종료는 알리지 않습니다. 멤버가 나가거나 강퇴되어 단계가 넘어가도 같은 알림을 보냅니다.
- 알림 제목은 방 이름, 본문은 사건과 날짜(정해져 있을 때)·지역(장소 확정 때만)입니다. 닉네임·초대 코드·아이디는 넣지 않습니다. 같은 모임의 새 알림은 이전 알림을 대체합니다.
- 켜는 곳: 홈 우상단 프로필 버튼 → "내 계정" 시트의 "알림" 줄, 그리고 모임 만들기·참가가 성공한 직후 한 번 뜨는 바텀시트. 바텀시트에서 "나중에"를 누르면 그 기기(브라우저 저장소)에서는 다시 묻지 않습니다.
- 켜기·끄기는 기기별입니다. 같은 계정으로 켠 기기는 모두 받고, 끄면 그 기기만 꺼집니다. 모임별로 끄는 기능은 없습니다.
- 로그아웃하면 그 기기의 구독 해지를 시작합니다(실패해도 진행). 기기 해지는 기다리지 않습니다. 진행 중인 저장이 있으면 그 저장이 끝난 뒤 로그아웃을 요청합니다. 서버는 그 세션의 구독을 지웁니다. 로그인이 만료된 기기에도 알림이 가지 않습니다.
- iPhone은 홈 화면에 추가한 앱에서만 알림을 켤 수 있습니다. 알림을 쓸 수 없는 브라우저에는 홈 화면 추가 안내 문구만, 권한을 거절한 기기에는 기기 설정 안내 문구만 보입니다.
- 알림을 누르면 그 모임 화면(`/?room=<모임 id>`)이 열립니다. 앱 창이 열려 있으면 그 창을 그 주소로 이동합니다. 그 창이 아직 service worker의 제어를 받지 않아(처음 연 탭, 새로고침 전) 이동이 거절되면 새 창으로 엽니다. 이동하면 그 창에서 진행 중이던 저장 요청이 끊길 수 있습니다. 내 목록에 없거나 종료·만료된 모임이면 홈과 기존 안내 토스트를 보입니다.
- 예약 알림(약속 전날 등)은 없습니다.
- VAPID 키는 서버가 처음 필요할 때 만들어 D1에 보관합니다(`docs/adr/0001-vapid-key-in-d1.md`). `0002` 마이그레이션이 없거나 키를 읽지 못하면 응답에서 공개 키만 빠지고 알림 UI가 숨겨집니다.

## 구현 범위

- React 19 + TypeScript, Vite/Vinext 기반 로컬 프로젝트
- 기본 너비 430px, 360px 모바일 대응, 하단 고정 버튼·네이티브 dialog 바텀시트
- 바텀시트 종료 후 최초 호출 버튼으로 포커스 복원. 화면이 바뀌거나 버튼을 사용할 수 없으면 현재 화면 제목으로 이동
- 계정·여러 모임·고정 정원·기간 검증·모임별 시간대(아침·점심·저녁) 선택·달력 제출·날짜 후보·참석 재확인
- 지역 추가 마감·투표·동률 재투표·추첨·최종 링크 보드
- 방장 위임·강퇴·나가기·종료·만료 조회 제한
- 회원 탈퇴(비밀번호 재확인, 모든 모임에서 나가기·방장 자동 위임·혼자인 모임 삭제·링크 작성자 기록 삭제)
- D1 영구 저장, HttpOnly 세션 쿠키, 초대 링크와 코드 입장, 4초 간격 동기화
- 서버 권한 검사, PIN 솔트/PBKDF2 해시, 로그인 시도 제한, 동시 변경 충돌 재시도

## 실제 서비스와의 차이

이메일 발송과 네이버 정보 자동 완성은 미구현입니다. 알림은 즉시 알림만 있고 예약 알림·모임별 끄기는 없습니다(위 "알림"). 이메일 입력창도 숨겼습니다. PIN 복구는 지원하지 않습니다. 회원 탈퇴는 계정·닉네임·모든 기기의 세션과 알림 등록·이 아이디의 시도 기록을 즉시 지우며 유예·복구는 없습니다. 아이디는 다시 쓸 수 있고, 같은 아이디로 다시 가입하면 빈 계정입니다. 4자리 PIN은 사용자 요청에 따른 간편 인증이며, 높은 보안 수준을 요구하는 개인정보를 저장하는 용도로 설계하지 않았습니다.

회원 탈퇴의 알려진 한계: 탈퇴 직전에 이미 인증되어 진행 중이던 다른 탭·기기의 요청은 계정 확인 없이 씁니다. 그 요청이 탈퇴 도중이나 뒤에 끝나면 모임 action(참가·모임 만들기·일정·투표 등)은 정리가 끝난 모임이나 새 모임의 구성원·방장·응답에, 링크 추가는 그 링크의 작성자에 아이디를 남길 수 있고, 행동 한도 기록은 15분 동안 남을 수 있습니다. 알림 등록은 남지 않습니다. 한 탭에서는 저장과 탈퇴를 차례로 보내므로 생기지 않습니다. 이 틈은 시험으로 막지 않았습니다.

날짜는 한국 시간 기준입니다. 약속일 다다음날 00:00부터 접근할 수 없으며 이후 첫 API 요청에서 만료된 방을 삭제합니다. 무접속 상태에서 정확히 00:00에 물리 삭제하는 예약 작업은 아직 없습니다. 개발 DB는 `.wrangler` 아래 로컬 저장소로, 배포 DB와 분리됩니다. `drizzle/0000_shared_rooms.sql`은 배포용 초기 스키마이며 로컬 API도 동일 테이블을 준비합니다.

현재 미정 정책의 체험 가정:

- 집계 이후 방장이 최종 날짜·시간대를 확인합니다.
- 후보 외 날짜 참석 재확인은 현재 활성 멤버 전원 기준입니다.
- 참석 재확인 중에도 방장이 날짜를 다시 선택할 수 있습니다. 참석자가 2명 미만이면 응답 결과와 안내를 유지하며, 방장이 재선택할 때 기존 가능 일정·지역 후보를 보존하고 참석 확인·지역 투표만 초기화합니다.
- 재확인 중 멤버가 나가거나 강퇴되면 남은 멤버 기준으로 진행 조건을 다시 계산합니다. 전원이 응답하고 참석자가 2명 이상이면 지역 투표로 넘어갑니다.
- 날짜 후보는 한국 시간 기준 오늘 이후부터 7개를 보여주며, 더보기로 나머지를 모두 펼칩니다. 한국 시간 자정과 탭 복귀 시 기준일을 갱신합니다.
- 방장은 넘기기 또는 종료 후 나갈 수 있습니다.
- 지역 확정 뒤 날짜/지역 변경 UI는 제공하지 않습니다.
- 링크 이름은 직접 입력합니다. 자동 미리보기는 연결 전입니다.

## 디자인

TDS의 명확한 위계, 블루 액션, 중립색, 넓은 여백과 모바일 상호작용 원칙을 참고해 자체 React/CSS로 구성했습니다. 공식 TDS 패키지, 토스 로고, 전용 폰트·에셋은 포함하지 않았습니다. 공식 패키지 사용 여부는 앱인토스용 라이선스 범위를 확인해야 합니다.

- https://developers-apps-in-toss.toss.im/faq.html
- https://tossmini-docs.toss.im/tds-mobile/start/

## 코드 위치

- `app/page.tsx`: 화면 조합·입력 초안·명시적 액션 호출·성공 후 이동·오류/토스트·시트 포커스. 회원 탈퇴 시트는 연 때의 화면 계정에만 쓰고, 열린 동안 화면 계정이 바뀌면 입력한 PIN을 버리고 요청 없이 닫음. 탈퇴 결과에 따라 토스트를 띄우고 세션이 끝나면 로그인 화면 제목으로 이동
- `components/meeting/`: 홈·로그인·생성·참가 화면, 모임 단계별 화면과 공통 표시 요소. `meeting-sheets.tsx`는 공통 dialog와 아홉 종류의 시트 내용(성공 직후 알림 바텀시트, "내 계정"의 "알림" 줄, "내 계정"에서 여는 회원 탈퇴 시트, 모임 만들기 확인 시트 포함)을 담당
- `hooks/use-meeting-sync.ts`: 초기 조회·4초 폴링·서버의 사용자/모임 상태·알림 공개 키·저장 중 상태와 `pending`/`generation` 동시성 제어. 첫 URL의 `?join=`·`?room=` 진입 값을 한 번 읽고, 첫 URL의 모임 링크 보관과 소비(판정·URL 정리), 계정 세션 전환(로그인·회원가입·로그아웃·회원 탈퇴, 세션 세대)을 맡음
- `lib/room-entry.ts`: 모임 링크의 순수 판정. 첫 URL 해석(초대 링크 우선, 빈 `join`도 모임 링크를 버림), 열 수 있는 모임의 형태 검사, 형태·구성원·만료로 열지 판정. 브라우저 전역 객체를 쓰지 않고, 보관·URL 정리·화면 이동은 부르는 쪽이 함
- `hooks/use-push-notifications.ts`: `lib/push-registration.ts`를 화면에 잇는 껍질. 매 commit마다 계정·공개 키를 넘기고(계정이 같아도 알림 권한이 바뀌었으면 다시 판정) 상태를 render하며, 브라우저 기기 adapter(`browserPushDevice()`)와 조용한 다시 맞추기 요청(`meetingApi`)을 조립해 넣음
- `lib/push-registration.ts`: 이 기기의 알림 등록 규칙. 상태 판정(확인 전·키 없음·미지원·거절·준비 중·켜짐·꺼짐), 켜기·끄기, 로그아웃(기기 구독 해지를 시작하고 기다리지 않고 logout 요청), 계정·세션이 바뀔 때마다 세대·endpoint 쌍당 한 번의 다시 맞추기(실패한 쌍은 다음 탭 복귀 때 구독 조회가 성공한 뒤에만 같은 쌍으로 다시 보냄. 같은 세대에서 endpoint가 A→B로 바뀌는 사이 늦게 성공한 A가 B의 등록 표시를 덮으면 B를 한 번 더 보내는데, 리팩터링 전 hook에도 있던 동작이라 그대로 둠). 기기·서버 작업의 결과는 그 작업을 시작한 계정 세대가 지금도 현재일 때만 반영. 전역 `window`·`document`·`navigator` 접근은 `browserPushDevice()` 안에만 두고, module은 그 adapter가 돌려준 등록·구독 객체의 `pushManager.getSubscription()`·`subscribe()`·`unsubscribe()`를 직접 부름
- `public/sw.js`: service worker. `push`(알림 표시)와 `notificationclick`(열린 창 이동 또는 새 창)만 처리
- `components/meeting/connection-view.tsx`: 초기 연결 로딩·오류·수동 재시도 화면
- `lib/meeting-api.ts`: 공통 계약을 사용하는 GET/POST·JSON 파싱·HTTP 오류 변환. 회원 탈퇴는 상태 코드를 그대로 받는 `postMeeting`으로 보냄
- `app/api/meeting/route.ts`: HTTP 처리. 출처·요청 크기 검사, 세션 쿠키, `no-store` 응답, 오류 문구 변환, 액션 분기와 D1 바인딩 `DB` 연결. 생성 입력 검사·초대 코드 생성과 `lib/room-save.ts` 호출도 여기서 함. 회원 탈퇴는 PIN을 다시 확인한 뒤 `lib/account-delete.ts`에 D1과 `waitUntil`을 넘김. 다른 출처 POST는 거절하기 전에 `lib/discard-body.ts`로 본문을 64KiB·1초 상한 안에서 읽어 버림
- `lib/account-store.ts`: 가입·로그인·로그아웃·세션 사용자 조회와 시도 제한(IP·아이디·행동). PIN의 PBKDF2 해시와 세션 토큰 SHA-256 해시는 이 파일에서만 함. 세션은 PIN을 확인한 계정 세대(아이디+솔트)가 있을 때만 발급. 회원 탈퇴의 세션·계정 세대 조회, PIN 재확인, 다른 기기 세션 삭제(①), 계정 쪽 행 한 batch 삭제(③)
- `lib/account-delete.ts`: 회원 탈퇴 흐름. ① 다른 기기 세션 삭제 → ② 계정이 남은 모임마다 저장 루프로 `withoutAccount` 적용 → ③ 계정 행 삭제를 이 순서로 잇는 유일한 module(계정 store와 모임 store는 서로 import하지 않음). 모든 쓰기는 PIN을 확인한 계정 세대 조건을 같은 문장에 걸어, 같은 아이디로 다시 가입한 계정은 건드리지 않음
- `lib/room-store.ts`: 테이블 준비와 만료 정리(`initialize`), 모임 목록·구성원 닉네임, 모임 생성 INSERT, `lib/room-save.ts`가 쓰는 행 읽기와 버전 조건부 UPDATE. 회원 탈퇴 대상 모임 찾기(`roomIdsWithAccount`, 종료된 모임 포함)와 계정 세대 조건을 건 모임 읽기·UPDATE·DELETE(`accountRoomDeps`)
- `lib/sql.ts`: 두 module과 `lib/push-store.ts`·`lib/push-dispatch.ts`가 D1 대신 받는 최소 SQL 타입(타입만, 실행 코드 없음)
- `lib/room-actions.ts`: 서버에서 실행하는 권한 및 투표 상태 전환. 회원 탈퇴용 `withoutAccount`(구성원 제거·방장 자동 위임·혼자인 모임 삭제·링크 작성자 기록 삭제, 종료된 모임에도 적용, 클라이언트 action으로는 부를 수 없음)
- `lib/room-rules.ts`: 모임 규칙(한국 날짜·만료·날짜 범위·지역 투표·후보·링크 추가·생성 조건)의 판정과 실패 문구. 화면 미리 검사와 서버 판정이 함께 쓴다.
- `lib/room-save.ts`: 모임 수정의 저장 루프(버전 조건부 UPDATE 최대 8회)와 성공한 시도 한 번의 알림 발송 예약. 적용 함수를 받는 `editRoom`이 저장됨·삭제됨·행 없음·변경 없음·계정 없음·충돌 소진을 구별하고, `saveRoomAction`과 회원 탈퇴가 함께 씀
- `lib/push-notices.ts`: 단계 전환별 받는 사람과 알림 제목·본문·여는 주소를 정하는 순수 함수
- `lib/push-dispatch.ts`: 예약된 발송. 받는 계정의 유효한 구독을 골라 보내고 404·410 구독을 정리
- `lib/web-push.ts`: Web Push 발송(RFC 8291 `aes128gcm` 암호화·RFC 8292 VAPID 서명·리디렉션 금지·제한 시간·결과 분류)
- `lib/vapid-keys.ts`: VAPID 키 쌍 생성·보관(저장소 주입)
- `lib/push-subscription.ts`: 구독 검사(알려진 푸시 서비스 호스트·키 길이·P-256 점)와 base64url 도우미
- `lib/push-store.ts`: 구독·VAPID 키의 D1 저장(소유권 이동 규칙, 세션 연쇄 삭제)
- `drizzle/0002_push_subscriptions.sql`: 구독 테이블과 VAPID 키 테이블
- `lib/meeting-contract.ts`: 화면·서버·테스트가 공유하는 액션별 요청과 응답 타입
- `app/globals.css`: 디자인 토큰과 모바일 스타일
- `lib/meeting.ts`: 데이터 모델·날짜/지역 집계
- `app/layout.tsx`: 한국어 문서·메타데이터, 요청 Host에 따른 GA4 태그 삽입
- `lib/analytics.ts`: GA4 측정 ID, 운영 호스트 판정(`analyticsEnabled`), 이벤트 스크립트
- `components/analytics-tag.ts`: 문서 머리에 넣는 GA4 태그 두 개(운영 호스트일 때만)
- `scripts/migration-status.mjs`: 운영·로컬 D1의 미적용 마이그레이션 판정(아래 "배포와 마이그레이션")
- `scripts/release.mjs`: Deploy·Migrate workflow의 대상 판정과 배포·migrate 순서
- `.github/workflows/deploy.yml`·`migrate.yml`: 자동 배포와 손으로 실행하는 migrate
- `docs/runbook/server-migration.md`: Cloudflare 이전의 사람 작업 순서와 멈춤·복구 절차
- `public/manifest.webmanifest`: 홈 화면 앱 정보(이름·시작 주소·standalone·색·아이콘 목록)
- `public/icons/`: 홈 화면 아이콘(`icon-192.png`·`icon-512.png`·`icon-maskable-512.png`·`apple-touch-icon.png`). `app-logo.png`의 흰 여백을 잘라 파란 배경을 가장자리까지 채운 그림

화면은 변경하려는 동작을 명시적인 `/api/meeting` 액션으로 전송합니다. 모임 객체의 차이로 동작을 추론하거나 클라이언트에서 참석자·추첨 결과·링크 ID를 생성하지 않고 서버 응답을 반영합니다. 로그인은 사용자와 방 목록, 로그아웃은 빈 객체, 모임 변경은 방을 반환하며 본인 나가기의 `{ room: null }`은 정상 응답입니다.

화면 컴포넌트는 필요한 값과 이름 있는 동작 콜백을 받습니다. API를 직접 호출하거나 서버 상태를 복제하지 않습니다. 입력 초안과 dialog/ref·포커스/스크롤 생명주기는 페이지에 남겨 화면 전환과 폴링 중에도 기존 동작을 유지합니다. 화면을 바꿀 때 동기화 훅을 다시 만들지 않으며, 초기/오류/저장 콜백은 안정적으로 유지하고 일반 조회 콜백은 화면·활성 모임이 바뀔 때만 변경합니다.

실제 UI는 `components/meeting/`과 `app/globals.css`로 구성합니다. 앱에서 사용하지 않던 `components/ui/`의 60개 템플릿, 전용 `hooks/use-mobile.ts`·`lib/utils.ts`, shadcn 생성 설정 `components.json`과 관련 직접 의존성 14개는 제거했습니다. React·Vinext·Lucide 및 현재 CSS를 처리하는 Tailwind/PostCSS는 유지합니다. Tailwind의 소스 탐색 대상이 줄어들어 생성 CSS는 달라질 수 있습니다.

공통 요청 타입은 정상 호출을 검사하기 위한 계약입니다. 서버는 요청을 `UnvalidatedAction`으로 받아 기존 필드·권한·상태 검증을 수행합니다. `manual` 생략 및 `regionRevision` 생략·`null`의 기존 처리는 유지하며, 화면의 참석 확인·투표는 현재 revision을 명시합니다. 테스트에서 의도적으로 잘못된 요청을 보낼 때는 `postRawAction()`을 사용합니다.

## 자동 테스트

```sh
npm ci
npx playwright install chromium
npm run typecheck
npm run lint:all
npm run test:all
```

Linux에서 Chromium 실행에 필요한 시스템 패키지까지 설치하려면 `npx playwright install --with-deps chromium`을 사용합니다. CI는 Ubuntu·Node 24에서 같은 검사를 실행합니다.

검사별로 실행할 수도 있습니다.

```sh
npm test
npm run test:api
npm run test:e2e
```

| 명령                 | 검사 범위                                                              |
| -------------------- | ---------------------------------------------------------------------- |
| `npm run lint`       | `oxlint app api components hooks lib`: 앱·게이트웨이·화면·훅·공통 로직 |
| `npm run lint:tests` | `oxlint tests`: 테스트 코드                                            |
| `npm run lint:all`   | `oxlint .`: 위 범위와 스크립트·설정 파일을 포함한 저장소 전체          |
| `npm test`           | Node 내장 러너의 단위 테스트 401개                                     |
| `npm run test:api`   | 실제 로컬 HTTP·Workers·D1의 인증·권한·상태 전환·동시 저장              |
| `npm run test:e2e`   | Chromium 360px·430px의 실제 사용자 흐름 및 별도 UI 시계·응답 순서 검사 |
| `npm run test:all`   | 단위 한 번, 그다음 Playwright 두 묶음(묶음마다 앱 빌드·새 서버·새 D1)  |

`npm test`는 TypeScript로 `tests/*.test.ts`를 임시 폴더에 CommonJS로 컴파일하고, 저장소 `node_modules`를 `NODE_PATH`에 더해 실행한 뒤 정리합니다. Playwright는 `tests/api/`, `tests/e2e/`의 `.spec.ts`만 실행합니다. `test:e2e`의 `meeting.spec.ts`, `sheet-focus.spec.ts`, `meeting-actions.spec.ts`, `meeting-entry.spec.ts`는 실제 API/D1로 사용자 흐름·요청 payload·저장·바텀시트 포커스를 검사합니다. `timing.spec.ts`, `sheet-focus-mocked.spec.ts`, `meeting-actions-mocked.spec.ts`, `meeting-sync.spec.ts`, `meeting-schedule-sync.spec.ts`는 명시적인 모의 응답으로 한국 자정·복귀 이벤트·지연 GET 방어·강제 상태 변경·저장 실패 후 입력과 포커스·초기 조회와 폴링 주기·저장 중 중복 요청 억제·일정 초안 유지를 검증하며 D1 저장 검증을 대신하지 않습니다. `tests/meeting-contract.types.ts`의 요청·응답 계약 검사는 `npm run typecheck`에서 수행합니다.

계정·세션·시도 제한은 `tests/account-store.test.ts`, 만료 정리·모임 목록·행 읽기와 UPDATE는 `tests/room-store.test.ts`(node)에 있습니다. 두 시험은 D1 대신 `tests/support/sqlite-database.ts`(node:sqlite와 실제 마이그레이션)를 쓰며, 로컬·운영 D1 검증을 대신하지 않습니다.

모임 링크의 형태·구성원·만료 판정은 `tests/room-entry.test.ts`(node)에 있습니다. 진입 흐름(로그인 전 보관, 로그인 실패 뒤 유지, 한 번만 소비, 초대 링크 우선)은 `tests/e2e/room-entry.spec.ts`(실제 API/D1와 모의 응답)에, 로그아웃 중복 방지는 `meeting-sync.spec.ts`에 있습니다.
로그아웃 뒤 로그인 입력 초기화와 비밀번호 보기는 `signup.spec.ts`, 겹친 익명 응답과 새 입력 보존은 `meeting-sync.spec.ts`, 초대 코드 초기화와 재로그인은 `room-entry.spec.ts`에서 확인합니다.

`initial-connection-mocked.spec.ts`는 초기 네트워크·HTTP·JSON 오류, 30초 제한, 취소를 무시한 지연 응답, 중복 재시도와 로그인/회원가입 후 초대 보존을 모의 응답으로 검사합니다. `initial-connection.spec.ts`는 첫 조회 실패만 주입한 뒤 실제 로컬 Workers/D1로 기존 세션·로그인·회원가입 및 참가 저장을 검사하며, 참가 실패 시 코드·URL 유지와 성공 후 새로고침도 확인합니다. 두 화면 크기의 오류·재시도·초대 코드 보존 캡처는 `outputs/verification/initial-connection-retry/`와 Playwright 첨부 자료에 저장합니다.

`test:api`의 `webapp.spec.ts`는 테스트 서버의 HTML `<head>`가 가리키는 앱 정보·아이콘과 실제 응답(PNG 크기 포함)을 대조합니다. `gateway.spec.ts`는 전역 `fetch`를 가짜로 바꿔 네트워크 없이 `api/gateway.js`의 `proxy()`를 부르고, `vercel.json`의 새 rewrite 다섯 쌍과 게이트웨이 허용 경로가 맞는지 검사합니다. 실제 Vercel 배포를 대신하지 않습니다.

배포 관련 검사는 원격 Cloudflare에 닿지 않습니다. `build-config.spec.ts`는 빌드한 `dist/server/wrangler.json`의 D1·route·`workers_dev`를, `migration-status.spec.ts`는 판정 함수와 임시 로컬 D1에서의 진입점을, `release.spec.ts`는 가짜 명령 실행기로 배포·migrate 순서와 workflow 대상 판정을 검사합니다. GA4는 `tests/analytics.test.ts`(호스트 판정·이벤트 스크립트)와 `tests/api/analytics.spec.ts`(테스트 서버 HTML에 태그 0개, `--local-upstream whenmeet.net`으로 따로 띄운 로컬 Wrangler의 문서 머리에 1개)가 봅니다.

알림 검사는 단위(`tests/web-push.test.ts`·`push-notices.test.ts`·`push-store.test.ts`·`push-dispatch.test.ts`·`push-registration.test.ts`·`push-notifications-hook.test.ts`), API(`tests/api/push.spec.ts`·`push-dispatch.spec.ts`·`service-worker.spec.ts`), 브라우저(`tests/e2e/push-ui.spec.ts`·`service-worker.spec.ts`·`room-entry.spec.ts`)에 있습니다. 테스트 서버는 발송 차단 설정(`WHENWEMEET_PUSH_SEND_BLOCKED`)으로 떠서 실제 푸시 서비스로 요청을 보내지 않고, 서명·암호화를 마친 시도마다 호스트 종류만 담은 `WEB_PUSH_BLOCKED_ATTEMPT` 한 줄을 `test-artifacts/server.log`에 남깁니다. 헤드리스 Chromium은 알림 권한이 늘 거절이고 실제 구독이 실패하므로, `push-ui.spec.ts`는 페이지 시작 전 스크립트로 `Notification.permission`·`PushManager`·service worker 등록을 모의로 바꾸고 서버는 실제 API/D1과 그 파일의 전용 계정을 씁니다. 공유 계정 3개에는 구독을 등록하지 않습니다.

API·브라우저 명령은 Playwright의 `webServer`로 `scripts/test-server.mjs`를 실행합니다. 앱을 빌드한 뒤 **127.0.0.1:4317**에서 로컬 Wrangler를 `--local-upstream 127.0.0.1:4317`로 시작하고(Host가 운영 도메인으로 바뀌지 않게, 위 "실행"), 실행마다 만든 OS 임시 디렉터리에 D1을 저장합니다. 포트가 사용 중이면 실패하며 기존 서버를 재사용하거나 종료하지 않습니다. 실행기 자식의 준비 신호와 `/api/meeting` 응답을 확인한 후 테스트를 시작합니다. 정상 종료·테스트 실패·Ctrl+C에서는 해당 프로세스와 임시 D1을 정리합니다. 평소 쓰는 `.wrangler/`와 개발 서버는 유지합니다. macOS와 Ubuntu에서 사용하는 프로세스 종료 방식입니다.

`npm run test:all`(`scripts/test-all.mjs`)은 단위 테스트를 한 번 돌린 뒤 Playwright를 두 묶음으로 나눠 차례로 실행합니다. `main`은 `api`·`chromium-360`·`chromium-430` 프로젝트(회원 탈퇴의 실제 API·화면 시험을 뺀 전체), `account-delete`는 `api-account-delete`(`tests/api/account-delete.spec.ts`)와 `chromium-360-account-delete`·`chromium-430-account-delete`(`tests/e2e/account-delete.spec.ts`) 프로젝트입니다. 묶음마다 위 테스트 서버를 새로 띄우므로 임시 D1과 그 안의 로그인 시도 기록이 따로입니다. 제품의 공유 IP 로그인 시도 한도(`lib/account-store.ts`, 50회)는 테스트 접속 주소 하나에 걸리므로, 한 서버에서 전체를 돌리면 시험이 쓰는 시도 수가 한도를 넘습니다. 두 묶음은 4317 포트를 순서대로 씁니다. 앞 묶음이 실패해도 다음 묶음을 실행하고, 하나라도 실패하면 종료 코드 1입니다. 단위 테스트가 실패하면 Playwright를 실행하지 않습니다. `npx playwright test`를 직접 부르면 한 서버에서 모든 프로젝트를 돌려 이 한도에 닿을 수 있습니다.

처음에는 단일 워커·자동 재시도 없이 실행합니다. 프로젝트별 계정 3개를 재사용하고 테스트별로 새 방을 만듭니다. 로그인·로그아웃 검사는 별도 세션을 사용합니다. 재사용용 `storageState` 파일은 만들지 않습니다. 로컬 실패 trace에는 임시 테스트 PIN·세션 쿠키가 포함될 수 있으며(CI는 올리기 전에 세션 토큰을 가립니다, 아래), 해당 계정과 세션은 실행 종료 시 임시 D1과 함께 삭제됩니다. 운영 계정·Cloudflare 토큰·운영 DB는 사용하지 않고 제품의 인증·요청 제한을 그대로 적용합니다.

실패 시 `test-artifacts/server.log`, `test-results/`의 스크린샷·trace, `playwright-report/`의 HTML 보고서를 확인합니다. `npm run test:all`은 묶음이 끝날 때마다 이 다섯 가지(`server.log`·`server.json`·`results.json`·`test-results/`·`playwright-report/`)를 `test-artifacts/main/`과 `test-artifacts/account-delete/`로 옮깁니다. `npx playwright show-report`로 마지막 보고서를 열 수 있고, `test:all` 뒤에는 `npx playwright show-report test-artifacts/main/playwright-report`처럼 묶음 폴더를 지정합니다. 결과물은 Git에서 제외됩니다. 테스트가 성공해도 서버 로그와 JSON 결과는 남으며 다음 실행에서 덮어씁니다. 로컬 trace는 가리지 않습니다. 공유하기 전에는 `python3 scripts/redact-traces.py`로 가리고 `python3 scripts/redact-traces.py --check`로 남은 토큰 수를 셉니다. 두 명령은 인자 없이 저장소 루트의 `test-artifacts/`·`test-results/`만 다루고, 그중 CI가 올리는 파일(숨김 이름과 `test-artifacts/*/playwright-report/`를 뺀 나머지)만 가리고 셉니다. 그러니 공유할 때도 이 파일들만 보내고, 제외된 숨김 파일·HTML 보고서는 가려지지 않았으므로 보내지 않습니다. 점검의 종료 코드는 올릴 파일이나 읽을 수 있는 `trace.zip`이 하나도 없으면 2가 먼저이고(깨진 zip만 있어도 2), 그 밖에 토큰이 남았거나 읽지 못한 파일이 있으면 1, 아니면 0입니다. `--check` 말고 다른 인자를 주거나 두 폴더 중 하나가 링크·일반 파일이면 아무것도 바꾸지 않고 2로 끝납니다. 두 폴더는 없어도 됩니다.

`.github/workflows/test.yml`은 PR 및 `main` 푸시에서 타입 검사·`npm run lint:all`·전체 테스트를 실행합니다. 실패하면 `python3 scripts/redact-traces.py`가 업로드 대상(`test-artifacts/`·`test-results/`에서 숨김 이름과 HTML 보고서를 뺀 파일)의 모든 `trace.zip`에서 세션 토큰(`randomUUID()` 두 개를 이은 72자)을 같은 길이 자리표시자로 바꾸고, 가리지 못한 trace는 지운 뒤 경로를 단계 로그에 한 줄 남깁니다. 그 뒤 HTML 보고서를 뺀 실패 자료를 7일간 보관합니다. 올릴 파일 집합을 확정하지 못하면(업로드 대상 안의 링크, 읽을 수 없는 폴더, 가리지 못한 trace를 지우지 못함, 두 폴더 중 하나가 링크·일반 파일, 가림 단계 시작 실패) 가림 단계가 실패하고 그 실행은 아무것도 올리지 않습니다. 가린 trace도 `npx playwright show-trace`로 열립니다. PIN은 시험 고정 상수라 가리지 않습니다. 이 스크립트의 단위 시험(`tests/redact-traces.test.ts`)은 `python3`를 부르므로 `npm test`에 `python3`가 필요합니다. 새 커밋은 같은 PR/브랜치의 이전 실행을 취소합니다. 이 workflow는 배포하지 않습니다. `main` push의 `Tests`가 성공하면 `Deploy` workflow가 이어서 돕니다(아래 "배포와 마이그레이션").

부분 린트는 변경 범위를 빠르게 확인할 때 사용하고, 최종 검증에서는 스크립트·설정까지 포함하는 `npm run lint:all`을 실행합니다. 빌드·테스트 결과물과 로컬 도구 상태는 `.oxlintrc.json`에서 제외합니다. 시트 입력의 기존 `autoFocus`를 보존하기 위해 `meeting-sheets.tsx`에만 `no-autofocus` 예외를 적용하며, 실제 포커스는 페이지의 dialog 열림 처리와 브라우저 회귀 검사로 확인합니다.

실제 실행 결과와 미검증 범위는 `VALIDATION.md`에 기록합니다. 복귀 이벤트를 합성한 검사는 실제 OS의 백그라운드 타이머 제한 검증과 구분합니다. 로컬 결과를 원격 CI·운영 DB·Vercel 게이트웨이·GA4·실제 배포 검증으로 간주하지 않습니다.

## 배포와 마이그레이션

원본 앱과 D1은 운영자(사용자 본인)의 Cloudflare 계정에서 Worker `when-shall-we-meet`과 D1 `whenwemeet-db`(바인딩 `DB`)로 돕니다. 주소는 커스텀 도메인 `whenmeet.net` 하나이고 `*.workers.dev`는 끕니다(`vite.config.ts`의 `routes`·`workers_dev`). D1 ID는 비밀이 아니라 `vite.config.ts`에 있고, 계정 ID와 API 토큰은 저장소 Actions secrets `CLOUDFLARE_API_TOKEN`·`CLOUDFLARE_ACCOUNT_ID`에만 둡니다. 저장소에 `deploy` npm 스크립트는 없고, 배포는 아래 두 workflow만 합니다. 이전 작업의 사람 순서·멈춤·복구는 `docs/runbook/server-migration.md`를 봅니다.

### 배포

1. PR을 `main`에 병합하면 `main` push의 `Tests` workflow가 돕니다.
2. 그 실행이 성공하면 `Deploy` workflow(`.github/workflows/deploy.yml`, `workflow_run`)가 그 실행이 검사한 커밋 하나를 checkout·빌드해 배포합니다. Worker 버전 메시지에 그 커밋 SHA가 남습니다. PR 실행·다른 브랜치·취소·실패한 `Tests`는 원격에 닿기 전에 건너뜁니다.
3. 배포 직전에 미적용 마이그레이션을 판정합니다. 남은 것이 있으면 배포하지 않고 `release: stopped: migrations pending (…); run the migrate workflow`로 실패합니다. 이때 사람이 Migrate를 실행합니다.

### migrate

GitHub Actions의 `Migrate` workflow(`.github/workflows/migrate.yml`, `workflow_dispatch`)를 `main`에서 손으로 실행합니다. 대상은 실행 시점의 `main` 최신 커밋이고, 그 커밋의 `main` push `Tests`가 성공했을 때만 진행합니다. 순서는 다음과 같습니다.

1. 판정이 "남음"이면 운영 D1 전체를 내보내 R2 비공개 버킷 `whenwemeet-backup`의 `migrate/<UTC 시각>-<SHA>.sql`에 올리고, 다시 받아 크기가 같은지 확인합니다(`release: backup <버킷>/<키> <N> bytes confirmed`). 확인되지 않으면 적용하지 않습니다.
2. `wrangler d1 migrations apply`로 적용하고 다시 판정해 "남은 것 없음"을 확인합니다.
3. 배포합니다(`release: deployed <SHA>`). 처음부터 "남은 것 없음"이면 백업·적용 없이 배포만 합니다. "판정 불가"면 멈춥니다.

백업 내용·내보내기 출력은 로그에 찍지 않고 artifact로 올리지 않으며, runner의 임시 파일은 성공·실패와 관계없이 지웁니다. R2 백업은 버킷 수명 규칙으로 90일 뒤 지워집니다.

두 workflow의 배포 job은 같은 `concurrency` 그룹(`cloudflare-release`, 취소 없음)에서 줄을 섭니다. 줄을 얻은 뒤 `main` 최신 SHA를 다시 읽어 대상과 다르면 `release: stopped: main has moved past the target; the newer commit deploys itself`로 멈춥니다. 더 새 커밋이 스스로 배포되기 때문입니다.

### 마이그레이션 호환 조건

마이그레이션은 이전 Worker가 그대로 돌 수 있는 **추가만** 합니다: 새 테이블, 새 인덱스, NULL을 허용하는 새 열. migrate는 적용과 배포 사이에 이전 Worker가 새 스키마로 응답하는 순간이 있고, 배포가 실패하면 그 상태로 남기 때문입니다. 지금의 `drizzle/0000`–`0002`는 모두 `CREATE … IF NOT EXISTS`입니다. 열 삭제·이름 변경·NOT NULL 열 추가처럼 이 조건을 어기는 변경은 이 흐름으로 내보내지 않고 따로 계획을 세웁니다. `CREATE TABLE IF NOT EXISTS`만으로 기존 테이블의 스키마는 바뀌지 않습니다.

### 되돌리기

- 코드: `npx wrangler rollback --config dist/server/wrangler.json --message "<이유>"`로 이전 Worker 버전으로 되돌린 뒤 revert PR을 병합합니다. 첫 배포에는 되돌릴 이전 버전이 없습니다.
- DB: D1 Time Travel(최근 30일)이나 R2 백업으로 되돌립니다. 되돌리기 전에 지금 시점의 bookmark를 먼저 기록해 손실 범위를 남깁니다. 명령은 runbook "실패 시 복구"를 봅니다.
- 이 명령들은 운영 계정에 닿습니다. 저장소 루트에서 `npm ci`·`npm run build` 뒤 사람이 직접 실행합니다.

### 스크립트 실행 계약

모두 저장소 루트에서 실행합니다. `migration-status.mjs`와 `release.mjs deploy`·`migrate`는 `npm ci`·`npm run build`로 만든 `dist/server/wrangler.json`을 설정으로 읽고(설정 파일을 인자로 바꾸지 않음) 저장소에 있는 Wrangler(`node_modules/wrangler`)를 씁니다. `release.mjs gate-deploy`·`gate-migrate`는 빌드와 Wrangler 없이 Node만으로 돕니다(workflow의 `target` job에는 `npm ci`·`npm run build`가 없습니다). `Migrate`의 `target` job은 실행할 때 고른 브랜치와 관계없이 `main`의 코드로 판정합니다.

| 명령                                                           | 위치                                    | 자격 증명                                                                       | 출력·종료 코드                                                                                                                                                        |
| -------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node scripts/migration-status.mjs --remote`                   | 운영 D1                                 | 필요(`CLOUDFLARE_API_TOKEN`·`CLOUDFLARE_ACCOUNT_ID` 또는 `wrangler login`)      | 한 줄. `migration-status: none`(0), `migration-status: pending <파일> …`(2), `migration-status: unknown <이유>`(1)                                                    |
| `node scripts/migration-status.mjs --local --persist-to <dir>` | `<dir>`의 로컬 D1                       | 필요 없음                                                                       | 위와 같음                                                                                                                                                             |
| `node scripts/release.mjs gate-deploy`                         | Actions `Deploy`의 `target` job         | 없음(`GITHUB_REPOSITORY`·`GITHUB_EVENT_PATH`·`GITHUB_OUTPUT`)                   | 대상이면 `GITHUB_OUTPUT`에 `sha=<SHA>`와 `release: target <SHA>`, 아니면 `release: skip: <이유>`. 둘 다 0. 이벤트 파일·환경 변수 오류는 `release: stopped: <이유>`(1) |
| `node scripts/release.mjs gate-migrate`                        | Actions `Migrate`의 `target` job        | `GH_TOKEN`(Actions 기본 토큰), `GITHUB_REF`·`GITHUB_REPOSITORY`·`GITHUB_OUTPUT` | `release: target <SHA>`(0) 또는 `release: stopped: <이유>`(1)                                                                                                         |
| `node scripts/release.mjs deploy <sha>`                        | Actions `Deploy`의 `deploy` job, 운영   | `GH_TOKEN`·`CLOUDFLARE_API_TOKEN`·`CLOUDFLARE_ACCOUNT_ID`, `GITHUB_REPOSITORY`  | `release: deployed <SHA>`(0) 또는 `release: stopped: <이유>`(1)                                                                                                       |
| `node scripts/release.mjs migrate <sha>`                       | Actions `Migrate`의 `migrate` job, 운영 | 위와 같음                                                                       | 위와 같음                                                                                                                                                             |

- `migration-status.mjs`: `--remote` 또는 `--local --persist-to <dir>`만 받습니다. 다른 조합이나 비었거나 `-`로 시작하는 `<dir>`이면 Wrangler를 부르지 않고 `migration-status: unknown use --remote or --local --persist-to <dir>`(1)입니다. 빌드 설정을 못 읽으면 `migration-status: unknown cannot read dist/server/wrangler.json migrations (run npm run build)`입니다. 저장소 쪽 목록은 빌드 설정의 바인딩 `DB` `migrations_dir`(`drizzle/`)의 `*.sql`입니다. `--remote`는 운영 D1에 처음 실행할 때 `d1_migrations` 표를 만듭니다. 출력 줄에는 파일 이름만 들어가고 DB 내용은 없습니다.
- `release.mjs`: 로컬 옵션이 없고 원격에만 닿으므로 Actions 밖에서 실행하지 않습니다. `RUNNER_TEMP`가 있으면 그 아래에 임시 폴더를 만듭니다. 판정은 `migration-status.mjs --remote`를 자식 프로세스로 불러 그 한 줄과 종료 코드가 함께 맞을 때만 믿고, 그 밖은 판정 불가로 봅니다. 멈춤 이유와 다시 시작 방법은 runbook "멈춘 위치와 다시 시작"에 있습니다.

## GA4

운영 도메인에서만 측정 ID `G-R553VVDCZ4`의 Google tag를 문서 머리에 한 번 넣습니다. 요청의 Host가 `whenmeet.net`(대소문자 무관, 포트 허용)일 때만 루트 layout(`app/layout.tsx`)이 태그를 넣고, 그 밖의 호스트(localhost·127.0.0.1·`*.workers.dev`·`www.whenmeet.net`, 로컬 Wrangler·테스트 서버)에는 넣지 않습니다. 루트 layout이라 운영 호스트의 모든 앱 HTML에 들어가며, 404 HTML도 `page_location` `/`의 방문으로 잡힙니다(옛 게이트웨이는 GET `/`의 성공 응답에만 넣었습니다). 전환 전까지 옛 Vercel 주소에서는 게이트웨이가 같은 태그를 넣습니다(`VERCEL.md`). 한 HTML에 두 번 들어가는 경우는 없습니다.

앱의 동일 출처 `/api/meeting` POST 응답이 성공(ok)하고, 본문에 `error`가 없고 room을 반환한 경우에만 다음 맞춤 이벤트를 전송합니다. 응답 본문은 복제본으로 읽어 원래 fetch 응답을 그대로 앱에 전달하며, 분석 오류는 앱 동작에 영향을 주지 않습니다.

| 이벤트                       | 기록 시점                                                   |
| ---------------------------- | ----------------------------------------------------------- |
| `meeting_created`            | 모임 생성 성공                                              |
| `meeting_joined`             | 초대 코드로 입장 성공 (기존 멤버 재입장 포함)               |
| `availability_submitted`     | 가능 일정 제출 성공 (수정 제출 포함)                        |
| `meeting_date_confirmed`     | 방장이 날짜 선택 완료 (참석 재확인이 필요한 수동 선택 포함) |
| `region_vote_submitted`      | 지역 투표 제출 성공 (수정·재투표 포함)                      |
| `meeting_location_confirmed` | 마지막 지역 투표 또는 무작위 선택으로 최종 지역 확정        |
| `place_link_added`           | 음식점·카페 링크 추가 성공                                  |

마지막 지역 투표는 `region_vote_submitted`와 `meeting_location_confirmed` 두 개, 무작위 확정은 `meeting_location_confirmed` 하나를 보냅니다. 이벤트에는 사용자 정의 매개변수를 보내지 않습니다. 이벤트 횟수는 고유 모임 수나 고유 인원 수가 아닙니다. 새로고침, 정기 조회, 로그인 및 실패한 제출은 위 이벤트를 발생시키지 않습니다. 서버 응답을 브라우저에서 관찰하는 방식이므로 추적 차단·탭 종료 등에 따른 누락이 가능하며 DB 통계의 대체 수단이 아닙니다. 구성원 강퇴·나가기·회원 탈퇴로 자동 확정되는 지역은 이 이벤트 범위에서 제외합니다.

개인정보 규칙:

- 분석 주소는 현재 도메인의 `/`로 고정해 `join` 초대 코드를 제외합니다. 유입 주소도 도메인만 전달하고 제목은 `언제 만날래`로 고정합니다.
- 초대 코드·닉네임·PIN·방 이름·계정 ID를 분석 이벤트로 전송하지 않습니다.
- Google Signals와 광고 개인화 신호는 비활성화합니다.

GA4 관리 화면에 같은 이름의 파생 이벤트를 추가로 만들 필요는 없습니다. 배포 후 실제 동작을 하면 실시간 보고서에 방문과 이벤트가 수신됩니다. 일반 이벤트 보고서 반영에는 시간이 걸릴 수 있고, 브라우저 추적 차단으로 방문이 수집되지 않을 수 있습니다. GA4 웹 스트림의 향상된 측정에서 불필요한 양식 상호작용 수집을 끄고, 데이터 수정에서 `join` 쿼리 매개변수 삭제도 설정하는 것을 권장합니다.

이벤트·삽입 조건을 바꾸면 이 절과 `tests/analytics.test.ts`·`tests/api/analytics.spec.ts`를 함께 고칩니다.

## 계정과 디자인 변경 (2026-10-12)

- 아이디는 NFC 정규화 및 앞뒤 공백 제거 후 1–20자, 대소문자를 구분합니다. 기존 계정의 닉네임이 그대로 아이디와 표시 이름이 됩니다.
- 닉네임은 1–20자이며 중복 가능합니다. 동일 모임에 중복 닉네임이 있으면 아이디를 함께 표시합니다.
- 비밀번호는 0으로 시작해도 되는 숫자 4자리입니다. 다른 계정과 같은 비밀번호도 허용하며 기존 PBKDF2 해시와 로그인 시도 제한을 유지합니다.
- 로그인은 계정을 생성하지 않습니다. 회원가입은 고유 아이디 제약과 트랜잭션으로 동시 중복 가입을 차단합니다.
- 기존 accounts.name, 세션, 모임의 멤버/방장/응답 키는 변경하지 않습니다. account_profiles는 표시용 닉네임만 저장하며 기존 프로필이 없는 계정은 아이디를 표시합니다.
- Pretendard v1.3.9, 행간 150%, 자간 -0.025em. 타이틀 700 / 소제목·버튼 600 / 본문·placeholder 500 / 입력값 600.
- public/app-logo.png는 사용자가 제공한 로고이며 로그인 화면, 상단 브랜드, 브라우저 탭 아이콘에 사용합니다. 홈 화면 아이콘은 이 로고로 만든 `public/icons/`의 아이콘을 씁니다.

신규 DB와 로컬 미리보기에는 기존 SQL에 이어 `drizzle/0001_account_profiles.sql`과 `drizzle/0002_push_subscriptions.sql`을 적용해야 합니다. 운영 D1에는 Migrate workflow가 적용합니다(위 "배포와 마이그레이션"). 로컬 빌드 후에는 다음과 같이 적용합니다(운영 DB 옵션을 사용하지 않습니다).

```sh
npx wrangler d1 execute DB --local --config dist/server/wrangler.json --file drizzle/0000_shared_rooms.sql
npx wrangler d1 execute DB --local --config dist/server/wrangler.json --file drizzle/0001_account_profiles.sql
npx wrangler d1 execute DB --local --config dist/server/wrangler.json --file drizzle/0002_push_subscriptions.sql
```

`0002`는 알림 구독 테이블과 VAPID 키 테이블만 새로 만들므로, 이미 쓰던 로컬 D1에 적용해도 기존 계정·모임은 그대로 남습니다. 적용하지 않은 D1에서도 조회·로그인·회원가입은 지금처럼 동작하지만, 응답에 알림 공개 키(`pushPublicKey`)가 빠져 알림 UI가 숨겨집니다. 키 행이 손상되거나 잠시 읽지 못할 때도 같은 필드가 빠지므로, 두 가지를 따로 확인합니다.

- 마이그레이션 적용: `npx wrangler d1 execute DB --local --config dist/server/wrangler.json --command "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('push_subscriptions','push_vapid_keys')"` 결과에 두 테이블이 있는지 봅니다.
- 알림 키 사용 가능: 로그인한 상태의 `/api/meeting` GET 응답에 `pushPublicKey`가 있는지 봅니다.

`npm run test:all`은 별도 임시 D1에 마이그레이션을 적용합니다. 이메일 알림은 이 변경에 포함하지 않습니다. 푸시 알림은 위 "알림" 절을 봅니다.
