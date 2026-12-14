/*
 * AI 비서실 — 프론트엔드 설정
 *
 * 여기에는 공개 값만 둡니다(비밀값 금지). 커밋해도 되는 값만 넣으세요.
 *
 *   GOOGLE_CLIENT_ID : Google Cloud Console → API 및 서비스 → 사용자 인증 정보 →
 *                      OAuth 2.0 클라이언트 ID(웹 애플리케이션)
 *                      승인된 JavaScript 원본에 이 페이지 주소를 등록해야 합니다.
 *   RELAY_URL        : Render 에 올린 릴레이 서버 주소 (끝에 / 없이)
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "748822356673-k6a4fhvo5q6i5sop7vounnh1dguvpqbk.apps.googleusercontent.com",
  RELAY_URL: "https://ai-office-relay-ccsb.onrender.com",

  // 화면 갱신 주기
  DESK_POLL_MS: 25000,   // 비서실 지시 탭: 나에게 온 확인
  ROOM_POLL_MS: 28000,   // 에이전트 채팅방: 피드 동기화
};
