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
        right: 22px;
        top: 480px;
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 4px 10px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, .16);
        background: rgba(10, 34, 44, .72);
        color: #e8f7f2;
        font: 600 12px/1.3 "Microsoft YaHei UI", "PingFang SC", sans-serif;
        white-space: nowrap;
        pointer-events: none;
        box-shadow: 0 2px 9px rgba(0, 20, 30, .26);
        text-shadow: 0 1px 2px rgba(0, 0, 0, .35);
        font-variant-numeric: tabular-nums;
      }
      #status-hud .status-sep { opacity: .45; }
      #status-hud .status-ok { color: #9ff5c0; }
      #status-hud .status-warn { color: #ffd166; }
      #status-hud .status-bad { color: #ff8a7a; }
      @media (max-width: 520px) {
        #status-hud { padding: 3px 8px; font-size: 11px; gap: 5px; }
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
    const map = document.getElementById("tourMap");
    const rect = map?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      hud.style.visibility = box && box.hidden ? "hidden" : "visible";
      hud.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`;
      const top = Math.max(8, Math.min(window.innerHeight - 58, Math.round(rect.bottom + 8)));
      hud.style.top = `${top}px`;
    } else {
      hud.style.visibility = "visible";
      hud.style.right = "20px";
      hud.style.top = "82px";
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
