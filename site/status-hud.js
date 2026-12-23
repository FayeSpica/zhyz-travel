/*
 * 右上角轻量状态条：显示实时 FPS 与 WebSocket 往返延迟。
 * 位置自动放在右上角小地图下方，不覆盖现有工具栏/地图；开销约每 500ms 更新一次文字。
 */
(() => {
  "use strict";
  if (window.__statusHud) return;

  const STYLE_ID = "status-hud-style";
  let hud = null;
  let fpsEl = null;
  let pingEl = null;
  let frames = 0;
  let lastFpsAt = performance.now();
  let currentFps = 60;
  let currentPing = null;
  let pendingPing = null;
  let netSocket = null;
  let netRetry = 0;
  let netRetryTimer = 0;
  let pingTimer = 0;

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #status-hud {
        position: fixed;
        z-index: 7;
        left: 26px;
        top: 88px;
        display: flex;
        align-items: center;
        gap: 5px;
        padding: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        box-shadow: none;
        color: #e8f7f2;
        font: 600 11px/1.2 "Microsoft YaHei UI", "PingFang SC", sans-serif;
        white-space: nowrap;
        pointer-events: none;
        text-shadow: 0 1px 2px rgba(0, 0, 0, .6);
        font-variant-numeric: tabular-nums;
        opacity: .55;
      }
      #status-hud .status-sep { opacity: .45; }
      #status-hud .status-ok { color: #9ff5c0; }
      #status-hud .status-warn { color: #ffd166; }
      #status-hud .status-bad { color: #ff8a7a; }
      @media (max-width: 520px) {
        #status-hud { font-size: 10px; gap: 4px; }
      }
    `;
    document.head.appendChild(style);
  }

  function ensureHud() {
    if (hud && hud.isConnected) return;
    ensureStyle();
    hud = document.createElement("div");
    hud.id = "status-hud";
    hud.setAttribute("aria-hidden", "true");
    fpsEl = document.createElement("span");
    fpsEl.textContent = "FPS --";
    const sep = document.createElement("span");
    sep.className = "status-sep";
    sep.textContent = "·";
    pingEl = document.createElement("span");
    pingEl.textContent = "延迟 --";
    hud.append(fpsEl, sep, pingEl);
    document.body.appendChild(hud);
    positionHud();
  }

  function positionHud() {
    if (!hud) return;
    const box = document.getElementById("tourBox");
    if (box?.classList.contains("map-expanded")) {
      hud.style.visibility = "hidden";
      return;
    }
    const isVisible = (el) => {
      if (!el) return false;
      const cs = window.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const lookBtn = document.getElementById("lookBtn");
    const touchBar = document.getElementById("touchBar");
    const walkHeader = document.getElementById("walkHeader");
    const head = document.getElementById("head");
    let anchor = null;
    if (isVisible(lookBtn)) anchor = lookBtn;
    else if (isVisible(touchBar)) anchor = touchBar;
    else if (isVisible(walkHeader)) anchor = walkHeader;
    else if (isVisible(head)) anchor = head;
    hud.style.visibility = "visible";
    hud.style.right = "auto";
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      hud.style.left = `${Math.max(8, Math.round(rect.left))}px`;
      hud.style.top = `${Math.round(rect.bottom + 6)}px`;
    } else {
      hud.style.left = "22px";
      hud.style.top = "86px";
    }
  }

  function toneClass(value, warnAt, badAt, lowerIsBad) {
    if (value == null) return "";
    if (lowerIsBad) {
      if (value < badAt) return "status-bad";
      if (value < warnAt) return "status-warn";
      return "status-ok";
    }
    if (value > badAt) return "status-bad";
    if (value > warnAt) return "status-warn";
    return "status-ok";
  }

  function renderStats() {
    if (!fpsEl || !pingEl) return;
    fpsEl.textContent = `FPS ${currentFps}`;
    fpsEl.className = toneClass(currentFps, 45, 30, true);
    if (currentPing == null) {
      pingEl.textContent = "延迟 --";
      pingEl.className = "";
    } else {
      pingEl.textContent = `延迟 ${Math.round(currentPing)}ms`;
      pingEl.className = toneClass(currentPing, 120, 260, false);
    }
    positionHud();
  }

  function fpsLoop() {
    frames += 1;
    window.requestAnimationFrame(fpsLoop);
  }

  function sendPing() {
    if (!netSocket || netSocket.readyState !== WebSocket.OPEN) return;
    const token = performance.now();
    pendingPing = { token, at: token };
    try {
      netSocket.send(JSON.stringify(["ping", token]));
    } catch {
      pendingPing = null;
    }
  }

  function scheduleNetReconnect() {
    window.clearTimeout(netRetryTimer);
    const restarting = Date.now() < (window.__campusRestartHintUntil || 0);
    const delay = restarting ? 220 : Math.min(8000, 600 * 2 ** Math.min(netRetry, 4));
    if (restarting) netRetry = 0;
    else netRetry += 1;
    netRetryTimer = window.setTimeout(connectNet, delay);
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
      sendPing();
    };
    netSocket.onmessage = (message) => {
      if (typeof message.data !== "string") return;
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      if (Array.isArray(payload) && payload[0] === "pong" && pendingPing && payload[1] === pendingPing.token) {
        const rtt = performance.now() - pendingPing.at;
        pendingPing = null;
        if (Number.isFinite(rtt) && rtt >= 0) {
          currentPing = currentPing == null ? rtt : currentPing * 0.72 + rtt * 0.28;
          renderStats();
        }
      }
    };
    netSocket.onerror = () => {
      try { netSocket?.close(); } catch { /* ignore */ }
    };
    netSocket.onclose = () => {
      netSocket = null;
      pendingPing = null;
      currentPing = null;
      renderStats();
      scheduleNetReconnect();
    };
  }

  function boot() {
    ensureHud();
    connectNet();
    fpsLoop();
    window.addEventListener("resize", positionHud);
    document.addEventListener("visibilitychange", () => {
      frames = 0;
      lastFpsAt = performance.now();
      if (!document.hidden) {
        positionHud();
        sendPing();
      }
    });
    window.setInterval(() => {
      if (document.hidden) {
        lastFpsAt = performance.now();
        frames = 0;
        return;
      }
      const now = performance.now();
      const elapsed = now - lastFpsAt;
      if (elapsed > 50) {
        currentFps = Math.max(0, Math.round((frames * 1000) / elapsed));
        frames = 0;
        lastFpsAt = now;
        renderStats();
      }
    }, 500);
    window.setInterval(() => {
      if (!document.hidden) sendPing();
    }, 2000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }

  window.__statusHud = {
    refresh: renderStats,
    state: () => ({ fps: currentFps, ping: currentPing, connected: Boolean(netSocket && netSocket.readyState === WebSocket.OPEN) }),
  };
})();
