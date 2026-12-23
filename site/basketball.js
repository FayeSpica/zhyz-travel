/*
 * 校园篮球道具：
 *   - 选中后十字准星跟随鼠标/手指移动；准星射线命中地面处为瞄准落点
 *   - 从模型实际高度出手，朝瞄准落点按抛物线计算轨迹；点击/松手投掷
 *   - 轨迹与落点通过统一 /campus/ws 广播，所有在线玩家都能看到同一颗球
 *   - 落地后弹跳两次，停留 5 秒后逐渐淡化并消失
 */
(() => {
  "use strict";
  if (window.__basketball) return;

  const GRAVITY = 9.8;
  const MIN_RANGE = 1.6;
  const MAX_RANGE = 28;
  const THROW_INTERVAL_MS = 1000;
  const BALL_RADIUS = 0.15;
  const STAY_S = 5.0;
  const FADE_S = 0.65;
  const BOUNCE1_T = 0.52;
  const BOUNCE1_H = 0.42;
  const BOUNCE2_T = 0.34;
  const BOUNCE2_H = 0.16;
  const MAX_BALLS = 16;
  const FX_MAX_DISTANCE_M = 50;
  const HOOPS = [
    { x: 122.36, y: 3.28, z: 286.50 },
    { x: 121.30, y: 3.28, z: 261.44 },
    { x: 140.05, y: 3.28, z: 285.75 },
    { x: 138.98, y: 3.28, z: 260.69 },
    { x: 157.73, y: 3.28, z: 285.00 },
    { x: 156.67, y: 3.28, z: 259.94 },
    { x: -84.44, y: 3.25, z: -65.47 },
    { x: -84.20, y: 3.25, z: -40.48 },
    { x: -111.54, y: 3.25, z: -161.26 },
    { x: -101.71, y: 3.25, z: -138.30 },
    { x: -154.58, y: 9.73, z: -327.20 },
    { x: -140.53, y: 9.73, z: -294.21 },
    { x: -133.74, y: 9.73, z: -336.08 },
    { x: -119.69, y: 9.73, z: -303.09 },
  ];
  const HOOP_HIT_RADIUS = 0.30;
  const HOOP_AIM_RAY_RADIUS = 0.8;
  const COURTS = [
    { x0: 111.9, x1: 167.1, z0: 256.6, z1: 289.8 },   // 东南角 · 棚下篮球场
    { x0: -94.8, x1: -73.9, z0: -72.5, z1: -33.5 },   // 宿舍区篮球场
    { x0: -121.3, x1: -92.0, z0: -168.8, z1: -130.7 },// 厚德楼旁篮球场
    { x0: -116.6, x1: -77.8, z0: -299.3, z1: -259.3 },// 篮球场及网球场
    { x0: -170.8, x1: -91.7, z0: -355.1, z1: -280.2 },// 体育馆（室内篮球场）
  ];

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const TAU = Math.PI * 2;
  const coarsePointer = window.matchMedia?.("(pointer: coarse)")?.matches;

  const balls = [];
  let nextBallId = 1;
  let nextToken = 1;
  let localTokens = new Map(); // token -> { name, until }
  let cooldownUntil = 0;
  let aiming = false;
  let aimSpec = null;
  let aimPointerX = 0;
  let aimPointerY = 0;
  let pointerDown = false;
  let pointerId = null;
  let suppressClickUntil = 0;
  const buttons = [];
  let rafId = 0;
  let lastFrame = 0;
  let lastSceneRequestAt = 0;
  const SCENE_REQUEST_MIN_MS = coarsePointer ? 33 : 0;
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let canvas = null;
  let ctx = null;
  let netSocket = null;
  let netRetry = 0;
  let netRetryTimer = 0;
  let audioCtx = null;
  const debug = { local: 0, received: 0, last: null };
  let hitOverlay = null;
  let hitOverlayTimer = 0;
  const modelPool = [];
  const recentThrowSounds = [];
  const recentBounceSounds = [];
  let playerMoving = false;
  let lastSamplePos = null;
  let lastSampleAt = 0;

  function allowSound(list, maxCount, windowMs) {
    const now = Date.now();
    while (list.length && now - list[0] > windowMs) list.shift();
    if (list.length >= maxCount) return false;
    list.push(now);
    return true;
  }

  function acquireBallModel() {
    const pooled = modelPool.pop();
    if (pooled) return pooled;
    try {
      return window.__campusBasketball3D?.() || null;
    } catch {
      return null;
    }
  }

  function releaseBallModel(model) {
    if (!model) return;
    try {
      model.setState({ x: 0, y: -100, z: 0, alpha: 0, rx: 0, ry: 0, rz: 0, scale: 1 });
    } catch {
      // ignore
    }
    if (modelPool.length < MAX_BALLS) {
      modelPool.push(model);
    } else {
      try { model.dispose?.(); } catch { /* ignore */ }
    }
  }

  // ---------------------------------------------------------------- styles
  const STYLE_ID = "basketball-style";
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #basketball-fx {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        pointer-events: none;
        z-index: 50;
      }
      .fc-launch.basketball-btn {
        background: linear-gradient(155deg, #ee8538, #bf5a16) !important;
        color: #fff8ea !important;
        text-shadow: 0 1px 1px #4a2207;
      }
      .fc-launch.basketball-btn:hover {
        background: linear-gradient(155deg, #f69648, #a94a0e) !important;
        color: #fff !important;
      }
      #fc-touch-dock .fc-launch.basketball-btn {
        background: linear-gradient(155deg, #f08a3c, #c25a16) !important;
      }
      body.bb-aiming #stage canvas {
        cursor: none !important;
      }
      #bb-hit-overlay {
        position: fixed;
        inset: 0;
        z-index: 55;
        pointer-events: none;
        opacity: 0;
        box-shadow: inset 0 0 0 6px rgba(255, 72, 62, .82), inset 0 0 90px rgba(220, 20, 20, .48);
      }
      #bb-hit-overlay.show {
        animation: bbHitFade 1.15s ease-out forwards;
      }
      #bb-hit-overlay .bb-hit-text {
        position: absolute;
        left: 50%;
        top: 22%;
        transform: translateX(-50%);
        padding: 8px 22px;
        border-radius: 14px;
        background: rgba(120, 12, 12, .84);
        border: 1px solid rgba(255, 140, 130, .75);
        color: #fff4f2;
        font: 800 clamp(18px, 3.2vw, 24px) / 1.4 "Microsoft YaHei UI", "PingFang SC", sans-serif;
        letter-spacing: 2px;
        white-space: nowrap;
        box-shadow: 0 6px 24px #42000080;
        text-shadow: 0 2px 6px #3a0000;
      }
      @keyframes bbHitFade {
        0% { opacity: 0; }
        12% { opacity: 1; }
        68% { opacity: .82; }
        100% { opacity: 0; }
      }
    `;
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------- audio
  function getAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        audioCtx = new AC();
      } catch {
        audioCtx = null;
        return null;
      }
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function unlockAudio() {
    getAudio();
  }
  for (const eventName of ["pointerdown", "touchstart", "keydown"]) {
    window.addEventListener(eventName, unlockAudio, { capture: true, passive: true });
  }

  let noiseBuffer = null;
  function getNoiseBuffer(ctxA) {
    if (!noiseBuffer) {
      const length = Math.floor(ctxA.sampleRate * 0.5);
      noiseBuffer = ctxA.createBuffer(1, length, ctxA.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    return noiseBuffer;
  }

  function playThrowSound(x, z) {
    const player = currentPlayer();
    let volume = 0.26;
    if (player) {
      const distance = Math.hypot(x - player.position[0], z - player.position[2]);
      if (distance > FX_MAX_DISTANCE_M) return;
      volume *= clamp(1 - distance / FX_MAX_DISTANCE_M, 0, 1);
    }
    if (volume < 0.02) return;
    if (!allowSound(recentThrowSounds, 4, 320)) return;
    const ctxA = getAudio();
    if (!ctxA) return;
    try {
      const at = ctxA.currentTime + 0.005;
      // 挥臂/出手的短促风声
      const src = ctxA.createBufferSource();
      src.buffer = getNoiseBuffer(ctxA);
      src.loop = true;
      const filter = ctxA.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 1.15;
      filter.frequency.setValueAtTime(420, at);
      filter.frequency.exponentialRampToValueAtTime(1750, at + 0.085);
      filter.frequency.exponentialRampToValueAtTime(520, at + 0.27);
      const gain = ctxA.createGain();
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + 0.032);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctxA.destination);
      src.start(at);
      src.stop(at + 0.32);

      // 手掌拨球的一下低频“咚”
      const pop = ctxA.createOscillator();
      const popGain = ctxA.createGain();
      pop.type = "sine";
      pop.frequency.setValueAtTime(190, at);
      pop.frequency.exponentialRampToValueAtTime(78, at + 0.14);
      popGain.gain.setValueAtTime(0.0001, at);
      popGain.gain.exponentialRampToValueAtTime(volume * 0.65, at + 0.012);
      popGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.17);
      pop.connect(popGain);
      popGain.connect(ctxA.destination);
      pop.start(at);
      pop.stop(at + 0.2);
    } catch {
      // ignore
    }
  }

  function playBounce(x, z, strength = 1) {
    if (!allowSound(recentBounceSounds, 6, 380)) return;
    const player = currentPlayer();
    if (player) {
      const distance = Math.hypot(x - player.position[0], z - player.position[2]);
      if (distance > FX_MAX_DISTANCE_M) return;
    }
    const ctxA = getAudio();
    if (!ctxA) return;
    const volume = 0.2 * strength * (player ? clamp(1 - Math.hypot(x - player.position[0], z - player.position[2]) / FX_MAX_DISTANCE_M, 0, 1) : 0.8);
    if (volume < 0.01) return;
    try {
      const at = ctxA.currentTime + 0.01;
      const osc = ctxA.createOscillator();
      const gain = ctxA.createGain();
      const filter = ctxA.createBiquadFilter();
      osc.type = "sine";
      osc.frequency.setValueAtTime(138, at);
      osc.frequency.exponentialRampToValueAtTime(56, at + 0.13);
      filter.type = "lowpass";
      filter.frequency.value = 420;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.17);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctxA.destination);
      osc.start(at);
      osc.stop(at + 0.2);
    } catch {
      // ignore
    }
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

  function withinFxRange(point) {
    const player = currentPlayer();
    if (!player || !point) return true;
    return Math.hypot(point[0] - player.position[0], point[2] - player.position[2]) <= FX_MAX_DISTANCE_M;
  }

  function notify(text) {
    try {
      window.__firecracker?.notify?.(text);
    } catch {
      // ignore
    }
  }

  function isPointArray(value) {
    return Array.isArray(value) && value.length === 3 && value.every((v) => Number.isFinite(Number(v)));
  }

  function projectWorld(point) {
    try {
      const screen = window.__campusWorld?.project(point[0], point[1], point[2]);
      if (!screen || !screen.visible) return null;
      return screen;
    } catch {
      return null;
    }
  }

  function makeTrajectory(start, target, duration) {
    const flight = clamp(duration, 0.4, 3);
    return {
      start: [Number(start[0]), Number(start[1]), Number(start[2])],
      target: [Number(target[0]), Number(target[1]), Number(target[2])],
      duration: flight,
      vx: (target[0] - start[0]) / flight,
      vz: (target[2] - start[2]) / flight,
      vy: (target[1] - start[1] + 0.5 * GRAVITY * flight * flight) / flight,
      distance: Math.hypot(target[0] - start[0], target[2] - start[2]),
    };
  }

  function trajectoryPoint(trajectory, seconds) {
    return [
      trajectory.start[0] + trajectory.vx * seconds,
      trajectory.start[1] + trajectory.vy * seconds - 0.5 * GRAVITY * seconds * seconds,
      trajectory.start[2] + trajectory.vz * seconds,
    ];
  }

  function modelStartPoint(player, dirX, dirZ) {
    let height = 1.2;
    let forward = 0.3;
    try {
      const metrics = window.__firecracker?.modelMetrics?.();
      if (metrics && Number.isFinite(metrics.height) && metrics.height > 0.2) {
        height = Math.max(0.2, (metrics.bottom || 0) + metrics.height * 0.86);
        forward = Math.max(0.16, (metrics.halfLength || 0.3) * 0.28 + 0.1);
      }
    } catch {
      // ignore model metrics failure
    }
    return [
      player.position[0] + dirX * forward,
      player.position[1] + height,
      player.position[2] + dirZ * forward,
    ];
  }

  function pickAimHoop(ray, player) {
    if (!ray || !ray.origin || !ray.direction || !player || !player.position) return null;
    const o = ray.origin, d = ray.direction;
    let best = null, bestDist = HOOP_AIM_RAY_RADIUS;
    for (const h of HOOPS) {
      const horiz = Math.hypot(h.x - player.position[0], h.z - player.position[2]);
      if (horiz < 0.8 || horiz > MAX_RANGE) continue;
      const t = (h.x - o[0]) * d[0] + (h.y - o[1]) * d[1] + (h.z - o[2]) * d[2];
      if (t <= 0.3) continue;
      const cx = o[0] + d[0] * t, cy = o[1] + d[1] * t, cz = o[2] + d[2] * t;
      const dist = Math.hypot(cx - h.x, cy - h.y, cz - h.z);
      if (dist < bestDist) { bestDist = dist; best = h; }
    }
    return best;
  }

  function buildHoopTrajectory(player, hoop, ray) {
    const planeY = Math.max(0.05, player.position[1] + 0.04);
    // 1) 真实准星落点偏移（不再自动吸附圆心）
    let ox = 0, oz = 0;
    try {
      const o = ray && ray.origin, d = ray && ray.direction;
      if (o && d && d[1] < -0.02) {
        const t = (hoop.y - o[1]) / d[1];
        if (t > 0.2 && t < 200) {
          ox = o[0] + d[0] * t - hoop.x;
          oz = o[2] + d[2] * t - hoop.z;
          const mag = Math.hypot(ox, oz);
          if (mag > 0.9) { ox *= 0.9 / mag; oz *= 0.9 / mag; }
        }
      }
    } catch (e) {}
    // 2) 距离/移动带来的随机误差
    const dist = Math.hypot(player.position[0] - hoop.x, player.position[2] - hoop.z);
    const jitterR = 0.2 + 0.03 * dist + (playerMoving ? 0.12 : 0);
    const jr = jitterR * Math.sqrt(Math.random());
    const ja = Math.random() * TAU;
    const ax = hoop.x + ox + Math.cos(ja) * jr;
    const az = hoop.z + oz + Math.sin(ja) * jr;

    // 3) 从出手点经过 (ax, hoop.y, az) 的抛物线
    const dx = ax - player.position[0];
    const dz = az - player.position[2];
    const dhPlayer = Math.hypot(dx, dz);
    if (dhPlayer < 1e-4) return null;
    const ux = dx / dhPlayer, uz = dz / dhPlayer;
    const start = modelStartPoint(player, ux, uz);
    const dH = Math.hypot(ax - start[0], az - start[2]);
    if (dH < 0.5) return null;
    let chosen = null;
    for (let extra = 0.6; extra <= 4.0; extra += 0.2) {
      const D = dH + extra;
      const k = dH / D;
      const numer = hoop.y - start[1] * (1 - k) - k * planeY;
      if (numer <= 0) continue;
      const dur2 = (2 * numer) / (GRAVITY * k * (1 - k));
      if (!Number.isFinite(dur2) || dur2 <= 0) continue;
      const dur = Math.sqrt(dur2);
      if (dur < 0.75 || dur > 2.2) continue;
      const vy = (planeY - start[1] + 0.5 * GRAVITY * dur * dur) / dur;
      if (vy - GRAVITY * (dur * k) >= -0.2) continue;
      chosen = { D, dur };
      break;
    }
    if (!chosen) return null;
    const target = [start[0] + ux * chosen.D, planeY, start[2] + uz * chosen.D];
    const trajectory = makeTrajectory(start, target, chosen.dur);
    trajectory.distance = chosen.D;
    trajectory.hoop = hoop;
    return trajectory;
  }

  function computeThrowSpec(px, py) {
    const world = window.__campusWorld;
    if (!world?.aimRay || !world?.project) return null;
    const player = currentPlayer();
    if (!player) return null;
    let ray;
    try {
      ray = world.aimRay(px, py);
    } catch {
      return null;
    }
    if (!ray) return null;
    const origin = ray.origin;
    const direction = ray.direction;
    const planeY = Math.max(0.05, player.position[1] + 0.04);

    // 若准星射线靠近某个篮筐，直接生成过圈抛物线（玩家投篮）
    const aimHoop = pickAimHoop(ray, player);
    if (aimHoop) {
      const hoopSpec = buildHoopTrajectory(player, aimHoop, ray);
      if (hoopSpec) return hoopSpec;
    }

    // 第三人称瞄准：从相机穿过准星的射线与脚下地面求交，交点即瞄准落点。
    let target = null;
    if (direction[1] < -0.015) {
      const hit = (planeY - origin[1]) / direction[1];
      if (Number.isFinite(hit) && hit > 0.1 && hit < 300) {
        target = [origin[0] + direction[0] * hit, planeY, origin[2] + direction[2] * hit];
      }
    }
    if (!target) {
      const horizontal = Math.hypot(direction[0], direction[2]);
      let ux = -Math.sin(player.yaw || 0);
      let uz = -Math.cos(player.yaw || 0);
      if (horizontal > 1e-4) {
        ux = direction[0] / horizontal;
        uz = direction[2] / horizontal;
      }
      target = [player.position[0] + ux * MAX_RANGE, planeY, player.position[2] + uz * MAX_RANGE];
    }

    let dx = target[0] - player.position[0];
    let dz = target[2] - player.position[2];
    let distance = Math.hypot(dx, dz);
    if (distance < 1e-4) {
      dx = -Math.sin(player.yaw || 0);
      dz = -Math.cos(player.yaw || 0);
      distance = 1;
    }
    const clamped = clamp(distance, MIN_RANGE, MAX_RANGE);
    target[0] = player.position[0] + (dx / distance) * clamped;
    target[2] = player.position[2] + (dz / distance) * clamped;
    target[1] = planeY;

    // 出手点与瞄准落点的连线作为飞行方向，再叠加重力形成抛物线。
    const horizontal = Math.max(0.2, Math.hypot(target[0] - player.position[0], target[2] - player.position[2]));
    const ux = (target[0] - player.position[0]) / horizontal;
    const uz = (target[2] - player.position[2]) / horizontal;
    const start = modelStartPoint(player, ux, uz);
    const throwDistance = Math.hypot(target[0] - start[0], target[2] - start[2]);
    const duration = clamp(throwDistance / 9, 0.75, 2.2);
    const trajectory = makeTrajectory(start, target, duration);
    trajectory.distance = throwDistance;
    return trajectory;
  }

  function updateAimAt(clientX, clientY) {
    aimPointerX = clamp(clientX, 0, viewW);
    aimPointerY = clamp(clientY, 0, viewH);
    const spec = computeThrowSpec(aimPointerX, aimPointerY);
    if (spec) aimSpec = spec;
  }

  // ---------------------------------------------------------------- buttons
  function updateButtons() {
    const current = window.__firecracker?.currentWeapon?.() || "firecracker";
    const cooling = Date.now() < cooldownUntil;
    for (const button of buttons) {
      if (!button.isConnected) continue;
      const label = button.querySelector(".fc-label");
      if (label) label.textContent = aiming ? " 瞄准中" : cooling ? " 投掷中" : " 篮球";
      button.classList.toggle("fc-current-weapon", aiming || current === "basketball");
      button.setAttribute("aria-pressed", String(aiming));
    }
  }

  function makeButton(id) {
    const button = document.createElement("button");
    button.id = id;
    button.type = "button";
    button.className = "fc-launch basketball-btn";
    button.dataset.kind = "basketball";
    button.title = "篮球：瞄准后投掷到公共空间，5 秒后淡出（Q 切换道具）";
    button.setAttribute("aria-label", "篮球，先瞄准再投掷");
    button.innerHTML = '<span aria-hidden="true">🏀</span><span class="fc-label"> 篮球</span>';
    const activate = () => {
      button.blur();
      if (aiming) cancelAim();
      else startAim();
    };
    button.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      button._bbActivateAt = performance.now();
      event.preventDefault();
      activate();
    });
    button.addEventListener("click", () => {
      if (performance.now() - (button._bbActivateAt || 0) < 600) return;
      activate();
    });
    buttons.push(button);
    return button;
  }

  function ensureButtons() {
    if (!document.body) return;
    ensureStyle();
    const liveBar = document.querySelector("#campusLive .bar");
    if (liveBar && !document.getElementById("basketball-live")) {
      liveBar.appendChild(makeButton("basketball-live"));
    }
    const tools = document.getElementById("tools");
    if (tools && !document.getElementById("basketball-tools")) {
      const extras = document.getElementById("extras");
      tools.insertBefore(makeButton("basketball-tools"), extras || null);
    }
    const dock = document.getElementById("fc-touch-dock");
    if (dock && !document.getElementById("basketball-touch")) {
      dock.appendChild(makeButton("basketball-touch"));
      try {
        window.dispatchEvent(new Event("resize"));
      } catch {
        // ignore
      }
    }
    updateButtons();
  }

  // ---------------------------------------------------------------- balls
  function scheduleBounceSounds(ball) {
    const delay = Math.max(0, ball.duration * 1000);
    window.setTimeout(() => playBounce(ball.target[0], ball.target[2], 1), delay);
    window.setTimeout(() => playBounce(ball.target[0], ball.target[2], 0.5), delay + BOUNCE1_T * 1000);
  }

  const recentGoalSounds = [];
  let nearHoop = false;

  function ensureHoopStyle() {
    if (document.getElementById("bb-hoop-style")) return;
    const st = document.createElement("style");
    st.id = "bb-hoop-style";
    st.textContent = `
      #bb-hoop-hint {
        position: fixed; left: 50%; top: 18%; transform: translate(-50%, 0);
        z-index: 315; pointer-events: none;
        padding: 10px 18px; border-radius: 12px;
        background: rgba(6,30,40,.78); color: #fff3d0;
        border: 1px solid rgba(255,212,128,.45);
        font: 600 14px/1.5 "Microsoft YaHei UI","PingFang SC",sans-serif;
        backdrop-filter: blur(4px);
        animation: bbHoopHint 4.2s ease forwards;
      }
      @keyframes bbHoopHint {
        0% { opacity: 0; transform: translate(-50%, 6px); }
        12% { opacity: 1; transform: translate(-50%, 0); }
        72% { opacity: 1; }
        100% { opacity: 0; transform: translate(-50%, -4px); }
      }
      #bb-goal-banner {
        position: fixed; left: 50%; top: 14%; transform: translate(-50%, -10px);
        z-index: 330; pointer-events: none; text-align: center;
        background: none; border: none; box-shadow: none;
        font: 900 clamp(34px, 7vw, 76px)/1.1 "Microsoft YaHei UI","PingFang SC",Impact,sans-serif;
        letter-spacing: 2px;
        color: #ffe88a;
        background-image: linear-gradient(180deg, #fffbe6 0%, #ffd54a 45%, #ff8a00 100%);
        -webkit-background-clip: text; background-clip: text;
        -webkit-text-fill-color: transparent;
        filter: drop-shadow(0 3px 0 rgba(120,50,0,.55)) drop-shadow(0 0 18px rgba(255,170,0,.85));
        opacity: 0;
        animation: bbGoal 2.2s cubic-bezier(.2,1.4,.3,1) forwards;
      }
      @keyframes bbGoal {
        0% { opacity: 0; transform: translate(-50%, 10px) scale(.4) rotate(-6deg); }
        12% { opacity: 1; transform: translate(-50%, 0) scale(1.25) rotate(2deg); }
        24% { transform: translate(-50%, 0) scale(1) rotate(0deg); }
        70% { opacity: 1; transform: translate(-50%, -4px) scale(1); }
        100% { opacity: 0; transform: translate(-50%, -28px) scale(1.06); }
      }
    `;
    document.head.appendChild(st);
  }

  function showHoopHint() {
    ensureHoopStyle();
    const old = document.getElementById("bb-hoop-hint");
    if (old) old.remove();
    const el = document.createElement("div");
    el.id = "bb-hoop-hint";
    el.textContent = "🏀 进入篮球场，点击「篮球」瞄准投篮";
    document.body.appendChild(el);
    window.setTimeout(() => { if (el.isConnected) el.remove(); }, 4300);
  }

  let goalCombo = 0;
  let goalComboLastAt = 0;
  function onGoal(name, x, z) {
    const now = performance.now();
    const combo = now - goalComboLastAt <= 3000 ? goalCombo + 1 : 1;
    goalCombo = combo;
    goalComboLastAt = now;
    showGoalBanner(combo);
    playSwish(x, z);
  }
  function showGoalBanner(combo) {
    ensureHoopStyle();
    const old = document.getElementById("bb-goal-banner");
    if (old) old.remove();
    const el = document.createElement("div");
    el.id = "bb-goal-banner";
    el.textContent = "进球 +" + combo;
    document.body.appendChild(el);
    window.setTimeout(() => { if (el.isConnected) el.remove(); }, 2300);
  }

  function playSwish(x, z) {
    if (!allowSound(recentGoalSounds, 4, 400)) return;
    const player = currentPlayer();
    if (player && Math.hypot(x - player.position[0], z - player.position[2]) > FX_MAX_DISTANCE_M) return;
    const ctxA = getAudio();
    if (!ctxA) return;
    try {
      const at = ctxA.currentTime + 0.01;
      // 低频冲击
      const thump = ctxA.createOscillator();
      const tg = ctxA.createGain();
      thump.type = "sine";
      thump.frequency.setValueAtTime(160, at);
      thump.frequency.exponentialRampToValueAtTime(55, at + 0.16);
      tg.gain.setValueAtTime(0.0001, at);
      tg.gain.exponentialRampToValueAtTime(0.3, at + 0.01);
      tg.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
      thump.connect(tg); tg.connect(ctxA.destination);
      thump.start(at); thump.stop(at + 0.25);
      // 清脆上行的琶音"叮叮叮叮"（E6 G6 C7 E7）
      const notes = [1318.5, 1568, 2093, 2637];
      for (let i = 0; i < notes.length; i += 1) {
        const st = at + i * 0.055;
        const osc = ctxA.createOscillator();
        const og = ctxA.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(notes[i], st);
        og.gain.setValueAtTime(0.0001, st);
        og.gain.exponentialRampToValueAtTime(0.16 - i * 0.02, st + 0.008);
        og.gain.exponentialRampToValueAtTime(0.0001, st + 0.42);
        osc.connect(og); og.connect(ctxA.destination);
        osc.start(st); osc.stop(st + 0.45);
      }
      // 高频闪光噪声
      const src = ctxA.createBufferSource();
      src.buffer = getNoiseBuffer(ctxA);
      src.loop = true;
      const hp = ctxA.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 3500;
      const ng = ctxA.createGain();
      ng.gain.setValueAtTime(0.0001, at);
      ng.gain.exponentialRampToValueAtTime(0.14, at + 0.015);
      ng.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
      src.connect(hp); hp.connect(ng); ng.connect(ctxA.destination);
      src.start(at); src.stop(at + 0.52);
      // 观众欢呼底噪（带通噪声缓起缓落）
      const cheer = ctxA.createBufferSource();
      cheer.buffer = getNoiseBuffer(ctxA);
      cheer.loop = true;
      const bp = ctxA.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 950;
      bp.Q.value = 0.7;
      const cg = ctxA.createGain();
      cg.gain.setValueAtTime(0.0001, at);
      cg.gain.exponentialRampToValueAtTime(0.07, at + 0.08);
      cg.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
      cheer.connect(bp); bp.connect(cg); cg.connect(ctxA.destination);
      cheer.start(at); cheer.stop(at + 0.95);
    } catch {
      // ignore
    }
  }

  function scheduleGoalCheck(ball) {
    for (const h of HOOPS) {
      const startY = ball.start[1], vy = ball.vy;
      const disc = vy * vy - 4 * 4.9 * (h.y - startY);
      if (disc < 0) continue;
      const tDown = (vy + Math.sqrt(disc)) / 9.8;
      if (!(tDown > 0.05 && tDown < ball.duration)) continue;
      const x = ball.start[0] + ball.vx * tDown;
      const z = ball.start[2] + ball.vz * tDown;
      if (Math.hypot(x - h.x, z - h.z) > HOOP_HIT_RADIUS) continue;
      const delay = Math.max(0, tDown * 1000 - (performance.now() - ball.at));
      window.setTimeout(() => {
        if (!balls.includes(ball)) return;
        if (!withinFxRange([h.x, h.y, h.z])) return;
        onGoal(ball.name, h.x, h.z);
      }, delay);
      return;
    }
  }

  let inCourt = false;
  function pointInCourt(x, z, c, pad) {
    return x >= c.x0 - pad && x <= c.x1 + pad && z >= c.z0 - pad && z <= c.z1 + pad;
  }
  function checkHoopProximity() {
    const player = currentPlayer();
    if (!player || !player.position) { inCourt = false; lastSamplePos = null; playerMoving = false; return; }
    const x = player.position[0], z = player.position[2];
    const nowT = performance.now();
    if (lastSamplePos && lastSampleAt) {
      const dt = (nowT - lastSampleAt) / 1000;
      if (dt > 0.05) {
        const sp = Math.hypot(x - lastSamplePos[0], z - lastSamplePos[1]) / dt;
        playerMoving = sp > 1.5;
      }
    }
    lastSamplePos = [x, z];
    lastSampleAt = nowT;
    let inside = false;
    for (const c of COURTS) { if (pointInCourt(x, z, c, 0)) { inside = true; break; } }
    if (inside) {
      if (!inCourt) { inCourt = true; showHoopHint(); }
      return;
    }
    if (inCourt) {
      let near = false;
      for (const c of COURTS) { if (pointInCourt(x, z, c, 1.5)) { near = true; break; } }
      if (!near) inCourt = false;
    }
  }

  function spawnBall(trajectory, name, local) {
    const now = performance.now();
    const duration = clamp(trajectory.duration, 0.4, 3);
    const model = acquireBallModel();
    const ball = {
      id: nextBallId++,
      name: String(name || "玩家").slice(0, 24),
      start: trajectory.start.slice(),
      target: trajectory.target.slice(),
      duration,
      vx: (trajectory.target[0] - trajectory.start[0]) / duration,
      vy: (trajectory.target[1] - trajectory.start[1] + 0.5 * GRAVITY * duration * duration) / duration,
      vz: (trajectory.target[2] - trajectory.start[2]) / duration,
      at: now,
      seed: Math.random() * TAU,
      model,
      local: Boolean(local),
    };
    while (balls.length >= MAX_BALLS) {
      const old = balls.shift();
      releaseBallModel(old.model);
    }
    balls.push(ball);
    if (local) debug.local += 1;
    else debug.received += 1;
    debug.last = {
      name: ball.name,
      target: ball.target,
      duration,
      local: Boolean(local),
      at: Date.now(),
    };
    playThrowSound(ball.start[0], ball.start[2]);
    scheduleBounceSounds(ball);
    if (local) scheduleGoalCheck(ball);
    // 静止停留期间不需要持续重绘；到淡出开始时再唤醒动画循环。
    window.setTimeout(() => {
      if (balls.includes(ball)) ensureAnimation();
    }, Math.max(0, (duration + STAY_S) * 1000 + 30));
    ensureAnimation();
    return ball;
  }

  function showHitOverlay() {
    if (!hitOverlay || !hitOverlay.isConnected) {
      hitOverlay = document.createElement("div");
      hitOverlay.id = "bb-hit-overlay";
      hitOverlay.setAttribute("aria-hidden", "true");
      const text = document.createElement("div");
      text.className = "bb-hit-text";
      text.textContent = "你被篮球砸了";
      hitOverlay.appendChild(text);
      document.body.appendChild(hitOverlay);
    }
    hitOverlay.classList.remove("show");
    void hitOverlay.offsetWidth;
    hitOverlay.classList.add("show");
    window.clearTimeout(hitOverlayTimer);
    hitOverlayTimer = window.setTimeout(() => hitOverlay?.classList.remove("show"), 1200);
  }

  function localHitInfo() {
    const player = currentPlayer();
    if (!player || !player.position) return null;
    let bottom = 0;
    let height = 1.45;
    let halfWidth = 0.38;
    try {
      const metrics = window.__firecracker?.modelMetrics?.();
      if (metrics && Number.isFinite(metrics.height) && metrics.height > 0.2) {
        bottom = metrics.bottom || 0;
        height = metrics.height;
        halfWidth = Math.max(0.25, metrics.halfWidth || 0.38);
      }
    } catch {
      // use fallback body size
    }
    return {
      x: player.position[0],
      y: player.position[1],
      z: player.position[2],
      bottom,
      height,
      radius: clamp(halfWidth + BALL_RADIUS + 0.05, 0.45, 1.1),
    };
  }

  function checkBallHit(ball, state, age, info) {
    if (ball.local || ball.hitMe || !info) return;
    if (age > ball.duration + 1.0) return;
    const dx = state.x - info.x;
    const dz = state.z - info.z;
    if (dx * dx + dz * dz > info.radius * info.radius) return;
    const relY = state.y - info.y;
    if (relY < info.bottom - 0.25 || relY > info.bottom + info.height + 0.3) return;
    ball.hitMe = true;
    showHitOverlay();
    window.__campusHealth?.damage?.(10, "basketball", ball.name);
  }

  function ballState(ball, age) {
    const duration = ball.duration;
    if (age < duration) {
      const x = ball.start[0] + ball.vx * age;
      const y = ball.start[1] + ball.vy * age - 0.5 * GRAVITY * age * age;
      const z = ball.start[2] + ball.vz * age;
      const spin = age * 7.2;
      return {
        x,
        y,
        z,
        alpha: 1,
        rx: spin * 0.85,
        ry: ball.seed + spin * 0.32,
        rz: spin * 0.42,
        rolling: false,
      };
    }
    const post = age - duration;
    let lift = 0;
    if (post < BOUNCE1_T) {
      const u = post / BOUNCE1_T;
      lift = 4 * BOUNCE1_H * u * (1 - u);
    } else if (post < BOUNCE1_T + BOUNCE2_T) {
      const u = (post - BOUNCE1_T) / BOUNCE2_T;
      lift = 4 * BOUNCE2_H * u * (1 - u);
    }
    let alpha = 1;
    if (post > STAY_S) alpha = Math.max(0, 1 - (post - STAY_S) / FADE_S);
    const spinTime = duration * 7.2 + Math.min(post, BOUNCE1_T + BOUNCE2_T) * 2.4;
    return {
      x: ball.target[0],
      y: ball.target[1] + lift,
      z: ball.target[2],
      alpha,
      rx: spinTime * 0.85,
      ry: ball.seed + spinTime * 0.32,
      rz: spinTime * 0.42,
      rolling: true,
    };
  }

  // ---------------------------------------------------------------- canvas
  function ensureCanvas() {
    if (!canvas || !canvas.isConnected) {
      canvas = document.createElement("canvas");
      canvas.id = "basketball-fx";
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
    if (canvas.style.display === "none") canvas.style.display = "block";
    return ctx;
  }

  function drawCrosshair(now) {
    if (!aiming || !ctx) return;
    const x = aimPointerX;
    const y = aimPointerY;
    const pulse = 0.5 + 0.5 * Math.sin(now / 240);
    const radius = 15 + pulse * 1.6;
    const gap = radius * 0.42;
    const tip = radius + 9;

    const stroke = (color, width) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.moveTo(gap, 0);
      ctx.lineTo(tip, 0);
      ctx.moveTo(-gap, 0);
      ctx.lineTo(-tip, 0);
      ctx.moveTo(0, gap);
      ctx.lineTo(0, tip);
      ctx.moveTo(0, -gap);
      ctx.lineTo(0, -tip);
      ctx.stroke();
    };

    ctx.save();
    ctx.translate(x, y);
    ctx.lineCap = "round";
    ctx.shadowColor = "rgba(255,170,60,.85)";
    ctx.shadowBlur = 8;
    stroke("rgba(28,18,8,.8)", 5.5);
    ctx.shadowBlur = 4;
    stroke("rgba(255,214,122,.98)", 2.4);
    // 中心星点
    ctx.beginPath();
    ctx.arc(0, 0, 3.4, 0, TAU);
    ctx.fillStyle = "rgba(32,20,9,.85)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, 2.1, 0, TAU);
    ctx.fillStyle = "rgba(255,238,186,1)";
    ctx.fill();
    ctx.restore();
  }

  function drawFallbackBall(x, y, radius, alpha, spin) {
    if (!ctx || alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(spin);
    ctx.fillStyle = "#e8752a";
    ctx.strokeStyle = "rgba(60,25,5,.75)";
    ctx.lineWidth = Math.max(1, radius * 0.09);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = "rgba(25,18,13,.85)";
    ctx.lineWidth = Math.max(1, radius * 0.08);
    ctx.beginPath();
    ctx.moveTo(-radius, 0);
    ctx.lineTo(radius, 0);
    ctx.moveTo(0, -radius);
    ctx.lineTo(0, radius);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-radius * 1.15, 0, radius * 1.35, -0.72, 0.72);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(radius * 1.15, 0, radius * 1.35, Math.PI - 0.72, Math.PI + 0.72);
    ctx.stroke();
    ctx.restore();
  }

  function step(now) {
    rafId = 0;
    if (!lastFrame) lastFrame = now;
    lastFrame = now;

    let hasFallbackBall = false;
    let hasRemoteBall = false;
    for (const ball of balls) {
      if (!ball.model) hasFallbackBall = true;
      if (!ball.local && !ball.hitMe) hasRemoteBall = true;
      if (hasFallbackBall && hasRemoteBall) break;
    }
    const need2d = aiming || hasFallbackBall;
    let context = null;
    if (need2d) {
      context = ensureCanvas();
      if (context) context.clearRect(0, 0, viewW, viewH);
    } else if (canvas && canvas.style.display !== "none") {
      canvas.style.display = "none";
    }

    let using3d = false;
    let hasActiveBall = false;
    if (aiming) drawCrosshair(now);
    const hitInfo = hasRemoteBall ? localHitInfo() : null;

    for (let i = balls.length - 1; i >= 0; i -= 1) {
      const ball = balls[i];
      if (!withinFxRange(ball.target)) {
        releaseBallModel(ball.model);
        balls.splice(i, 1);
        continue;
      }
      const age = (now - ball.at) / 1000;
      if (age >= ball.duration + STAY_S + FADE_S) {
        releaseBallModel(ball.model);
        balls.splice(i, 1);
        continue;
      }
      if (age < 0) {
        hasActiveBall = true;
        continue;
      }
      // 3D 球落地停稳后的 5 秒静止期不更新模型、不强制重绘；淡出开始时唤醒。
      const settleEnd = ball.duration + BOUNCE1_T + BOUNCE2_T + 0.06;
      const fadeStart = ball.duration + STAY_S - 0.02;
      const active = !ball.model || age < settleEnd || age >= fadeStart;
      if (!active) continue;
      hasActiveBall = true;
      const st = ballState(ball, age);
      checkBallHit(ball, st, age, hitInfo);
      if (ball.model) {
        using3d = true;
        try {
          ball.model.setState({
            x: st.x,
            y: st.y,
            z: st.z,
            alpha: st.alpha,
            rx: st.rx,
            ry: st.ry,
            rz: st.rz,
            scale: 1,
          });
        } catch {
          // ignore model error
        }
      } else if (context && st.alpha > 0.01) {
        const screen = projectWorld([st.x, st.y, st.z]);
        if (screen) {
          const up = projectWorld([st.x, st.y + 1, st.z]);
          let pxPerM = 20;
          if (up) pxPerM = Math.hypot(screen.x - up.x, screen.y - up.y) || 20;
          const radius = clamp(pxPerM * BALL_RADIUS, 4, 120);
          drawFallbackBall(screen.x, screen.y, radius, st.alpha, st.rx);
        }
      }
    }

    if (using3d && now - lastSceneRequestAt >= SCENE_REQUEST_MIN_MS) {
      lastSceneRequestAt = now;
      try { window.__campusRequestRender?.(); } catch { /* ignore */ }
    }
    if (aiming || hasActiveBall) {
      rafId = window.requestAnimationFrame(step);
    } else {
      lastFrame = 0;
    }
  }

  function ensureAnimation() {
    if (!rafId) rafId = window.requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- aim mode
  function startAim() {
    if (aiming) return;
    try { window.__firecracker?.cancelAim?.(); } catch { /* ignore */ }
    try { window.__rocket?.cancel?.(); } catch { /* ignore */ }
    try { window.__gas?.stop?.(); } catch { /* ignore */ }
    try { window.__firecracker?.setWeapon?.("basketball"); } catch { /* ignore */ }
    const world = window.__campusWorld;
    if (!world?.isWalking?.()) {
      notify("先点「奶娃漫游」切回步行，再投篮球");
      updateButtons();
      return;
    }
    if (!world?.getPlayer?.()) {
      notify("场景还在加载，稍等一下再试吧");
      updateButtons();
      return;
    }
    aiming = true;
    pointerDown = false;
    pointerId = null;
    ensureCanvas();
    aimPointerX = viewW * 0.5;
    aimPointerY = viewH * 0.56;
    aimSpec = null;
    updateAimAt(aimPointerX, aimPointerY);
    document.body.classList.add("bb-aiming");
    updateButtons();
    ensureAnimation();
  }

  function cancelAim() {
    if (!aiming) return;
    aiming = false;
    pointerDown = false;
    pointerId = null;
    aimSpec = null;
    document.body.classList.remove("bb-aiming");
    updateButtons();
    ensureAnimation();
  }

  function toggleAim() {
    if (aiming) cancelAim();
    else startAim();
  }

  function sendNet(payload) {
    if (!netSocket || netSocket.readyState !== WebSocket.OPEN) return false;
    try {
      return netSocket.send(JSON.stringify(payload)) !== false;
    } catch {
      return false;
    }
  }

  function commitThrow() {
    if (!aiming || !aimSpec) return;
    const now = Date.now();
    if (now < cooldownUntil) return;
    cooldownUntil = now + THROW_INTERVAL_MS;
    const spec = aimSpec;
    const name = currentPlayerName();
    const token = nextToken++;
    if (nextToken > 2147483647) nextToken = 1;
    localTokens.set(token, { name, until: now + 5000 });
    if (localTokens.size > 24) {
      for (const [key, value] of localTokens) {
        if (value.until < now || localTokens.size > 24) localTokens.delete(key);
      }
    }
    // 本机立即看到篮球；服务器回显同一 token 时忽略，避免重复生成。
    spawnBall(spec, name, true);
    sendNet([
      "basketball",
      spec.start.map((v) => Math.round(v * 1000) / 1000),
      spec.target.map((v) => Math.round(v * 1000) / 1000),
      Math.round(spec.duration * 1000) / 1000,
      token,
    ]);
    updateButtons();
    window.clearTimeout(commitThrow.timer);
    commitThrow.timer = window.setTimeout(() => updateButtons(), THROW_INTERVAL_MS + 30);
    ensureAnimation();
  }

  // ---------------------------------------------------------------- pointer / keys
  function isInteractiveTarget(target) {
    return Boolean(target?.closest?.(
      "button,select,input,textarea,a,#campusLive,#tools,#walkPanel,#walkExit,#walkHeader,#tourBox,#characterActions,#touchBar,#touchMenu,#liveCard,.fc-launch,#touchStick,#touchJump,#touchAltitude"
    ));
  }

  window.addEventListener("pointerdown", (event) => {
    if (!aiming) return;
    if (isInteractiveTarget(event.target)) return;
    if (event.pointerType === "mouse" && event.button === 2) {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelAim();
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!event.target?.closest?.("#stage")) return;
    if (pointerDown) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pointerDown = true;
    pointerId = event.pointerId;
    updateAimAt(event.clientX, event.clientY);
    try {
      event.target?.setPointerCapture?.(event.pointerId);
    } catch {
      // best effort
    }
    ensureAnimation();
  }, true);

  window.addEventListener("pointermove", (event) => {
    if (!aiming) return;
    if (pointerDown) {
      if (event.pointerId !== pointerId) return;
      updateAimAt(event.clientX, event.clientY);
    } else if (event.pointerType === "mouse") {
      updateAimAt(event.clientX, event.clientY);
    }
    ensureAnimation();
  }, { capture: true, passive: true });

  window.addEventListener("pointerup", (event) => {
    if (!aiming || !pointerDown || event.pointerId !== pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pointerDown = false;
    pointerId = null;
    updateAimAt(event.clientX, event.clientY);
    if (aimSpec) commitThrow();
    suppressClickUntil = Date.now() + 280;
    ensureAnimation();
  }, true);

  window.addEventListener("pointercancel", (event) => {
    if (event.pointerId === pointerId) {
      pointerDown = false;
      pointerId = null;
    }
  }, true);

  window.addEventListener("click", (event) => {
    if (!aiming) return;
    if (isInteractiveTarget(event.target)) return;
    if (Date.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  window.addEventListener("contextmenu", (event) => {
    if (!aiming) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cancelAim();
  }, true);

  window.addEventListener("keydown", (event) => {
    if (!aiming) return;
    const typing = event.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "");
    if (typing) return;
    if (event.key === "Escape" || event.code === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelAim();
    }
  }, true);

  window.addEventListener("blur", () => {
    if (aiming) cancelAim();
  });
  window.addEventListener("resize", () => {
    if (canvas) ensureCanvas();
    if (aiming) updateAimAt(aimPointerX, aimPointerY);
  });

  // ---------------------------------------------------------------- network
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
      if (payload[0] === "basketball") {
        const start = payload[3];
        const target = payload[4];
        const duration = Number(payload[5]);
        const token = Number(payload[6]) || 0;
        if (!isPointArray(start) || !isPointArray(target) || !Number.isFinite(duration)) return;
        if (!withinFxRange(target)) return;
        const name = String(payload[2] || "玩家").slice(0, 24);
        if (token) {
          const own = localTokens.get(token);
          if (own && own.name === name && own.until >= Date.now()) {
            localTokens.delete(token);
            return;
          }
        }
        const trajectory = makeTrajectory(start, target, clamp(duration, 0.4, 3));
        spawnBall(trajectory, name, false);
        ensureAnimation();
      } else if (payload[0] === "basketball_error") {
        debug.lastError = payload[1] || "error";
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

  function boot() {
    ensureStyle();
    ensureButtons();
    connectNet();
    window.setInterval(checkHoopProximity, 600);
  }

  window.addEventListener("DOMContentLoaded", ensureButtons);
  window.setInterval(ensureButtons, 500);
  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }

  window.__basketball = {
    startAim,
    cancelAim,
    toggleAim,
    isAiming: () => aiming,
    throwNow: commitThrow,
    state: () => ({
      aiming,
      aimSpec: aimSpec
        ? {
            start: aimSpec.start,
            target: aimSpec.target,
            duration: aimSpec.duration,
            distance: aimSpec.distance,
          }
        : null,
      balls: balls.map((ball) => ({
        id: ball.id,
        name: ball.name,
        local: ball.local,
        ageMs: Math.round(performance.now() - ball.at),
        duration: ball.duration,
        target: ball.target,
      })),
      connected: Boolean(netSocket && netSocket.readyState === WebSocket.OPEN),
      debug,
    }),
  };
})();
