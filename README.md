# 찌유 컴퍼니 · AI 수익 본부 (ai-office-web)

찌유 총괄 실장과 3개 팀(제미나이·그록·오픈라우터)이 1F 오픈 오피스에서 일하고,
2F 대표실의 이민희 대표님(최종 결재·부설연구소)이 결재하는 3열 오피스 웹 인터페이스입니다.
빌드 도구 없이 정적 파일로 동작하며 GitHub Pages 에 그대로 올려 씁니다.

`https://hmmh180909-netizen.github.io/ai-office-web/`

## 화면 구성

| 영역 | 내용 |
| --- | --- |
| 상단 바 | `🏢 찌유 컴퍼니 · AI 수익 본부`, 릴레이 연결 배지(`실시간 연결`/`연결 대기`), KST 시계, `새로고침`, 로그인 계정 + `로그아웃` |
| 왼쪽 열 | `🛗 층 안내 · 엘리베이터`(2F 대표실 ↔ 1F 오픈 오피스 이동), `👥 출근부`(2F 임원 1명 + 1F 오픈 오피스 4명 = 총 5명, 아바타·역할·실시간 상태), `📌 본부 운영 원칙`(6개) |
| 가운데 열 | KPI 5타일(가동 좌석·대기 요청·최근 피드·회의 상태·릴레이 상태), 2F 대표실 집무실 카드(지도와 교대 → `char-minhee.png`, `집무 중`, `대표 · 최종 결재 · 부설연구소`, `대표실 입장 · 프로필`), 인터랙티브 아이소메트릭 1F 오피스 지도(핀 4개 + 회의실), `🧑‍💼 사단원 현황` 카드 4장, `📋 공유 판`(오늘 할 일 / 회의 결론 / 결재함) |
| 오른쪽 열 | `💬 실시간 본부 톡방` — 라이브 피드, 빠른 `@멘션`, 모드 선택(`톡방`/`전원 회의`), 게스트 발언 붙여넣기, 입력창 |
| 캐릭터 모달 | 핀·출근부·카드·`1:1 대화`·`대표실 입장 · 프로필` 버튼에서 열림. 전신 캐릭터 + 말풍선, 상태·맡은 일·한마디·자리·엔진(이민희 대표님은 권한)·마지막 신호, `1:1 대화` 입력 |
| 모바일(≤960px) | 하단 탭바 `🏢 오피스` / `👥 사단원` / `💬 톡방` / `📋 공유판` 으로 전환. `오피스` 첫 화면에는 1F 지도 바로 아래에 실시간 본부 톡방(높이 480px·내부 스크롤)이 함께 노출되고, `톡방` 탭은 전체 화면 톡방으로 열립니다. 375px 가로 오버플로 0 |

## 쓰는 릴레이 API (기존 `ai-office-relay` 그대로)

- `POST /api/auth/google` — Google Identity Services 로그인 → 24시간 세션 토큰(sessionStorage 에만 저장)
- `GET /api/seats` — 좌석 목록(모델·켜짐 여부·모델명). 가운데 열의 엔진 표기와 상태에 사용
- `GET /api/agent-chat/feed?limit=200` — 실시간 본부 톡방 피드
- `GET /api/muse-chat/pending?limit=50` — 대기 요청(오늘 할 일·결재함·KPI)
- `GET /api/muse-chat/signal` — 연결 확인·응답시간
- `POST /api/muse-chat/send-signal` — 톡방/1:1(`meeting_turns: 1`), 전원 회의(`meeting_turns: 5`, `meeting_order: ["gemini","groq","openrouter","pickle"]`)
- `POST /api/muse-chat/reply` — 공유 판에서 대기 요청에 답변
- `POST /api/muse-chat/guest` — 게스트 발언 붙여넣기
- `POST /api/muse-chat/ack` — 대기 요청 확인 처리
- `POST /api/muse-chat/auto-reply` — 실패한 자동 답변 재시도

## 설정 (config.js)

`config.js` 에는 **공개 값만** 넣습니다. 비밀값(공유 키 등)은 절대 넣지 마세요.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "…apps.googleusercontent.com",
  RELAY_URL: "https://<Render 서비스 주소>",
};
```

- `GOOGLE_CLIENT_ID` — Google Cloud Console → OAuth 2.0 클라이언트 ID(웹 애플리케이션).
  승인된 JavaScript 원본에 `https://hmmh180909-netizen.github.io`, `http://localhost:8000` 을 등록합니다.
- `RELAY_URL` — Render 에 올린 `ai-office-relay` 서비스 주소(끝에 `/` 없이).

## 자산

`assets/` 의 6장은 `images` 명령으로 만든 일러스트입니다.

- `office-isometric.png` — 1F 아이소메트릭 오피스 지도(핀 4개가 이 위에 겹쳐 그려집니다)
- `char-zziyu.png` — 찌유(총괄 실장)
- `char-gemini.png` — 제미나이(트래픽·SEO팀)
- `char-groq.png` — 그록(리스크·감사팀)
- `char-openrouter.png` — 오픈라우터(상품·카피팀)
- `char-minhee.png` — 이민희 대표님(2F 대표실 · 최종 결재 · 부설연구소)

## 로컬에서 열기

```bash
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000
```

## 검증 하네스

`../_webtest/office_v2_test.py local|live`
- `local`: 로컬 정적 서버 + 상태 있는 릴레이 목으로 전체 기능(핀·모달·1:1·톡방·전원 회의·공유판·게스트·모바일 4탭) 검증
- `live`: GitHub Pages 실주소를 열고, 로그인 상태만 테스트용으로 주입한 뒤 실제 릴레이 응답(읽기 전용)으로 화면·스크린샷 검증
