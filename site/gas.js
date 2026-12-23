/*
 * 未名气体尾迹道具：
 *   - 点击「未名气体」或按 Q 切换开关，开启后在移动时由服务器按轨迹采样气体点
 *   - 所有玩家共享同一份毒气点，客户端用预渲染云团精灵 + 对象池绘制（高性能）
 *   - 单点存在约 4.2 秒，扩散并淡出；超过 50 米直接忽略
 *   - 进入其他玩家的毒气范围时提示「你中毒了」
 */
(() => {
  "use strict";
  if (window.__gas) return;

  const GAS_TTL_S = 4.2;
  const FX_MAX_DISTANCE_M = 50;
  const MAX_SEGMENTS = 160;
  const POISON_RADIUS_M = 1.3;
  const POISON_COOLDOWN_MS = 1600;
  const TAU = Math.PI * 2;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const coarsePointer = window.matchMedia?.("(pointer: coarse)")?.matches === true;
  const MAX_PUFFS = coarsePointer ? 96 : 150;
  const DRAW_MIN_MS = coarsePointer ? 33 : 0;
  const PUFFS_PER_SEGMENT = 2;

  const segments = [];
  const buttons = [];
  let active = false;
  let netSocket = null;
  let netRetry = 0;
  let netRetryTimer = 0;
  let canvas = null;
  let ctx = null;
  let sprites = null;
  let playerMask = null;
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let rafId = 0;
  let lastDraw = 0;
  let poisonOverlay = null;
  let poisonTimer = 0;
  let poisonCooldownUntil = 0;
  let lastGasDamageAt = 0;
  const debug = { received: 0, maxPuffs: 0 };

  function seeded(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // ---------------------------------------------------------------- styles
  const STYLE_ID = "gas-style";
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #gas-fx {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        pointer-events: none;
        z-index: 48;
        display: none;
      }
      .fc-launch.gas-btn {
        background: linear-gradient(155deg, #4ea038, #256b24) !important;
        color: #f3ffe6 !important;
        text-shadow: 0 1px 1px #12380f;
      }
      .fc-launch.gas-btn:hover {
        background: linear-gradient(155deg, #62b548, #1e5a1e) !important;
        color: #fff !important;
      }
      #fc-touch-dock .fc-launch.gas-btn {
        background: linear-gradient(155deg, #5cb344, #256b24) !important;
      }
      #fc-touch-dock .fc-launch.gas-btn .fc-label {
        font-size: 9px;
      }
      #gas-poison-overlay {
        position: fixed;
        inset: 0;
        z-index: 56;
        pointer-events: none;
        opacity: 0;
        box-shadow: inset 0 0 0 6px rgba(126, 210, 74, .82), inset 0 0 95px rgba(80, 160, 40, .46);
      }
      #gas-poison-overlay.show {
        animation: gasPoisonFade 1.15s ease-out forwards;
      }
      #gas-poison-overlay .gas-poison-text {
        position: absolute;
        left: 50%;
        top: 22%;
        transform: translateX(-50%);
        padding: 8px 22px;
        border-radius: 14px;
        background: rgba(38, 86, 22, .84);
        border: 1px solid rgba(190, 255, 140, .78);
        color: #f3ffe6;
        font: 800 clamp(18px, 3.2vw, 24px) / 1.4 "Microsoft YaHei UI", "PingFang SC", sans-serif;
        letter-spacing: 2px;
        white-space: nowrap;
        box-shadow: 0 6px 24px #1b3d0f80;
        text-shadow: 0 2px 6px #17310d;
      }
      @keyframes gasPoisonFade {
        0% { opacity: 0; }
        12% { opacity: 1; }
        68% { opacity: .82; }
        100% { opacity: 0; }
      }
    `;
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------- helpers
  function currentPlayer() {
    try {
      return window.__campusWorld?.getPlayer?.() || null;
    } catch {
      return null;
    }
  }

  function currentPlayerName() {
    const element = document.getElementById("liveName");
    return element?.textContent?.trim() || "我";
  }

  function notify(text) {
    try {
      window.__firecracker?.notify?.(text);
    } catch {
      // ignore
    }
  }

  function withinFxRange(x, z) {
    const player = currentPlayer();
    if (!player) return true;
    return Math.hypot(x - player.position[0], z - player.position[2]) <= FX_MAX_DISTANCE_M;
  }

  function projectWorld(point) {
    try {
      const screen = window.__campusWorld?.project?.(point[0], point[1], point[2]);
      if (!screen || !screen.visible) return null;
      return screen;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- sprites
  function buildSprites() {
    if (sprites) return sprites;
    sprites = [];
    for (let variant = 0; variant < 3; variant += 1) {
      const c = document.createElement("canvas");
      c.width = 128;
      c.height = 128;
      const g = c.getContext("2d");
      const rng = seeded(9173 + variant * 7919);
      for (let i = 0; i < 8; i += 1) {
        const cx = 64 + (rng() - 0.5) * 46;
        const cy = 64 + (rng() - 0.5) * 46;
        const r = 20 + rng() * 26;
        const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        const pick = rng();
        if (pick < 0.42) {
          grad.addColorStop(0, "rgba(200,255,120,0.72)");
          grad.addColorStop(0.45, "rgba(122,214,82,0.52)");
          grad.addColorStop(1, "rgba(48,120,38,0)");
        } else if (pick < 0.78) {
          grad.addColorStop(0, "rgba(150,235,95,0.68)");
          grad.addColorStop(0.5, "rgba(78,168,58,0.44)");
          grad.addColorStop(1, "rgba(28,78,28,0)");
        } else {
          grad.addColorStop(0, "rgba(92,156,52,0.58)");
          grad.addColorStop(1, "rgba(24,62,22,0)");
        }
        g.fillStyle = grad;
        g.beginPath();
        g.arc(cx, cy, r, 0, TAU);
        g.fill();
      }
      sprites.push(c);
    }
    if (!playerMask) {
      playerMask = document.createElement("canvas");
      playerMask.width = 128;
      playerMask.height = 128;
      const m = playerMask.getContext("2d");
      const grad = m.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, "rgba(0,0,0,1)");
      grad.addColorStop(0.58, "rgba(0,0,0,0.96)");
      grad.addColorStop(0.82, "rgba(0,0,0,0.5)");
      grad.addColorStop(1, "rgba(0,0,0,0)");
      m.fillStyle = grad;
      m.fillRect(0, 0, 128, 128);
    }
    return sprites;
  }

  // ---------------------------------------------------------------- overlay
  function ensureCanvas() {
    buildSprites();
    if (!canvas || !canvas.isConnected) {
      canvas = document.createElement("canvas");
      canvas.id = "gas-fx";
      canvas.setAttribute("aria-hidden", "true");
      document.body.appendChild(canvas);
      ctx = canvas.getContext("2d");
    }
    const dpr = Math.min(window.devicePixelRatio || 1, coarsePointer ? 1.25 : 1.5);
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    const width = Math.max(1, Math.floor(viewW * dpr));
    const height = Math.max(1, Math.floor(viewH * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    canvas.style.display = "block";
    return ctx;
  }

  function showPoisonOverlay() {
    if (!poisonOverlay || !poisonOverlay.isConnected) {
      poisonOverlay = document.createElement("div");
      poisonOverlay.id = "gas-poison-overlay";
      poisonOverlay.setAttribute("aria-hidden", "true");
      const text = document.createElement("div");
      text.className = "gas-poison-text";
      text.textContent = "你吸入了未名气体";
      poisonOverlay.appendChild(text);
      document.body.appendChild(poisonOverlay);
    }
    poisonOverlay.classList.remove("show");
    void poisonOverlay.offsetWidth;
    poisonOverlay.classList.add("show");
    window.clearTimeout(poisonTimer);
    poisonTimer = window.setTimeout(() => poisonOverlay?.classList.remove("show"), 1200);
  }

  function punchPlayerHole(context) {
    const player = currentPlayer();
    if (!player || !playerMask) return;
    let height = 1.35;
    try {
      const metrics = window.__firecracker?.modelMetrics?.();
      if (metrics && Number.isFinite(metrics.height) && metrics.height > 0.2) {
        height = metrics.height;
      }
    } catch {
      // ignore metrics failure
    }
    const pos = player.position;
    const feet = projectWorld(pos);
    const head = projectWorld([pos[0], pos[1] + height, pos[2]]);
    if (!feet || !head) return;
    const screenH = Math.hypot(feet.x - head.x, feet.y - head.y);
    if (!Number.isFinite(screenH) || screenH < 10 || screenH > viewH * 1.6) return;
    const cx = (feet.x + head.x) / 2;
    const cy = (feet.y + head.y) / 2;
    const rx = Math.max(screenH * 0.4, 10);
    const ry = Math.max(screenH * 0.62, 14);
    if (cx + rx < 0 || cx - rx > viewW || cy + ry < 0 || cy - ry > viewH) return;
    context.save();
    context.globalCompositeOperation = "destination-out";
    context.globalAlpha = 0.94;
    context.drawImage(playerMask, cx - rx, cy - ry, rx * 2, ry * 2);
    context.restore();
  }

  function checkPoison(player, now) {
    if (!player || !segments.length) return;
    const ownName = currentPlayerName();
    const px = player.position[0];
    const py = player.position[1];
    const pz = player.position[2];
    const radiusSq = POISON_RADIUS_M * POISON_RADIUS_M;
    for (const seg of segments) {
      if (seg.ownerName === ownName) continue;
      if (Math.abs(seg.y - py) > 2.5) continue;
      const dx = seg.x - px;
      const dz = seg.z - pz;
      if (dx * dx + dz * dz <= radiusSq) {
        // 未名气体持续微弱扣血：每 0.5s 扣 1（2HP/s）
        if (now - lastGasDamageAt >= 500) {
          lastGasDamageAt = now;
          window.__campusHealth?.damage?.(1, "gas", seg.ownerName);
        }
        if (now >= poisonCooldownUntil) {
          poisonCooldownUntil = now + POISON_COOLDOWN_MS;
          showPoisonOverlay();
        }
        return;
      }
    }
  }

  // ---------------------------------------------------------------- segments
  function segmentPuffs(seg) {
    const puffs = [];
    for (let i = 0; i < PUFFS_PER_SEGMENT; i += 1) {
      const rng = seeded(Math.imul(seg.id + 1, 73856093) ^ Math.imul(seg.seq + 1, 19349663) ^ Math.imul(i + 1, 83492791));
      const angle = rng() * TAU;
      const dist = 0.14 + rng() * 0.36;
      puffs.push({
        ox: Math.cos(angle) * dist,
        oz: Math.sin(angle) * dist,
        oy: 0.08 + rng() * 0.22,
        radius: 0.48 + rng() * 0.32,
        sprite: Math.floor(rng() * 3),
        rot: rng() * TAU,
        rotSpeed: (rng() - 0.5) * 0.34,
        alpha: 0.5 + rng() * 0.18,
      });
    }
    return puffs;
  }

  function trimSegments() {
    while (segments.length > MAX_SEGMENTS || segments.length * PUFFS_PER_SEGMENT > MAX_PUFFS) {
      segments.shift();
    }
  }

  function addSegment(id, ownerId, ownerName, x, y, z, remainingMs, seq) {
    const segId = Number(id);
    if (!Number.isFinite(segId)) return;
    if (segments.some((seg) => seg.id === segId)) return;
    const sx = Number(x);
    const sy = Number(y);
    const sz = Number(z);
    if (![sx, sy, sz].every(Number.isFinite)) return;
    if (!withinFxRange(sx, sz)) return;
    const remain = Math.max(0, Number(remainingMs));
    if (remain <= 0) return;
    const now = performance.now();
    const seg = {
      id: segId,
      ownerId: Number(ownerId) || 0,
      ownerName: String(ownerName || "").slice(0, 24),
      x: sx,
      y: sy,
      z: sz,
      seq: Number(seq) || 0,
      // bornAt 用完整 TTL 反推，快照补发的旧毒气也能正确扩散淡出。
      bornAt: now - (GAS_TTL_S * 1000 - remain),
      expiresAt: now + remain,
    };
    seg.puffs = segmentPuffs(seg);
    segments.push(seg);
    trimSegments();
    debug.received += 1;
    ensureAnimation();
  }

  function step(now) {
    rafId = 0;
    if (DRAW_MIN_MS && now - lastDraw < DRAW_MIN_MS && segments.length) {
      rafId = window.requestAnimationFrame(step);
      return;
    }
    lastDraw = now;
    const context = ensureCanvas();
    if (context) context.clearRect(0, 0, viewW, viewH);
    const player = currentPlayer();
    const playerX = player?.position?.[0];
    const playerZ = player?.position?.[2];
    const hasPlayerPos = Number.isFinite(playerX) && Number.isFinite(playerZ);
    const maxDistSq = FX_MAX_DISTANCE_M * FX_MAX_DISTANCE_M;

    let drawnPuffs = 0;
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const seg = segments[i];
      if (now >= seg.expiresAt) {
        segments.splice(i, 1);
        continue;
      }
      if (hasPlayerPos && Math.hypot(seg.x - playerX, seg.z - playerZ) > FX_MAX_DISTANCE_M) {
        segments.splice(i, 1);
        continue;
      }
      const age = Math.max(0, (now - seg.bornAt) / 1000);
      const fadeIn = Math.min(1, age / 0.25);
      const fadeOut = Math.min(1, Math.max(0, (GAS_TTL_S - age) / 1.15));
      const alphaT = fadeIn * fadeOut;
      if (alphaT <= 0.01) continue;
      const growth = 1 + age * 0.3;
      for (const puff of seg.puffs) {
        if (drawnPuffs >= MAX_PUFFS) break;
        const px = seg.x + puff.ox * growth;
        const py = seg.y + puff.oy + age * 0.12;
        const pz = seg.z + puff.oz * growth;
        if (hasPlayerPos) {
          const ddx = px - playerX;
          const ddz = pz - playerZ;
          if (ddx * ddx + ddz * ddz > maxDistSq) continue;
        }
        const screen = projectWorld([px, py, pz]);
        if (!screen) continue;
        const up = projectWorld([px, py + 1, pz]);
        let pxPerM = up ? Math.hypot(screen.x - up.x, screen.y - up.y) : 18;
        if (!Number.isFinite(pxPerM) || pxPerM <= 0.1) pxPerM = 18;
        // 体积严格跟随透视：近处大、远处小。
        const size = clamp(pxPerM * puff.radius * growth * 2, 5, 190);
        if (screen.x < -size || screen.x > viewW + size || screen.y < -size || screen.y > viewH + size) continue;
        context.save();
        context.globalAlpha = alphaT * puff.alpha;
        context.translate(screen.x, screen.y);
        context.rotate(puff.rot + age * puff.rotSpeed);
        context.drawImage(sprites[puff.sprite], -size / 2, -size / 2, size, size);
        context.restore();
        drawnPuffs += 1;
      }
    }
    if (drawnPuffs > debug.maxPuffs) debug.maxPuffs = drawnPuffs;
    if (drawnPuffs > 0 && context) punchPlayerHole(context);
    if (player) checkPoison(player, now);

    if (segments.length) {
      rafId = window.requestAnimationFrame(step);
    } else {
      lastDraw = 0;
      if (canvas) canvas.style.display = "none";
    }
  }

  function ensureAnimation() {
    if (!rafId) rafId = window.requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- network
  function sendNet(payload) {
    if (!netSocket || netSocket.readyState !== WebSocket.OPEN) return false;
    try {
      return netSocket.send(JSON.stringify(payload)) !== false;
    } catch {
      return false;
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

  function handleGasSeg(payload) {
    addSegment(
      payload[1],
      payload[2],
      payload[3],
      payload[4],
      payload[5],
      payload[6],
      payload[7],
      payload[8],
    );
  }

  function handleGasState(payload) {
    const list = Array.isArray(payload[1]) ? payload[1] : [];
    for (const item of list) {
      if (!Array.isArray(item) || item.length < 7) continue;
      addSegment(
        item[0],
        item[1],
        item[2],
        item[3],
        item[4],
        item[5],
        item[6],
        item[7] || 0,
      );
    }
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
      if (active) sendNet(["gas", true]);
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
      if (payload[0] === "gas_seg") {
        handleGasSeg(payload);
      } else if (payload[0] === "gas_state") {
        handleGasState(payload);
      } else if (payload[0] === "self" && active) {
        // 重连/重新 join 后恢复毒气释放状态。
        sendNet(["gas", true]);
      }
    };
    netSocket.onerror = () => {
      try { netSocket?.close(); } catch { /* ignore */ }
    };
    netSocket.onclose = () => {
      netSocket = null;
      scheduleNetReconnect();
    };
  }

  // ---------------------------------------------------------------- buttons
  function updateButtons() {
    const current = window.__firecracker?.currentWeapon?.() || "firecracker";
    for (const button of buttons) {
      if (!button.isConnected) continue;
      const label = button.querySelector(".fc-label");
      if (label) label.textContent = active ? " 释放中" : " 未名气体";
      button.classList.toggle("fc-current-weapon", active || current === "gas");
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function makeButton(id) {
    const button = document.createElement("button");
    button.id = id;
    button.type = "button";
    button.className = "fc-launch gas-btn";
    button.dataset.kind = "gas";
    button.title = "未名气体：开启后移动时在身后留下未名气体（Q 切换道具）";
    button.setAttribute("aria-label", "未名气体，开启或关闭尾部气体");
    button.innerHTML = '<span aria-hidden="true">☠️</span><span class="fc-label"> 未名气体</span>';
    const activate = () => {
      button.blur();
      toggleGas();
    };
    button.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      button._gasActivateAt = performance.now();
      event.preventDefault();
      activate();
    });
    button.addEventListener("click", () => {
      if (performance.now() - (button._gasActivateAt || 0) < 600) return;
      activate();
    });
    buttons.push(button);
    return button;
  }

  function ensureButtons() {
    if (!document.body) return;
    ensureStyle();
    const liveBar = document.querySelector("#campusLive .bar");
    if (liveBar && !document.getElementById("gas-live")) {
      liveBar.appendChild(makeButton("gas-live"));
    }
    const tools = document.getElementById("tools");
    if (tools && !document.getElementById("gas-tools")) {
      const extras = document.getElementById("extras");
      tools.insertBefore(makeButton("gas-tools"), extras || null);
    }
    const dock = document.getElementById("fc-touch-dock");
    if (dock && !document.getElementById("gas-touch")) {
      dock.appendChild(makeButton("gas-touch"));
      try { window.dispatchEvent(new Event("resize")); } catch { /* ignore */ }
    }
    updateButtons();
  }

  // ---------------------------------------------------------------- toggle
  function start() {
    if (active) return;
    const world = window.__campusWorld;
    if (!world?.isWalking?.()) {
      notify("先点「奶娃漫游」切回步行，再释放未名气体");
      updateButtons();
      return;
    }
    if (!world?.getPlayer?.()) {
      notify("场景还在加载，稍等一下再试吧");
      updateButtons();
      return;
    }
    try { window.__firecracker?.cancelAim?.(); } catch { /* ignore */ }
    try { window.__basketball?.cancelAim?.(); } catch { /* ignore */ }
    try { window.__rocket?.cancel?.(); } catch { /* ignore */ }
    try { window.__firecracker?.setWeapon?.("gas"); } catch { /* ignore */ }
    active = true;
    buildSprites();
    ensureCanvas();
    updateButtons();
    if (!sendNet(["gas", true])) {
      // 单机/未连接时也能本地留下尾迹
      const player = currentPlayer();
      if (player) {
        addSegment(
          -Date.now(),
          0,
          currentPlayerName(),
          player.position[0],
          player.position[1],
          player.position[2],
          GAS_TTL_S * 1000,
          0,
        );
      }
    }
    ensureAnimation();
  }

  function stop() {
    if (!active) return;
    active = false;
    updateButtons();
    sendNet(["gas", false]);
  }

  function toggleGas() {
    if (active) stop();
    else start();
  }

  window.addEventListener("DOMContentLoaded", ensureButtons);
  window.setInterval(ensureButtons, 500);
  ensureButtons();
  connectNet();

  window.__gas = {
    start,
    stop,
    toggle: toggleGas,
    isActive: () => active,
    state: () => ({
      active,
      connected: Boolean(netSocket && netSocket.readyState === WebSocket.OPEN),
      segments: segments.length,
      puffs: segments.length * PUFFS_PER_SEGMENT,
      maxPuffs: MAX_PUFFS,
      debug: { ...debug },
    }),
  };
})();
