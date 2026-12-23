/*
 * 校园火箭：在地图上选点放置火箭，3 秒后点火升空，随后逐渐淡出消失。
 * 通过统一 WebSocket（/campus/ws，复用校园联机连接）同步给其他玩家。
 */
(() => {
  "use strict";
  if (window.__rocketUi) return;
  window.__rocketUi = true;

  const WAIT_MS = 3000;
  const FLIGHT_MS = 3000;
  const LAUNCH_ACCEL = 3.5;
  const FADE_START_S = 0.6;
  const MIN_RANGE = 1.6;
  const MAX_RANGE = 28;
  const PLACE_INTERVAL_MS = 200;
  const MAX_ROCKETS = 8;
  const FX_MAX_DISTANCE_M = 50;

  const rockets = [];
  let nextRocketId = 1;
  let placing = false;
  let placingDown = false;
  let placingPointerId = null;
  let ghostTarget = null;
  let lastPlaceAt = 0;
  let netSocket = null;
  let netRetry = 0;
  let netRetryTimer = 0;
  let pendingFallback = null;
  let pendingTimer = 0;
  let ghostModel = null;
  let rocketAudioCtx = null;
  let rocketNoiseBuffer = null;
  const activeSounds = new Map();
  const buttons = [];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ------------------------------------------------------------------- audio
  function getRocketAudio() {
    if (!rocketAudioCtx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return null;
      try {
        rocketAudioCtx = new AudioCtor();
      } catch {
        rocketAudioCtx = null;
        return null;
      }
    }
    if (rocketAudioCtx.state === "suspended") rocketAudioCtx.resume().catch(() => {});
    return rocketAudioCtx;
  }

  function unlockRocketAudio() {
    getRocketAudio();
  }
  window.addEventListener("pointerdown", unlockRocketAudio, { passive: true });
  window.addEventListener("keydown", unlockRocketAudio, { passive: true });

  function getNoiseBuffer(ctx) {
    if (!rocketNoiseBuffer) {
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.6), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      rocketNoiseBuffer = buffer;
    }
    return rocketNoiseBuffer;
  }

  function launchVolumeAt(x, z) {
    const player = window.__campusWorld?.getPlayer?.();
    if (!player) return 0.85;
    const distance = Math.hypot(x - player.position[0], z - player.position[2]);
    if (distance > FX_MAX_DISTANCE_M) return 0;
    return clamp(1 - distance / FX_MAX_DISTANCE_M, 0.06, 1);
  }

  function startLaunchSound(rocket) {
    if (activeSounds.has(rocket.id) || activeSounds.size >= 4) return;
    const volume = launchVolumeAt(rocket.x, rocket.z);
    if (volume < 0.05) return;
    const ctx = getRocketAudio();
    if (!ctx) return;
    try {
      const at = ctx.currentTime;
      const targetGain = 0.34 * volume;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, at);
      master.gain.exponentialRampToValueAtTime(targetGain, at + 0.08);
      master.connect(ctx.destination);

      const noiseBuffer = getNoiseBuffer(ctx);

      // 低频引擎轰鸣
      const rumble = ctx.createOscillator();
      rumble.type = "sawtooth";
      rumble.frequency.setValueAtTime(36, at);
      rumble.frequency.exponentialRampToValueAtTime(62, at + 0.55);
      rumble.frequency.linearRampToValueAtTime(72, at + 2.8);
      const rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = "lowpass";
      rumbleFilter.frequency.value = 150;
      rumbleFilter.Q.value = 0.9;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.48;
      rumble.connect(rumbleFilter);
      rumbleFilter.connect(rumbleGain);
      rumbleGain.connect(master);

      // 喷射气流噪声（带上升的带通扫频）
      const jet = ctx.createBufferSource();
      jet.buffer = noiseBuffer;
      jet.loop = true;
      const jetFilter = ctx.createBiquadFilter();
      jetFilter.type = "bandpass";
      jetFilter.frequency.setValueAtTime(480, at);
      jetFilter.frequency.exponentialRampToValueAtTime(1550, at + 0.55);
      jetFilter.frequency.exponentialRampToValueAtTime(880, at + 2.8);
      jetFilter.Q.value = 0.72;
      const jetGain = ctx.createGain();
      jetGain.gain.value = 0.52;
      jet.connect(jetFilter);
      jetFilter.connect(jetGain);
      jetGain.connect(master);

      // 高频嘶鸣
      const hiss = ctx.createBufferSource();
      hiss.buffer = noiseBuffer;
      hiss.loop = true;
      const hissFilter = ctx.createBiquadFilter();
      hissFilter.type = "highpass";
      hissFilter.frequency.value = 2500;
      const hissGain = ctx.createGain();
      hissGain.gain.value = 0.11;
      hiss.connect(hissFilter);
      hissFilter.connect(hissGain);
      hissGain.connect(master);

      // 火焰抖动
      const flutter = ctx.createOscillator();
      flutter.type = "sine";
      flutter.frequency.value = 17;
      const flutterGain = ctx.createGain();
      flutterGain.gain.value = 0.07;
      flutter.connect(flutterGain);
      flutterGain.connect(jetGain.gain);

      const sources = [rumble, jet, hiss, flutter];
      for (const source of sources) source.start(at);
      activeSounds.set(rocket.id, {
        ctx,
        master,
        baseGain: targetGain,
        sources,
        jetGain,
        flutterGain,
        hissGain,
      });
    } catch {
      // ignore audio failures
    }
  }

  function stopLaunchSound(rocket) {
    const sound = activeSounds.get(rocket.id);
    if (!sound) return;
    activeSounds.delete(rocket.id);
    try {
      const at = sound.ctx.currentTime;
      sound.master.gain.cancelScheduledValues(at);
      sound.master.gain.setValueAtTime(Math.max(0.0001, sound.master.gain.value), at);
      sound.master.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      window.setTimeout(() => {
        for (const source of sound.sources) {
          try { source.stop(); } catch { /* ignore */ }
        }
        try {
          sound.master.disconnect();
          sound.jetGain.disconnect();
          sound.flutterGain.disconnect();
          sound.hissGain.disconnect();
        } catch { /* ignore */ }
      }, 380);
    } catch {
      // ignore
    }
  }

  // ------------------------------------------------------------------- CSS
  const style = document.createElement("style");
  style.id = "rocket-style";
  style.textContent = `
    #rocket-fx {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      pointer-events: none;
      z-index: 50;
    }
    .rocket-btn {
      background: linear-gradient(155deg, #8b5fe0, #4c2a94) !important;
      color: #fff !important;
      font-weight: 700 !important;
      text-shadow: 0 1px 2px #2a0f55;
      transition: transform .12s ease, background .12s ease, opacity .12s ease;
    }
    .rocket-btn:hover { background: linear-gradient(155deg, #9a70ef, #5a369f) !important; color: #fff !important; }
    .rocket-btn:active:not(:disabled) { transform: scale(.94); }
    .rocket-btn.rocket-active {
      outline: 2px solid #ffe98a;
      outline-offset: 2px;
      box-shadow: 0 0 14px #ffe98a88;
    }
    #fc-touch-dock .rocket-btn {
      background: linear-gradient(155deg, #8b5fe0, #4c2a94) !important;
      color: #fff !important;
      border-color: #ffffff99;
    }
    #fc-touch-dock .rocket-btn.rocket-active {
      outline: none;
      box-shadow: 0 0 0 3px #ffe98a, 0 0 16px #ffe98a99;
    }
  `;
  document.head.appendChild(style);

  // ---------------------------------------------------------------- canvas
  const canvas = document.createElement("canvas");
  canvas.id = "rocket-fx";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  let viewW = 0;
  let viewH = 0;
  let dpr = 1;

  function resizeCanvas() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    canvas.width = Math.max(1, Math.floor(viewW * dpr));
    canvas.height = Math.max(1, Math.floor(viewH * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);

  // ------------------------------------------------------------- networking
  function currentPlayerName() {
    const element = document.getElementById("liveName");
    return element?.textContent?.trim() || "我";
  }

  function withinFxRange(x, z) {
    const player = window.__campusWorld?.getPlayer?.();
    if (!player) return true;
    return Math.hypot(x - player.position[0], z - player.position[2]) <= FX_MAX_DISTANCE_M;
  }

  function notify(text) {
    try {
      window.__firecracker?.notify?.(text);
    } catch {
      // ignore
    }
  }

  function sendNet(event) {
    if (!netSocket || netSocket.readyState !== WebSocket.OPEN) return false;
    try {
      return Boolean(netSocket.send(JSON.stringify(event)));
    } catch {
      return false;
    }
  }

  function scheduleNetReconnect() {
    clearTimeout(netRetryTimer);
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
    netSocket.onopen = () => { netRetry = 0; };
    netSocket.onmessage = (message) => {
      if (typeof message.data !== "string") return;
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      if (!Array.isArray(payload)) return;
      if (payload[0] === "rocket") {
        const x = Number(payload[3]);
        const y = Number(payload[4]);
        const z = Number(payload[5]);
        if (![x, y, z].every(Number.isFinite)) return;
        const variant = Number.isInteger(payload[6]) ? clamp(payload[6], 0, 3) : 0;
        spawnRocket(x, y, z, variant, String(payload[2] || "玩家").slice(0, 24), false);
        pendingFallback = null;
        return;
      }
      if (payload[0] === "rocket_error" && payload[1] === "not_joined") {
        if (pendingFallback) {
          const p = pendingFallback;
          pendingFallback = null;
          spawnRocket(p[0], p[1], p[2], Math.floor(Math.random() * 4), currentPlayerName(), true);
          notify("还没加入联机房间，先本地放置火箭～");
        }
      }
    };
    netSocket.onerror = () => {
      try { netSocket?.close(); } catch { /* ignore */ }
    };
    netSocket.onclose = () => { scheduleNetReconnect(); };
  }
  connectNet();

  // ---------------------------------------------------------------- rockets
  function spawnRocket(x, y, z, variant, name, local) {
    if (!withinFxRange(x, z)) return;
    while (rockets.length >= MAX_ROCKETS) {
      const oldest = rockets.shift();
      stopLaunchSound(oldest);
      if (oldest.model) {
        try { oldest.model.dispose(); } catch { /* ignore */ }
        oldest.model = null;
      }
    }
    let model = null;
    try {
      model = window.__campusRocket3D?.(variant) || null;
    } catch {
      model = null;
    }
    rockets.push({
      id: nextRocketId++,
      x, y, z,
      variant,
      name,
      local: Boolean(local),
      placedAt: performance.now(),
      trail: [],
      lastPuff: 0,
      seed: Math.random() * 100,
      model,
      launched: false,
    });
    ensureAnimation();
  }

  function placeRocketAt(point) {
    if (!point) return;
    const now = performance.now();
    if (now - lastPlaceAt < PLACE_INTERVAL_MS) return;
    lastPlaceAt = now;
    const variant = Math.floor(Math.random() * 4);
    if (sendNet(["rocket", point[0], point[1], point[2]])) {
      // 服务器会广播 ["rocket", ...] 回来并统一生成；未加入房间时走本地兜底。
      pendingFallback = point;
      clearTimeout(pendingTimer);
      pendingTimer = window.setTimeout(() => { pendingFallback = null; }, 1500);
    } else {
      spawnRocket(point[0], point[1], point[2], variant, currentPlayerName(), true);
    }
  }

  // ---------------------------------------------------------------- target
  function computeTargetFromScreen(sx, sy) {
    const world = window.__campusWorld;
    const player = world?.getPlayer?.();
    if (!world?.aimRay || !player) return null;
    let ray;
    try {
      ray = world.aimRay(sx, sy);
    } catch {
      return null;
    }
    if (!ray) return null;
    const origin = ray.origin;
    const direction = ray.direction;
    const planeY = player.position[1] + 0.02;
    let tx;
    let tz;
    if (direction[1] < -0.01) {
      const hit = (planeY - origin[1]) / direction[1];
      if (Number.isFinite(hit) && hit > 0.2 && hit < 90) {
        tx = origin[0] + direction[0] * hit;
        tz = origin[2] + direction[2] * hit;
      }
    }
    if (tx === undefined) {
      const horizontal = Math.hypot(direction[0], direction[2]) || 1;
      tx = origin[0] + (direction[0] / horizontal) * 12;
      tz = origin[2] + (direction[2] / horizontal) * 12;
    }
    let dx = tx - player.position[0];
    let dz = tz - player.position[2];
    let distance = Math.hypot(dx, dz);
    if (distance < 1e-4) {
      dx = -Math.sin(player.yaw || 0);
      dz = -Math.cos(player.yaw || 0);
      distance = 1;
    }
    const clamped = clamp(distance, MIN_RANGE, MAX_RANGE);
    tx = player.position[0] + (dx / distance) * clamped;
    tz = player.position[2] + (dz / distance) * clamped;
    return [Math.round(tx * 100) / 100, Math.round(planeY * 100) / 100, Math.round(tz * 100) / 100];
  }

  function updateTargetFromScreen(sx, sy) {
    const next = computeTargetFromScreen(sx, sy);
    if (next) ghostTarget = next;
  }

  // ---------------------------------------------------------------- placing
  function isPassThrough(target) {
    return Boolean(target?.closest?.(
      "#fc-touch-dock, #touchStick, #touchJump, #touchAltitude, #fc-aim-cancel, #liveCard, #campusLive, #car-appearance-bar, #touchBar, #touchMenu, .fc-launch"
    ));
  }

  function startPlacement() {
    try {
      window.__firecracker?.cancelAim?.();
    } catch {
      // ignore
    }
    try {
      window.__basketball?.cancelAim?.();
    } catch {
      // ignore
    }
    try {
      window.__gas?.stop?.();
    } catch {
      // ignore
    }
    const world = window.__campusWorld;
    if (!world?.isWalking?.()) {
      notify("先点「奶娃漫游」切回步行，再放置火箭");
      return;
    }
    if (!world?.getPlayer?.()) {
      notify("场景还在加载，稍等一下再试吧");
      return;
    }
    placing = true;
    placingDown = false;
    placingPointerId = null;
    ghostTarget = null;
    if (!ghostModel) {
      try {
        ghostModel = window.__campusRocket3D?.(3) || null;
      } catch {
        ghostModel = null;
      }
    }
    updateTargetFromScreen(window.innerWidth / 2, window.innerHeight * 0.62);
    updateButtons();
    ensureAnimation();
  }

  function stopPlacement() {
    if (!placing) return;
    placing = false;
    placingDown = false;
    placingPointerId = null;
    ghostTarget = null;
    if (ghostModel) {
      try { ghostModel.dispose(); } catch { /* ignore */ }
      ghostModel = null;
    }
    updateButtons();
    ensureAnimation();
  }

  function togglePlacement() {
    if (placing) stopPlacement();
    else startPlacement();
  }

  window.addEventListener("pointerdown", (event) => {
    if (!placing) return;
    const target = event.target;
    if (target?.closest?.(".fc-launch:not(.rocket-btn)")) {
      stopPlacement();
      return;
    }
    if (isPassThrough(target)) return;
    if (!target?.closest?.("#stage")) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (placingDown) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    placingDown = true;
    placingPointerId = event.pointerId;
    updateTargetFromScreen(event.clientX, event.clientY);
    try {
      target.setPointerCapture?.(event.pointerId);
    } catch {
      // ignore
    }
    ensureAnimation();
  }, true);

  window.addEventListener("pointermove", (event) => {
    if (!placing) return;
    if (placingDown) {
      if (event.pointerId !== placingPointerId) return;
      updateTargetFromScreen(event.clientX, event.clientY);
    } else if (event.pointerType === "mouse") {
      updateTargetFromScreen(event.clientX, event.clientY);
    }
    ensureAnimation();
  }, { capture: true, passive: true });

  window.addEventListener("pointerup", (event) => {
    if (!placing || !placingDown || event.pointerId !== placingPointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    placingDown = false;
    placingPointerId = null;
    updateTargetFromScreen(event.clientX, event.clientY);
    if (ghostTarget) {
      const target = ghostTarget;
      stopPlacement();
      placeRocketAt(target);
    }
    ensureAnimation();
  }, true);

  window.addEventListener("pointercancel", (event) => {
    if (event.pointerId === placingPointerId) {
      placingDown = false;
      placingPointerId = null;
    }
  }, true);

  window.addEventListener("contextmenu", (event) => {
    if (!placing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stopPlacement();
  }, true);

  window.addEventListener("keydown", (event) => {
    if (!placing) return;
    const typing = event.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "");
    if (event.key === "Escape" || event.code === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      stopPlacement();
    } else if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey &&
               /^[bBqQ]$/.test(event.key)) {
      stopPlacement();
    }
  }, true);

  window.addEventListener("blur", () => { if (placing) stopPlacement(); });

  // ---------------------------------------------------------------- buttons
  function makeButton(id) {
    const button = document.createElement("button");
    button.id = id;
    button.type = "button";
    button.className = "rocket-btn fc-launch";
    button.title = "火箭：在地图上选点放置，3 秒后点火升空";
    button.setAttribute("aria-label", "放置火箭");
    button.innerHTML =
      '<span aria-hidden="true">🚀</span><span class="fc-label"> 火箭</span>';
    const activate = () => {
      button.blur();
      togglePlacement();
    };
    button.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      button._lastActivateAt = performance.now();
      event.preventDefault();
      activate();
    });
    button.addEventListener("click", () => {
      if (performance.now() - (button._lastActivateAt || 0) < 600) return;
      activate();
    });
    buttons.push(button);
    return button;
  }

  function updateButtons() {
    for (const button of buttons) {
      if (!button.isConnected) continue;
      const label = button.querySelector(".fc-label");
      if (label) label.textContent = placing ? " 放置中" : " 火箭";
      button.classList.toggle("rocket-active", placing);
      button.setAttribute("aria-pressed", String(placing));
    }
  }

  function ensureButtons() {
    if (!document.body) return;
    const dock = document.getElementById("fc-touch-dock");
    if (dock && !document.getElementById("rocket-touch")) {
      dock.appendChild(makeButton("rocket-touch"));
      try { window.dispatchEvent(new Event("resize")); } catch { /* ignore */ }
    }
    const tools = document.getElementById("tools");
    if (tools && !document.getElementById("rocket-tools")) {
      const extras = document.getElementById("extras");
      tools.insertBefore(makeButton("rocket-tools"), extras || null);
    }
    const liveBar = document.querySelector("#campusLive .bar");
    if (liveBar && !document.getElementById("rocket-live")) {
      liveBar.appendChild(makeButton("rocket-live"));
    }
    updateButtons();
  }

  window.addEventListener("DOMContentLoaded", ensureButtons);
  window.setInterval(ensureButtons, 500);
  ensureButtons();

  // ---------------------------------------------------------------- drawing
  function projectWorld(x, y, z) {
    try {
      const screen = window.__campusWorld?.project?.(x, y, z);
      if (!screen || !screen.visible) return null;
      return screen;
    } catch {
      return null;
    }
  }

  const PALETTES = [
    { body: "#f5f8fd", shade: "#cfd9e8", nose: "#e0443a", fin: "#c92f2b", stripe: "#e0443a" },
    { body: "#eef4ff", shade: "#c5d2e8", nose: "#3d7bd9", fin: "#2f5fb0", stripe: "#3d7bd9" },
    { body: "#fff7e8", shade: "#ead8b5", nose: "#e89a2c", fin: "#cc7a16", stripe: "#e89a2c" },
    { body: "#f4edff", shade: "#d6c8f0", nose: "#7b4fd6", fin: "#5c35aa", stripe: "#7b4fd6" },
  ];

  function drawRocketShape(x, baseY, height, alpha, variant, flame, now, seed) {
    if (height <= 0 || alpha <= 0) return;
    const colors = PALETTES[variant % PALETTES.length];
    const h = clamp(height, 16, 300);
    const w = h * 0.30;
    const lw = Math.max(1, h * 0.018);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, baseY);

    if (flame > 0) {
      const flicker = 0.82 + 0.18 * Math.sin(now / 38 + seed * 7);
      const flameLen = h * (0.34 + 0.16 * flicker) * flame;
      const fw = w * 0.34;
      const grad = ctx.createLinearGradient(0, 0, 0, flameLen);
      grad.addColorStop(0, "#fff6c2");
      grad.addColorStop(0.35, "#ffb347");
      grad.addColorStop(0.75, "#ff6a2a");
      grad.addColorStop(1, "rgba(255,80,20,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-fw, h * 0.04);
      ctx.quadraticCurveTo(-fw * 0.75, flameLen * 0.55, 0, flameLen);
      ctx.quadraticCurveTo(fw * 0.75, flameLen * 0.55, fw, h * 0.04);
      ctx.closePath();
      ctx.fill();
    }

    // fins
    ctx.fillStyle = colors.fin;
    ctx.strokeStyle = "#3a2233";
    ctx.lineWidth = lw;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * (w * 0.46), -h * 0.28);
      ctx.lineTo(side * (w * 0.92), -h * 0.02);
      ctx.lineTo(side * (w * 0.46), -h * 0.02);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // engine nozzle
    ctx.fillStyle = "#4a4f5c";
    ctx.beginPath();
    ctx.moveTo(-w * 0.28, -h * 0.03);
    ctx.lineTo(w * 0.28, -h * 0.03);
    ctx.lineTo(w * 0.36, h * 0.05);
    ctx.lineTo(-w * 0.36, h * 0.05);
    ctx.closePath();
    ctx.fill();

    // body
    const bodyGrad = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
    bodyGrad.addColorStop(0, colors.shade);
    bodyGrad.addColorStop(0.35, colors.body);
    bodyGrad.addColorStop(0.75, colors.body);
    bodyGrad.addColorStop(1, colors.shade);
    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = "#3a2233";
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h * 0.08);
    ctx.lineTo(-w / 2, -h * 0.66);
    ctx.quadraticCurveTo(-w / 2, -h * 0.82, -w * 0.26, -h * 0.9);
    ctx.lineTo(0, -h);
    ctx.lineTo(w * 0.26, -h * 0.9);
    ctx.quadraticCurveTo(w / 2, -h * 0.82, w / 2, -h * 0.66);
    ctx.lineTo(w / 2, -h * 0.08);
    ctx.quadraticCurveTo(0, -h * 0.03, -w / 2, -h * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // nose cone
    ctx.fillStyle = colors.nose;
    ctx.beginPath();
    ctx.moveTo(-w * 0.49, -h * 0.72);
    ctx.quadraticCurveTo(-w * 0.42, -h * 0.84, -w * 0.26, -h * 0.9);
    ctx.lineTo(0, -h);
    ctx.lineTo(w * 0.26, -h * 0.9);
    ctx.quadraticCurveTo(w * 0.42, -h * 0.84, w * 0.49, -h * 0.72);
    ctx.quadraticCurveTo(0, -h * 0.66, -w * 0.49, -h * 0.72);
    ctx.closePath();
    ctx.fill();

    // body stripe
    ctx.fillStyle = colors.stripe;
    ctx.fillRect(-w * 0.5, -h * 0.33, w, -h * 0.085);

    // window
    ctx.beginPath();
    ctx.arc(0, -h * 0.54, w * 0.19, 0, Math.PI * 2);
    ctx.fillStyle = "#8ed4f2";
    ctx.fill();
    ctx.strokeStyle = "#47627a";
    ctx.lineWidth = lw;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-w * 0.055, -h * 0.60, w * 0.055, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffffb8";
    ctx.fill();

    ctx.restore();
  }

  function drawGroundMarker(screen, now, active) {
    if (!screen) return;
    const pulse = 0.5 + 0.5 * Math.sin(now / 160);
    const rx = 22 + pulse * 4;
    const ry = 8 + pulse * 1.5;
    ctx.save();
    ctx.translate(screen.x, screen.y);
    ctx.strokeStyle = active ? "rgba(190,160,255,.92)" : "rgba(255,214,110,.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.58, ry * 0.58, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawCountdown(screen, progress, h) {
    const radius = clamp(h * 0.13, 9, 18);
    ctx.save();
    ctx.translate(screen.x, screen.y);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255,255,255,.35)";
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#ffd66e";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(progress, 0, 1));
    ctx.stroke();
    ctx.restore();
  }

  const puffs = [];

  function drawPuffs(now) {
    for (let i = puffs.length - 1; i >= 0; i -= 1) {
      const puff = puffs[i];
      const age = (now - puff.born) / 1000;
      if (age > 1.0) {
        puffs.splice(i, 1);
        continue;
      }
      const life = 1 - age;
      const radius = puff.size + age * 26;
      ctx.save();
      ctx.globalAlpha = life * 0.34;
      ctx.fillStyle = "#e8e4e0";
      ctx.beginPath();
      ctx.arc(puff.x, puff.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  let rafId = 0;

  function step(now) {
    rafId = 0;
    ctx.clearRect(0, 0, viewW, viewH);
    drawPuffs(now);
    let using3d = false;

    for (let i = rockets.length - 1; i >= 0; i -= 1) {
      const rocket = rockets[i];
      if (!withinFxRange(rocket.x, rocket.z)) {
        stopLaunchSound(rocket);
        if (rocket.model) {
          try { rocket.model.dispose(); } catch { /* ignore */ }
          rocket.model = null;
        }
        rockets.splice(i, 1);
        continue;
      }
      const age = now - rocket.placedAt;
      if (age > WAIT_MS + FLIGHT_MS) {
        stopLaunchSound(rocket);
        if (rocket.model) {
          try { rocket.model.dispose(); } catch { /* ignore */ }
          rocket.model = null;
        }
        rockets.splice(i, 1);
        continue;
      }
      const flying = age >= WAIT_MS;
      let baseY = rocket.y;
      let flame = 0;
      let alpha = 1;
      if (flying) {
        if (!rocket.launched) {
          rocket.launched = true;
          startLaunchSound(rocket);
        }
        const t = (age - WAIT_MS) / 1000;
        baseY = rocket.y + 0.5 * LAUNCH_ACCEL * t * t;
        flame = 1;
        const total = FLIGHT_MS / 1000;
        if (t > FADE_START_S) {
          alpha = clamp(1 - (t - FADE_START_S) / (total - FADE_START_S), 0, 1);
        }
        if (!rocket.model && now - rocket.lastPuff > 28) {
          rocket.lastPuff = now;
          const baseScreen = projectWorld(rocket.x, baseY, rocket.z);
          if (baseScreen) {
            puffs.push({
              x: baseScreen.x + (Math.random() - 0.5) * 12,
              y: baseScreen.y + (Math.random() - 0.5) * 6,
              born: now,
              size: 3 + Math.random() * 4,
            });
          }
        }
      }
      const base = projectWorld(rocket.x, baseY, rocket.z);
      if (flying && base && base.y < 180) {
        // 升到屏幕上沿附近时提前渐隐，保证能看到逐渐消失的过程。
        alpha *= clamp((base.y - 12) / 168, 0, 1);
      }
      const sound = activeSounds.get(rocket.id);
      if (sound) {
        try {
          sound.master.gain.setTargetAtTime(Math.max(0.0001, sound.baseGain * alpha), sound.ctx.currentTime, 0.12);
        } catch { /* ignore */ }
      }
      const up = projectWorld(rocket.x, baseY + 1, rocket.z);
      let pxPerM = 18;
      if (base && up) pxPerM = Math.hypot(base.x - up.x, base.y - up.y) || 18;
      const height = pxPerM * 2.35;
      if (rocket.model) {
        using3d = true;
        try {
          rocket.model.setState({
            x: rocket.x,
            y: rocket.y,
            z: rocket.z,
            altitude: baseY - rocket.y,
            flying,
            alpha,
            now,
            seed: rocket.seed,
          });
        } catch {
          // ignore
        }
        if (!flying && base) {
          drawGroundMarker(base, now, true);
          drawCountdown(base, age / WAIT_MS, height);
        }
      } else if (base) {
        if (!flying) {
          drawGroundMarker(base, now, true);
          drawRocketShape(base.x, base.y, height, 1, rocket.variant, 0, now, rocket.seed);
          drawCountdown(base, age / WAIT_MS, height);
        } else {
          drawRocketShape(base.x, base.y, height, alpha, rocket.variant, flame, now, rocket.seed);
        }
      }
    }

    if (placing && ghostTarget) {
      const base = projectWorld(ghostTarget[0], ghostTarget[1], ghostTarget[2]);
      if (base) {
        const up = projectWorld(ghostTarget[0], ghostTarget[1] + 1, ghostTarget[2]);
        let pxPerM = 18;
        if (up) pxPerM = Math.hypot(base.x - up.x, base.y - up.y) || 18;
        const height = pxPerM * 2.35;
        const pulse = 0.38 + 0.12 * Math.sin(now / 180);
        drawGroundMarker(base, now, true);
        if (ghostModel) {
          using3d = true;
          try {
            ghostModel.setState({
              x: ghostTarget[0],
              y: ghostTarget[1],
              z: ghostTarget[2],
              altitude: 0,
              flying: false,
              alpha: pulse,
              now,
              seed: 0,
            });
          } catch {
            // ignore
          }
        } else {
          drawRocketShape(base.x, base.y, height, pulse, 3, 0, now, 0);
        }
      }
    }

    if (using3d) {
      try { window.__campusRequestRender?.(); } catch { /* ignore */ }
    }
    if (rockets.length || placing) {
      rafId = requestAnimationFrame(step);
    }
  }

  function ensureAnimation() {
    if (!rafId) rafId = requestAnimationFrame(step);
  }

  window.__rocket = {
    toggle: togglePlacement,
    cancel: stopPlacement,
    isPlacing: () => placing,
    target: () => (ghostTarget ? [...ghostTarget] : null),
    placeAt: (x, y, z) => spawnRocket(x, y, z, Math.floor(Math.random() * 4), currentPlayerName(), true),
    activeSounds: () => activeSounds.size,
    soundState: () => [...activeSounds.values()].map((s) => ({
      ctxState: s.ctx.state,
      gain: s.master.gain.value,
      baseGain: s.baseGain,
    })),
    rockets: () => rockets.map((r) => ({
      id: r.id,
      x: r.x, y: r.y, z: r.z,
      age: Math.round(performance.now() - r.placedAt),
      phase: performance.now() - r.placedAt >= WAIT_MS ? (performance.now() - r.placedAt >= WAIT_MS + FLIGHT_MS ? "gone" : "flying") : "waiting",
    })),
  };
})();
