// 파이어베이스 설정값을 여기에 붙여 넣어요.
// 파이어베이스 콘솔 → 톱니바퀴(프로젝트 설정) → 일반 → 내 앱 → 'SDK 설정 및 구성'의 firebaseConfig 값을 그대로 옮기면 돼요.
// 이 값들은 비밀번호가 아니에요. 누가 봐도 괜찮고, 실제 잠금은 잠금 규칙(firestore.rules)이 해요.
window.PAN_CONFIG = {
  firebase: {
    apiKey: 'AIzaSyAlxuf9uCRbGthxDeq7BbgFUz74a62iWTc',
    authDomain: 'pan-moim.firebaseapp.com',
    projectId: 'pan-moim',
    storageBucket: 'pan-moim.firebasestorage.app',
    messagingSenderId: '393660354672',
    appId: '1:393660354672:web:685ca61ef0e2fe8778e4b5'
  },
  // 파일 올리기: Storage를 켰으면 true, 아직 안 켰으면 false (링크로만 나눠요)
  storage: false
};
