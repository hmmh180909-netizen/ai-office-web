# AI 비서실 (ai-office-web)

피클AI · 메타 뮤즈와 한 방에서 지시하고 회의하는 웹 비서실입니다.
빌드 도구 없이 정적 파일 4개(`index.html`, `app.js`, `style.css`, `config.js`)로 동작하며,
GitHub Pages 에 그대로 올려 씁니다.

## 화면

| 탭 | 내용 |
| --- | --- |
| 🗂 비서실 지시 | 대상(피클AI / 메타 뮤즈)을 고르고 **한 번만** 묻습니다. 25초마다 “나에게 온 확인”을 새로 불러오고, 화면에 뜨는 즉시 `ack`로 확인 표시합니다. |
| 💬 에이전트 채팅방 | 28초마다 대화 전체(`/api/agent-chat/feed`)를 동기화합니다. **정리**·**되돌리기**는 화면에서만 동작하고 서버는 건드리지 않습니다. |

말풍선 구분

* 나 — 오른쪽 노랑(`#FEE500`)
* 피클AI — 왼쪽 민트
* 메타 뮤즈 — 왼쪽 연보라

자동 회의는 `💬 1회 질문 / 🤝 자동 회의` 토글로 켜고, `4턴 / 6턴 / 8턴`(기본 4턴)을 고릅니다.
1턴 머리말(`[자동 회의 n/m] 주제:`)은 떼고 주제만 보여 주며, 2턴 이후 중계문은 노란 말풍선
대신 가운데 한 줄 배지(`🤝 회의 2/4 · 피클AI에게 전달 중`)로 접습니다.

## 설정 (config.js)

`config.js` 에는 **공개 값만** 넣습니다. 비밀값(공유 키 등)은 절대 넣지 마세요.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "…apps.googleusercontent.com",
  RELAY_URL: "https://<Render 서비스 주소>",
};
```

1. **RELAY_URL** — Render 에 올린 `ai-office-relay` 서비스 주소(끝에 `/` 없이).
2. **GOOGLE_CLIENT_ID** — Google Cloud Console → API 및 서비스 → 사용자 인증 정보 →
   OAuth 2.0 클라이언트 ID(웹 애플리케이션). **승인된 JavaScript 원본**에 아래 두 주소를 등록합니다.
   * `https://hmmh180909-netizen.github.io`
   * `http://localhost:8000` (로컬 확인용, 선택)

## 동작 방식

* 로그인: Google Identity Services → `POST /api/auth/google` → 24시간 세션 토큰.
  토큰은 **sessionStorage 에만** 저장하고(탭을 닫으면 사라짐), API 가 `401` 을 주면 즉시 로그아웃 화면으로 돌아갑니다.
* 서버가 무료 플랜이라 처음 요청이 30~60초 걸릴 수 있습니다. 그동안 상태줄에
  “릴레이 서버를 깨우는 중이에요” 라고 표시합니다.

## 로컬에서 열기

```bash
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000
```

`GOOGLE_CLIENT_ID` 를 채우기 전에는 로그인 버튼 대신 설정 안내가 뜹니다.
