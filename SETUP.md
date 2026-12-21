# 판(PAN) 파이어베이스 설정

콘솔(https://console.firebase.google.com)에서 아래 8단계를 하고, 설정값을 보내 주면 끝이에요.

1. **프로젝트 만들기**: 이름은 아무거나 (예: `pan-moim`). 애널리틱스는 꺼도 돼요.
2. **웹 앱 추가**: 웹 아이콘 `</>` → 닉네임 `판` → 앱 등록 → `firebaseConfig` 복사해 두기. 비밀값이 아니에요.
3. **로그인 켜기**: Authentication → 로그인 방법 → **익명** 켜기, **Google** 켜기(지원 이메일 선택).
4. **Firestore 만들기**: 위치 `asia-northeast3`(서울), 프로덕션 모드 → 규칙 탭에 `firestore.rules` 붙여 넣고 게시.
5. **운영자 등록**: Firestore 데이터 → 컬렉션 `ops` → 문서 ID = 내 구글 이메일(소문자) → 필드 `at`(number) = `1`.
6. **파일 올리기(선택)**: Storage 시작(Blaze 업그레이드가 필요할 수 있어요, 무료 한도 안은 0원).
   미국 지역(`us-central1` 등)이면 5GB 무료. 규칙 탭에 `storage.rules` 붙여 넣고 게시.
   안 켤 거면 `public/config.js`의 `storage`를 `false`로. 그래도 파일 하나에 10MB까지는 데이터베이스에 잘게 나눠 올라가요.
7. **올릴 곳 정하기**: GitHub Pages(추천, 공개 저장소) 또는 Firebase Hosting.
8. **승인된 도메인**: Authentication → 설정 → 승인된 도메인에 `아이디.github.io` 추가 (Firebase Hosting이면 필요 없음).

설정값은 `public/config.js`에 들어가요.

## 개발용 (에뮬레이터)

```bash
npm install
npm run build
npx firebase emulators:start --project demo-pan
```

테스트: `node tests/rules.test.mjs`, `node tests/storage.test.mjs`, `node tests/e2e.cjs` (에뮬레이터를 켠 상태에서).
