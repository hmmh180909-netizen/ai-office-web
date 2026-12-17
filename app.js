/*
 * AI 비서실 — 프론트엔드 (프레임워크 없이 동작)
 *
 * · 로그인: Google Identity Services → POST /api/auth/google → 세션 토큰은
 *   sessionStorage 에만 저장합니다(localStorage 사용 안 함).
 * · 401 이 오면 즉시 로그아웃 화면으로 돌아갑니다.
 * · 탭 ① 비서실 지시 : 대상 선택 → 1회 질문 / 나에게 온 확인 25초 폴링 → 즉시 /ack
 * · 탭 ② 에이전트 채팅방 : 28초마다 /feed 동기화 / 말풍선 대화 / 정리·되돌리기는 화면 로컬
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------ 설정 */
  var cfg = Object.assign(
    {
      GOOGLE_CLIENT_ID: "",
      RELAY_URL: "",
      DESK_POLL_MS: 25000,
      ROOM_POLL_MS: 28000,
    },
    window.AI_OFFICE_CONFIG || {}
  );

  var STORE = {
    session: "ai_office.session",
    email: "ai_office.email",
    target: "ai_office.target",
    mode: "ai_office.mode",
    turns: "ai_office.turns",
    hiddenBefore: "ai_office.hiddenBefore",
    acked: "ai_office.acked",
  };

  var LABELS = { web: "나", me: "나", pickle: "피클AI", "agent-room": "메타 뮤즈", muse: "메타 뮤즈", gemini: "제미나이" };
  var AVATARS = { me: "🙂", pickle: "🥒", muse: "🎼", sys: "❓", gemini: "✨", guest: "📋" };
  var WAKE_HINT_MS = 2500;

  /* ------------------------------------------------------------ 상태 */
  var state = {
    tab: "desk",
    target: "pickle",
    mode: "single",
    turns: 4,
    feed: [],
    incoming: [],
    hiddenBefore: 0,
    undoStack: [],
    ackedIds: {},
    seats: [],
    seatMap: {},
    timers: {},
    sending: false,
    lastSync: null,
    guestReplyTo: null,
    booted: false,
  };

  var el = function (id) { return document.getElementById(id); };

  function sessionGet(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return null; }
  }
  function sessionSet(key, value) {
    try { sessionStorage.setItem(key, value); } catch (e) { /* 무시 */ }
  }
  function sessionRemove(key) {
    try { sessionStorage.removeItem(key); } catch (e) { /* 무시 */ }
  }

  function loadPrefs() {
    var target = sessionGet(STORE.target);
    if (target === "pickle" || target === "agent-room") state.target = target;
    var mode = sessionGet(STORE.mode);
    if (mode === "single" || mode === "meeting") state.mode = mode;
    var turns = parseInt(sessionGet(STORE.turns) || "", 10);
    if (turns === 4 || turns === 6 || turns === 8) state.turns = turns;
    var hidden = parseFloat(sessionGet(STORE.hiddenBefore) || "0");
    if (isFinite(hidden) && hidden > 0) state.hiddenBefore = hidden;
    try {
      var acked = JSON.parse(sessionGet(STORE.acked) || "[]");
      if (Array.isArray(acked)) acked.forEach(function (id) { state.ackedIds[id] = true; });
    } catch (e) { /* 무시 */ }
  }

  function savePrefs() {
    sessionSet(STORE.target, state.target);
    sessionSet(STORE.mode, state.mode);
    sessionSet(STORE.turns, String(state.turns));
    sessionSet(STORE.hiddenBefore, String(state.hiddenBefore));
    try { sessionSet(STORE.acked, JSON.stringify(Object.keys(state.ackedIds).slice(-200))); } catch (e) { /* 무시 */ }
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
        if (text) {
          try { data = JSON.parse(text); } catch (e) { data = null; }
        }
        if (res.status === 401) {
          throw new AuthError((data && data.detail) || undefined);
        }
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

  /* --------------------------------------------------------- 화면 공통 */
  function setStatus(text, isError, silent) {
    var bar = el("net-status");
    if (!bar) return;
    if (!text) { bar.hidden = true; bar.textContent = ""; return; }
    bar.hidden = false;
    bar.textContent = text;
    bar.classList.toggle("is-error", !!isError);
    if (silent) bar.hidden = true;
  }

  function showBusy(text) {
    setStatus(text || "동기화 중…", false);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    try {
      return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
    } catch (e) {
      return "";
    }
  }

  function relative(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    var diff = Math.max(0, Date.now() - date.getTime()) / 1000;
    if (diff < 60) return "방금";
    if (diff < 3600) return Math.floor(diff / 60) + "분 전";
    if (diff < 86400) return Math.floor(diff / 3600) + "시간 전";
    return Math.floor(diff / 86400) + "일 전";
  }

  /* -------------------------------------------------------- 로그인 화면 */
  function configIssues() {
    var issues = [];
    if (!relayBase() || /YOUR-RELAY/i.test(relayBase())) {
      issues.push("config.js 의 RELAY_URL 을 Render 릴레이 주소로 바꿔 주세요.");
    }
    if (!cfg.GOOGLE_CLIENT_ID || /YOUR_GOOGLE_CLIENT_ID/i.test(cfg.GOOGLE_CLIENT_ID)) {
      issues.push("config.js 의 GOOGLE_CLIENT_ID 를 채워 주세요.");
    }
    return issues;
  }

  function setLoginNote(text, isError) {
    var note = el("login-note");
    if (!note) return;
    note.textContent = text || "";
    note.classList.toggle("warn", !!isError);
  }

  function showLogin() {
    stopTimers();
    el("app-view").hidden = true;
    el("login-view").hidden = false;
    var issues = configIssues();
    if (issues.length) {
      setLoginNote(issues.join(" "), true);
      return;
    }
    setLoginNote("등록된 Google 계정만 들어올 수 있어요.");
    setupGoogleButton();
  }

  function showApp() {
    el("login-view").hidden = true;
    el("app-view").hidden = false;
    var email = sessionGet(STORE.email);
    if (email) el("who-email").textContent = email;
    loadPrefs();
    syncControls();
    loadSeats();
    switchTab(state.tab || "desk");
    if (!state.booted) {
      state.booted = true;
      startTimers();
    }
  }

  function logout(message) {
    stopTimers();
    sessionRemove(STORE.session);
    sessionRemove(STORE.email);
    state.feed = [];
    state.incoming = [];
    state.ackedIds = {};
    state.booted = false;
    state.lastSync = null;
    showLogin();
    if (message) setLoginNote(message, true);
    try {
      if (window.google && window.google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    } catch (e) { /* 무시 */ }
  }

  /* ------------------------------------------------------ Google 로그인 */
  function loadGoogleScript() {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      return Promise.resolve();
    }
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
    var slot = el("gsi-button");
    if (!slot || slot.getAttribute("data-ready") === "1") return;
    slot.classList.add("is-loading");
    loadGoogleScript().then(function () {
      if (!window.google || !google.accounts || !google.accounts.id) {
        throw new Error("Google 로그인을 사용할 수 없어요.");
      }
      google.accounts.id.initialize({
        client_id: cfg.GOOGLE_CLIENT_ID,
        callback: handleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: "popup",
      });
      slot.innerHTML = "";
      google.accounts.id.renderButton(slot, {
        type: "standard",
        theme: "outline",
        size: "large",
        text: "signin_with",
        shape: "pill",
        locale: "ko",
      });
      slot.setAttribute("data-ready", "1");
    }).catch(function (error) {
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
      .catch(function (error) {
        setLoginNote("로그인하지 못했어요: " + error.message, true);
      });
  }

  /* --------------------------------------------------------------- 탭 */
  function switchTab(tab) {
    state.tab = tab === "room" ? "room" : "desk";
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (button) {
      var active = button.getAttribute("data-tab") === state.tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    el("tab-desk").hidden = state.tab !== "desk";
    el("tab-room").hidden = state.tab !== "room";
    if (state.tab === "desk") {
      refreshIncoming(true);
    } else {
      refreshFeed(true);
    }
  }

  /* -------------------------------------------------- ① 비서실 지시 탭 */
  function syncDeskTargets() {
    Array.prototype.forEach.call(el("desk-targets").querySelectorAll(".pill"), function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-target") === state.target);
    });
  }

  function sendDesk() {
    var input = el("desk-input");
    var message = (input.value || "").trim();
    if (!message) { input.focus(); return; }
    if (state.sending) return;
    state.sending = true;
    el("desk-send").disabled = true;
    showBusy("전달 중…");
    api("/api/muse-chat/send-signal", {
      method: "POST",
      body: { message: message, source: state.target, meeting_turns: 1 },
    }).then(function (data) {
      input.value = "";
      setStatus(LABELS[state.target] + "에게 전달했어요 · 답은 채팅방에서 확인하세요", false);
      setTimeout(function () { setStatus(""); }, 4000);
      return refreshFeed(true).catch(function () { /* 무시 */ });
    }).catch(handleError).then(function () {
      state.sending = false;
      el("desk-send").disabled = false;
    });
  }

  function refreshIncoming(quiet) {
    if (el("app-view").hidden) return Promise.resolve();
    if (!quiet) showBusy("나에게 온 확인을 불러오는 중…");
    var started = Date.now();
    var wake = setTimeout(function () { if (Date.now() - started >= WAKE_HINT_MS) showBusy("릴레이 서버를 깨우는 중이에요 (처음엔 30초쯤 걸려요)"); }, WAKE_HINT_MS);
    return api("/api/muse-chat/pending?source=web&limit=20")
      .then(function (items) {
        clearTimeout(wake);
        state.incoming = items || [];
        renderIncoming();
        ackShown(items || []);
        if (!quiet) setStatus("확인 " + state.incoming.length + "건", false);
        if (!quiet) setTimeout(function () { setStatus(""); }, 2500);
        state.lastSync = new Date();
      })
      .catch(function (error) {
        clearTimeout(wake);
        handleError(error);
      });
  }

  function renderIncoming() {
    var list = el("incoming-list");
    var count = el("incoming-count");
    count.textContent = String(state.incoming.length);
    list.innerHTML = "";

    if (!state.incoming.length) {
      var empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "아직 없어요.";
      list.appendChild(empty);
      return;
    }

    state.incoming.forEach(function (item) {
      var card = document.createElement("div");
      card.className = "incoming-item";

      var head = document.createElement("div");
      head.className = "incoming-head";
      var who = document.createElement("span");
      who.className = "turn-badge";
      who.textContent = item.is_meeting ? "회의 " + item.turn_index + "/" + item.max_turns : "1회 질문";
      var topic = document.createElement("span");
      var bodyText = promptText(item);
      var topicText = String(item.topic || "").trim();
      var headText = topicText && topicText !== bodyText ? topicText + " · " : "";
      topic.textContent = headText + relative(item.created_at);
      head.appendChild(who);
      head.appendChild(topic);

      var body = document.createElement("p");
      body.className = "incoming-body";
      body.textContent = promptText(item);

      var row = document.createElement("div");
      row.className = "incoming-reply";
      var box = document.createElement("textarea");
      box.className = "textarea";
      box.rows = 2;
      box.placeholder = "답장을 적어 주세요";
      var send = document.createElement("button");
      send.className = "small-btn";
      send.type = "button";
      send.textContent = "답장";
      send.addEventListener("click", function () {
        var text = (box.value || "").trim();
        if (!text) { box.focus(); return; }
        send.disabled = true;
        send.textContent = "…";
        api("/api/muse-chat/reply", { method: "POST", body: { id: item.id, reply: text } })
          .then(function () {
            return refreshIncoming(true);
          })
          .then(function () { return refreshFeed(true); })
          .catch(handleError)
          .then(function () { send.disabled = false; send.textContent = "답장"; });
      });

      row.appendChild(box);
      row.appendChild(send);
      card.appendChild(head);
      card.appendChild(body);
      card.appendChild(row);
      list.appendChild(card);
    });
  }

  function ackShown(items) {
    if (state.tab !== "desk") return; // 화면에 실제로 보일 때만 확인 처리
    items.forEach(function (item) {
      if (!item || state.ackedIds[item.id]) return;
      state.ackedIds[item.id] = true;
      api("/api/muse-chat/ack", { method: "POST", body: { id: item.id } }).catch(function () { /* 무시 */ });
    });
    savePrefs();
  }

  /* ------------------------------------------------ ② 에이전트 채팅방 */
  function refreshFeed(quiet) {
    if (el("app-view").hidden) return Promise.resolve();
    if (!quiet) showBusy("대화를 불러오는 중…");
    var started = Date.now();
    var wake = setTimeout(function () { if (Date.now() - started >= WAKE_HINT_MS) showBusy("릴레이 서버를 깨우는 중이에요 (처음엔 30초쯤 걸려요)"); }, WAKE_HINT_MS);
    return api("/api/agent-chat/feed?limit=200")
      .then(function (items) {
        clearTimeout(wake);
        var before = state.feed.length;
        state.feed = items || [];
        renderFeed();
        if (!quiet || before !== state.feed.length) setStatus("");
        state.lastSync = new Date();
      })
      .catch(function (error) {
        clearTimeout(wake);
        handleError(error);
      });
  }

  function promptText(item) {
    if (item.is_meeting && item.topic) return item.topic;
    return String(item.root_message || item.message || "").trim();
  }

  /* 좌석(누가 말하는가) — 서버 /api/seats 가 알려 준다. 새 AI 는 서버 설정만으로 늘어난다. */
  function loadSeats() {
    return api("/api/seats")
      .then(applySeats)
      .catch(function () { /* 좌석을 못 받아도 기본 라벨로 동작한다 */ });
  }

  function applySeats(rows) {
    if (!Array.isArray(rows)) return;
    state.seats = rows;
    state.seatMap = {};
    rows.forEach(function (row) {
      if (!row || !row.id) return;
      state.seatMap[row.id] = row;
      if (row.label) LABELS[row.id] = row.label;
      if (row.avatar) AVATARS[row.id] = row.avatar;
    });
    var model = rows.filter(function (row) { return row && row.kind === "model" && row.enabled; });
    var hint = el("meeting-hint");
    if (hint) {
      hint.textContent = model.length
        ? "🤝 회의는 " + model[0].label + " → 피클AI 순서로 자동 진행돼요 (API 키가 없는 AI는 붙여넣기로 참여)"
        : "🤝 회의는 메타 뮤즈 → 피클AI 순서로 진행돼요 · 답을 붙여넣어 참여시킬 수 있어요";
    }
    var names = el("guest-names");
    if (names) {
      var guests = rows.filter(function (row) { return row && row.kind !== "human"; });
      names.innerHTML = "";
      guests.forEach(function (row) {
        var chip = element("button", "guest-chip", (row.avatar || "🤖") + " " + row.label);
        chip.type = "button";
        chip.addEventListener("click", function () { el("guest-speaker").value = row.label; el("guest-text").focus(); });
        names.appendChild(chip);
      });
    }
    renderFeed();
  }

  function seatLabel(source) {
    var key = String(source || "");
    if (key.indexOf("guest") === 0) return "게스트";
    var found = state.seatMap[key];
    if (found && found.label) return found.label;
    return LABELS[key] || key;
  }

  function whoKey(item) {
    if (item.source === "web") return "me";
    if (item.source === "pickle") return "pickle";
    if (item.source === "agent-room") return "muse";
    if (item.is_guest || String(item.source || "").indexOf("guest") === 0) return "guest";
    return String(item.source || "ai");
  }

  function avatarClass(who) {
    if (who === "me" || who === "sys") return "me";
    if (who === "pickle") return "pickle";
    if (who === "muse") return "muse";
    if (who === "guest") return "guest";
    return "ai";
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function metaLine(meta) {
    meta = meta || {};
    var line = element("div", "msg-meta");
    if (meta.turn) {
      var badge = element("span", "turn-badge" + (meta.live ? " live" : ""), meta.turn);
      line.appendChild(badge);
    }
    if (meta.time) line.appendChild(element("span", "", meta.time));
    return line;
  }

  function bubble(who, text, meta) {
    meta = meta || {};
    var name = meta.name || seatLabel(who);
    var wrap = element("div", "msg " + (who === "me" ? "me" : who === "sys" ? "sys" : who));
    var avatar = element("span", "avatar av-" + avatarClass(who), AVATARS[who] || "🤖");
    var col = element("div", "msg-col");
    if (who !== "me") {
      col.appendChild(element("span", "msg-name", name));
    }
    var body = element("div", "bubble " + (who === "me" ? "me" : who === "sys" ? "sys" : who), text);
    if (who !== "me" && who !== "sys" && !/^(pickle|muse|guest)$/.test(who)) {
      body.className += " ai";
    }
    col.appendChild(body);
    col.appendChild(metaLine(meta));
    wrap.appendChild(avatar);
    wrap.appendChild(col);
    return wrap;
  }

  function relayBadge(item) {
    var label = seatLabel(item.source);
    var suffix = item.status === "pending" ? "에게 전달 중" : "에게 전달 완료";
    var text = "🤝 회의 " + item.turn_index + "/" + item.max_turns + " · " + label + suffix;
    return element("div", "relay-badge", text);
  }

  function statusLine(item) {
    var line = element("div", "status-line");
    for (var i = 0; i < 3; i += 1) line.appendChild(element("span", "dot"));
    var text = item.source === "web" ? "내 답변을 기다려요" : "다음 답변 기다려요";
    line.appendChild(element("span", "", text));
    if (item.source !== "web") {
      var copy = element("button", "ghost-btn tiny", "📋 이 턴 복사");
      copy.type = "button";
      copy.title = "다른 AI(뮤즈·ChatGPT 등)에 붙여넣고 답을 받아 오세요";
      copy.addEventListener("click", function () { copyTurn(item); });
      line.appendChild(copy);
    }
    return line;
  }

  function copyTurn(item) {
    var text = String(item.message || "");
    var done = function () { setStatus("이 턴 내용을 복사했어요. AI에 붙여넣고 답을 받아 ‘📋 게스트 발언’으로 넣어 주세요", false); setTimeout(function () { setStatus(""); }, 4000); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    var area = element("textarea", "visually-hidden");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    try { document.execCommand("copy"); } catch (e) { /* 무시 */ }
    document.body.removeChild(area);
    done();
  }

  function renderFeed() {
    var feed = el("room-feed");
    var scrollBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
    feed.innerHTML = "";

    var items = state.feed.filter(function (item) {
      return Number(item.created_ts || 0) > state.hiddenBefore;
    });

    if (!items.length) {
      feed.appendChild(element("p", "empty",
        state.hiddenBefore > 0 ? "정리했어요. ‘되돌리기’로 다시 볼 수 있어요." : "아직 대화가 없어요. 아래에서 첫 지시를 보내 보세요."));
      return;
    }

    var lastPending = null;
    items.forEach(function (item) { if (item.status === "pending") lastPending = item; });

    items.forEach(function (item) {
      var turn = Number(item.turn_index || 1);
      var max = Number(item.max_turns || 1);
      var isMeeting = item.is_meeting === true || max > 1;
      var relayed = isMeeting && turn > 1;
      var toMe = item.source === "web";
      var meta = {
        time: fmtTime(item.created_at),
        turn: isMeeting ? turn + "/" + max : null,
        live: item.status === "pending",
      };

      if (item.is_guest) {
        feed.appendChild(bubble("guest", item.reply || promptText(item), {
          time: meta.time,
          name: item.speaker ? item.speaker + " (붙여넣기)" : "게스트",
        }));
        return;
      }

      if (relayed) {
        feed.appendChild(relayBadge(item));
      } else if (toMe) {
        feed.appendChild(bubble("sys", promptText(item), { time: meta.time, turn: meta.turn, name: "🙋 나에게 온 질문" }));
      } else {
        feed.appendChild(bubble("me", isMeeting ? (item.topic || promptText(item)) : promptText(item), meta));
      }

      if (item.reply) {
        var who = whoKey(item);
        feed.appendChild(bubble(who, item.reply, {
          time: fmtTime(item.replied_at || item.created_at),
          turn: isMeeting && item.turn_index ? turn + "/" + max : null,
          name: item.is_guest ? (item.speaker ? item.speaker + " (붙여넣기)" : "게스트") : undefined,
        }));
      }

      if (item.status === "pending" && lastPending && lastPending.id === item.id) {
        feed.appendChild(statusLine(item));
      }
    });

    if (scrollBottom) feed.scrollTop = feed.scrollHeight;
  }

  function sendRoom() {
    var input = el("room-input");
    var message = (input.value || "").trim();
    if (!message) { input.focus(); return; }
    if (state.sending) return;
    state.sending = true;
    el("room-send").disabled = true;
    showBusy(state.mode === "meeting" ? "회의를 시작하는 중…" : "전달 중…");

    var payload = {
      message: message,
      source: state.mode === "meeting" ? "agent-room" : state.target,
      meeting_turns: state.mode === "meeting" ? state.turns : 1,
    };

    api("/api/muse-chat/send-signal", { method: "POST", body: payload })
      .then(function () {
        input.value = "";
        autoGrow(input);
        return refreshFeed(true);
      })
      .then(function () {
        var feed = el("room-feed");
        feed.scrollTop = feed.scrollHeight;
        setStatus(state.mode === "meeting"
          ? "🤝 " + state.turns + "턴 회의를 시작했어요"
          : LABELS[state.target] + "에게 전달했어요", false);
        setTimeout(function () { setStatus(""); }, 3500);
      })
      .catch(handleError)
      .then(function () {
        state.sending = false;
        el("room-send").disabled = false;
      });
  }

  /* 게스트 발언 — API 키가 없는 무료 채팅형 AI(뮤즈·ChatGPT 웹 등)의 답을
     그대로 붙여넣어 같은 회의 스레드에 합류시키는 통로. */
  function openGuestPanel() {
    var panel = el("guest-panel");
    if (!panel) return;
    panel.hidden = false;
    var pending = state.feed.filter(function (item) { return item.status === "pending"; });
    var lastPending = pending.length ? pending[pending.length - 1] : null;
    state.guestReplyTo = lastPending ? lastPending.id : null;
    var note = el("guest-target-note");
    if (note) {
      note.textContent = lastPending
        ? "‘" + seatLabel(lastPending.source) + "’ 턴(" + lastPending.turn_index + "/" + lastPending.max_turns + ")에 이어 붙여넣어요"
        : "새 게스트 발언으로 쌓여요";
    }
    var box = el("guest-text");
    if (box) box.focus();
  }

  function closeGuestPanel() {
    var panel = el("guest-panel");
    if (panel) panel.hidden = true;
  }

  function sendGuest() {
    var speaker = (el("guest-speaker").value || "").trim() || "게스트";
    var text = (el("guest-text").value || "").trim();
    if (!text) { el("guest-text").focus(); return; }
    var button = el("guest-send");
    button.disabled = true;
    showBusy("게스트 발언을 넣는 중…");
    api("/api/muse-chat/guest", {
      method: "POST",
      body: { speaker: speaker, text: text, replying_to: state.guestReplyTo || null },
    })
      .then(function () {
        el("guest-text").value = "";
        closeGuestPanel();
        return refreshFeed(true);
      })
      .then(function () {
        setStatus("게스트 발언을 회의록에 넣었어요", false);
        setTimeout(function () { setStatus(""); }, 3500);
        scrollRoomToBottom();
      })
      .catch(handleError)
      .then(function () { button.disabled = false; });
  }

  function syncControls() {
    Array.prototype.forEach.call(document.querySelectorAll("#room-target"), function (chip) {
      var isMuse = state.target === "agent-room";
      chip.textContent = "→ " + LABELS[state.target];
      chip.classList.toggle("muse", isMuse);
      chip.classList.toggle("pickle", !isMuse);
      chip.hidden = state.mode === "meeting"; // 회의는 항상 메타 뮤즈부터 시작
    });
    Array.prototype.forEach.call(document.querySelectorAll(".mode"), function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-mode") === state.mode);
    });
    el("turn-pills").hidden = state.mode !== "meeting";
    el("meeting-hint").hidden = state.mode !== "meeting";
    Array.prototype.forEach.call(el("turn-pills").querySelectorAll(".turn"), function (button) {
      button.classList.toggle("is-active", Number(button.getAttribute("data-turns")) === state.turns);
    });
    syncDeskTargets();
    el("room-undo").disabled = state.undoStack.length === 0;
  }

  /* ------------------------------------------------------------ 폴링 */
  function startTimers() {
    stopTimers();
    state.timers.desk = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      if (state.tab === "desk") refreshIncoming(true);
    }, Math.max(5000, Number(cfg.DESK_POLL_MS) || 25000));
    state.timers.room = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      if (state.tab === "room") refreshFeed(true);
    }, Math.max(5000, Number(cfg.ROOM_POLL_MS) || 28000));
  }

  function stopTimers() {
    Object.keys(state.timers).forEach(function (key) {
      clearInterval(state.timers[key]);
      delete state.timers[key];
    });
  }

  /* ------------------------------------------------------------ 오류 */
  function handleError(error) {
    if (error instanceof AuthError) {
      logout("세션이 만료됐어요. 다시 로그인해 주세요.");
      return;
    }
    setStatus(error && error.message ? error.message : "알 수 없는 오류가 났어요", true);
  }

  function autoGrow(box) {
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight, 120) + "px";
  }

  function scrollRoomToBottom() {
    var feed = el("room-feed");
    if (feed) feed.scrollTop = feed.scrollHeight;
  }

  /* -------------------------------------------------------- 이벤트 연결 */
  function wireEvents() {
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (button) {
      button.addEventListener("click", function () { switchTab(button.getAttribute("data-tab")); });
    });

    Array.prototype.forEach.call(el("desk-targets").querySelectorAll(".pill"), function (button) {
      button.addEventListener("click", function () {
        state.target = button.getAttribute("data-target");
        savePrefs();
        syncControls();
      });
    });

    el("desk-send").addEventListener("click", sendDesk);
    el("desk-input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) sendDesk();
    });

    Array.prototype.forEach.call(document.querySelectorAll(".mode"), function (button) {
      button.addEventListener("click", function () {
        state.mode = button.getAttribute("data-mode") === "meeting" ? "meeting" : "single";
        savePrefs();
        syncControls();
        scrollRoomToBottom();
      });
    });

    Array.prototype.forEach.call(el("turn-pills").querySelectorAll(".turn"), function (button) {
      button.addEventListener("click", function () {
        state.turns = Number(button.getAttribute("data-turns")) || 4;
        savePrefs();
        syncControls();
        scrollRoomToBottom();
      });
    });

    el("room-target").addEventListener("click", function () {
      state.target = state.target === "pickle" ? "agent-room" : "pickle";
      savePrefs();
      syncControls();
    });

    el("room-send").addEventListener("click", sendRoom);
    el("room-guest").addEventListener("click", function () {
      var panel = el("guest-panel");
      if (panel && !panel.hidden) closeGuestPanel(); else openGuestPanel();
    });
    el("guest-cancel").addEventListener("click", closeGuestPanel);
    el("guest-send").addEventListener("click", sendGuest);
    el("guest-text").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); sendGuest(); }
    });
    el("room-input").addEventListener("input", function (event) { autoGrow(event.target); });
    el("room-input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendRoom(); }
    });

    el("room-sync").addEventListener("click", function () { refreshFeed(false); });
    el("room-clear").addEventListener("click", function () {
      state.undoStack.push(state.hiddenBefore);
      state.hiddenBefore = Date.now() / 1000;
      savePrefs();
      renderFeed();
      syncControls();
    });
    el("room-undo").addEventListener("click", function () {
      if (!state.undoStack.length) return;
      state.hiddenBefore = state.undoStack.pop() || 0;
      savePrefs();
      renderFeed();
      syncControls();
    });

    el("logout").addEventListener("click", function () { logout(); });

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible") return;
      if (el("app-view").hidden) return;
      if (state.tab === "desk") refreshIncoming(true);
      else refreshFeed(true);
    });
  }

  /* ------------------------------------------------------------ 시작 */
  function boot() {
    loadPrefs();
    wireEvents();
    syncControls();
    var issues = configIssues();
    if (issues.length) { showLogin(); return; }

    var token = sessionGet(STORE.session);
    if (!token) { showLogin(); return; }

    // 세션이 살아 있는지 가볍게 확인한다.
    api("/api/muse-chat/signal")
      .then(function () { showApp(); })
      .catch(function (error) {
        if (error instanceof AuthError) { logout("다시 로그인해 주세요."); return; }
        showApp(); // 오프라인이어도 화면은 연다(다음 폴링에서 재시도)
        handleError(error);
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
