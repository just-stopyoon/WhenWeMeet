# Vercel 무료 주소 연결

이 저장소의 `vercel.json`은 Vercel에 Node.js 게이트웨이를 배포합니다. 앱과 D1 데이터는 기존 Sites/Cloudflare 배포에 남습니다. 전체 서버의 Vercel 이전이나 독립적인 Vercel DB 구성이 아닙니다. 기존 Sites 배포를 삭제하면 Vercel 주소도 작동하지 않습니다.

## 기존 Vercel 프로젝트

1. Git 저장소 `just-stopyoon/WhenWeMeet`, Production Branch `main`을 연결합니다.
2. Root Directory는 저장소 루트로 설정합니다.
3. 이 변경을 push하면 새 배포가 시작됩니다. 자동 실행되지 않으면 Deployments에서 최신 커밋으로 Redeploy합니다.
4. `vercel.json`에 Framework `null`, 설치 명령 `node --version`, 빌드 명령 `node scripts/build-vercel.mjs`, 출력 폴더 `.vercel-static`이 지정되어 있습니다. Cloudflare용 `npm run build`를 Vercel에서 실행하지 않습니다.
5. 배포가 Ready가 되면 기존 `when-we-meet-eight.vercel.app`에서 로그인하고 모임을 확인합니다.

`when-we-meet.vercel.app`은 Settings → Domains에서 사용 가능할 때만 추가할 수 있습니다. 사용 가능 여부는 확인되지 않았으며 현재 연결된 주소를 임의로 제거하지 않습니다. 친구가 접근할 Production 주소는 Vercel 로그인을 요구하지 않아야 합니다.

## 데이터와 보안

게이트웨이는 Vercel HTML(GET `/`의 성공 응답)에 측정 ID `G-R553VVDCZ4`의 GA4 태그를 한 번 넣습니다. 이벤트 표와 개인정보 규칙은 `README.md` "GA4"를 봅니다.

- 초대 링크는 현재 접속한 Vercel 주소로 생성됩니다.
- Vercel 주소에서 최초 한 번 다시 로그인해야 합니다. 계정과 모임은 기존 DB를 그대로 사용합니다.
- API 쓰기 요청은 게이트웨이에서 같은 출처인지 먼저 검사한 후 기존 서버에 전달합니다.
- 앱의 로그인 쿠키만 전달하며 Vercel 인증 쿠키는 전달하지 않습니다.
- 사용자 응답은 공유 캐시에 저장하지 않습니다. 요청 대상은 지정된 기존 앱으로 고정합니다.
- 게이트웨이가 넘기는 경로에 홈 화면 앱 정보와 아이콘 다섯 경로(`/manifest.webmanifest`, `/icons/icon-192.png`, `/icons/icon-512.png`, `/icons/icon-maskable-512.png`, `/icons/apple-touch-icon.png`)가 있습니다. 정확히 같은 경로만 넘기고 `/icons/` 아래 다른 경로는 404입니다. 이 응답도 `private, no-store`이고 분석 태그를 넣지 않습니다.
- 이 다섯 경로는 원본(Sites)을 다시 배포한 뒤에야 Vercel 주소에서 응답합니다. 원본에 파일이 없으면 게이트웨이도 200을 돌려주지 못합니다.
- 게이트웨이가 넘기는 경로에 알림용 service worker `/sw.js`도 있습니다. 정확히 이 경로만 넘기고(`/sw.js.map`, `/sw.js/` 등은 404) GET·HEAD만 원본에 전달하며 POST는 403입니다. 게이트웨이가 `nosniff`를 붙이므로 원본이 JavaScript 형식으로 응답해야 합니다. 응답은 `private, no-store`이고 분석 태그를 넣지 않습니다.
- `/sw.js`도 원본(Sites)을 다시 배포한 뒤에야 Vercel 주소에서 응답합니다. 그 전에는 service worker 등록이 실패해 알림을 받을 수 없습니다.
- 기존 앱의 4자리 PIN 및 패키지 보안 경고를 해결하는 변경은 아닙니다.

Vercel Hobby는 개인·비상업적 용도의 무료 요금제이며 사용량 제한이 있습니다. 이 구성은 기존 Sites/Cloudflare 사용 조건에도 의존합니다.

공식 문서: https://vercel.com/docs/functions/configuring-functions/runtime
https://vercel.com/docs/routing/rewrites
https://vercel.com/pricing
