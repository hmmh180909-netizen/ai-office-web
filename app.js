/*
 * 찌유 컴퍼니 · AI 수익 본부 — 프론트엔드 (프레임워크 없이 동작)
 *
 * · 로그인: Google Identity Services → POST /api/auth/google → 세션 토큰은
 *   sessionStorage 에만 저장합니다(localStorage 사용 안 함). 401 이 오면 즉시 로그아웃.
 * · 기존 릴레이 API 를 그대로 씁니다:
 *     GET  /api/seats · /api/agent-chat/feed · /api/muse-chat/pending · /api/muse-chat/signal
 *     POST /api/muse-chat/send-signal · /api/muse-chat/reply · /api/muse-chat/guest
 *     POST /api/muse-chat/ack · /api/muse-chat/auto-reply
 * · 3열 오피스: 왼쪽(층 안내·출근부·운영 원칙) / 가운데(KPI·오피스 지도·사단원 현황·공유 판)
 *   / 오른쪽(실시간 본부 톡방). 모바일(<=960px)은 하단 탭바로 4개 화면을 전환합니다.
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------ 설정 */
  var cfg = Object.assign(
    { GOOGLE_CLIENT_ID: "", RELAY_URL: "", DESK_POLL_MS: 25000, ROOM_POLL_MS: 28000 },
    window.AI_OFFICE_CONFIG || {}
  );
  var STORE = { session: "ai_office.session", email: "ai_office.email" };
  var POLL_MS = Math.max(8000, Math.min(20000, Number(cfg.ROOM_POLL_MS) || 20000));
  var BURST_MS = 2400;
  var WAKE_HINT_MS = 2500;

  /* ------------------------------------------------------- 사단원 정의 */
  var MEMBERS = [
    {
      id: "pickle", name: "찌유", role: "총괄 실장", accent: "lilac",
      avatar: "assets/char-zziyu.png",
      duty: "지시 종합 · 결재안 정리 · 최종 보고",
      seat: "1F 총괄석 · 2F 대표실 직결",
      greeting: "대표님, 지시만 주세요. 근거로 정리해 바로 보고드릴게요.",
      quote: "근거 없는 숫자는 보고하지 않습니다.",
      pin: { x: 18, y: 58 }
    },
    {
      id: "gemini", name: "제미나이", role: "트래픽·SEO팀", accent: "sky",
      avatar: "assets/char-gemini.png",
      duty: "검색 유입 분석 · 키워드 조사 · 시장 후보 발굴",
      seat: "1F 오픈 오피스 · 창가 A석",
      greeting: "숫자로 확인한 것만 말씀드릴게요. 조사부터 시작할게요.",
      quote: "확인한 사실과 추정을 나눠서 보고합니다.",
      pin: { x: 24, y: 33 }
    },
    {
      id: "groq", name: "그록", role: "리스크·감사팀", accent: "emerald",
      avatar: "assets/char-groq.png",
      duty: "반박 검증 · 세금·정책 리스크 · 계정 정지 감사",
      seat: "1F 오픈 오피스 · 감사 데스크",
      greeting: "좋은 말은 됐고요, 안 되는 이유부터 짚어드리겠습니다.",
      quote: "괜찮다는 말 다음에 '무엇이 망가질 수 있나'를 봅니다.",
      pin: { x: 43, y: 60 }
    },
    {
      id: "openrouter", name: "오픈라우터", role: "상품·카피팀", accent: "amber",
      avatar: "assets/char-openrouter.png",
      duty: "상품 기획 · 카피라이팅 · 실행안 설계",
      seat: "1F 오픈 오피스 · 크리에이티브 데스크",
      greeting: "바로 쓸 수 있는 상품과 첫 문장, 제가 뽑아드릴게요.",
      quote: "첫 72시간에 뭘 할지만 남깁니다.",
      pin: { x: 30, y: 82 }
    }
  ];
  var MEMBER_MAP = {};
  MEMBERS.forEach(function (m) { MEMBER_MAP[m.id] = m; });

  /* 2F 대표실 — 최종 결재권자 (1F 좌석·핀·회의 순환과 분리) */
  var EXEC = {
    id: "minhee", name: "이민희", role: "대표 · 최종 결재 · 부설연구소", accent: "gold",
    avatar: "assets/char-minhee.png",
    duty: "최종 결재 · 방향 결정 · 부설연구소 총괄",
    seat: "2F 대표실",
    greeting: "오늘 안건과 실측 결과 올라왔나요? 결재할 것부터 볼게요.",
    quote: "오늘 안건과 실측 결과 올라왔나요? 결재할 것부터 볼게요.",
    perm: "최종 결재 · 방향 결정",
    statusLabel: "집무 중",
    exec: true
  };
  MEMBER_MAP[EXEC.id] = EXEC;
  var MEETING_ORDER = ["gemini", "groq", "openrouter", "pickle"];
  var MENTION_MAP = { "제미나이": "gemini", "그록": "groq", "오픈라우터": "openrouter", "찌유": "pickle" };
  var PROVIDER_BRAND = { gemini: "Google Gemini", groq: "Groq", openrouter: "OpenRouter" };
  var RULES = [
    "모든 보고는 근거와 실측 숫자로 한다. 확인한 사실과 추정을 나눠 적는다.",
    "수치·수수료·정책은 지어내지 않고, 확인이 안 되면 [미검증]으로 표시한다.",
    "개인정보·비밀번호·API 키는 채팅에 절대 입력하지 않는다.",
    "결재는 대표가 내린다. AI는 제안과 초안까지 맡는다.",
    "새 작업은 첫 행동을 정하고, 2주 뒤 실적으로 계속할지 판정한다.",
    "0원 결과도 숨기지 않고 다음 보완안과 함께 보고한다."
  ];

  /* ------------------------------------------------------------ 상태 */
  var state = {
    conn: "waiting",
    latency: null,
    lastSyncAt: null,
    seats: [],
    seatById: {},
    feed: [],
    pending: [],
    optimistic: [],
    modalMember: null,
    boardTab: "todo",
    floor: "1f",
    mview: "office",
    chatMode: "chat",
    chatTarget: "pickle",
    turnCount: 5,
    guestOpen: false,
    sending: false,
    drafts: {},
    sig: { chat: null, board: null },
    timers: { poll: null, burst: null, burstUntil: 0, clock: null, toast: null },
    booted: false,
    refreshing: false
  };

  /* ------------------------------------------------------------ 도우미 */
  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function isMobile() {
    try { return window.matchMedia("(max-width: 960px)").matches; } catch (e) { return window.innerWidth <= 960; }
  }

  function sessionGet(key) { try { return sessionStorage.getItem(key); } catch (e) { return null; } }
  function sessionSet(key, value) { try { sessionStorage.setItem(key, value); } catch (e) { /* 무시 */ } }
  function sessionRemove(key) { try { sessionStorage.removeItem(key); } catch (e) { /* 무시 */ } }

  var kstFmt = null;
  try {
    kstFmt = new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    });
  } catch (e) { kstFmt = null; }

  function kstParts(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) d = new Date();
    if (kstFmt) {
      var out = {};
      kstFmt.formatToParts(d).forEach(function (p) { if (p.type !== "literal") out[p.type] = p.value; });
      return out;
    }
    var k = new Date(d.getTime() + 9 * 3600 * 1000);
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    return { month: pad(k.getUTCMonth() + 1), day: pad(k.getUTCDate()), hour: pad(k.getUTCHours()), minute: pad(k.getUTCMinutes()), second: pad(k.getUTCSeconds()) };
  }

  function fmtTime(value) {
    if (!value) return "";
    var d = typeof value === "number" ? new Date(value * 1000) : new Date(value);
    if (isNaN(d.getTime())) return "";
    var p = kstParts(d);
    return p.hour + ":" + p.minute;
  }

  function fmtDate(value) {
    if (!value) return "";
    var d = typeof value === "number" ? new Date(value * 1000) : new Date(value);
    if (isNaN(d.getTime())) return "";
    var p = kstParts(d);
    return p.month + "-" + p.day;
  }

  function fmtDateTime(value) {
    var t = fmtTime(value);
    return t ? fmtDate(value) + " " + t : "";
  }

  function relative(value) {
    if (!value) return "";
    var d = value instanceof Date ? value : (typeof value === "number" ? new Date(value * 1000) : new Date(value));
    if (isNaN(d.getTime())) return "";
    var diff = Math.max(0, Date.now() - d.getTime()) / 1000;
    if (diff < 60) return "방금";
    if (diff < 3600) return Math.floor(diff / 60) + "분 전";
    if (diff < 86400) return Math.floor(diff / 3600) + "시간 전";
    return Math.floor(diff / 86400) + "일 전";
  }

  function snippet(text, limit) {
    var s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    if (!s) return "";
    if (s.length <= limit) return s;
    return s.slice(0, Math.max(1, limit - 1)).trimEnd() + "…";
  }

  function clockText(date) {
    var p = kstParts(date);
    return p.month + "-" + p.day + " " + p.hour + ":" + p.minute + ":" + p.second + " KST";
  }

  function toast(message, kind) {
    var node = $("toast");
    if (!node) return;
    node.textContent = message;
    node.className = "toast" + (kind ? " is-" + kind : "");
    node.hidden = false;
    if (state.timers.toast) clearTimeout(state.timers.toast);
    state.timers.toast = setTimeout(function () { node.hidden = true; }, kind === "err" ? 5200 : 3200);
  }

  /* -------------------------------------------------------------- API */
  function AuthError(message) {
    this.name = "AuthError";
    this.message = message || "세션이 만료되었습니다. 다시 로그인해 주세요.";
  }
  AuthError.prototype = Object.create(Error.prototype);

  function relayBase() {
    return String(cfg.RELAY_URL || "").replace(/\/+$/, "");
  }

  function api(path, options) {
    options = options || {};
    var token = sessionGet(STORE.session);
    var url = relayBase() + path;
    var headers = {};
    if (options.body) headers["Content-Type"] = "application/json";
    if (token) headers["Authorization"] = "Bearer " + token;
    var init = { method: options.method || "GET", headers: headers, mode: "cors" };
    if (options.body) init.body = JSON.stringify(options.body);
    return fetch(url, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
        if (res.status === 401) throw new AuthError((data && data.detail) || undefined);
        if (!res.ok) {
          var detail = (data && (data.detail || data.message)) || text || ("HTTP " + res.status);
          if (typeof detail !== "string") detail = JSON.stringify(detail);
          var error = new Error(detail);
          error.status = res.status;
          throw error;
        }
        return data;
      });
    }, function (err) {
      var error = new Error("릴레이 서버에 연결하지 못했어요. (" + (err && err.message ? err.message : "네트워크") + ")");
      error.offline = true;
      throw error;
    });
  }

  /* --------------------------------------------------------- 좌석 도우미 */
  function memberStatus(id) {
    var known = MEMBER_MAP[id];
    if (known && known.exec) return { key: "online", label: known.statusLabel || "집무 중", short: known.statusLabel || "집무 중", cls: "is-online" };
    var seat = state.seatById[id];
    var enabled = seat ? seat.enabled !== false : true;
    var waiting = null;
    for (var i = 0; i < state.pending.length; i += 1) {
      if (state.pending[i].source === id) { waiting = state.pending[i]; break; }
    }
    if (!enabled) return { key: "offline", label: "오프라인", short: "오프라인", cls: "is-offline" };
    if (waiting) {
      if (id === "pickle") return { key: "busy", label: "결재 대기", short: "결재 대기", cls: "is-busy" };
      return { key: "busy", label: "답변 작성 중", short: "작성 중", cls: "is-busy" };
    }
    return { key: "online", label: "가동 중", short: "가동 중", cls: "is-online" };
  }

  function seatLabelFor(source) {
    if (MEMBER_MAP[source]) return MEMBER_MAP[source].name;
    if (source === "web") return "나";
    if (source === "agent-room") return "메타 뮤즈";
    if (source === "guest" || String(source).indexOf("guest:") === 0) return "게스트";
    var seat = state.seatById[source];
    return seat && seat.label ? seat.label : String(source || "AI");
  }

  function accentFor(source) {
    return MEMBER_MAP[source] ? MEMBER_MAP[source].accent : "misc";
  }

  function isHumanSeat(source) {
    var seat = state.seatById[source];
    if (seat) return seat.kind === "human";
    return source === "pickle" || source === "web" || source === "agent-room";
  }

  function isMeetingItem(item) {
    return item.is_meeting === true || Number(item.max_turns || 1) > 1;
  }

  function engineLabel(id) {
    var seat = state.seatById[id];
    var m = MEMBER_MAP[id];
    if (!seat) return "확인 중…";
    if (seat.kind === "model") {
      var brand = PROVIDER_BRAND[id] || seat.provider || "모델";
      if (seat.enabled === false) return brand + " · 키 없음 (" + (seat.missing_env || "환경변수") + ")";
      return brand + " · " + (seat.model || seat.provider || "");
    }
    if (id === "pickle") return "릴레이 직접 응답 · 총괄 좌석";
    return seat.label || (m ? m.name : "휴먼 좌석");
  }

  function lastActivityFor(id) {
    for (var i = state.feed.length - 1; i >= 0; i -= 1) {
      var it = state.feed[i];
      if (it.source === id && !it.is_guest && it.reply) {
        return { text: it.reply, time: it.replied_at || it.created_at, ts: it.replied_ts || it.created_ts || 0, pending: false };
      }
      if (it.source === id && !it.is_guest && it.status === "pending") {
        return { text: itemPromptText(it), time: it.created_at, ts: it.created_ts || 0, pending: true };
      }
    }
    return null;
  }

  function itemPromptText(item) {
    if (item.is_meeting && item.topic) return item.topic;
    return String(item.root_message || item.message || "").trim();
  }

  function latestReply() {
    for (var i = state.feed.length - 1; i >= 0; i -= 1) {
      var it = state.feed[i];
      if (it.reply && !it.is_guest && MEMBER_MAP[it.source]) {
        return { source: it.source, text: it.reply, time: it.replied_at || it.created_at };
      }
    }
    return null;
  }

  function latestMeetings() {
    var map = {}, list = [];
    state.feed.forEach(function (item) {
      if (!isMeetingItem(item) || item.is_guest) return;
      var id = item.meeting_id || item.id;
      if (!map[id]) {
        map[id] = { id: id, topic: item.topic || snippet(item.root_message || item.message, 70), max_turns: Number(item.max_turns || 1), items: [], ts: 0 };
        list.push(map[id]);
      }
      map[id].items.push(item);
      if ((item.created_ts || 0) > map[id].ts) map[id].ts = item.created_ts || 0;
      if (Number(item.max_turns || 1) > map[id].max_turns) map[id].max_turns = Number(item.max_turns);
    });
    list.forEach(function (mt) {
      mt.items.sort(function (a, b) { return (a.created_ts || 0) - (b.created_ts || 0); });
      mt.done = mt.items.filter(function (it) { return !!it.reply; }).length;
      var last = mt.items[mt.items.length - 1];
      mt.pending = !!(last && last.status === "pending");
    });
    list.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    return list;
  }

  function approvalsList() {
    return state.pending.filter(function (p) { return isHumanSeat(p.source) || !!p.auto_error; });
  }

  /* ---------------------------------------------------------- 아바타·요소 */
  function avatarNode(source, sizeCls) {
    var m = MEMBER_MAP[source];
    var node = el("span", "av" + (sizeCls ? " " + sizeCls : ""));
    if (source === "web") {
      node.className += " av-me";
      node.textContent = "나";
      return node;
    }
    if (m) {
      node.className += " av-" + m.accent;
      var img = document.createElement("img");
      img.src = m.avatar;
      img.alt = "";
      img.loading = "lazy";
      img.draggable = false;
      node.appendChild(img);
      return node;
    }
    node.className += " av-misc";
    if (source === "agent-room") node.textContent = "🎼";
    else if (source === "guest" || String(source).indexOf("guest:") === 0) node.textContent = "📋";
    else node.textContent = "🤖";
    return node;
  }

  function typingDots() {
    var wrap = el("span", "typing");
    wrap.appendChild(el("i"));
    wrap.appendChild(el("i"));
    wrap.appendChild(el("i"));
    return wrap;
  }

  function statusPill(st) {
    var pill = el("span", "status-pill " + st.cls);
    pill.appendChild(el("i", "dot"));
    pill.appendChild(document.createTextNode(st.label));
    return pill;
  }

  function clampBlock(text, limit) {
    var wrap = el("div", "clamp-wrap");
    var value = String(text == null ? "" : text);
    var p = el("div", "bubble-text" + (value.length > limit ? " is-clamped" : ""), value);
    wrap.appendChild(p);
    if (value.length > limit) {
      var btn = el("button", "more-btn", "더 보기");
      btn.type = "button";
      btn.addEventListener("click", function () {
        var open = p.classList.toggle("is-open");
        btn.textContent = open ? "접기" : "더 보기";
      });
      wrap.appendChild(btn);
    }
    return wrap;
  }

  function emptyState(title, sub, btnLabel, action) {
    var box = el("div", "empty-state");
    box.appendChild(el("strong", "", title));
    if (sub) box.appendChild(el("span", "", sub));
    if (btnLabel && action) {
      var b = el("button", "mini-btn", btnLabel);
      b.type = "button";
      b.setAttribute("data-action", action);
      box.appendChild(b);
    }
    return box;
  }

  /* ------------------------------------------------------------- 로그인 */
  function configIssues() {
    var issues = [];
    if (!relayBase() || /YOUR-RELAY/i.test(relayBase())) issues.push("config.js 의 RELAY_URL 을 릴레이 주소로 채워 주세요.");
    if (!cfg.GOOGLE_CLIENT_ID || /YOUR_GOOGLE_CLIENT_ID/i.test(cfg.GOOGLE_CLIENT_ID)) issues.push("config.js 의 GOOGLE_CLIENT_ID 를 채워 주세요.");
    return issues;
  }

  function setLoginNote(text, isError) {
    var note = $("login-note");
    if (!note) return;
    note.textContent = text || "";
    note.classList.toggle("warn", !!isError);
  }

  function showLogin(message) {
    stopPolling();
    var app = $("app-view"); if (app) app.hidden = true;
    var login = $("login-view"); if (login) login.hidden = false;
    document.body.classList.remove("modal-open");
    var modal = $("modal"); if (modal) modal.hidden = true;
    state.modalMember = null;
    var issues = configIssues();
    if (issues.length) { setLoginNote(issues.join(" "), true); return; }
    setLoginNote(message || "등록된 Google 계정만 들어올 수 있어요.", !!message);
    setupGoogleButton();
  }

  function showApp() {
    var login = $("login-view"); if (login) login.hidden = true;
    var app = $("app-view"); if (app) app.hidden = false;
    var email = sessionGet(STORE.email);
    if (email) $("who-email").textContent = email;
    if (!state.booted) {
      state.booted = true;
      refreshAll({ quiet: true });
      startPolling();
    }
  }

  function logout(message) {
    stopPolling();
    sessionRemove(STORE.session);
    sessionRemove(STORE.email);
    state.feed = []; state.pending = []; state.optimistic = []; state.seats = []; state.seatById = {};
    state.booted = false; state.conn = "waiting"; state.sig = { chat: null, board: null };
    state.drafts = {};
    showLogin(message || "");
    try { if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect(); } catch (e) { /* 무시 */ }
  }

  function loadGoogleScript() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector("script[data-gsi]");
      if (existing) {
        existing.addEventListener("load", function () { resolve(); });
        existing.addEventListener("error", function () { reject(new Error("Google 스크립트 로드 실패")); });
        return;
      }
      var script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.setAttribute("data-gsi", "1");
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error("Google 로그인 스크립트를 불러오지 못했어요.")); };
      document.head.appendChild(script);
    });
  }

  function setupGoogleButton() {
    var slot = $("gsi-button");
    if (!slot || slot.getAttribute("data-ready") === "1") return;
    slot.classList.add("is-loading");
    loadGoogleScript().then(function () {
      if (!window.google || !google.accounts || !google.accounts.id) throw new Error("Google 로그인을 사용할 수 없어요.");
      google.accounts.id.initialize({
        client_id: cfg.GOOGLE_CLIENT_ID,
        callback: handleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: "popup"
      });
      slot.innerHTML = "";
      google.accounts.id.renderButton(slot, { type: "standard", theme: "outline", size: "large", text: "signin_with", shape: "pill", locale: "ko" });
      slot.setAttribute("data-ready", "1");
      slot.classList.remove("is-loading");
    }).catch(function (error) {
      slot.classList.remove("is-loading");
      setLoginNote(error.message + " 네트워크를 확인하고 새로고침해 주세요.", true);
    });
  }

  function handleCredential(response) {
    if (!response || !response.credential) return;
    setLoginNote("로그인 확인 중…");
    api("/api/auth/google", { method: "POST", body: { id_token: response.credential } })
      .then(function (data) {
        sessionSet(STORE.session, data.session_token);
        sessionSet(STORE.email, data.email || "");
        setLoginNote("");
        showApp();
      })
      .catch(function (error) { setLoginNote("로그인하지 못했어요: " + error.message, true); });
  }

  /* ----------------------------------------------------------- 데이터 반영 */
  function applySeats(rows) {
    if (!Array.isArray(rows)) return;
    state.seats = rows;
    state.seatById = {};
    rows.forEach(function (row) { if (row && row.id) state.seatById[row.id] = row; });
  }

  function onApiError(error, opts) {
    if (error instanceof AuthError) { logout("세션이 만료됐어요. 다시 로그인해 주세요."); return; }
    if (error && error.offline) state.conn = "offline";
    else if (state.conn === "waiting") state.conn = "offline";
    if (opts && opts.manual) toast(error && error.message ? error.message : "동기화하지 못했어요", "err");
  }

  function refreshAll(opts) {
    opts = opts || {};
    if (!sessionGet(STORE.session)) return Promise.resolve();
    if (opts.manual) setRefreshing(true);
    var started = (window.performance && performance.now) ? performance.now() : Date.now();
    var tasks = [
      api("/api/muse-chat/signal").then(function (data) {
        state.conn = "live";
        state.latency = Math.round(((window.performance && performance.now) ? performance.now() : Date.now()) - started);
        state.signal = data || null;
      }, function (err) { onApiError(err, opts); }),
      api("/api/seats").then(function (rows) { applySeats(rows); }, function (err) { onApiError(err, opts); }),
      api("/api/muse-chat/pending?limit=50").then(function (items) { state.pending = Array.isArray(items) ? items : []; }, function (err) { onApiError(err, opts); }),
      api("/api/agent-chat/feed?limit=200").then(function (items) { state.feed = Array.isArray(items) ? items : []; }, function (err) { onApiError(err, opts); })
    ];
    return Promise.all(tasks).then(function () {
      if (el("app-view").hidden) return;
      state.lastSyncAt = new Date();
      var focus = captureFocus();
      renderTopbarConn();
      renderFloor();
      renderAttendance();
      renderKpis();
      renderPins();
      renderMapSide();
      renderMembers();
      renderChat(!!opts.forceChat);
      renderBoard();
      renderModalLive();
      restoreFocus(focus);
      updateMobileBadges();
      if (opts.manual) {
        setRefreshing(false);
        if (state.conn === "live") toast("최신 상태로 동기화했어요", "ok");
      }
    });
  }

  function setRefreshing(on) {
    state.refreshing = !!on;
    var btn = $("refresh-btn");
    if (!btn) return;
    btn.disabled = !!on;
    btn.classList.toggle("is-busy", !!on);
    btn.textContent = on ? "⏳ 동기화 중…" : "🔄 새로고침";
  }

  /* ------------------------------------------------------ 포커스 보존 */
  function captureFocus() {
    var a = document.activeElement;
    if (!a || !a.getAttribute) return null;
    var key = a.getAttribute("data-draft") || a.id;
    if (!key) return null;
    if (a.tagName !== "TEXTAREA" && a.tagName !== "INPUT") return null;
    return { key: key, start: typeof a.selectionStart === "number" ? a.selectionStart : null, end: typeof a.selectionEnd === "number" ? a.selectionEnd : null };
  }

  function restoreFocus(f) {
    if (!f) return;
    var node = document.querySelector('[data-draft="' + f.key + '"]') || document.getElementById(f.key);
    if (!node) return;
    try {
      node.focus({ preventScroll: true });
      if (f.start !== null && typeof node.setSelectionRange === "function") node.setSelectionRange(f.start, f.end);
    } catch (e) { /* 무시 */ }
  }

  /* ------------------------------------------------------------ 상단 바 */
  function renderTopbarConn() {
    var pill = $("conn-pill"), text = $("conn-text");
    if (pill) {
      pill.classList.remove("is-live", "is-waiting", "is-offline");
      if (state.conn === "live") { pill.classList.add("is-live"); text.textContent = "실시간 연결"; }
      else if (state.conn === "offline") { pill.classList.add("is-offline"); text.textContent = "연결 대기"; }
      else { pill.classList.add("is-waiting"); text.textContent = "연결 대기"; }
      pill.title = state.conn === "live" ? ("릴레이 연결됨 · 응답 " + (state.latency != null ? state.latency + "ms" : "—")) : "릴레이에 다시 연결하는 중";
    }
    var live = $("office-live");
    if (live) {
      live.classList.toggle("is-wait", state.conn !== "live");
      var label = live.querySelector("span");
      if (label) label.textContent = state.conn === "live" ? "실시간" : "연결 대기";
    }
  }

  function startClock() {
    function tick() { var c = $("clock"); if (c) c.textContent = clockText(new Date()); }
    tick();
    if (state.timers.clock) clearInterval(state.timers.clock);
    state.timers.clock = setInterval(tick, 1000);
  }

  /* ------------------------------------------------------------- 왼쪽 열 */
  function renderFloor() {
    Array.prototype.forEach.call(document.querySelectorAll(".floor-card"), function (btn) {
      var on = btn.getAttribute("data-floor") === state.floor;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var is2f = state.floor === "2f";
    document.body.setAttribute("data-floor-view", is2f ? "2f" : "1f");
    var exec = $("exec-room"), mapCard = $("map-card");
    if (exec) exec.hidden = !is2f;
    if (mapCard) mapCard.hidden = is2f;
    var chip = $("center-floor-chip"), title = $("center-title-text"), sub = $("center-sub");
    if (chip) chip.textContent = is2f ? "2F" : "1F";
    if (title) title.textContent = is2f ? "2F 대표실 · 이민희 대표님 집무실" : "AI 수익 오픈 오피스";
    if (sub) sub.textContent = is2f
      ? "대표 · 최종 결재 · 부설연구소 · 집무 중"
      : "찌유 총괄석 · 4명 출근 · 회의실 · 라운지";
  }

  function attendRow(m, opts) {
    opts = opts || {};
    var st = opts.status || memberStatus(m.id);
    var act = opts.exec ? null : lastActivityFor(m.id);
    var row = el("button", "attend-row" + (opts.exec ? " is-exec" : ""));
    row.type = "button";
    row.setAttribute("data-member", m.id);
    row.setAttribute("aria-label", m.name + " " + m.role + " · " + st.label + (opts.exec ? " · 프로필 열기" : " · 1:1 대화 열기"));
    row.appendChild(avatarNode(m.id, "av-44"));
    var body = el("span", "attend-body");
    var top = el("span", "attend-top");
    top.appendChild(el("strong", "attend-name", (opts.exec ? "👑 " : "") + m.name));
    top.appendChild(statusPill(st));
    body.appendChild(top);
    body.appendChild(el("span", "attend-role", opts.roleText || m.role));
    body.appendChild(el("span", "attend-msg", opts.msgText || (act ? snippet(act.text, 36) : m.quote)));
    row.appendChild(body);
    return row;
  }

  function renderAttendance() {
    var list = $("attendance-list");
    if (!list) return;
    list.innerHTML = "";
    var enabled = MEMBERS.filter(function (m) { var s = state.seatById[m.id]; return s ? s.enabled !== false : true; }).length;
    list.appendChild(el("div", "attend-group", "👑 2F 임원 · 1명"));
    list.appendChild(attendRow(EXEC, {
      exec: true,
      status: { key: "online", label: "집무 중", short: "집무 중", cls: "is-online" },
      roleText: "2F 대표실 · 최종 결재",
      msgText: "대표 · 최종 결재 · 부설연구소"
    }));
    list.appendChild(el("div", "attend-group", "🏢 1F 오픈 오피스 · " + enabled + "명"));
    MEMBERS.forEach(function (m) { list.appendChild(attendRow(m)); });
    var cnt = $("attend-count");
    if (cnt) cnt.textContent = "총 5명";
    var hint = $("attend-hint");
    if (hint) hint.textContent = state.lastSyncAt ? relative(state.lastSyncAt) + " 갱신" : "오늘";
  }

  function renderRules() {
    var list = $("rules-list");
    if (!list) return;
    list.innerHTML = "";
    RULES.forEach(function (rule, i) {
      var li = document.createElement("li");
      li.appendChild(el("span", "rule-num", (i + 1 < 10 ? "0" : "") + (i + 1)));
      li.appendChild(el("span", "", rule));
      list.appendChild(li);
    });
  }

  /* ------------------------------------------------------------ KPI 타일 */
  function renderKpis() {
    var host = $("kpis");
    if (!host) return;
    host.innerHTML = "";
    var enabled = MEMBERS.filter(function (m) { var s = state.seatById[m.id]; return s ? s.enabled !== false : true; });
    var modelsOn = MEMBERS.filter(function (m) { var s = state.seatById[m.id]; return s && s.kind === "model" && s.enabled !== false; }).length;
    var pending = state.pending;
    var pendingCount = pending.length;
    var sourceCounts = {};
    pending.forEach(function (p) { var k = seatLabelFor(p.source); sourceCounts[k] = (sourceCounts[k] || 0) + 1; });
    var pendingSub = pendingCount
      ? Object.keys(sourceCounts).map(function (k) { return k + " " + sourceCounts[k]; }).join(" · ")
      : "대기 요청 없음";
    var meetingPending = null;
    for (var i = 0; i < pending.length; i += 1) { if (isMeetingItem(pending[i])) { meetingPending = pending[i]; break; } }
    var meetings = latestMeetings();
    var latest = meetings[0] || null;
    var meetingValue = meetingPending ? ((meetingPending.turn_index || 1) + "/" + (meetingPending.max_turns || 5)) : (latest ? "완료" : "대기");
    var meetingSub = meetingPending ? "자동 회의 진행 중"
      : (latest ? ("최근 " + latest.max_turns + "턴 · " + snippet(latest.topic, 14)) : "예정된 회의 없음");
    var relayValue = state.conn === "live" ? "정상" : (state.conn === "offline" ? "지연" : "확인 중");
    var relaySub = state.conn === "live" && state.latency != null ? ("응답 " + state.latency + "ms")
      : (state.conn === "offline" ? "연결 재시도 중" : "릴레이 깨우는 중…");

    var tiles = [
      { icon: "🪑", label: "가동 좌석", value: enabled.length + " / 4", sub: "모델 " + modelsOn + "석 · 총괄 1석", tone: "sky" },
      { icon: "📥", label: "대기 요청", value: String(pendingCount), sub: pendingSub, tone: pendingCount ? "amber" : "emerald" },
      { icon: "📰", label: "최근 피드", value: String(state.feed.length), sub: state.lastSyncAt ? relative(state.lastSyncAt) + " 동기화" : "동기화 중…", tone: "lilac" },
      { icon: "🤝", label: "회의 상태", value: meetingValue, sub: meetingSub, tone: "emerald" },
      { icon: "📡", label: "릴레이 상태", value: relayValue, sub: relaySub, tone: state.conn === "live" ? "sky" : "amber" }
    ];
    tiles.forEach(function (t) {
      var tile = el("div", "kpi kpi-" + t.tone);
      tile.appendChild(el("div", "kpi-label", t.icon + " " + t.label));
      tile.appendChild(el("div", "kpi-value", t.value));
      tile.appendChild(el("div", "kpi-sub", t.sub));
      host.appendChild(tile);
    });
  }

  /* ------------------------------------------------------ 오피스 지도 핀 */
  function renderPins() {
    var frame = $("office-frame");
    if (!frame) return;
    Array.prototype.forEach.call(frame.querySelectorAll(".pin"), function (p) { p.remove(); });
    MEMBERS.forEach(function (m) {
      var st = memberStatus(m.id);
      var act = lastActivityFor(m.id);
      var btn = el("button", "pin pin-" + m.accent);
      btn.type = "button";
      btn.setAttribute("data-member", m.id);
      btn.setAttribute("aria-label", m.name + " " + m.role + " · " + st.label + " · 1:1 대화 열기");
      btn.style.left = m.pin.x + "%";
      btn.style.top = m.pin.y + "%";
      btn.appendChild(avatarNode(m.id, "av-24"));
      var main = el("span", "pin-main");
      var line1 = el("span", "pin-line1");
      line1.appendChild(el("strong", "pin-name", m.name));
      var stEl = el("span", "pin-status " + st.cls);
      stEl.appendChild(el("i", "dot"));
      stEl.appendChild(document.createTextNode(st.short));
      line1.appendChild(stEl);
      main.appendChild(line1);
      main.appendChild(el("span", "pin-snip", act ? snippet(act.text, 24) : snippet(m.quote, 24)));
      btn.appendChild(main);
      frame.appendChild(btn);
    });
    var spot = $("meeting-spot"), spotSub = $("meeting-spot-sub");
    if (spot && spotSub) {
      var meetingPending = null;
      for (var i = 0; i < state.pending.length; i += 1) {
        if (isMeetingItem(state.pending[i])) { meetingPending = state.pending[i]; break; }
      }
      spot.classList.toggle("is-live", !!meetingPending);
      spotSub.textContent = meetingPending
        ? ("진행 중 " + (meetingPending.turn_index || 1) + "/" + (meetingPending.max_turns || 5))
        : "전원 회의 소집";
    }
  }

  function renderMapSide() {
    var side = $("map-side");
    if (!side) return;
    side.innerHTML = "";
    side.appendChild(el("h3", "side-title", "🏢 1F 현황"));
    var enabled = MEMBERS.filter(function (m) { var s = state.seatById[m.id]; return s ? s.enabled !== false : true; }).length;
    var meetingPending = null;
    for (var i = 0; i < state.pending.length; i += 1) {
      if (isMeetingItem(state.pending[i])) { meetingPending = state.pending[i]; break; }
    }
    var rows = [
      ["출근", enabled + " / 4명"],
      ["대기 요청", String(state.pending.length)],
      ["자동 회의", meetingPending ? ("진행 중 " + (meetingPending.turn_index || 1) + "/" + (meetingPending.max_turns || 5)) : "대기"],
      ["최근 동기화", state.lastSyncAt ? relative(state.lastSyncAt) : "—"]
    ];
    var dl = el("dl", "side-rows");
    rows.forEach(function (r) {
      var row = el("div", "side-row");
      row.appendChild(el("dt", "", r[0]));
      row.appendChild(el("dd", "", r[1]));
      dl.appendChild(row);
    });
    side.appendChild(dl);
    var latest = latestReply();
    if (latest) {
      var q = el("button", "side-quote");
      q.type = "button";
      q.setAttribute("data-member", latest.source);
      q.appendChild(el("b", "", "🎙 최근 한마디 · " + seatLabelFor(latest.source) + " · " + relative(latest.time)));
      q.appendChild(el("span", "", snippet(latest.text, 90)));
      side.appendChild(q);
    }
    var jump = el("button", "side-floor", "🛗 2F 대표실 · 이민희 대표님 집무실");
    jump.type = "button";
    jump.setAttribute("data-action", "side-floor");
    side.appendChild(jump);
  }

  /* ------------------------------------------------------ 사단원 현황 카드 */
  function renderMembers() {
    var grid = $("member-grid");
    if (!grid) return;
    grid.innerHTML = "";
    MEMBERS.forEach(function (m) {
      var st = memberStatus(m.id);
      var act = lastActivityFor(m.id);
      var card = el("article", "member-card member-" + m.accent);
      card.setAttribute("data-member", m.id);
      var top = el("div", "member-top");
      top.appendChild(avatarNode(m.id, "av-52"));
      var info = el("div", "member-info");
      var nameRow = el("div", "member-name-row");
      nameRow.appendChild(el("strong", "member-name", m.name));
      nameRow.appendChild(statusPill(st));
      info.appendChild(nameRow);
      info.appendChild(el("span", "member-role", m.role));
      info.appendChild(el("span", "member-engine", engineLabel(m.id)));
      top.appendChild(info);
      card.appendChild(top);
      card.appendChild(el("p", "member-msg", act ? snippet(act.text, 90) : m.quote));
      var foot = el("div", "member-foot");
      foot.appendChild(el("span", "member-meta", act ? ("마지막 신호 " + relative(act.time)) : "최근 기록 없음"));
      var dm = el("button", "dm-btn", "1:1 대화");
      dm.type = "button";
      dm.setAttribute("data-action", "dm");
      dm.setAttribute("data-member", m.id);
      foot.appendChild(dm);
      card.appendChild(foot);
      grid.appendChild(card);
    });
  }

  /* ------------------------------------------------------------- 공유 판 */
  function boardTabDefs() {
    return [
      { id: "todo", label: "오늘 할 일", icon: "📝", count: state.pending.length },
      { id: "conclusions", label: "회의 결론", icon: "🤝", count: latestMeetings().length },
      { id: "approvals", label: "결재함", icon: "✍️", count: approvalsList().length }
    ];
  }

  function renderBoard(force) {
    var tabsEl = $("board-tabs"), bodyEl = $("board-body");
    if (!tabsEl || !bodyEl) return;
    var meetings = latestMeetings();
    var approvals = approvalsList();
    var sig = JSON.stringify([
      state.boardTab,
      state.pending.map(function (p) { return [p.id, p.status, p.source, p.auto_error || 0, p.turn_index || 0, p.max_turns || 0, p.acked ? 1 : 0, p.reply ? 1 : 0, p.topic || "", (p.root_message || p.message || "").length]; }),
      state.feed.filter(isMeetingItem).map(function (f) { return [f.id, f.status, f.reply ? f.reply.length : 0, f.source]; })
    ]);
    if (!force && sig === state.sig.board) return;
    state.sig.board = sig;

    tabsEl.innerHTML = "";
    boardTabDefs().forEach(function (t) {
      var b = el("button", "board-tab" + (state.boardTab === t.id ? " is-active" : ""));
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", state.boardTab === t.id ? "true" : "false");
      b.setAttribute("data-board-tab", t.id);
      b.appendChild(el("span", "", t.icon + " " + t.label));
      b.appendChild(el("span", "tab-count", String(t.count)));
      tabsEl.appendChild(b);
    });

    bodyEl.innerHTML = "";
    if (state.boardTab === "conclusions") { renderConclusions(bodyEl, meetings); return; }
    if (state.boardTab === "approvals") { renderApprovals(bodyEl, approvals); return; }
    renderTodo(bodyEl);
  }

  function renderTodo(host) {
    var items = state.pending.slice().sort(function (a, b) { return (b.created_ts || 0) - (a.created_ts || 0); });
    if (!items.length) {
      host.appendChild(emptyState("☕ 지금 대기 중인 요청이 없어요.", "전원 회의를 소집하거나 톡방에서 지시해 보세요.", "🤝 전원 회의 소집", "board-meeting"));
      return;
    }
    items.forEach(function (item) { host.appendChild(pendingCard(item, { approval: false })); });
  }

  function renderApprovals(host, approvals) {
    if (!approvals.length) {
      host.appendChild(emptyState("✅ 대기 중인 결재가 없어요.", "찌유 차례가 오거나 자동 답변이 실패하면 여기에 표시돼요.", "🔄 동기화", "board-refresh"));
      return;
    }
    approvals.sort(function (a, b) { return (b.created_ts || 0) - (a.created_ts || 0); });
    approvals.forEach(function (item) { host.appendChild(pendingCard(item, { approval: true })); });
  }

  function pendingCard(item, opts) {
    opts = opts || {};
    var source = item.source;
    var m = MEMBER_MAP[source];
    var meeting = isMeetingItem(item);
    var card = el("div", "board-item" + (opts.approval ? " is-approval" : ""));

    var head = el("div", "bi-head");
    var who = el("span", "bi-who");
    who.appendChild(avatarNode(source, "av-22"));
    who.appendChild(el("strong", "bi-name", m ? m.name : seatLabelFor(source)));
    if (m) who.appendChild(el("span", "bi-role", "· " + m.role));
    head.appendChild(who);
    var badges = el("span", "bi-badges");
    if (meeting) badges.appendChild(el("span", "turn-badge amber", "회의 " + (item.turn_index || 1) + "/" + (item.max_turns || 1)));
    else badges.appendChild(el("span", "turn-badge subtle", source === "web" ? "나에게 온 질문" : "1회 질문"));
    if (item.acked) badges.appendChild(el("span", "ok-badge", "확인됨"));
    else if (item.status === "done") badges.appendChild(el("span", "ok-badge", "완료"));
    badges.appendChild(el("span", "bi-time", relative(item.created_at)));
    head.appendChild(badges);
    card.appendChild(head);

    var titleText = item.topic ? snippet(item.topic, 100) : snippet(item.root_message || item.message || "", 110);
    card.appendChild(el("p", "bi-title", titleText || "(제목 없음)"));
    if (item.topic) {
      var bodyText = snippet(item.root_message || item.message || "", opts.approval ? 170 : 130);
      if (bodyText && bodyText !== titleText) card.appendChild(el("p", "bi-body", bodyText));
    }

    if (item.reply) {
      var rep = el("div", "bi-reply");
      rep.appendChild(el("span", "bi-reply-label", seatLabelFor(source) + " 답변 · " + fmtTime(item.replied_at || item.created_at)));
      rep.appendChild(el("p", "bi-reply-text", snippet(item.reply, 240)));
      card.appendChild(rep);
    }

    if (isHumanSeat(source)) {
      var draftKey = "reply:" + item.id;
      var row = el("div", "bi-replybox");
      var ta = document.createElement("textarea");
      ta.className = "board-textarea";
      ta.rows = 2;
      ta.setAttribute("data-draft", draftKey);
      ta.setAttribute("aria-label", seatLabelFor(source) + "에게 보낼 답변");
      ta.placeholder = opts.approval
        ? "결재 의견을 적어 전달하세요 (다음 턴이 이어집니다)"
        : (source === "web" ? "답장을 적어 주세요" : seatLabelFor(source) + "에게 보낼 답변을 적어 주세요");
      ta.value = state.drafts[draftKey] || "";
      var send = el("button", "primary-btn sm", opts.approval ? "결재 전달" : "답변 보내기");
      send.type = "button";
      send.setAttribute("data-action", "reply-send");
      send.setAttribute("data-id", item.id);
      row.appendChild(ta);
      row.appendChild(send);
      card.appendChild(row);
    }

    if (item.auto_error) {
      var err = el("div", "bi-error");
      err.appendChild(el("span", "", "⚠️ 자동 답변 실패: " + snippet(item.auto_error, 90)));
      var rb = el("button", "mini-btn", "↻ 자동 답변 재시도");
      rb.type = "button";
      rb.setAttribute("data-action", "retry-auto");
      rb.setAttribute("data-id", item.id);
      err.appendChild(rb);
      card.appendChild(err);
    } else if (!isHumanSeat(source) && item.status === "pending") {
      var wait = el("div", "bi-wait");
      wait.appendChild(typingDots());
      wait.appendChild(el("span", "", seatLabelFor(source) + "가 자동으로 답변하고 있어요…"));
      card.appendChild(wait);
    }

    var foot = el("div", "bi-foot");
    if (!item.acked) {
      var ack = el("button", "mini-btn ghost", "✓ 확인 처리");
      ack.type = "button";
      ack.setAttribute("data-action", "ack");
      ack.setAttribute("data-id", item.id);
      foot.appendChild(ack);
    } else {
      foot.appendChild(el("span", "bi-id", "확인 완료"));
    }
    foot.appendChild(el("span", "bi-id", item.id));
    card.appendChild(foot);
    return card;
  }

  function renderConclusions(host, meetings) {
    if (!meetings.length) {
      host.appendChild(emptyState("🤝 아직 회의 기록이 없어요.", "전원 회의를 소집하면 결론이 여기에 정리돼요.", "🤝 전원 회의 소집", "board-meeting"));
      return;
    }
    meetings.slice(0, 5).forEach(function (mt) {
      var card = el("article", "board-item meeting-card");
      var head = el("div", "bi-head");
      head.appendChild(el("strong", "meeting-topic", snippet(mt.topic, 78)));
      head.appendChild(el("span", "bi-time", fmtDate(mt.ts) + " · " + mt.done + "/" + mt.max_turns + "턴" + (mt.pending ? " · 진행 중" : "")));
      card.appendChild(head);

      var parts = el("div", "meeting-parts");
      var seen = {};
      mt.items.forEach(function (it) {
        if (seen[it.source]) return;
        if (!it.reply && it.status !== "pending") return;
        seen[it.source] = 1;
        var chip = el("span", "part-chip");
        chip.appendChild(avatarNode(it.source, "av-18"));
        chip.appendChild(el("span", "", seatLabelFor(it.source)));
        parts.appendChild(chip);
      });
      card.appendChild(parts);

      var decision = null;
      for (var i = mt.items.length - 1; i >= 0; i -= 1) {
        if (mt.items[i].reply && mt.items[i].source === "pickle") { decision = mt.items[i]; break; }
      }
      var conclusion = decision;
      if (!conclusion) {
        for (var j = mt.items.length - 1; j >= 0; j -= 1) { if (mt.items[j].reply) { conclusion = mt.items[j]; break; } }
      }
      if (conclusion) {
        var cbox = el("div", "meeting-conclusion" + (decision ? " is-decision" : ""));
        cbox.appendChild(el("span", "mc-label", decision ? "👑 찌유 결정" : seatLabelFor(conclusion.source) + " 답변"));
        cbox.appendChild(clampBlock(conclusion.reply, 200));
        card.appendChild(cbox);
      } else {
        card.appendChild(el("p", "meeting-wait", mt.pending ? "아직 결론이 없어요 · 진행 중" : "아직 결론이 없어요"));
      }

      var det = document.createElement("details");
      det.className = "meeting-details";
      var sum = document.createElement("summary");
      sum.textContent = "발언 전체 보기 (" + mt.items.length + "턴)";
      det.appendChild(sum);
      var turns = el("div", "meeting-turns");
      mt.items.forEach(function (it) {
        var turnEl = el("div", "meeting-turn");
        var th = el("div", "mt-head");
        th.appendChild(el("strong", "", seatLabelFor(it.source) + " · " + (it.turn_index || 1) + "/" + (it.max_turns || 1)));
        th.appendChild(el("span", "mt-time", fmtTime(it.replied_at || it.created_at)));
        turnEl.appendChild(th);
        turnEl.appendChild(el("p", "mt-text", it.reply ? it.reply : (it.status === "pending" ? "답변 작성 중…" : "—")));
        turns.appendChild(turnEl);
      });
      det.appendChild(turns);
      card.appendChild(det);
      host.appendChild(card);
    });
  }

  /* -------------------------------------------------------- 실시간 톡방 */
  function renderChat(force) {
    var feedEl = $("chat-feed");
    if (!feedEl) return;
    var sig = JSON.stringify([
      state.feed.map(function (f) { return [f.id, f.status, f.reply ? f.reply.length : 0, f.auto_error ? 1 : 0, f.acked ? 1 : 0, f.source]; }),
      state.optimistic.map(function (o) { return [o.localId, o.status]; }),
      state.chatMode, state.chatTarget, state.guestOpen, state.turnCount
    ]);
    if (!force && sig === state.sig.chat) { renderChatComposer(); return; }
    state.sig.chat = sig;

    var hadContent = feedEl.dataset.ready === "1";
    var nearBottom = !hadContent || (feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 150);
    var prevTop = feedEl.scrollTop;

    feedEl.innerHTML = "";
    var frag = document.createDocumentFragment();
    if (!state.feed.length && !state.optimistic.length) {
      var empty = el("div", "chat-empty", "");
      empty.appendChild(el("div", "", "💬 아직 대화가 없어요."));
      empty.appendChild(el("div", "", "아래에서 첫 지시를 보내거나 전원 회의를 소집해 보세요."));
      frag.appendChild(empty);
    }
    state.feed.forEach(function (item) { appendItemRows(frag, item); });
    state.optimistic.forEach(function (o) { appendOptimisticRows(frag, o); });
    feedEl.appendChild(frag);
    feedEl.dataset.ready = "1";
    if (nearBottom) feedEl.scrollTop = feedEl.scrollHeight;
    else feedEl.scrollTop = prevTop;
    renderChatComposer();
  }

  function appendItemRows(frag, item) {
    if (item.is_guest) { frag.appendChild(guestRow(item)); return; }
    if (item.source === "web") {
      frag.appendChild(questionRow(item));
      if (item.reply) frag.appendChild(meRow(item.reply, item.replied_at || item.created_at, "나", ""));
      return;
    }
    var meeting = isMeetingItem(item);
    var turn = Number(item.turn_index || 1), max = Number(item.max_turns || 1);
    if (meeting && turn > 1) {
      frag.appendChild(threadLine(item, turn, max));
    } else {
      var text = meeting ? (item.root_message || item.message || "") : (item.root_message || item.message || "");
      frag.appendChild(meRow(text, item.created_at, meeting ? ("대표 지시 · " + max + "턴 회의") : "나", ""));
    }
    frag.appendChild(memberRow(item));
  }

  function appendOptimisticRows(frag, o) {
    var nowIso = new Date(o.created_ts * 1000).toISOString();
    frag.appendChild(meRow(o.message, nowIso, o.is_meeting ? "대표 지시 · 전원 회의" : "나", o.status === "sending" ? "전송 중…" : (o.status === "failed" ? "전송 실패" : "")));
    if (o.status === "sending") {
      frag.appendChild(memberRow({
        id: o.localId, source: o.source, reply: null, status: "pending",
        is_meeting: o.is_meeting, turn_index: 1, max_turns: o.max_turns,
        created_at: nowIso, optimistic: true
      }));
    } else if (o.status === "failed") {
      var box = el("div", "msg-failed");
      box.appendChild(el("span", "", "⚠️ " + (o.error || "전송하지 못했어요")));
      var rb = el("button", "mini-btn", "↻ 다시 보내기");
      rb.type = "button";
      rb.setAttribute("data-action", "retry-local");
      rb.setAttribute("data-local", o.localId);
      box.appendChild(rb);
      frag.appendChild(box);
    }
  }

  function meRow(text, at, label, stateText) {
    var row = el("div", "chat-msg is-me");
    row.appendChild(avatarNode("web", "av-34"));
    var main = el("div", "msg-main");
    var head = el("div", "msg-head");
    head.appendChild(el("span", "msg-name", label || "나"));
    head.appendChild(el("span", "msg-time", (stateText ? stateText + " · " : "") + fmtTime(at)));
    main.appendChild(head);
    var bubble = el("div", "bubble-me");
    bubble.appendChild(clampBlock(text, 320));
    main.appendChild(bubble);
    row.appendChild(main);
    return row;
  }

  function questionRow(item) {
    var row = el("div", "chat-msg msg-question");
    var av = el("span", "av av-34 av-misc", "🙋");
    row.appendChild(av);
    var main = el("div", "msg-main");
    var head = el("div", "msg-head");
    head.appendChild(el("span", "msg-name", "나에게 온 질문"));
    head.appendChild(el("span", "msg-time", fmtTime(item.created_at)));
    main.appendChild(head);
    var bubble = el("div", "bubble");
    var prompt = item.topic && item.is_meeting ? (item.topic + "\n\n" + item.message) : (item.topic || item.message || "");
    bubble.appendChild(clampBlock(prompt, 280));
    main.appendChild(bubble);
    if (item.status === "pending") {
      var draftKey = "reply:" + item.id;
      var form = el("div", "q-reply");
      var ta = document.createElement("textarea");
      ta.rows = 2;
      ta.setAttribute("data-draft", draftKey);
      ta.setAttribute("aria-label", "질문에 답장");
      ta.placeholder = "답장을 적어 주세요";
      ta.value = state.drafts[draftKey] || "";
      var btn = el("button", "mini-btn", "답장");
      btn.type = "button";
      btn.setAttribute("data-action", "reply-send");
      btn.setAttribute("data-id", item.id);
      form.appendChild(ta);
      form.appendChild(btn);
      main.appendChild(form);
    }
    row.appendChild(main);
    return row;
  }

  function guestRow(item) {
    var row = el("div", "chat-msg msg-guest");
    var av = el("span", "av av-34 av-misc", "📋");
    row.appendChild(av);
    var main = el("div", "msg-main");
    var head = el("div", "msg-head");
    var speaker = item.speaker || seatLabelFor(item.source);
    head.appendChild(el("span", "msg-name", speaker + " (붙여넣기)"));
    head.appendChild(el("span", "msg-time", fmtTime(item.replied_at || item.created_at)));
    main.appendChild(head);
    var bubble = el("div", "bubble");
    bubble.appendChild(clampBlock(item.reply || item.message || "", 420));
    main.appendChild(bubble);
    row.appendChild(main);
    return row;
  }

  function threadLine(item, turn, max) {
    var line = el("div", "thread-line");
    line.appendChild(el("span", "turn-badge amber", "🧵 자동 회의 " + turn + "/" + max));
    var prevName = "";
    var match = String(item.message || "").match(/\[직전 답변\s*·\s*([^\]]+)\]/);
    if (match) prevName = match[1].trim();
    line.appendChild(el("span", "", prevName ? (prevName + " 답변을 이어받아 " + seatLabelFor(item.source) + " 발언") : (seatLabelFor(item.source) + " 발언 차례")));
    return line;
  }

  function memberRow(item) {
    var m = MEMBER_MAP[item.source];
    var accent = accentFor(item.source);
    var meeting = isMeetingItem(item);
    var turn = Number(item.turn_index || 1), max = Number(item.max_turns || 1);
    var row = el("div", "chat-msg msg-member msg-" + accent);
    row.appendChild(avatarNode(item.source, "av-34"));
    var main = el("div", "msg-main");

    var head = el("div", "msg-head");
    var name = el("span", "msg-name");
    name.appendChild(el("strong", "", m ? m.name : seatLabelFor(item.source)));
    if (m) name.appendChild(el("span", "msg-role", " · " + m.role));
    head.appendChild(name);
    var timeText = (meeting ? ("회의 " + turn + "/" + max + " · ") : "") + fmtTime(item.replied_at || item.created_at);
    head.appendChild(el("span", "msg-time", timeText));
    main.appendChild(head);

    if (item.source === "pickle" && meeting && item.reply) {
      main.appendChild(el("span", "decision-tag", "👑 찌유 최종 결정"));
    }

    var bubble = el("div", "bubble");
    if (item.reply) {
      bubble.appendChild(clampBlock(item.reply, 420));
      if (item.source === "pickle" && meeting) bubble.classList.add("is-decision");
    } else {
      bubble.classList.add("is-pending");
      bubble.appendChild(typingDots());
      var who = m ? m.name : seatLabelFor(item.source);
      var pendingText = item.optimistic
        ? (item.is_meeting ? " 전원 회의를 소집하고 있어요…" : " 전달 중…")
        : (item.source === "pickle" ? " 찌유가 결재안을 정리하고 있어요…" : (" " + who + "가 답변을 작성하고 있어요…"));
      bubble.appendChild(document.createTextNode(pendingText));
    }
    main.appendChild(bubble);

    if (item.auto_error && !item.reply && !item.optimistic) {
      var err = el("div", "msg-error");
      err.appendChild(el("span", "", "⚠️ 자동 답변 실패: " + snippet(item.auto_error, 60)));
      var rb = el("button", "mini-btn", "↻ 재시도");
      rb.type = "button";
      rb.setAttribute("data-action", "retry-auto");
      rb.setAttribute("data-id", item.id);
      err.appendChild(rb);
      main.appendChild(err);
    }

    if (item.reply && item.model && meeting) {
      main.appendChild(el("span", "msg-time", "엔진 " + item.model + (item.latency_ms ? (" · " + item.latency_ms + "ms") : "")));
    }

    row.appendChild(main);
    return row;
  }

  function scrollChatBottom() {
    var feed = $("chat-feed");
    if (feed) feed.scrollTop = feed.scrollHeight;
  }

  /* ------------------------------------------------------------ 컴포저 */
  function deriveTopic(message) {
    var lines = String(message || "").split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
    var first = lines[0] || "전원 회의";
    return first.length > 80 ? first.slice(0, 77) + "…" : first;
  }

  function makeLocal(o) {
    var now = new Date();
    return {
      localId: "tmp_" + now.getTime() + "_" + Math.random().toString(36).slice(2, 6),
      source: o.source, target: o.target || o.source,
      message: o.message, root_message: o.message,
      is_meeting: !!o.isMeeting, turn_index: 1, max_turns: o.maxTurns || 1,
      topic: o.topic || null, status: "sending",
      created_at: now.toISOString(), created_ts: now.getTime() / 1000
    };
  }

  function removeOptimistic(localId) {
    state.optimistic = state.optimistic.filter(function (o) { return o.localId !== localId; });
  }

  function postSignal(local, payload) {
    return api("/api/muse-chat/send-signal", { method: "POST", body: payload }).then(function (res) {
      removeOptimistic(local.localId);
      var meeting = Number(payload.meeting_turns || 1) >= 2;
      if (res && res.status === "blocked_pending") {
        toast("같은 회의에 대기 중인 턴이 있어 새로 만들지 않았어요", "warn");
      } else if (meeting) {
        toast("🤝 " + payload.meeting_turns + "턴 전원 회의를 소집했어요", "ok");
      } else {
        toast(seatLabelFor(payload.source) + "에게 전달했어요", "ok");
      }
      startBurst(meeting ? 22000 : 14000);
      return refreshAll({ quiet: true, forceChat: true });
    }, function (err) {
      local.status = "failed";
      local.error = (err && err.message) ? err.message : "전송 실패";
      if (err instanceof AuthError) { logout("세션이 만료됐어요. 다시 로그인해 주세요."); return; }
      toast("전송하지 못했어요: " + local.error, "err");
      renderChat(true);
      renderModalLive();
    });
  }

  function sendChat() {
    var input = $("chat-input");
    if (!input) return;
    var raw = (input.value || "").trim();
    if (!raw) { input.focus(); return; }
    if (state.sending) return;
    var mode = state.chatMode;
    var target = state.chatTarget;
    var message = raw;
    var mention = raw.match(/^@(제미나이|그록|오픈라우터|찌유)\s*/);
    if (mention && mode === "chat") {
      target = MENTION_MAP[mention[1]] || target;
      state.chatTarget = target;
      var rest = raw.slice(mention[0].length).trim();
      if (rest) message = rest;
    }
    state.sending = true;
    var btn = $("chat-send");
    if (btn) btn.disabled = true;

    var meeting = mode === "meeting";
    var local = makeLocal({
      source: meeting ? MEETING_ORDER[0] : target,
      target: meeting ? MEETING_ORDER[0] : target,
      message: message,
      isMeeting: meeting,
      maxTurns: meeting ? state.turnCount : 1,
      topic: meeting ? deriveTopic(message) : null
    });
    state.optimistic.push(local);
    input.value = "";
    autoGrow(input);
    renderChat(true);
    scrollChatBottom();

    var payload = meeting
      ? { message: message, source: "agent-room", meeting_turns: state.turnCount, meeting_order: MEETING_ORDER.slice(), topic: deriveTopic(message) }
      : { message: message, source: target, meeting_turns: 1 };

    postSignal(local, payload).then(function () {
      state.sending = false;
      if (btn) btn.disabled = false;
      renderChatComposer();
    });
  }

  function retryLocal(localId) {
    var local = null;
    for (var i = 0; i < state.optimistic.length; i += 1) {
      if (state.optimistic[i].localId === localId) { local = state.optimistic[i]; break; }
    }
    if (!local || local.status !== "failed") return;
    local.status = "sending";
    delete local.error;
    renderChat(true);
    var payload = local.is_meeting
      ? { message: local.message, source: "agent-room", meeting_turns: local.max_turns, meeting_order: MEETING_ORDER.slice(), topic: local.topic || deriveTopic(local.message) }
      : { message: local.message, source: local.target, meeting_turns: 1 };
    postSignal(local, payload);
  }

  function autoGrow(box) {
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight, 120) + "px";
  }

  function renderChatComposer() {
    var meeting = state.chatMode === "meeting";
    Array.prototype.forEach.call(document.querySelectorAll("[data-cmode]"), function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-cmode") === state.chatMode);
    });
    var chip = $("composer-target");
    if (chip) chip.textContent = meeting ? ("🤝 전원 회의 · " + state.turnCount + "턴") : ("→ " + seatLabelFor(state.chatTarget));
    var hint = $("composer-hint");
    if (hint) {
      hint.textContent = meeting
        ? "전원 회의 · 제미나이 → 그록 → 오픈라우터 → 찌유 순서로 자동 진행돼요. (" + state.turnCount + "턴)"
        : "톡방 · " + seatLabelFor(state.chatTarget) + "에게 1:1로 전달해요. @멘션으로 대상을 바꿀 수 있어요.";
    }
    var sendBtn = $("chat-send");
    if (sendBtn) sendBtn.textContent = meeting ? "소집" : "전송";
    var composer = document.querySelector(".composer");
    if (composer) composer.classList.toggle("is-meeting", meeting);
    var picks = $("turn-picks");
    if (picks) {
      picks.hidden = !meeting;
      Array.prototype.forEach.call(picks.querySelectorAll("[data-turn]"), function (b) {
        b.classList.toggle("is-active", Number(b.getAttribute("data-turn")) === state.turnCount);
      });
    }
    var guestBtn = $("guest-toggle");
    if (guestBtn) guestBtn.classList.toggle("is-active", state.guestOpen);
    var panel = $("guest-panel");
    if (panel) panel.hidden = !state.guestOpen;
    var gnote = $("guest-note");
    if (gnote) {
      var lastPending = null;
      for (var i = state.pending.length - 1; i >= 0; i -= 1) { if (state.pending[i].is_meeting) { lastPending = state.pending[i]; break; } }
      gnote.textContent = lastPending
        ? ("‘" + seatLabelFor(lastPending.source) + "’ 턴(" + (lastPending.turn_index || 1) + "/" + (lastPending.max_turns || 1) + ")에 이어 붙여넣어요")
        : "새 게스트 발언으로 쌓여요";
    }
    Array.prototype.forEach.call(document.querySelectorAll("[data-mention]"), function (b) {
      var v = b.getAttribute("data-mention");
      b.classList.toggle("is-active", v === "meeting" ? meeting : (!meeting && v === state.chatTarget));
    });
  }

  function setChatMode(mode) {
    state.chatMode = mode === "meeting" ? "meeting" : "chat";
    renderChatComposer();
  }

  function handleMention(value) {
    var input = $("chat-input");
    if (value === "meeting") {
      state.chatMode = "meeting";
      renderChatComposer();
      if (input) input.focus();
      return;
    }
    var m = MEMBER_MAP[value];
    if (!m) return;
    state.chatMode = "chat";
    state.chatTarget = value;
    if (input) {
      var v = input.value || "";
      if (!/^@/.test(v.trim())) input.value = "@" + m.name + " " + v;
      autoGrow(input);
      input.focus();
      try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* 무시 */ }
    }
    renderChatComposer();
  }

  /* --------------------------------------------------------- 게스트 패널 */
  function openGuest() {
    state.guestOpen = true;
    renderChatComposer();
    var box = $("guest-text");
    if (box) { setTimeout(function () { try { box.focus({ preventScroll: true }); } catch (e) { /* 무시 */ } }, 30); }
  }

  function closeGuest() {
    state.guestOpen = false;
    renderChatComposer();
  }

  function sendGuest() {
    var speaker = ($("guest-speaker").value || "").trim() || "게스트";
    var text = ($("guest-text").value || "").trim();
    if (!text) { $("guest-text").focus(); return; }
    var lastPending = null;
    for (var i = state.pending.length - 1; i >= 0; i -= 1) { if (state.pending[i].is_meeting) { lastPending = state.pending[i]; break; } }
    var btn = $("guest-send");
    btn.disabled = true;
    api("/api/muse-chat/guest", {
      method: "POST",
      body: { speaker: speaker, text: text, replying_to: lastPending ? lastPending.id : null }
    }).then(function () {
      $("guest-text").value = "";
      state.guestOpen = false;
      toast("게스트 발언을 톡방에 붙였어요", "ok");
      return refreshAll({ quiet: true, forceChat: true });
    }).catch(function (err) {
      if (err instanceof AuthError) { logout("세션이 만료됐어요. 다시 로그인해 주세요."); return; }
      toast("게스트 발언을 넣지 못했어요: " + err.message, "err");
    }).then(function () { btn.disabled = false; });
  }

  /* ------------------------------------------------------------ 답장·결재 */
  function sendReplyFrom(btn) {
    var id = btn.getAttribute("data-id");
    var scope = btn.closest ? btn.closest(".board-item, .q-reply") : null;
    var ta = scope ? scope.querySelector("textarea[data-draft]") : null;
    var key = ta ? ta.getAttribute("data-draft") : null;
    var text = ta ? (ta.value || "").trim() : ((key && state.drafts[key]) || "").trim();
    if (!id) return;
    if (!text) { toast("답변 내용을 입력해 주세요", "warn"); if (ta) ta.focus(); return; }
    btn.disabled = true;
    api("/api/muse-chat/reply", { method: "POST", body: { id: id, reply: text } }).then(function () {
      if (key) { delete state.drafts[key]; if (ta) ta.value = ""; }
      toast("답변을 전달했어요", "ok");
      startBurst(16000);
      return refreshAll({ quiet: true, forceChat: true });
    }).catch(function (err) {
      if (err instanceof AuthError) { logout("세션이 만료됐어요. 다시 로그인해 주세요."); return; }
      toast("답변을 보내지 못했어요: " + err.message, "err");
    }).then(function () { btn.disabled = false; });
  }

  function ackItem(id, btn) {
    if (!id) return;
    if (btn) btn.disabled = true;
    api("/api/muse-chat/ack", { method: "POST", body: { id: id } }).then(function () {
      state.pending.forEach(function (p) { if (p.id === id) p.acked = true; });
      renderBoard(true);
      toast("확인 처리했어요", "ok");
    }).catch(function (err) {
      if (err instanceof AuthError) { logout("세션이 만료됐어요. 다시 로그인해 주세요."); return; }
      toast("확인 처리하지 못했어요: " + err.message, "err");
      if (btn) btn.disabled = false;
    });
  }

  function retryAuto(id, btn) {
    if (!id) return;
    if (btn) btn.disabled = true;
    api("/api/muse-chat/auto-reply", { method: "POST", body: { id: id, limit: 3 } }).then(function () {
      toast("자동 답변을 다시 요청했어요", "ok");
      startBurst(18000);
      return refreshAll({ quiet: true, forceChat: true });
    }).catch(function (err) {
      if (err instanceof AuthError) { logout("세션이 만료됐어요. 다시 로그인해 주세요."); return; }
      toast("재시도하지 못했어요: " + err.message, "err");
      if (btn) btn.disabled = false;
    });
  }

  /* ------------------------------------------------------ 층 이동·모바일 탭 */
  function focusMeeting() {
    state.chatMode = "meeting";
    renderChatComposer();
    if (isMobile()) setMobileView("chat");
    var input = $("chat-input");
    if (input) { try { input.focus({ preventScroll: true }); } catch (e) { /* 무시 */ } }
    toast("🤝 전원 회의 모드 · 안건을 입력하고 소집하세요", "ok");
  }

  function setFloor(floor) {
    state.floor = floor === "2f" ? "2f" : "1f";
    renderFloor();
    if (state.floor === "2f") {
      state.boardTab = "approvals";
      renderBoard(true);
      if (isMobile()) {
        setMobileView("office");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        var col = document.querySelector(".col-center");
        if (col) col.scrollTo({ top: 0, behavior: "smooth" });
      }
      toast("2F 대표실 · 이민희 대표님 집무실로 이동했어요", "ok");
    } else {
      if (isMobile()) {
        setMobileView("office");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        var col1 = document.querySelector(".col-center");
        if (col1) col1.scrollTo({ top: 0, behavior: "smooth" });
      }
    }
  }

  function setMobileView(view) {
    var allowed = { office: 1, members: 1, chat: 1, board: 1 };
    if (!allowed[view]) view = "office";
    state.mview = view;
    document.body.setAttribute("data-mview", view);
    Array.prototype.forEach.call(document.querySelectorAll("[data-mview-btn]"), function (b) {
      var on = b.getAttribute("data-mview-btn") === view;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    if (view === "chat") setTimeout(scrollChatBottom, 40);
    if (view === "board") { state.sig.board = null; renderBoard(true); }
  }

  function updateMobileBadges() {
    var boardBadge = $("m-board-badge");
    var pendingCount = state.pending.length;
    if (boardBadge) { boardBadge.hidden = !pendingCount; boardBadge.textContent = pendingCount > 9 ? "9+" : String(pendingCount); }
    var chatBadge = $("m-chat-badge");
    if (chatBadge) {
      var meetingPending = state.pending.some(function (p) { return isMeetingItem(p); });
      chatBadge.hidden = !meetingPending;
      chatBadge.textContent = "•";
    }
  }

  /* --------------------------------------------------------------- 모달 */
  function openModal(memberId, focusInput) {
    var m = MEMBER_MAP[memberId];
    if (!m) return;
    state.modalMember = memberId;
    $("modal-greeting").textContent = m.greeting;
    var photo = $("modal-photo");
    photo.src = m.avatar;
    photo.alt = m.name + " 전신 캐릭터";
    $("modal-plate-name").textContent = m.name;
    $("modal-plate-role").textContent = m.role;
    $("modal-name").textContent = m.name;
    $("modal-role").textContent = m.exec ? m.role : (m.role + " · " + m.duty);
    $("modal-duty").textContent = m.duty;
    $("modal-seat").textContent = m.seat;
    $("modal-chat-title").textContent = m.name + "와 1:1 대화";
    $("modal-input").placeholder = m.name + "에게 한마디 (Enter 보내기)";
    $("modal-input").value = "";
    var chat = $("modal-chat"), note = $("modal-exec-note");
    if (chat) chat.hidden = !!m.exec;
    if (note) note.hidden = !m.exec;
    var modal = $("modal");
    modal.hidden = false;
    document.body.classList.add("modal-open");
    renderModalLive();
    if (!m.exec && (focusInput || !isMobile())) {
      setTimeout(function () { try { $("modal-input").focus({ preventScroll: true }); } catch (e) { /* 무시 */ } }, 40);
    }
  }

  function closeModal() {
    var modal = $("modal");
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove("modal-open");
    state.modalMember = null;
    $("modal-input").value = "";
  }

  function recentRow(kind, meta, text, pendingStyle) {
    var row = el("div", "recent-row " + kind);
    row.appendChild(el("small", "", meta));
    row.appendChild(el("span", pendingStyle ? "pending-text" : "", text || ""));
    return row;
  }

  function renderModalLive() {
    var id = state.modalMember;
    if (!id) return;
    var m = MEMBER_MAP[id];
    if (!m) return;
    var st = memberStatus(id);
    var stHost = $("modal-status");
    if (stHost) { stHost.innerHTML = ""; stHost.appendChild(statusPill(st)); }
    var engLabelEl = $("modal-engine-label");
    if (engLabelEl) engLabelEl.textContent = m.exec ? "권한" : "엔진";
    var eng = $("modal-engine");
    if (eng) eng.textContent = m.exec ? m.perm : engineLabel(id);
    var act = m.exec ? null : lastActivityFor(id);
    var quote = $("modal-quote");
    if (quote) quote.textContent = act ? ("“" + snippet(act.text, 130) + "”") : ("“" + m.quote + "”");
    var last = $("modal-last");
    if (last) last.textContent = m.exec ? "2F 대표실 상주 중" : (act ? (relative(act.time) + " · " + fmtDateTime(act.time)) : "아직 신호 없음");
    if (m.exec) {
      var boxExec = $("modal-recent");
      if (boxExec) boxExec.innerHTML = "";
      return;
    }

    var box = $("modal-recent");
    if (!box) return;
    box.innerHTML = "";
    var items = state.feed.filter(function (it) { return !it.is_guest && it.source === id && (it.reply || it.message); }).slice(-3);
    var locals = state.optimistic.filter(function (o) { return o.target === id; });
    if (!items.length && !locals.length) {
      box.appendChild(el("p", "modal-recent-empty", "아직 1:1 대화 기록이 없어요. 첫 메시지를 보내 보세요."));
      return;
    }
    items.forEach(function (it) {
      box.appendChild(recentRow("me", "나 · " + fmtTime(it.created_at), snippet(it.root_message || it.message || "", 100)));
      if (it.reply) box.appendChild(recentRow("member", m.name + " · " + fmtTime(it.replied_at || it.created_at), snippet(it.reply, 130)));
      else box.appendChild(recentRow("member", m.name + (it.status === "pending" ? " · 작성 중" : ""), it.status === "pending" ? "답변 작성 중…" : "답변 없음", it.status === "pending"));
    });
    locals.forEach(function (o) {
      box.appendChild(recentRow("me", "나 · " + fmtTime(new Date(o.created_ts * 1000)), snippet(o.message, 100)));
      if (o.status === "sending") box.appendChild(recentRow("member", m.name, "전달 중…", true));
      if (o.status === "failed") box.appendChild(recentRow("member", m.name, "전송 실패: " + (o.error || "")));
    });
    box.scrollTop = box.scrollHeight;
  }

  function sendModal(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    var id = state.modalMember;
    var m = MEMBER_MAP[id];
    if (!m) return;
    var input = $("modal-input");
    var text = (input.value || "").trim();
    if (!text) { input.focus(); return; }
    if (state.sending) return;
    state.sending = true;
    var btn = $("modal-send");
    if (btn) btn.disabled = true;
    var local = makeLocal({ source: id, target: id, message: text, isMeeting: false, maxTurns: 1 });
    state.optimistic.push(local);
    input.value = "";
    renderChat(true);
    renderModalLive();
    postSignal(local, { message: text, source: id, meeting_turns: 1 }).then(function () {
      state.sending = false;
      if (btn) btn.disabled = false;
      renderChatComposer();
    });
  }

  /* ------------------------------------------------------------- 액션 처리 */
  function handleAction(a) {
    var action = a.getAttribute("data-action");
    if (!action) return;
    if (action === "dm") { openModal(a.getAttribute("data-member"), true); return; }
    if (action === "meeting-spot" || action === "board-meeting") { focusMeeting(); return; }
    if (action === "board-guest") { if (isMobile()) setMobileView("chat"); openGuest(); return; }
    if (action === "board-refresh") { refreshAll({ manual: true }); return; }
    if (action === "reply-send") { sendReplyFrom(a); return; }
    if (action === "ack") { ackItem(a.getAttribute("data-id"), a); return; }
    if (action === "retry-auto") { retryAuto(a.getAttribute("data-id"), a); return; }
    if (action === "retry-local") { retryLocal(a.getAttribute("data-local")); return; }
    if (action === "side-floor") { setFloor("2f"); return; }
    if (action === "enter-exec") { openModal("minhee"); return; }
    if (action === "floor-back") { setFloor("1f"); return; }
  }

  /* -------------------------------------------------------------- 이벤트 */
  function wireEvents() {
    document.addEventListener("click", function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var a;
      if ((a = t.closest("[data-modal-close]"))) { closeModal(); return; }
      if ((a = t.closest("[data-floor]"))) { setFloor(a.getAttribute("data-floor")); return; }
      if ((a = t.closest("[data-mview-btn]"))) { setMobileView(a.getAttribute("data-mview-btn")); return; }
      if ((a = t.closest("[data-board-tab]"))) { state.boardTab = a.getAttribute("data-board-tab"); renderBoard(true); return; }
      if ((a = t.closest("[data-mention]"))) { handleMention(a.getAttribute("data-mention")); return; }
      if ((a = t.closest("[data-cmode]"))) { setChatMode(a.getAttribute("data-cmode")); return; }
      if ((a = t.closest("[data-turn]"))) { state.turnCount = Number(a.getAttribute("data-turn")) || 5; renderChatComposer(); return; }
      if ((a = t.closest("[data-action]"))) { handleAction(a); return; }
      if ((a = t.closest("[data-member]"))) { openModal(a.getAttribute("data-member")); return; }
    });

    document.addEventListener("input", function (ev) {
      var t = ev.target;
      if (!t || !t.getAttribute) return;
      var key = t.getAttribute("data-draft");
      if (key) state.drafts[key] = t.value;
      if (t.id === "chat-input") {
        autoGrow(t);
        var m = String(t.value || "").match(/^@(제미나이|그록|오픈라우터|찌유)/);
        if (m && MENTION_MAP[m[1]] && state.chatTarget !== MENTION_MAP[m[1]]) {
          state.chatTarget = MENTION_MAP[m[1]];
          if (state.chatMode !== "chat") state.chatMode = "chat";
          renderChatComposer();
        }
      }
    });

    document.addEventListener("keydown", function (ev) {
      var t = ev.target;
      if (t && t.id === "chat-input" && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        sendChat();
        return;
      }
      if (t && t.id === "guest-text" && ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        sendGuest();
        return;
      }
      if (t && t.tagName === "TEXTAREA" && t.getAttribute && t.getAttribute("data-draft") && ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        var scope = t.closest ? t.closest(".board-item, .q-reply") : null;
        var btn = scope ? scope.querySelector('[data-action="reply-send"]') : null;
        if (btn) sendReplyFrom(btn);
        return;
      }
      if (ev.key === "Escape" && $("modal") && !$("modal").hidden) { closeModal(); }
    });

    $("logout-btn").addEventListener("click", function () { logout(""); });
    $("refresh-btn").addEventListener("click", function () { refreshAll({ manual: true }); });
    $("chat-send").addEventListener("click", sendChat);
    $("guest-toggle").addEventListener("click", function () { if (state.guestOpen) closeGuest(); else openGuest(); });
    $("guest-cancel").addEventListener("click", closeGuest);
    $("guest-send").addEventListener("click", sendGuest);
    $("modal-close").addEventListener("click", closeModal);
    $("modal-form").addEventListener("submit", sendModal);
    $("conn-pill").addEventListener("click", function () { refreshAll({ manual: true }); });

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible") return;
      var app = $("app-view");
      if (app && !app.hidden) refreshAll({ quiet: true });
    });
  }

  /* -------------------------------------------------------------- 폴링 */
  function startPolling() {
    stopPolling();
    state.timers.poll = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      var app = $("app-view");
      if (app && !app.hidden) refreshAll({ quiet: true });
    }, POLL_MS);
  }

  function startBurst(ms) {
    state.timers.burstUntil = Date.now() + (ms || 15000);
    if (state.timers.burst) return;
    state.timers.burst = setInterval(function () {
      if (Date.now() > state.timers.burstUntil) {
        clearInterval(state.timers.burst);
        state.timers.burst = null;
        return;
      }
      if (document.visibilityState !== "visible") return;
      var app = $("app-view");
      if (app && !app.hidden) refreshAll({ quiet: true });
    }, BURST_MS);
  }

  function stopPolling() {
    if (state.timers.poll) { clearInterval(state.timers.poll); state.timers.poll = null; }
    if (state.timers.burst) { clearInterval(state.timers.burst); state.timers.burst = null; }
  }

  /* --------------------------------------------------------------- 시작 */
  function boot() {
    renderRules();
    renderFloor();
    renderChatComposer();
    wireEvents();
    startClock();
    var issues = configIssues();
    if (issues.length) { showLogin(); return; }
    var token = sessionGet(STORE.session);
    if (!token) { showLogin(); return; }
    var email = sessionGet(STORE.email);
    if (email) $("who-email").textContent = email;
    var started = Date.now();
    var wake = setTimeout(function () {
      if (Date.now() - started >= WAKE_HINT_MS && $("app-view").hidden) setLoginNote("릴레이 서버를 깨우는 중이에요 (처음엔 30초쯤 걸려요)");
    }, WAKE_HINT_MS);
    api("/api/muse-chat/signal").then(function () {
      clearTimeout(wake);
      showApp();
    }, function (err) {
      clearTimeout(wake);
      if (err instanceof AuthError) { logout("세션이 만료됐어요. 다시 로그인해 주세요."); return; }
      state.conn = err && err.offline ? "offline" : "waiting";
      showApp();
      renderTopbarConn();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
