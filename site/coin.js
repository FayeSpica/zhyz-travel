/*
 * 校园随机金币：
 *   - 服务器全场最多同时存在 20 枚金币，每 4 秒在校园地标附近补 1 枚
 *   - 金币全服共享，走近约 2 米自动拾取（服务器校验位置与过期时间）
 *   - 每枚 +1 积分，服务器持久化，右侧（移动端下方）可查看总榜前 10
 *   - 拾取时播放轻快的金币音效（WebAudio 合成，无需额外音频文件）
 */
(() => {
  "use strict";
  if (window.__campusCoins) return;

  const PLAYER_ID_KEY = "zhyz.playerId.v1";
  const PICKUP_TRIGGER_M = 1.8; // 比服务器 2 米 + 延迟余量略小，避免边走边漏判
  const PICKUP_VERTICAL_M = 6.0;
  const MAX_RENDER_DIST_M = 50;
  const COIN_HOVER_M = 1.05;
  const PLAYER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
  const coarsePointer = window.matchMedia?.("(pointer: coarse)")?.matches;
  // 金币只是小目标，手机上约 24fps、桌面约 30fps 更新即可，避免每帧改 DOM。
  const COIN_TICK_MS = coarsePointer ? 42 : 33;

  function loadPlayerId() {
    try {
      const saved = localStorage.getItem(PLAYER_ID_KEY);
      if (saved && PLAYER_ID_RE.test(saved)) return saved;
    } catch {
      // ignore storage failure
    }
    let id;
    try {
      id = crypto.randomUUID();
    } catch {
      id = "";
    }
    if (!id || !PLAYER_ID_RE.test(id)) {
      id = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    }
    id = id.slice(0, 64);
    try {
      localStorage.setItem(PLAYER_ID_KEY, id);
    } catch {
      // ignore storage failure
    }
    return id;
  }

  const playerId = loadPlayerId();
  const coins = new Map(); // id -> { id, x, y, z, area, expiresAt, el, pending, pendingAt, nextTryAt }
  let leaderboard = [];
  let myScore = 0;
  let boardOpen = false;
  let netSocket = null;
  let netRetry = 0;
  let netRetryTimer = 0;

  // ---------------------------------------------------------------- styles
  const STYLE_ID = "coin-style";
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #coin-layer{position:fixed;inset:0;z-index:1;pointer-events:none;overflow:hidden}
      .coin-item{position:absolute;left:0;top:0;width:38px;height:38px;margin:-19px 0 0 -19px;display:none;
        align-items:center;justify-content:center;pointer-events:none;will-change:transform,opacity;perspective:420px}
      .coin-item .coin-disc{position:relative;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;
        font:900 17px/1 Arial,"Microsoft YaHei UI",sans-serif;color:#744600;text-shadow:0 1px 0 #fff6b3;
        background:radial-gradient(circle at 34% 28%,#fffbe0 0%,#ffe36a 36%,#f5b308 70%,#b96d00 100%);
        border:2px solid #fff1a1;box-shadow:0 2px 9px #5c3500aa,0 0 14px #ffd650cc,inset 0 -2px 4px #9a5b0099;
        animation:coinSpin 2.2s linear infinite}
      .coin-item .coin-disc:before{content:"";position:absolute;inset:4px;border-radius:50%;border:1px solid #b9770a88;
        box-shadow:inset 0 1px 2px #fff7c2cc}
      .coin-item .coin-disc:after{content:"";position:absolute;inset:-7px;border-radius:50%;
        background:radial-gradient(circle,#ffe36a55 0%,transparent 68%);z-index:-1}
      @keyframes coinSpin{0%{transform:rotateY(0deg)}100%{transform:rotateY(360deg)}}
      @media (pointer: coarse), (max-width: 740px) {
        .coin-item .coin-disc{box-shadow:0 1px 4px #5c3500aa,inset 0 -2px 3px #9a5b0088}
        .coin-item .coin-disc:after{display:none}
      }

      #actions #coin-hud{grid-column:1/-1;display:flex;align-items:center;justify-content:center;gap:6px;
        padding:7px 8px;border:1px solid #ffe08a99;border-radius:9px;
        background:linear-gradient(145deg,#173d4af0,#0e2a34f2);color:#fff6d6;
        font:700 13px/1.2 "Microsoft YaHei UI","PingFang SC",sans-serif;
        cursor:pointer;touch-action:manipulation;white-space:nowrap}
      #actions #coin-hud:hover{background:linear-gradient(145deg,#245566f5,#143642f5)}
      #coin-hud .coin-icon,#coin-touch-btn .coin-icon{flex:none;width:19px;height:19px;border-radius:50%;display:grid;place-items:center;
        font:900 11px/1 Arial,sans-serif;color:#744600;
        background:radial-gradient(circle at 34% 28%,#fffbe0,#ffe36a 42%,#f5b308 78%,#b96d00);
        border:1.5px solid #fff1a1;box-shadow:0 0 7px #ffd65088}
      #coin-hud .coin-score,#coin-touch-btn .coin-score{font-variant-numeric:tabular-nums;color:#ffe27a;font-size:14px}
      #coin-hud .coin-active{font-size:11px;font-weight:500;color:#aee3d8;border-left:1px solid #ffffff2e;padding-left:6px}
      #coin-hud .coin-hud-more{font-size:11px;font-weight:600;color:#9ed8cc}
      #coin-touch-btn{display:flex;align-items:center;justify-content:center;gap:6px;
        padding:8px 6px;border:1px solid #ffe08a99;border-radius:9px;
        background:linear-gradient(145deg,#173d4af0,#0e2a34f2);color:#fff6d6;
        font:700 12px/1.2 "Microsoft YaHei UI","PingFang SC",sans-serif;
        cursor:pointer;touch-action:manipulation;white-space:nowrap;width:100%}

      #coin-board{position:fixed;z-index:9;left:22px;top:194px;width:236px;max-width:calc(100vw - 24px);
        max-height:min(54vh,400px);overflow:auto;padding:12px 14px;border-radius:15px;
        background:#fcfffef7;border:1px solid #d6ece4;box-shadow:0 8px 30px #0b2a373d;color:#173c41;
        font:13px/1.5 "Microsoft YaHei UI","PingFang SC",sans-serif;overscroll-behavior:contain}
      #coin-board[hidden]{display:none!important}
      #coin-board header{display:flex;align-items:center;justify-content:space-between;gap:8px}
      #coin-board header strong{font-size:15px;color:#0d5c54;letter-spacing:.5px}
      #coin-board-close{flex:none;padding:2px 7px;border-radius:8px;font-size:18px;line-height:1.2;color:#53736f}
      #coin-board-close:hover{background:#e2f2ee}
      #coin-board-sub{margin:2px 0 8px;font-size:11px;color:#66807d}
      #coin-board-mine{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;
        padding:7px 10px;border-radius:10px;background:linear-gradient(135deg,#fff6d8,#ffecb0);color:#684600;
        font-size:12px;font-weight:700;border:1px solid #f5d782}
      #coin-board-mine b{font-size:16px;color:#a05f00;font-variant-numeric:tabular-nums}
      #coin-board-list{display:grid;gap:3px}
      .coin-row{display:grid;grid-template-columns:24px minmax(0,1fr) auto;align-items:center;gap:6px;
        padding:5px 7px;border-radius:8px;font-size:12px;border:1px solid transparent}
      .coin-row:nth-child(odd){background:#f3faf8}
      .coin-row .coin-rank{font-weight:800;color:#8a9c99;text-align:center;font-variant-numeric:tabular-nums}
      .coin-row.top1 .coin-rank{color:#c78500}.coin-row.top2 .coin-rank{color:#748b97}.coin-row.top3 .coin-rank{color:#a4642d}
      .coin-row .coin-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:#234c50}
      .coin-row .coin-points{font-weight:800;color:#0a7c6d;font-variant-numeric:tabular-nums}
      .coin-row.me{border-color:#f0c95b;background:#fff5d6}
      .coin-empty{padding:12px 4px;text-align:center;font-size:12px;color:#7c9490}
      body.touchMode #coin-board{left:var(--leftEdge);top:calc(var(--panelTop) + 86px)}
      @media(max-width:630px){body:not(.touchMode) #coin-board{left:12px;top:226px}}
      @media(max-height:550px){#coin-board{left:10px;top:98px;max-height:calc(100vh - 112px)}
        body.touchMode #coin-board{left:var(--leftEdge);top:calc(var(--topEdge) + 92px)}}
      .night #coin-board{background:#0c1c30f5;color:#e2eaf3;border-color:#294b67;box-shadow:0 8px 30px #02091380}
      .night #coin-board header strong{color:#ffdb96}
      .night #coin-board-close{color:#b6cadd}
      .night #coin-board-close:hover{background:#24445e}
      .night #coin-board-sub{color:#9fb9cd}
      .night #coin-board-mine{background:linear-gradient(135deg,#3a3217,#2a2512);color:#ffe4a3;border-color:#6f5a24}
      .night #coin-board-mine b{color:#ffd56e}
      .night .coin-row:nth-child(odd){background:#12283d}
      .night .coin-row .coin-name{color:#d8e8f4}
      .night .coin-row .coin-points{color:#8bf0dc}
      .night .coin-row.me{background:#1d4056;border-color:#7e6c34}

      #coin-toast{position:fixed;left:50%;top:24%;z-index:8;pointer-events:none;opacity:0;
        display:flex;align-items:center;gap:7px;padding:8px 18px;border-radius:999px;
        background:linear-gradient(135deg,#fff5cfed,#ffe18af0);border:1.5px solid #fff6c4;color:#6b4300;
        font:800 16px/1.2 "Microsoft YaHei UI","PingFang SC",sans-serif;letter-spacing:.5px;
        box-shadow:0 6px 24px #5a3b0a55,0 0 0 4px #ffe27a33;white-space:nowrap;transform:translate(-50%,-6px)}
      #coin-toast.show{animation:coinToast 1.55s ease-out forwards}
      @keyframes coinToast{0%{opacity:0;transform:translate(-50%,6px) scale(.86)}
        12%{opacity:1;transform:translate(-50%,0) scale(1.04)}22%{transform:translate(-50%,0) scale(1)}
        72%{opacity:1;transform:translate(-50%,-10px) scale(1)}100%{opacity:0;transform:translate(-50%,-34px) scale(.96)}}
    `;
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------- sound
  let audioCtx = null;
  let soundPlays = 0;
  let soundStarted = 0;

  function getAudioContext() {
    if (audioCtx) return audioCtx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      audioCtx = new AC();
    } catch {
      audioCtx = null;
    }
    return audioCtx;
  }

  function unlockAudio() {
    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  }
  for (const eventName of ["pointerdown", "touchstart", "keydown", "click"]) {
    window.addEventListener(eventName, unlockAudio, { capture: true, passive: true });
  }

  function scheduleCoinChime(ctx) {
    soundStarted += 1;
    const base = ctx.currentTime + 0.01;
    const master = ctx.createGain();
    master.gain.value = 0.34;
    master.connect(ctx.destination);
    // 轻快的两段上行动机（B5 → E6）+ 高音泛音，听感像吃金币。
    const parts = [
      { freq: 987.77, at: 0, dur: 0.1, type: "triangle", vol: 0.55 },
      { freq: 1318.51, at: 0.07, dur: 0.32, type: "triangle", vol: 0.95 },
      { freq: 2637.02, at: 0.07, dur: 0.2, type: "sine", vol: 0.16 },
    ];
    for (const part of parts) {
      const start = base + part.at;
      const end = start + part.dur;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = part.type;
      osc.frequency.setValueAtTime(part.freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(part.vol, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(end + 0.03);
    }
    window.setTimeout(() => {
      try {
        master.disconnect();
      } catch {
        // ignore
      }
    }, 800);
  }

  function playCoinSound() {
    soundPlays += 1;
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().then(() => scheduleCoinChime(ctx)).catch(() => {});
    } else {
      scheduleCoinChime(ctx);
    }
  }

  // ---------------------------------------------------------------- DOM
  let layer = null;
  let hud = null;
  let hudScore = null;
  let hudActive = null;
  let touchCoinBtn = null;
  let board = null;
  let boardSub = null;
  let boardMine = null;
  let boardList = null;
  let toast = null;
  let toastTimer = 0;

  function makeCoinEl() {
    const el = document.createElement("div");
    el.className = "coin-item";
    el.setAttribute("aria-hidden", "true");
    const disc = document.createElement("div");
    disc.className = "coin-disc";
    disc.textContent = "¥";
    el.appendChild(disc);
    return el;
  }

  function ensureDom() {
    ensureStyle();
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "coin-layer";
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "coin-toast";
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      document.body.appendChild(toast);
    }
    if (!hud) {
      hud = document.createElement("button");
      hud.id = "coin-hud";
      hud.type = "button";
      hud.title = "查看校园金币榜";
      hud.setAttribute("aria-expanded", "false");
      hud.innerHTML =
        '<span class="coin-icon" aria-hidden="true">¥</span>' +
        '<span>金币</span><b class="coin-score">0</b>' +
        '<span class="coin-active">场上 0</span>' +
        '<span class="coin-hud-more">榜单 ▾</span>';
      hud.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleBoard();
      });
      const actionsEl = document.getElementById("actions");
      if (actionsEl) actionsEl.appendChild(hud);
      else document.body.appendChild(hud);
      hudScore = hud.querySelector(".coin-score");
      hudActive = hud.querySelector(".coin-active");
    }
    if (!board) {
      board = document.createElement("section");
      board.id = "coin-board";
      board.setAttribute("aria-label", "校园金币榜");
      board.hidden = true;

      const header = document.createElement("header");
      const title = document.createElement("strong");
      title.textContent = "🪙 校园金币榜";
      const close = document.createElement("button");
      close.id = "coin-board-close";
      close.type = "button";
      close.setAttribute("aria-label", "关闭金币榜");
      close.textContent = "×";
      close.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        setBoardOpen(false);
      });
      header.append(title, close);

      boardSub = document.createElement("div");
      boardSub.id = "coin-board-sub";
      boardMine = document.createElement("div");
      boardMine.id = "coin-board-mine";
      boardList = document.createElement("div");
      boardList.id = "coin-board-list";

      board.append(header, boardSub, boardMine, boardList);
      document.body.appendChild(board);
    }
    renderHud();
    if (boardOpen) renderBoard();
  }

  function renderHud() {
    if (hudScore) hudScore.textContent = String(myScore);
    if (hudActive) hudActive.textContent = `场上 ${coins.size}`;
    const ts = document.querySelector("#coin-touch-btn .coin-score");
    if (ts) ts.textContent = String(myScore);
  }

  function ensureTouchCoinBtn() {
    const opts = document.querySelector("#touchMenu #touchOptions");
    if (!opts || document.getElementById("coin-touch-btn")) return;
    const btn = document.createElement("button");
    btn.id = "coin-touch-btn";
    btn.type = "button";
    btn.innerHTML = '<span class="coin-icon" aria-hidden="true">¥</span><span>金币</span><b class="coin-score">0</b><span>· 榜单 ▾</span>';
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleBoard();
    });
    opts.appendChild(btn);
    touchCoinBtn = btn;
    renderHud();
  }

  function renderBoard() {
    if (!board || !boardList) return;
    boardSub.textContent = `场上 ${coins.size} 枚 · 走近自动拾取，每枚 +1`;
    boardMine.textContent = "";
    const mineLabel = document.createElement("span");
    mineLabel.textContent = "我的金币";
    const mineValue = document.createElement("b");
    mineValue.textContent = String(myScore);
    boardMine.append(mineLabel, mineValue);

    const ownName = document.getElementById("liveName")?.textContent?.trim() || "";
    boardList.textContent = "";
    if (!leaderboard.length) {
      const empty = document.createElement("div");
      empty.className = "coin-empty";
      empty.textContent = "还没有人捡到金币，快去校园里找找吧～";
      boardList.appendChild(empty);
      return;
    }
    leaderboard.forEach((entry, index) => {
      const [name, score] = entry;
      const row = document.createElement("div");
      row.className = `coin-row top${index + 1}`;
      if (ownName && name === ownName) row.classList.add("me");
      const rank = document.createElement("span");
      rank.className = "coin-rank";
      rank.textContent = String(index + 1);
      const nameEl = document.createElement("span");
      nameEl.className = "coin-name";
      nameEl.textContent = String(name);
      const points = document.createElement("span");
      points.className = "coin-points";
      points.textContent = String(score);
      row.append(rank, nameEl, points);
      boardList.appendChild(row);
    });
  }

  function setBoardOpen(open) {
    boardOpen = Boolean(open);
    if (!board) return;
    board.hidden = !boardOpen;
    hud?.setAttribute("aria-expanded", boardOpen ? "true" : "false");
    touchCoinBtn?.setAttribute("aria-expanded", boardOpen ? "true" : "false");
    if (boardOpen) renderBoard();
  }

  function toggleBoard() {
    setBoardOpen(!boardOpen);
  }

  function showToast(area) {
    if (!toast) return;
    const areaText = String(area || "").trim();
    toast.textContent = areaText ? `🪙 +1 · ${areaText}` : "🪙 +1";
    toast.classList.remove("show");
    void toast.offsetWidth;
    toast.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("show"), 1700);
  }

  // ---------------------------------------------------------------- coin state
  let mapRefreshTimer = 0;
  function refreshMapMarkers() {
    if (mapRefreshTimer) return;
    mapRefreshTimer = window.setTimeout(() => {
      mapRefreshTimer = 0;
      try {
        window.__campusMapRefresh?.();
      } catch {
        // ignore map refresh failures
      }
    }, 60);
  }

  function addCoin(data) {
    const id = Number(data.id);
    if (!Number.isFinite(id) || coins.has(id)) return;
    const x = Number(data.x);
    const y = Number(data.y);
    const z = Number(data.z);
    if (![x, y, z].every(Number.isFinite)) return;
    coins.set(id, {
      id,
      x,
      y,
      z,
      area: String(data.area || ""),
      expiresAt: Date.now() + Math.max(0, Number(data.remainingMs) || 0),
      el: null,
      shown: false,
      lastOpacity: -1,
      pending: false,
      pendingAt: 0,
      nextTryAt: 0,
    });
    renderHud();
    if (boardOpen) renderBoard();
    refreshMapMarkers();
    ensureLoop();
  }

  function removeCoin(id) {
    const coin = coins.get(id);
    if (!coin) return;
    coin.el?.remove();
    coins.delete(id);
    renderHud();
    if (boardOpen) renderBoard();
    refreshMapMarkers();
  }

  function clearCoins() {
    for (const coin of coins.values()) coin.el?.remove();
    coins.clear();
    refreshMapMarkers();
  }

  function handleState(payload) {
    ensureDom();
    clearCoins();
    const list = Array.isArray(payload[1]) ? payload[1] : [];
    for (const item of list) {
      if (!Array.isArray(item) || item.length < 5) continue;
      addCoin({
        id: item[0],
        x: item[1],
        y: item[2],
        z: item[3],
        remainingMs: item[4],
        area: item[5] || "",
      });
    }
    leaderboard = Array.isArray(payload[2]) ? payload[2] : [];
    myScore = Math.max(0, Number(payload[3]) || 0);
    renderHud();
    if (boardOpen) renderBoard();
  }

  // ---------------------------------------------------------------- network
  function scheduleNetReconnect() {
    window.clearTimeout(netRetryTimer);
    const restarting = Date.now() < (window.__campusRestartHintUntil || 0);
    const delay = restarting ? 220 : Math.min(8000, 600 * 2 ** Math.min(netRetry, 4));
    if (restarting) netRetry = 0;
    else netRetry += 1;
    netRetryTimer = window.setTimeout(connectNet, delay);
  }

  let lastSendOk = null;
  let lastSendPayload = "";
  let lastSendAt = 0;
  function sendToServer(payload) {
    let ok = false;
    if (!netSocket || netSocket.readyState !== WebSocket.OPEN) {
      ok = false;
    } else {
      try {
        ok = netSocket.send(JSON.stringify(payload)) !== false;
      } catch {
        ok = false;
      }
    }
    if (payload[0] === "coin_collect") {
      lastSendOk = ok;
      lastSendPayload = JSON.stringify(payload);
      lastSendAt = Date.now();
    }
    return ok;
  }

  function connectNet() {
    if (!/^https?:$/.test(location.protocol)) return;
    if (netSocket && (netSocket.readyState === WebSocket.OPEN || netSocket.readyState === WebSocket.CONNECTING)) return;
    try {
      netSocket = window.__campusNet
        ? window.__campusNet.connect("fun")
        : new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/campus/ws`);
    } catch {
      scheduleNetReconnect();
      return;
    }
    netSocket.onopen = () => {
      netRetry = 0;
      sendToServer(["coin_who", playerId]);
    };
    netSocket.onmessage = (message) => {
      if (typeof message.data !== "string") return;
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      if (!Array.isArray(payload)) return;
      const kind = payload[0];
      if (kind === "room_info" && payload[2] !== "free") clearCoins();
      if (kind === "coin_state") {
        handleState(payload);
      } else if (kind === "coin_spawn") {
        ensureDom();
        addCoin({
          id: payload[1],
          x: payload[2],
          y: payload[3],
          z: payload[4],
          remainingMs: payload[5],
          area: payload[6] || "",
        });
      } else if (kind === "coin_remove") {
        const coinId = Number(payload[1]);
        removeCoin(coinId);
        if (payload[2] === playerId) {
          myScore = Math.max(myScore, Number(payload[4]) || 0);
          renderHud();
          showToast(payload[5] || "");
          playCoinSound();
        }
      } else if (kind === "coin_board") {
        leaderboard = Array.isArray(payload[1]) ? payload[1] : [];
        if (boardOpen) renderBoard();
      } else if (kind === "coin_error") {
        const reason = payload[1];
        const coinId = Number(payload[2]);
        const coin = coins.get(coinId);
        if (reason === "gone") {
          removeCoin(coinId);
        } else if (coin) {
          coin.pending = false;
          const now = Date.now();
          if (reason === "too_far") coin.nextTryAt = now + 1200;
          else if (reason === "not_joined" || reason === "no_position") coin.nextTryAt = now + 1500;
          else if (reason === "no_player_id") {
            coin.nextTryAt = now + 800;
            sendToServer(["coin_who", playerId]);
          }
        }
      }
    };
    netSocket.onerror = () => {
      try {
        netSocket?.close();
      } catch {
        // ignore
      }
    };
    netSocket.onclose = () => {
      netSocket = null;
      scheduleNetReconnect();
    };
  }

  // ---------------------------------------------------------------- loop
  function currentPlayer() {
    if (!window.__campusWorld?.getPlayer) return null;
    const cover = document.getElementById("cover");
    if (cover && cover.isConnected && !cover.hidden && getComputedStyle(cover).display !== "none") return null;
    try {
      return window.__campusWorld.getPlayer();
    } catch {
      return null;
    }
  }

  function hideCoinEl(coin) {
    if (!coin.shown) return;
    if (coin.el) coin.el.style.display = "none";
    coin.shown = false;
  }

  function renderCoins(now) {
    if (!coins.size) return;
    const world = window.__campusWorld;
    if (!world?.project) return;
    const player = currentPlayer();
    const px = player?.position?.[0];
    const pz = player?.position?.[2];
    const hasPos = Number.isFinite(px) && Number.isFinite(pz);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    for (const coin of coins.values()) {
      if (now > coin.expiresAt + 800) {
        hideCoinEl(coin);
        continue;
      }
      // 先按水平距离剔除远处金币，避免对全场最多 50 个金币逐个做 3D 投影。
      let distance = 30;
      if (hasPos) {
        distance = Math.hypot(px - coin.x, pz - coin.z);
        if (distance > MAX_RENDER_DIST_M) {
          hideCoinEl(coin);
          continue;
        }
      }
      const bob = Math.sin(now / 360 + coin.id * 1.7) * 0.09;
      const screen = world.project(coin.x, coin.y + COIN_HOVER_M + bob, coin.z);
      if (!screen || !screen.visible ||
          screen.x < -60 || screen.x > vw + 60 || screen.y < -60 || screen.y > vh + 60) {
        hideCoinEl(coin);
        continue;
      }
      // 只有真正进入视野的金币才创建 DOM，减少手机端节点数量和合成压力。
      if (!coin.el) {
        if (!layer) {
          ensureDom();
          if (!layer) continue;
        }
        coin.el = makeCoinEl();
        coin.shown = false;
        coin.lastOpacity = -1;
        layer.appendChild(coin.el);
      }
      if (!coin.shown) {
        coin.el.style.display = "flex";
        coin.shown = true;
      }
      const scale = Math.max(0.55, Math.min(1.15, 16 / Math.max(6, distance) + 0.35));
      const opacity = Math.max(0.5, Math.min(1, 1.25 - distance / 150));
      const roundedOpacity = Math.round(opacity * 20) / 20;
      if (roundedOpacity !== coin.lastOpacity) {
        coin.lastOpacity = roundedOpacity;
        coin.el.style.opacity = roundedOpacity.toFixed(2);
      }
      coin.el.style.transform = `translate3d(${screen.x.toFixed(1)}px,${screen.y.toFixed(1)}px,0) scale(${scale.toFixed(2)})`;
    }
  }

  function tryPickup(now) {
    if (!coins.size) return;
    pickupChecks += 1;
    const player = currentPlayer();
    if (!player) {
      pickupSkips += 1;
      return;
    }
    const [px, py, pz] = player.position || [];
    if (![px, py, pz].every(Number.isFinite)) return;
    for (const coin of coins.values()) {
      if (coin.pending && now - coin.pendingAt > 1800) coin.pending = false;
      if (coin.pending || now < coin.nextTryAt) continue;
      if (Math.abs(py - coin.y) > PICKUP_VERTICAL_M) continue;
      const distance = Math.hypot(px - coin.x, pz - coin.z);
      if (distance > PICKUP_TRIGGER_M) continue;
      coin.pending = true;
      coin.pendingAt = now;
      const sent = sendToServer(["coin_collect", coin.id]);
      pickupSends += 1;
      if (!sent) {
        coin.pending = false;
        coin.nextTryAt = now + 800;
      }
    }
  }

  let frameCount = 0;
  let lastFrameError = "";
  let pickupChecks = 0;
  let pickupSends = 0;
  let pickupSkips = 0;
  let loopTimer = 0;

  function ensureLoop() {
    if (loopTimer || !coins.size) return;
    loopTimer = window.setTimeout(frame, 0);
  }

  function frame() {
    loopTimer = 0;
    frameCount += 1;
    const now = Date.now();
    try {
      if (coins.size) {
        renderCoins(now);
        tryPickup(now);
      }
    } catch (error) {
      lastFrameError = String(error?.stack || error);
    }
    if (coins.size) {
      loopTimer = window.setTimeout(frame, COIN_TICK_MS);
    }
  }

  function boot() {
    ensureDom();
    connectNet();
    ensureLoop();
    window.setInterval(ensureTouchCoinBtn, 600);
    ensureTouchCoinBtn();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }

  window.__campusCoins = {
    playerId,
    playCoinSound,
    openBoard: () => setBoardOpen(true),
    closeBoard: () => setBoardOpen(false),
    refresh: () => sendToServer(["coin_who", playerId]),
    state: () => ({
      myScore,
      leaderboard,
      activeCount: coins.size,
      coins: [...coins.values()].map((coin) => ({
        id: coin.id,
        x: coin.x,
        y: coin.y,
        z: coin.z,
        area: coin.area,
      })),
      connected: Boolean(netSocket && netSocket.readyState === WebSocket.OPEN),
      boardOpen,
      soundPlays,
      soundStarted,
      audioState: audioCtx ? audioCtx.state : "none",
      frameCount,
      lastFrameError,
      pickupChecks,
      pickupSends,
      pickupSkips,
      lastSendOk,
      lastSendPayload,
      lastSendAt,
    }),
  };
})();
