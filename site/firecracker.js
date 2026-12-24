/*
 * 校园鞭炮 · 投掷版
 *
 * Click "扔鞭炮", move the mouse (a dotted 3D parabola and landing marker
 * follow it), then click to throw. The firecracker flies along that parabola,
 * explodes at the landing point, and the same flight is broadcast to other
 * players over the unified /campus/ws connection.
 *
 * The packed game bundle exposes window.__campusWorld (camera projection and
 * aim rays); this file works without modifying any other game logic.
 */
(() => {
  "use strict";

  if (window.__campusFirecrackersLoaded) return;
  window.__campusFirecrackersLoaded = true;

  const TAU = Math.PI * 2;
  const GRAVITY = 9.8;
  const MIN_RANGE = 1.6;
  const MAX_RANGE = 28;
  const MAX_WATER_RANGE = 12;
  const NEAR_BLAST_RADIUS = 14;
  const FX_MAX_DISTANCE_M = 50;
  const SPRAY_MIN_INTERVAL_MS = 200;
  const SPRAY_MOVE_EPS_M = 0.1;
  const THROW_INTERVAL_MS = 2000;
  const WEAPON_ORDER = ["firecracker", "water", "basketball", "gas"];
  const rand = (min, max) => min + Math.random() * (max - min);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const debug = (window.__firecrackerDebug = { received: 0, local: 0, last: null });
  let cooldownUntil = 0;
  let pendingThrow = false;
  let modelMetricsCache = { key: "", metrics: null };
  let buttons = [];
  let announceTimer = 0;
  let funSocket = null;
  let funRetry = 0;
  let funRetryTimer = 0;
  let suppressClickUntil = 0;
  let blockContextUntil = 0;
  let aim = null;
  let wheelAim = false;
  let previousHand = "sword";
  const WEAPON_STORAGE_KEY = "zhyz.weapon.v1";
  function loadSavedWeapon() {
    try {
      const saved = localStorage.getItem(WEAPON_STORAGE_KEY);
      return WEAPON_ORDER.includes(saved) ? saved : "firecracker";
    } catch {
      return "firecracker";
    }
  }
  function saveWeaponChoice() {
    try { localStorage.setItem(WEAPON_STORAGE_KEY, currentWeapon); } catch { /* ignore */ }
  }
  let currentWeapon = loadSavedWeapon();
  function setWeapon(kind) {
    if (!WEAPON_ORDER.includes(kind)) return;
    currentWeapon = kind;
    saveWeaponChoice();
    updateButtonState();
  }
  const throws = [];
  const sprays = new Map();
  let localSpray = null;
  let pendingThrowSpec = null;
  let pendingThrowTimer = 0;

  // ------------------------------------------------------------------ CSS
  const style = document.createElement("style");
  style.id = "firecracker-style";
  style.textContent = `
    #firecracker-fx {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      pointer-events: none;
      z-index: 50;
    }
    .fc-launch {
      background: #c64527 !important;
      color: #fff8df !important;
      font-weight: 700 !important;
      text-shadow: 0 1px 1px #641508;
      transition: transform .12s ease, background .12s ease, opacity .12s ease;
    }
    .fc-launch:hover { background: #a9321a !important; color: #fff !important; }
    .fc-launch:active:not(:disabled) { transform: scale(.94); }
    .fc-launch:disabled { opacity: .6; cursor: wait; }
    .fc-water-btn { background: #166b93 !important; color: #f1fcff !important; text-shadow: 0 1px 1px #063249; }
    .fc-water-btn:hover { background: #0d587d !important; color: #fff !important; }
    .fc-launch.fc-current-weapon { outline: 2px solid #fff2b3; outline-offset: 2px; box-shadow: 0 0 12px #fff2b366; }
    #fc-watergun {
      position: fixed;
      right: clamp(10px, 3.4vw, 46px);
      bottom: clamp(10px, 3vh, 34px);
      width: min(30vw, 370px);
      max-width: 48vh;
      z-index: 49;
      pointer-events: none;
      filter: drop-shadow(0 14px 14px #08283655);
      transform-origin: 82% 96%;
      animation: fcWaterGunSway 1.8s ease-in-out infinite alternate;
      will-change: transform;
    }
    #fc-watergun[hidden] { display: none; }
    #fc-watergun svg { display: block; width: 100%; height: auto; overflow: visible; }
    #fc-watergun.spraying { animation: fcWaterGunRecoil .12s linear infinite alternate; }
    @media (max-width: 700px), (pointer: coarse) {
      #fc-watergun {
        width: clamp(145px, 29vw, 245px);
        right: 8px;
        bottom: clamp(96px, 19vh, 190px);
      }
    }
    @keyframes fcWaterGunSway {
      from { transform: translate3d(0, 5px, 0) rotate(-1.2deg); }
      to { transform: translate3d(0, -5px, 0) rotate(.8deg); }
    }
    @keyframes fcWaterGunRecoil {
      from { transform: translate3d(0, 0, 0) rotate(-1.5deg); }
      to { transform: translate3d(0, -3px, 0) rotate(1.6deg); }
    }
    @media (prefers-reduced-motion: reduce) {
      #fc-watergun, #fc-watergun.spraying { animation: none; }
    }
    #firecracker-live { border-left: 1px solid #ffffff30; }
    #fc-announce {
      position: fixed;
      left: 50%;
      top: 18px;
      max-width: 88vw;
      transform: translate(-50%, -18px);
      opacity: 0;
      pointer-events: none;
      z-index: 60;
      padding: 9px 20px;
      border-radius: 999px;
      border: 1px solid #ffd37a;
      background: linear-gradient(90deg, #70210d, #b53a17 50%, #70210d);
      color: #fff3c2;
      box-shadow: 0 8px 28px #3b120c66, inset 0 1px 0 #ffe7a14d;
      font: 700 15px/1.5 "Microsoft YaHei UI", "PingFang SC", sans-serif;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: opacity .2s ease, transform .2s ease;
    }
    #fc-announce.show { opacity: 1; transform: translate(-50%, 0); }
    #fc-aimbar {
      position: fixed;
      left: 50%;
      top: 64px;
      z-index: 61;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 3px 11px;
      max-width: 92vw;
      padding: 7px 14px;
      opacity: 0;
      pointer-events: none;
      transform: translate(-50%, -10px);
      border: 1px solid #ffd77b77;
      border-radius: 12px;
      background: #102f39ed;
      color: #fff7d6;
      box-shadow: 0 5px 20px #04202e66;
      font: 600 13px/1.55 "Microsoft YaHei UI", "PingFang SC", sans-serif;
      transition: opacity .15s ease, transform .15s ease;
    }
    #fc-aimbar.show { opacity: 1; transform: translate(-50%, 0); }
    /* 武器操作已由按钮/画面提示表达，不再单独显示道具使用提示条。 */
    #fc-aimbar { display: none !important; }
    #fc-aimbar b { color: #ffd77b; }
    #fc-aimbar kbd {
      padding: 1px 5px;
      border: 1px solid #ffffff3b;
      border-radius: 4px;
      background: #ffffff18;
      font: inherit;
    }
    #fc-aimdistance { color: #95f4df; font-variant-numeric: tabular-nums; }
    #fc-aimbar .fc-touch-hint { display: none; }
    body.touchMode #fc-aimbar .fc-touch-hint { display: inline; }
    body.touchMode #fc-aimbar .fc-mouse-hint { display: none; }
    #fc-aimbar #fc-aim-cancel {
      pointer-events: auto;
      cursor: pointer;
      padding: 2px 9px;
      min-height: 25px;
      border: 1px solid #ffffff4d;
      border-radius: 7px;
      background: #ffffff17;
      color: #fff7d6;
      font: inherit;
      line-height: 1.5;
    }
    #fc-aimbar #fc-aim-cancel:hover { background: #ffffff2c; }
    /* 手机端：鞭炮/水枪放在跳跃键旁边，圆形按钮（位置由 layoutTouchDock 跟随 #touchJump 计算） */
    #fc-touch-dock {
      --fc-touch-size: 56px;
      position: fixed;
      z-index: 5;
      display: none;
      align-items: center;
      gap: 6px;
      pointer-events: none;
    }
    body.touchMode.flying.walking #fc-touch-dock { display: flex; }
    #fc-touch-dock.fc-touch-dock-stack { flex-direction: column; }
    #fc-touch-dock .fc-launch {
      width: var(--fc-touch-size);
      height: var(--fc-touch-size);
      min-width: 0;
      padding: 0;
      border-radius: 50%;
      border: 2px solid #fff6;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 1px;
      font-size: 10px;
      line-height: 1.1;
      white-space: nowrap;
      pointer-events: auto;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      box-shadow: 0 0 0 4px #172c3c33, 0 4px 14px #001d3444;
      text-shadow: 0 1px 2px #3a0d05;
    }
    #fc-touch-dock .fc-launch:not(.fc-water-btn) {
      background: linear-gradient(155deg, #e26743, #b5371a) !important;
    }
    #fc-touch-dock .fc-water-btn {
      background: linear-gradient(155deg, #2e98cc, #11618a) !important;
    }
    #fc-touch-dock .fc-launch > span[aria-hidden="true"] { font-size: 20px; line-height: 1; }
    #fc-touch-dock .fc-launch .fc-label { font-size: 10px; line-height: 1.15; }
    #fc-touch-dock .fc-launch:active:not(:disabled) { transform: scale(.93); }
    #fc-touch-dock .fc-launch.fc-current-weapon {
      outline: none;
      box-shadow: 0 0 0 3px #fff2b3, 0 0 14px #fff2b366;
    }
    #fc-touch-dock .fc-launch:disabled { opacity: .65; }
    body.fc-aiming, body.fc-aiming #stage canvas { cursor: crosshair !important; }
    body.fc-water-fps #stage canvas { cursor: none !important; }
    body.fc-aiming { touch-action: none; }
    @media (max-width: 520px) {
      #fc-announce { top: 10px; font-size: 13px; padding: 7px 13px; }
      #fc-aimbar { top: 56px; font-size: 12px; padding: 6px 10px; }
    }
    /* 竖屏手机：鞭炮提示放到右上角、半透明小胶囊，不遮挡顶部菜单栏 */
    @media (orientation: portrait) and (max-width: 700px) {
      #fc-announce {
        left: auto;
        right: max(8px, env(safe-area-inset-right));
        top: max(6px, env(safe-area-inset-top));
        max-width: 118px;
        transform: translateY(-12px);
        white-space: normal;
        overflow: visible;
        text-overflow: clip;
        text-align: center;
        padding: 4px 7px;
        border-radius: 11px;
        border-color: #ffd37a80;
        background: #7a2613c4;
        color: #fff3c2eb;
        box-shadow: 0 4px 14px #3b120c40;
        font-size: 11px;
        line-height: 1.3;
        backdrop-filter: blur(3px);
        -webkit-backdrop-filter: blur(3px);
      }
      #fc-announce.show { opacity: .86; transform: translateY(0); }
      #fc-aimbar { top: 64px; }
    }
  `;
  document.head.appendChild(style);

  // ---------------------------------------------------------------- canvas
  const canvas = document.createElement("canvas");
  canvas.id = "firecracker-fx";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  let viewW = 0;
  let viewH = 0;
  let dpr = 1;

  const coarsePointer = window.matchMedia?.("(pointer: coarse)")?.matches === true;
  function resizeCanvas() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, coarsePointer ? 1.25 : 1.5);
    canvas.width = Math.max(1, Math.floor(viewW * dpr));
    canvas.height = Math.max(1, Math.floor(viewH * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);

  // Particles are plain records: cheap to create and capped per effect.
  const sparks = [];
  const confetti = [];
  const flashes = [];
  const rings = [];
  const smoke = [];
  const callouts = [];
  let rafId = 0;
  let lastFrame = 0;
  let smokeSerial = 0;
  let frameAvgMs = 16;
  let fxPerf = 1;
  const MAX_EFFECT_PARTICLES = 320;
  const MAX_SMOKE = 60;
  const recentExplosionSounds = [];
  const recentWhooshSounds = [];
  function allowSound(list, maxCount, windowMs) {
    const now = performance.now();
    while (list.length && now - list[0] > windowMs) list.shift();
    if (list.length >= maxCount) return false;
    list.push(now);
    return true;
  }

  const palettes = [
    ["#ffe08a", "#ffb347", "#ff5b32", "#fff3c4"],
    ["#ffd166", "#ff9f1c", "#ff7b00", "#fff0b3"],
    ["#ff7eb6", "#ffd166", "#6fe7ff", "#b397ff", "#ff8a70"],
    ["#fff3c4", "#ffd166", "#ff6b35", "#e63946"],
  ];

  function addBurst(x, y, options = {}) {
    const {
      count = 30,
      palette = palettes[0],
      speed = 310,
      gravity = 420,
      confettiCount = 12,
      scale = 1,
    } = options;
    const reduced = (prefersReducedMotion ? 0.35 : 1) * (coarsePointer ? 0.8 : 1) * fxPerf;
    const room = Math.max(0, MAX_EFFECT_PARTICLES - sparks.length - confetti.length);
    const sparkTarget = Math.min(Math.ceil(count * reduced), Math.ceil(room * 0.7));
    const confettiTarget = Math.min(Math.ceil(confettiCount * reduced), Math.max(0, room - sparkTarget));

    flashes.push({ x, y, age: 0, life: 0.34, radius: 115 * scale });
    rings.push({ x, y, age: 0, life: 0.55, radius: 22 * scale, spread: 150 * scale, width: 4 * scale, color: palette[0] });
    while (flashes.length > 40) flashes.shift();
    while (rings.length > 40) rings.shift();

    for (let i = 0; i < sparkTarget; i += 1) {
      const angle = rand(0, TAU);
      const velocity = rand(0.28, 1) * speed * scale;
      sparks.push({
        x,
        y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity - 70 * scale,
        life: rand(0.48, 1.18),
        size: rand(1.2, 2.8) * scale,
        gravity: gravity * scale,
        color: palette[Math.floor(Math.random() * palette.length)],
      });
    }

    for (let i = 0; i < confettiTarget; i += 1) {
      const angle = rand(0, TAU);
      const velocity = rand(0.25, 0.82) * speed * scale;
      confetti.push({
        x,
        y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity - 90 * scale,
        gravity: gravity * 0.42 * scale,
        w: rand(4, 9) * scale,
        h: rand(3, 6) * scale,
        rot: rand(0, TAU),
        vr: rand(-9, 9),
        life: rand(0.9, 1.8),
        color: palette[Math.floor(Math.random() * palette.length)],
      });
    }

    for (let i = 0; i < 4; i += 1) {
      while (smoke.length >= MAX_SMOKE) smoke.shift();
      smoke.push({
        x: x + rand(-25, 25) * scale,
        y: y + rand(-15, 25) * scale,
        vx: rand(-14, 14) * scale,
        vy: rand(-30, -8) * scale,
        radius: rand(15, 30) * scale,
        age: rand(-0.25, 0),
        life: rand(0.85, 1.6),
        drift: ++smokeSerial,
      });
    }

    ensureAnimation();
  }

  function addCallout(x, y, text, kind, scale = 1) {
    while (callouts.length >= 12) callouts.shift();
    callouts.push({
      x,
      y,
      text,
      kind,
      scale,
      age: 0,
      life: kind === "bang" ? 1.35 : 1.6,
    });
  }

  function paintSmoke() {
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    for (let i = smoke.length - 1; i >= 0; i -= 1) {
      const puff = smoke[i];
      const t = puff.age / puff.life;
      if (t < 0) continue;
      if (t >= 1) {
        smoke.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = 0.14 * (1 - t) * Math.min(1, t * 5);
      ctx.fillStyle = "#645a52";
      ctx.beginPath();
      ctx.arc(puff.x, puff.y, puff.radius * (0.6 + t * 1.2), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function paintFlashes() {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = flashes.length - 1; i >= 0; i -= 1) {
      const flash = flashes[i];
      const p = flash.age / flash.life;
      if (p >= 1) {
        flashes.splice(i, 1);
        continue;
      }
      const r = flash.radius * (0.35 + 0.9 * p);
      const gradient = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, r);
      gradient.addColorStop(0, `rgba(255,244,193,${(1 - p) * 0.88})`);
      gradient.addColorStop(0.25, `rgba(255,183,73,${(1 - p) * 0.48})`);
      gradient.addColorStop(1, "rgba(255,110,35,0)");
      ctx.fillStyle = gradient;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(flash.x, flash.y, r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function paintRings() {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const ring = rings[i];
      const p = ring.age / ring.life;
      if (p >= 1) {
        rings.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = (1 - p) * 0.7;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(0.8, (ring.width || 4) * (1 - p));
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.radius + p * (ring.spread || 150), 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  function paintSparks(dt) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const spark = sparks[i];
      spark.life -= dt;
      if (spark.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      spark.vy += spark.gravity * dt;
      spark.vx *= Math.pow(0.986, dt * 60);
      spark.vy *= Math.pow(0.994, dt * 60);
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      ctx.globalAlpha = Math.min(1, (spark.life / 0.5) * 0.98);
      ctx.strokeStyle = spark.color;
      ctx.lineWidth = spark.size;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(spark.x, spark.y);
      ctx.lineTo(spark.x - spark.vx * 0.025, spark.y - spark.vy * 0.025);
      ctx.stroke();
    }
    ctx.restore();
  }

  function paintConfetti(dt) {
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    for (let i = confetti.length - 1; i >= 0; i -= 1) {
      const paper = confetti[i];
      paper.life -= dt;
      if (paper.life <= 0) {
        confetti.splice(i, 1);
        continue;
      }
      paper.vy += paper.gravity * dt;
      paper.vx *= Math.pow(0.992, dt * 60);
      paper.x += paper.vx * dt;
      paper.y += paper.vy * dt;
      paper.rot += paper.vr * dt;
      ctx.save();
      ctx.translate(paper.x, paper.y);
      ctx.rotate(paper.rot);
      ctx.globalAlpha = Math.min(0.95, paper.life / 0.55);
      ctx.fillStyle = paper.color;
      ctx.fillRect(-paper.w / 2, -paper.h / 2, paper.w, paper.h * Math.max(0.14, Math.abs(Math.cos(paper.rot))));
      ctx.restore();
    }
    ctx.restore();
  }

  function paintCallouts(dt) {
    for (let i = callouts.length - 1; i >= 0; i -= 1) {
      const item = callouts[i];
      item.age += dt;
      const p = item.age / item.life;
      if (p >= 1) {
        callouts.splice(i, 1);
        continue;
      }
      const alpha = Math.min(1, p * 10) * Math.min(1, (1 - p) * 3);
      const cs = clamp(item.scale || 1, 0.6, 1.2);
      const rise = item.age * (item.kind === "bang" ? 20 : 8) * cs;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (item.kind === "bang") {
        const size = 32 * cs * (1 + 0.18 * Math.sin(Math.min(1, p * 7) * Math.PI));
        ctx.font = `900 ${size}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.lineWidth = 8 * cs;
        ctx.lineJoin = "round";
        ctx.strokeStyle = "rgba(61,17,5,.9)";
        ctx.strokeText(item.text, item.x, item.y - 63 * cs - rise);
        ctx.fillStyle = "#ffe495";
        ctx.fillText(item.text, item.x, item.y - 63 * cs - rise);
      } else {
        ctx.font = `700 ${Math.round(18 * cs)}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.lineWidth = 5 * cs;
        ctx.strokeStyle = "rgba(25,19,16,.85)";
        ctx.strokeText(item.text, item.x, item.y - 84 * cs - rise);
        ctx.fillStyle = "#fff6d8";
        ctx.fillText(item.text, item.x, item.y - 84 * cs - rise);
      }
      ctx.restore();
    }
  }

  // ----------------------------------------------------------- physics / aim
  function pointAt(trajectory, seconds) {
    return [
      trajectory.start[0] + trajectory.vx * seconds,
      trajectory.start[1] + trajectory.vy * seconds - 0.5 * GRAVITY * seconds * seconds,
      trajectory.start[2] + trajectory.vz * seconds,
    ];
  }

  function makeTrajectory(start, target, duration) {
    const flight = clamp(duration, 0.35, 3);
    return {
      start: [...start],
      target: [...target],
      duration: flight,
      vx: (target[0] - start[0]) / flight,
      vz: (target[2] - start[2]) / flight,
      vy: (target[1] - start[1] + 0.5 * GRAVITY * flight * flight) / flight,
      distance: Math.hypot(target[0] - start[0], target[2] - start[2]),
    };
  }

  function currentPlayer() {
    try {
      return window.__campusWorld?.getPlayer() || null;
    } catch {
      return null;
    }
  }

  function withinFxRange(point) {
    const viewer = currentPlayer();
    if (!viewer || !point) return true;
    return Math.hypot(point[0] - viewer.position[0], point[2] - viewer.position[2]) <= FX_MAX_DISTANCE_M;
  }

  function computeThrowSpec(px, py) {
    const world = window.__campusWorld;
    if (!world?.aimRay || !world?.project) return null;
    const player = currentPlayer();
    if (!player) return null;
    const ray = world.aimRay(px, py);
    if (!ray) return null;

    const origin = ray.origin;
    const direction = ray.direction;
    // Land on the player's current floor height. This works well in the
    // outdoor plaza and on a floor instead of projecting down through it.
    const planeY = Math.max(0.05, player.position[1] + 0.04);
    let target = null;
    if (direction[1] < -0.015) {
      const hit = (planeY - origin[1]) / direction[1];
      if (Number.isFinite(hit) && hit > 0.1 && hit < 300) {
        target = [origin[0] + direction[0] * hit, planeY, origin[2] + direction[2] * hit];
      }
    }
    if (!target) {
      const horizontal = Math.hypot(direction[0], direction[2]);
      let ux = 0;
      let uz = -1;
      if (horizontal > 1e-4) {
        ux = direction[0] / horizontal;
        uz = direction[2] / horizontal;
      } else {
        ux = -Math.sin(player.yaw || 0);
        uz = -Math.cos(player.yaw || 0);
      }
      target = [player.position[0] + ux * MAX_RANGE, planeY, player.position[2] + uz * MAX_RANGE];
    }

    // Clamp to a comfortable throwing range around the player.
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

    const horizontal = Math.max(0.2, Math.hypot(target[0] - player.position[0], target[2] - player.position[2]));
    const ux = (target[0] - player.position[0]) / horizontal;
    const uz = (target[2] - player.position[2]) / horizontal;
    const start = window.__campusHands?.throwOrigin() || [
      player.position[0] + ux * 0.45,
      player.position[1] + 1.08,
      player.position[2] + uz * 0.45,
    ];
    const throwDistance = Math.hypot(target[0] - start[0], target[2] - start[2]);
    const duration = clamp(throwDistance / 10.5, 0.75, 2.05);
    const trajectory = makeTrajectory(start, target, duration);
    trajectory.distance = throwDistance;
    return trajectory;
  }

  function makeWaterTrajectory(start, target) {
    const distance = Math.hypot(target[0] - start[0], target[2] - start[2]);
    return makeTrajectory(start, target, clamp(distance / 8, 0.3, 1.1));
  }

  function activeModelMetrics() {
    const world = window.__campusWorld;
    const root = world?.getActorRoot?.();
    if (!root) return null;
    let carMode = false;
    try {
      carMode = Boolean(world.isCarMode?.());
    } catch {
      carMode = false;
    }
    const actorRoot = carMode && world.car?.root ? world.car.root : root;
    const rootScale = root.scale || { x: 1, y: 1, z: 1 };
    const scaleKey = `${(rootScale.x || 1).toFixed(3)}:${(rootScale.y || 1).toFixed(3)}:${(rootScale.z || 1).toFixed(3)}`;
    const key = `${carMode ? "car" : "person"}:${scaleKey}`;
    if (modelMetricsCache.key === key && modelMetricsCache.metrics) {
      return modelMetricsCache.metrics;
    }
    try {
      root.updateWorldMatrix(true, true);
      const rootInverse = root.matrixWorld.clone().invert();
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let meshes = 0;
      actorRoot.traverse((object) => {
        if (!object.isMesh || !object.geometry) return;
        // 只统计当前显示中的模型（人物或汽车）的网格。
        let node = object;
        let visible = true;
        while (node && node !== root) {
          if (!node.visible) {
            visible = false;
            break;
          }
          node = node.parent;
        }
        if (!visible) return;
        object.geometry.computeBoundingBox();
        if (!object.geometry.boundingBox) return;
        const localMatrix = rootInverse.clone().multiply(object.matrixWorld);
        const box = object.geometry.boundingBox.clone().applyMatrix4(localMatrix);
        minX = Math.min(minX, box.min.x); maxX = Math.max(maxX, box.max.x);
        minY = Math.min(minY, box.min.y); maxY = Math.max(maxY, box.max.y);
        minZ = Math.min(minZ, box.min.z); maxZ = Math.max(maxZ, box.max.z);
        meshes += 1;
      });
      if (!meshes || !Number.isFinite(minX) || !Number.isFinite(maxX)) {
        modelMetricsCache = { key, metrics: null };
        return null;
      }
      const metrics = {
        halfWidth: ((maxX - minX) * (rootScale.x || 1)) / 2,
        halfLength: ((maxZ - minZ) * (rootScale.z || 1)) / 2,
        bottom: minY * (rootScale.y || 1),
        height: (maxY - minY) * (rootScale.y || 1),
      };
      modelMetricsCache = { key, metrics };
      return metrics;
    } catch {
      return null;
    }
  }

  function computeSpraySpec(px, py) {
    const throwSpec = computeThrowSpec(px, py);
    if (!throwSpec) return null;
    const baseStart = throwSpec.start;
    const target = throwSpec.target;
    let start = baseStart;
    const player = currentPlayer();
    if (player) {
      const fx = target[0] - player.position[0];
      const fz = target[2] - player.position[2];
      const horizontal = Math.hypot(fx, fz);
      const metrics = activeModelMetrics();
      if (horizontal > 1e-4 && metrics) {
        // 水枪起点按当前模型（人物/汽车）的实际尺寸计算：
        // 高度取模型高度的约 78%，前后/左右按模型包围盒在对应方向的半宽外推。
        const fwdX = fx / horizontal;
        const fwdZ = fz / horizontal;
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const yaw = player.yaw || 0;
        const axisRightX = Math.cos(yaw);
        const axisRightZ = -Math.sin(yaw);
        const axisFwdX = Math.sin(yaw);
        const axisFwdZ = Math.cos(yaw);
        const extentAlong = (ux, uz) =>
          Math.abs(ux * axisRightX + uz * axisRightZ) * metrics.halfWidth +
          Math.abs(ux * axisFwdX + uz * axisFwdZ) * metrics.halfLength;
        const forwardOffset = extentAlong(fwdX, fwdZ);
        const sideOffset = extentAlong(rightX, rightZ) * 0.36;
        const nozzleY = player.position[1] + metrics.bottom + metrics.height * 0.78;
        start = [
          player.position[0] + fwdX * forwardOffset + rightX * sideOffset,
          nozzleY,
          player.position[2] + fwdZ * forwardOffset + rightZ * sideOffset,
        ];
      } else if (horizontal > 1e-4) {
        // 模型还没加载出来时的兜底：沿用原来的小幅侧移。
        start = [baseStart[0] - (fz / horizontal) * 0.17, baseStart[1], baseStart[2] + (fx / horizontal) * 0.17];
      }
    }
    const dx = target[0] - start[0];
    const dz = target[2] - start[2];
    const distance = Math.hypot(dx, dz);
    let tx = target[0];
    let tz = target[2];
    if (distance > MAX_WATER_RANGE) {
      tx = start[0] + (dx / distance) * MAX_WATER_RANGE;
      tz = start[2] + (dz / distance) * MAX_WATER_RANGE;
    }
    return makeWaterTrajectory(start, [tx, target[1], tz]);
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

  // 按落点处的“每米像素数”缩放爆炸特效，让远处爆炸小、近处爆炸大。
  function explosionPerspectiveScale(point) {
    const base = projectWorld(point);
    if (!base) return 1;
    const probes = [
      projectWorld([point[0] + 1, point[1], point[2]]),
      projectWorld([point[0], point[1], point[2] + 1]),
    ];
    let pxPerMeter = 0;
    for (const probe of probes) {
      if (!probe) continue;
      pxPerMeter = Math.max(pxPerMeter, Math.hypot(probe.x - base.x, probe.y - base.y));
    }
    if (!Number.isFinite(pxPerMeter) || pxPerMeter <= 0.01) return 1;
    const reference = Math.max(48, viewH * 0.082);
    return clamp(pxPerMeter / reference, 0.3, 1.7);
  }

  function trajectoryScreenPoints(trajectory, fromFraction = 0, toFraction = 1, count = 38) {
    const segments = [];
    let segment = [];
    for (let i = 0; i <= count; i += 1) {
      const fraction = i / count;
      if (fraction < fromFraction - 1e-6 || fraction > toFraction + 1e-6) continue;
      const screen = projectWorld(pointAt(trajectory, fraction * trajectory.duration));
      if (!screen) {
        if (segment.length > 1) segments.push(segment);
        segment = [];
      } else {
        segment.push(screen);
      }
    }
    if (segment.length > 1) segments.push(segment);
    return segments;
  }

  function strokeSegments(segments, color, width, alpha, dash = [], glow = 0, glowColor = "#ff7a1a") {
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash(dash);
    ctx.shadowBlur = glow;
    ctx.shadowColor = glowColor;
    for (const segment of segments) {
      ctx.beginPath();
      ctx.moveTo(segment[0].x, segment[0].y);
      for (let i = 1; i < segment.length; i += 1) ctx.lineTo(segment[i].x, segment[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTrajectory(trajectory, alpha, options = {}) {
    const segments = trajectoryScreenPoints(
      trajectory,
      options.fromFraction ?? 0,
      options.toFraction ?? 1,
    );
    if (!segments.length) return;
    if (!options.noUnderlay) {
      strokeSegments(segments, "#4c1b0a", (options.width ?? 2.6) + 2.2, alpha * 0.62, options.dash ?? [7, 6], 0);
    }
    strokeSegments(
      segments,
      options.color ?? "#ffdc7d",
      options.width ?? 2.2,
      alpha,
      options.dash ?? [7, 6],
      options.glow ?? 6,
      options.glowColor ?? "#ff7a1a",
    );
  }

  function drawLandingMarker(trajectory, now, kind = "firecracker") {
    const target = trajectory.target;
    const center = projectWorld([target[0], target[1] + 0.08, target[2]]);
    if (!center) return;
    const isWater = kind === "water";
    const ringColor = isWater ? "#a9eeff" : "#ffe086";
    const glowColor = isWater ? "#1d9bd3" : "#ff7a1a";
    const radius = 0.52;
    const segments = [];
    let current = null;
    for (let i = 0; i <= 32; i += 1) {
      const angle = (i / 32) * TAU;
      const point = projectWorld([
        target[0] + Math.cos(angle) * radius,
        target[1] + 0.05,
        target[2] + Math.sin(angle) * radius,
      ]);
      if (!point) {
        if (current?.length > 1) segments.push(current);
        current = null;
      } else {
        if (!current) current = [];
        current.push(point);
      }
    }
    if (current?.length > 1) segments.push(current);
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 2;
    ctx.shadowBlur = 8;
    ctx.shadowColor = glowColor;
    ctx.globalAlpha = 0.92;
    for (const segment of segments) {
      ctx.beginPath();
      ctx.moveTo(segment[0].x, segment[0].y);
      for (let i = 1; i < segment.length; i += 1) ctx.lineTo(segment[i].x, segment[i].y);
      ctx.stroke();
    }
    const pulse = 1 + 0.16 * Math.sin(now / 170);
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(center.x - 9 * pulse, center.y);
    ctx.lineTo(center.x + 9 * pulse, center.y);
    ctx.moveTo(center.x, center.y - 9 * pulse);
    ctx.lineTo(center.x, center.y + 9 * pulse);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(center.x, center.y, 2.4, 0, TAU);
    ctx.fillStyle = isWater ? "#e9fbff" : "#fff4c5";
    ctx.fill();
    const label = `${isWater ? "水枪落点" : "预计落点"} ${trajectory.distance.toFixed(1)} m`;
    ctx.font = '700 12px "Microsoft YaHei UI", "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const labelX = clamp(center.x, 76, viewW - 76);
    const labelY = Math.max(24, center.y - 19);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(49,17,6,.88)";
    ctx.strokeText(label, labelX, labelY);
    ctx.fillStyle = isWater ? "#e9fbff" : "#fff4c5";
    ctx.fillText(label, labelX, labelY);
    ctx.restore();
  }

  function drawProjectile(trajectory, elapsed, now) {
    const t = clamp(elapsed, 0, trajectory.duration);
    const head = projectWorld(pointAt(trajectory, t));
    if (head) {
      // A bright hand-sized flare so the projectile is visible against the sky.
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const glow = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, 20);
      glow.addColorStop(0, "rgba(255,247,203,.98)");
      glow.addColorStop(0.3, "rgba(255,181,60,.72)");
      glow.addColorStop(1, "rgba(255,80,20,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 20, 0, TAU);
      ctx.fill();
      ctx.fillStyle = "#fffbe6";
      ctx.beginPath();
      ctx.arc(head.x, head.y, 3.6, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    if (head) {
      // 飞行中的红纸筒和手持模型使用同一张纹样，远处只保留火星。
      const paper = window.__campusHands?.paper();
      if (paper) {
        const size = clamp(27 - t * 12, 9, 27);
        ctx.save();
        ctx.translate(head.x, head.y);
        ctx.rotate(t * 12 + 0.8);
        ctx.drawImage(paper, 0, 0, 128, 256, -size * .21, -size / 2, size * .42, size);
        ctx.restore();
      }
    }
    // A short, bright tail immediately behind the projectile.
    const points = [];
    for (let i = 5; i >= 0; i -= 1) {
      const sample = projectWorld(pointAt(trajectory, Math.max(0, t - i * 0.018)));
      if (sample) points.push(sample);
    }
    if (points.length > 1) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = "#ffcf75";
      ctx.lineWidth = 2.2;
      ctx.globalAlpha = 0.84;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawWaterReticle(now) {
    const x = viewW / 2;
    const y = viewH / 2;
    const pulse = 1 + 0.08 * Math.sin(now / 220);
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = "rgba(220,250,255,.96)";
    ctx.fillStyle = "rgba(79,204,245,.95)";
    ctx.lineWidth = 1.7;
    ctx.shadowBlur = 6;
    ctx.shadowColor = "#0a9fd3";
    ctx.beginPath();
    ctx.arc(x, y, 11 * pulse, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 19, y);
    ctx.lineTo(x - 6, y);
    ctx.moveTo(x + 6, y);
    ctx.lineTo(x + 19, y);
    ctx.moveTo(x, y - 19);
    ctx.lineTo(x, y - 6);
    ctx.moveTo(x, y + 6);
    ctx.lineTo(x, y + 19);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 1.8, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawAim(now) {
    if (!aim) return;
    const world = window.__campusWorld;
    if (!world) return;
    // Recompute each frame: keyboard movement or camera rotation should keep
    // the arc and landing ring attached to where the mouse is pointing.
    const firstPerson = aim.kind === "water" && isFirstPersonActive();
    if (aim.kind === "water" && aim.fps !== firstPerson) {
      aim.fps = firstPerson;
      refreshAimBarCopy();
      syncWaterGunUI();
      updateAimSpec();
    }
    const spec = firstPerson
      ? computeSpraySpec(viewW / 2, viewH / 2)
      : aim.kind === "water"
        ? computeSpraySpec(aim.pointerX, aim.pointerY)
        : computeThrowSpec(aim.pointerX, aim.pointerY);
    if (spec) aim.spec = spec;
    // 移动或转动视角时水柱起点/落点会变化，按 0.1 米死区 + 5Hz 限频同步。
    if (aim.kind === "water" && localSpray) scheduleSprayBroadcast();
    const trajectory = aim.spec;
    if (!trajectory) return;
    if (aim.kind === "water") {
      drawTrajectory(trajectory, 0.84, {
        width: 3,
        dash: [4, 6],
        glow: 8,
        color: "#8ae7ff",
        glowColor: "#2bcdf4",
        noUnderlay: true,
      });
      if (firstPerson) drawWaterReticle(now);
    } else {
      drawTrajectory(trajectory, 0.96, { width: 2.5, dash: [7, 6], glow: 7 });
    }
    drawLandingMarker(trajectory, now, aim.kind);
    const distanceText = document.getElementById("fc-aimdistance");
    if (distanceText) {
      distanceText.textContent = `${aim.kind === "water" ? "水枪" : "弹道"} ${trajectory.distance.toFixed(1)} m`;
    }
  }

  function drawThrows(now) {
    for (let i = throws.length - 1; i >= 0; i -= 1) {
      const projectile = throws[i];
      if (!withinFxRange(projectile.target)) {
        throws.splice(i, 1);
        continue;
      }
      const elapsed = (now - projectile.at) / 1000;
      if (elapsed < 0) continue;
      if (elapsed < projectile.duration) {
        drawTrajectory(projectile, 0.42, { width: 1.5, dash: [4, 7], glow: 0, color: "#ffc263" });
        drawProjectile(projectile, elapsed, now);
      } else if (!projectile.done) {
        projectile.done = true;
        projectile.fadeUntil = now + 720;
        explodeProjectile(projectile, now);
      }
      if (projectile.done) {
        const fade = (projectile.fadeUntil - now) / 720;
        if (fade <= 0) {
          throws.splice(i, 1);
        } else {
          drawTrajectory(projectile, 0.34 * fade, { width: 1.4, dash: [4, 7], glow: 0, color: "#ffc263" });
        }
      }
    }
  }

  function drawWaterSplash(x, y, now, seed = 0, detail = 1) {
    const scale = clamp(viewW / 1280, 0.72, 1.15);
    const t = now / 1000;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const pulse = 0.5 + 0.5 * Math.sin(now / 85 + seed);
    ctx.strokeStyle = "#bff4ff";
    ctx.lineWidth = 1.8 * scale;
    ctx.globalAlpha = 0.42 + 0.25 * pulse;
    ctx.beginPath();
    ctx.ellipse(x, y + 1, (21 + 4 * pulse) * scale, (6.5 + 1.4 * pulse) * scale, 0, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x, y + 1, (10 + 2 * pulse) * scale, (3 + 0.8 * pulse) * scale, 0, 0, TAU);
    ctx.stroke();
    const count = detail >= 1 ? 9 : 6;
    for (let i = 0; i < count; i += 1) {
      const phase = (t * (1.8 + (i % 3) * 0.13) + i * 0.173 + seed * 0.11) % 1;
      const spread = ((i * 37) % 11) / 10 - 0.5;
      const angle = -Math.PI / 2 + spread * 2.4;
      const speed = (27 + (i % 5) * 5) * scale;
      const px = x + Math.cos(angle) * speed * phase;
      const py = y - 3 + Math.sin(angle) * speed * phase + 38 * scale * phase * phase;
      ctx.globalAlpha = Math.sin(Math.PI * phase) * 0.86;
      ctx.fillStyle = i % 3 === 0 ? "#f0fdff" : i % 3 === 1 ? "#98efff" : "#55d5f5";
      ctx.beginPath();
      ctx.arc(px, py, (1.1 + 1.4 * (1 - phase)) * scale, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawWaterSpray(trajectory, now, seed = 0, detail = 1) {
    const segments = trajectoryScreenPoints(trajectory, 0, 1, detail >= 1 ? 20 : 14);
    if (segments.length) {
      // 用多层半透明粗线模拟辉光，去掉昂贵的 Canvas shadowBlur
      strokeSegments(segments, "#0b9fcf", 15, 0.14, [], 0);
      strokeSegments(segments, "#27c6ef", 8.5, 0.3, [], 0);
      strokeSegments(segments, "#7ee5ff", 3.8, 0.66, [], 0);
      strokeSegments(segments, "#dffbff", 1.5, 0.85, [7, 5], 0);
    }
    const targetScreen = projectWorld([
      trajectory.target[0],
      trajectory.target[1] + 0.06,
      trajectory.target[2],
    ]);
    const flow = (now / 1000) * 3.4 / Math.max(0.2, trajectory.duration);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const drops = detail >= 1 ? 14 : 8;
    for (let i = 0; i < drops; i += 1) {
      const fraction = ((flow + i / drops) % 1 + 1) % 1;
      const screen = projectWorld(pointAt(trajectory, fraction * trajectory.duration));
      if (!screen) continue;
      const wobble = Math.sin(i * 7.1 + now / 90);
      ctx.globalAlpha = 0.5 + 0.3 * Math.pow(Math.sin(i * 2.3 + now / 140), 2);
      ctx.fillStyle = i % 3 === 0 ? "#d8f7ff" : i % 3 === 1 ? "#8ce4ff" : "#4ecbf2";
      ctx.beginPath();
      ctx.arc(
        screen.x + wobble * 2.2,
        screen.y + Math.cos(i * 3.7 + now / 110) * 2,
        i % 4 === 0 ? 3.6 : i % 4 === 1 ? 2.6 : 2,
        0,
        TAU,
      );
      ctx.fill();
    }
    ctx.restore();
    if (targetScreen && targetScreen.x > -60 && targetScreen.x < viewW + 60 && targetScreen.y > -60 && targetScreen.y < viewH + 60) {
      drawWaterSplash(targetScreen.x, targetScreen.y, now, seed, detail);
    }
  }

  function drawSprays(now) {
    // The local player's jet is drawn directly from the current aim spec,
    // without waiting for the server to echo the spray event back.
    if (localSpray && aim && aim.kind === "water" && aim.down && aim.spec) {
      drawWaterSpray(aim.spec, now, 0, 1);
    }
    const viewer = currentPlayer();
    for (const [key, spray] of sprays) {
      if (!spray.trajectory) continue;
      if (viewer) {
        const target = spray.trajectory.target;
        const distance = Math.hypot(
          target[0] - viewer.position[0],
          target[2] - viewer.position[2],
        );
        if (distance > FX_MAX_DISTANCE_M) {
          sprays.delete(key);
          continue;
        }
      }
      drawWaterSpray(spray.trajectory, now, spray.id, 0.65);
    }
  }

  // --------------------------------------------------------------- sound FX
  let audioCtx = null;
  let noiseBuffer = null;
  let waterMotorSound = null;

  function unlockAudio() {
    if (!audioCtx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      try {
        audioCtx = new AudioCtor();
        noiseBuffer = audioCtx.createBuffer(1, audioCtx.sampleRate * 1.2, audioCtx.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      } catch {
        audioCtx = null;
        return;
      }
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  }
  window.addEventListener("pointerdown", unlockAudio, { once: true, passive: true });
  window.addEventListener("keydown", unlockAudio, { once: true, passive: true });

  function startWaterMotorSound() {
    if (waterMotorSound) return;
    unlockAudio();
    if (!audioCtx || !noiseBuffer) return;
    try {
      const at = audioCtx.currentTime;
      const master = audioCtx.createGain();
      master.gain.setValueAtTime(0.0001, at);
      master.gain.exponentialRampToValueAtTime(0.42, at + 0.045);
      master.connect(audioCtx.destination);

      // A small electric pump: low sawtooth, a mechanical flutter and a
      // higher-pitched water hiss that makes the flow audible.
      const motor = audioCtx.createOscillator();
      motor.type = "sawtooth";
      motor.frequency.setValueAtTime(64, at);
      motor.frequency.exponentialRampToValueAtTime(112, at + 0.11);
      const motorFilter = audioCtx.createBiquadFilter();
      motorFilter.type = "lowpass";
      motorFilter.frequency.value = 720;
      motorFilter.Q.value = 1.25;
      const motorGain = audioCtx.createGain();
      motorGain.gain.value = 0.1;
      motor.connect(motorFilter);
      motorFilter.connect(motorGain);
      motorGain.connect(master);

      const flutter = audioCtx.createOscillator();
      flutter.type = "square";
      flutter.frequency.value = 23;
      const flutterGain = audioCtx.createGain();
      flutterGain.gain.value = 0.035;
      flutter.connect(flutterGain);
      flutterGain.connect(motorGain.gain);

      const pump = audioCtx.createOscillator();
      pump.type = "triangle";
      pump.frequency.value = 48;
      const pumpGain = audioCtx.createGain();
      pumpGain.gain.value = 0.045;
      pump.connect(pumpGain);
      pumpGain.connect(master);

      const hiss = audioCtx.createBufferSource();
      hiss.buffer = noiseBuffer;
      hiss.loop = true;
      const hissFilter = audioCtx.createBiquadFilter();
      hissFilter.type = "bandpass";
      hissFilter.frequency.value = 2300;
      hissFilter.Q.value = 0.52;
      const hissGain = audioCtx.createGain();
      hissGain.gain.value = 0.13;
      hiss.connect(hissFilter);
      hissFilter.connect(hissGain);
      hissGain.connect(master);

      const sources = [motor, flutter, pump, hiss];
      for (const source of sources) source.start(at);
      waterMotorSound = { master, sources };
    } catch {
      waterMotorSound = null;
    }
  }

  function stopWaterMotorSound() {
    if (!waterMotorSound) return;
    const sound = waterMotorSound;
    waterMotorSound = null;
    if (!audioCtx) return;
    try {
      const at = audioCtx.currentTime;
      sound.master.gain.cancelScheduledValues(at);
      sound.master.gain.setValueAtTime(Math.max(0.0001, sound.master.gain.value), at);
      sound.master.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
      window.setTimeout(() => {
        for (const source of sound.sources) {
          try {
            source.stop();
          } catch {
            // The source may already have ended.
          }
        }
        try {
          sound.master.disconnect();
        } catch {
          // Already disconnected.
        }
      }, 130);
    } catch {
      // Sound is optional; never interrupt the spray controls.
    }
  }

  function noisePop(at, level = 0.22, frequency = 1100) {
    if (!audioCtx || !noiseBuffer) return;
    const source = audioCtx.createBufferSource();
    source.buffer = noiseBuffer;
    const filter = audioCtx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(frequency * rand(0.75, 1.25), at);
    filter.Q.value = 0.7;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    source.start(at, rand(0, 0.7), 0.17);
  }

  function lowBoom(at, level = 0.25) {
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(rand(110, 155), at);
    osc.frequency.exponentialRampToValueAtTime(42, at + 0.2);
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.26);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(at);
    osc.stop(at + 0.28);
  }

  function playWhoosh() {
    if (!audioCtx || !noiseBuffer || audioCtx.state !== "running") return;
    if (!allowSound(recentWhooshSounds, 6, 500)) return;
    const at = audioCtx.currentTime;
    const source = audioCtx.createBufferSource();
    source.buffer = noiseBuffer;
    const filter = audioCtx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(520, at);
    filter.frequency.exponentialRampToValueAtTime(1750, at + 0.23);
    filter.Q.value = 0.8;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.045, at + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    source.start(at, 0.1, 0.35);
  }

  function playCrackle(variant) {
    if (!audioCtx || audioCtx.state !== "running") return;
    if (!allowSound(recentExplosionSounds, 4, 1200)) return;
    const start = audioCtx.currentTime + 0.015;
    if (variant === 0) {
      for (let i = 0; i < 8; i += 1) noisePop(start + i * 0.062 + rand(0, 0.025), 0.23, 1000);
      lowBoom(start + 0.46, 0.28);
    } else if (variant === 1) {
      lowBoom(start, 0.22);
      for (let i = 0; i < 4; i += 1) noisePop(start + 0.04 + i * 0.035, 0.16, 1600);
      for (let i = 0; i < 5; i += 1) noisePop(start + 0.36 + i * 0.055, 0.2, 1250);
    } else if (variant === 2) {
      for (let i = 0; i < 11; i += 1) noisePop(start + i * 0.058 + rand(0, 0.03), 0.16, 1350);
      lowBoom(start + 0.62, 0.2);
    } else {
      lowBoom(start, 0.3);
      lowBoom(start + 0.24, 0.27);
      for (let i = 0; i < 6; i += 1) noisePop(start + 0.22 + i * 0.055, 0.22, 1050);
    }
  }

  // ------------------------------------------------------------- announcement
  function layoutAnnounce(element) {
    if (!element) return;
    const portraitPhone =
      window.matchMedia?.("(orientation: portrait)")?.matches && window.innerWidth <= 700;
    if (!portraitPhone) {
      element.style.maxWidth = "";
      element.style.top = "";
      return;
    }
    const touchBar = document.getElementById("touchBar");
    const barRect = touchBar ? touchBar.getBoundingClientRect() : null;
    if (!barRect || barRect.width <= 0) {
      element.style.maxWidth = "";
      element.style.top = "";
      return;
    }
    const available = Math.floor(window.innerWidth - barRect.right - 16);
    if (available >= 76) {
      // 紧贴右上角，自动限制宽度，保证不会盖住左上角的菜单栏。
      element.style.maxWidth = `${Math.min(140, available)}px`;
      element.style.top = "";
    } else {
      // 极窄屏放不下时，退到菜单栏（或瞄准条）下方右侧。
      const aimbar = document.getElementById("fc-aimbar");
      const aimRect = aimbar?.classList?.contains("show") ? aimbar.getBoundingClientRect() : null;
      const top = aimRect && aimRect.height > 0 ? aimRect.bottom + 8 : barRect.bottom + 8;
      element.style.maxWidth = "48vw";
      element.style.top = `${Math.round(top)}px`;
    }
  }

  function showBanner(text) {
    // Keep the top-center lane free for the in-game announcement.
    document.getElementById("fan-notice")?.classList.add("dismissed");
    let element = document.getElementById("fc-announce");
    if (!element) {
      element = document.createElement("div");
      element.id = "fc-announce";
      element.setAttribute("role", "status");
      element.setAttribute("aria-live", "polite");
      document.body.appendChild(element);
    }
    element.textContent = text;
    element.classList.add("show");
    layoutAnnounce(element);
    clearTimeout(announceTimer);
    announceTimer = window.setTimeout(() => element.classList.remove("show"), 3000);
  }

  window.addEventListener("resize", () => layoutAnnounce(document.getElementById("fc-announce")));
  window.addEventListener("orientationchange", () => {
    window.setTimeout(() => layoutAnnounce(document.getElementById("fc-announce")), 150);
  });

  function announceThrow(name, distance, local) {
    const prefix = local ? "🧨 单机试扔：" : "🧨 ";
    showBanner(`${prefix}${name} 朝 ${Math.max(1, Math.round(distance))} 米外扔出一串鞭炮！`);
  }

  // ---------------------------------------------------------- throw explosion
  function explodeProjectile(projectile, now) {
    const target = projectile.target;
    const viewer = currentPlayer();
    if (viewer && Math.hypot(target[0] - viewer.position[0], target[2] - viewer.position[2]) > FX_MAX_DISTANCE_M) {
      return;
    }
    const nearViewer = viewer
      ? Math.hypot(
          target[0] - viewer.position[0],
          target[1] - viewer.position[1],
          target[2] - viewer.position[2],
        ) <= NEAR_BLAST_RADIUS
      : false;
    let screen = projectWorld([target[0], target[1] + 0.14, target[2]]);
    const onScreen = Boolean(
      screen &&
      screen.x > 24 &&
      screen.x < viewW - 24 &&
      screen.y > 24 &&
      screen.y < viewH - 24,
    );
    let nearFallback = false;
    if (!onScreen && nearViewer) {
      // A viewer standing near the landing point may have the explosion at
      // their feet or behind the camera. Give them a visible close-blast
      // instead of silently dropping an off-screen screen-space burst.
      screen = { x: viewW * 0.5, y: viewH * 0.66 };
      nearFallback = true;
    } else if (!onScreen) {
      screen = null;
    }
    if (screen) {
      const variant = projectile.variant;
      const landingPoint = [target[0], target[1] + 0.14, target[2]];
      const perspective = nearFallback ? 1.45 : explosionPerspectiveScale(landingPoint);
      const base = {
        palette: palettes[variant],
        gravity: 460,
        confettiCount: variant === 0 || variant === 3 ? 15 : 10,
        speed: variant === 1 ? 380 : 350,
        scale: (variant === 2 || variant === 3 ? 1.25 : 1.12) * perspective,
      };
      addBurst(screen.x, screen.y, { ...base, count: nearFallback ? 46 : 36 });
      if (variant === 0 || variant === 3) {
        window.setTimeout(() => {
          addBurst(screen.x + rand(-35, 35) * perspective, screen.y - rand(2, 28) * perspective, {
            ...base,
            count: 16,
            speed: 280,
            scale: 0.84 * perspective,
          });
        }, variant === 3 ? 150 : 95);
      } else if (variant === 2) {
        window.setTimeout(() => {
          addBurst(screen.x + rand(-55, 55) * perspective, screen.y - rand(22, 60) * perspective, {
            ...base,
            count: 16,
            speed: 300,
            scale: 0.86 * perspective,
          });
        }, 120);
      }
      addCallout(screen.x, screen.y, `🧨 ${projectile.name}`, "name", perspective);
    }
    playCrackle(projectile.variant);
  }

  function acceptThrow(trajectory, name, variant, id, local) {
    if (!local && !withinFxRange(trajectory.target)) return;
    const now = performance.now();
    while (throws.length >= 24) throws.shift();
    throws.push({
      ...trajectory,
      at: now,
      name,
      variant,
      id,
      local,
      done: false,
      fadeUntil: 0,
    });
    if (local) debug.local += 1;
    else debug.received += 1;
    debug.last = {
      type: "throw",
      name,
      variant,
      id,
      local,
      distance: Math.round(trajectory.distance * 10) / 10,
      at: Date.now(),
    };
    announceThrow(name, trajectory.distance, local);
    playWhoosh();
    ensureAnimation();
  }

  // ------------------------------------------------------- aim-mode interaction
  function ensureAimBar() {
    let bar = document.getElementById("fc-aimbar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "fc-aimbar";
      bar.setAttribute("role", "status");
      bar.innerHTML =
        '<b id="fc-aim-title">🎯 鞭炮瞄准</b>' +
        '<span class="fc-mouse-hint" id="fc-action-mouse">移动鼠标瞄准 · 左键投掷</span>' +
        '<span class="fc-mouse-hint"><kbd>右键</kbd>/<kbd>Esc</kbd> 取消</span>' +
        '<span class="fc-touch-hint" id="fc-action-touch">按住屏幕拖动瞄准 · 松手投掷</span>' +
        '<button type="button" id="fc-aim-cancel" aria-label="取消瞄准">取消</button>' +
        '<span id="fc-aimdistance"></span>';
      document.body.appendChild(bar);
    }
    return bar;
  }

  function ensureWaterGunUI() {
    let gun = document.getElementById("fc-watergun");
    if (gun) return gun;
    gun = document.createElement("div");
    gun.id = "fc-watergun";
    gun.hidden = true;
    gun.setAttribute("aria-hidden", "true");
    gun.innerHTML = [
      '<svg viewBox="0 0 520 340" xmlns="http://www.w3.org/2000/svg">',
      '<defs>',
      '<linearGradient id="fcWgBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5be5f2"/><stop offset="1" stop-color="#0b7fa9"/></linearGradient>',
      '<linearGradient id="fcWgTank" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d0fbff"/><stop offset=".55" stop-color="#55d4ee"/><stop offset="1" stop-color="#1193c2"/></linearGradient>',
      '<linearGradient id="fcWgOrange" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd45c"/><stop offset="1" stop-color="#ff8627"/></linearGradient>',
      '</defs>',
      '<path d="M383 135 Q460 133 494 153 Q515 167 507 193 Q498 222 438 231 L420 202 Z" fill="url(#fcWgOrange)" stroke="#06354a" stroke-width="7" stroke-linejoin="round"/>',
      '<path d="M432 159 Q468 157 486 171" fill="none" stroke="#ffe296" stroke-width="7" stroke-linecap="round"/>',
      '<path d="M307 209 L384 215 L360 319 Q350 336 326 331 L287 317 Q272 312 277 293 Z" fill="#0c6f98" stroke="#06354a" stroke-width="7" stroke-linejoin="round"/>',
      '<path d="M225 222 Q223 265 264 267 L295 267 L305 235" fill="none" stroke="#06354a" stroke-width="7" stroke-linecap="round"/>',
      '<path d="M250 224 Q252 249 276 247" fill="none" stroke="#ffb33d" stroke-width="7" stroke-linecap="round"/>',
      '<path d="M62 159 Q66 128 103 122 L355 116 Q405 118 431 148 L433 196 Q425 223 385 229 L166 236 Q104 233 75 201 Z" fill="url(#fcWgBody)" stroke="#06354a" stroke-width="7" stroke-linejoin="round"/>',
      '<path d="M111 141 L348 134" fill="none" stroke="#9ef1fc" stroke-width="9" stroke-linecap="round" opacity=".55"/>',
      '<rect x="157" y="151" width="130" height="47" rx="15" fill="#075b7d" stroke="#06354a" stroke-width="5"/>',
      '<circle cx="327" cy="172" r="14" fill="#d5fbff" stroke="#06354a" stroke-width="5"/>',
      '<circle cx="327" cy="172" r="4.5" fill="#087f9e"/>',
      '<rect x="18" y="141" width="105" height="59" rx="18" fill="url(#fcWgOrange)" stroke="#06354a" stroke-width="7"/>',
      '<ellipse cx="25" cy="170.5" rx="8" ry="17" fill="#dcfbff" stroke="#06354a" stroke-width="5"/>',
      '<path d="M92 143 Q112 161 91 198" fill="none" stroke="#ffe296" stroke-width="6" stroke-linecap="round"/>',
      '<rect x="196" y="25" width="184" height="107" rx="32" fill="url(#fcWgTank)" stroke="#06354a" stroke-width="7"/>',
      '<path d="M206 91 Q238 74 273 88 T345 87 Q361 90 366 101 L361 112 Q349 120 329 120 L224 120 Q205 112 206 91 Z" fill="#effeff" opacity=".38"/>',
      '<path d="M231 47 Q237 34 253 34 L296 34" fill="none" stroke="#f0feff" stroke-width="8" stroke-linecap="round" opacity=".7"/>',
      '<rect x="254" y="3" width="66" height="34" rx="16" fill="url(#fcWgOrange)" stroke="#06354a" stroke-width="7"/>',
      '<text x="278" y="94" text-anchor="middle" fill="#075570" font-size="29" font-weight="800" font-family="Arial, sans-serif">H₂O</text>',
      '<circle cx="351" cy="114" r="8" fill="#ffcb45" stroke="#06354a" stroke-width="4"/>',
      '<path d="M278 258 Q254 261 254 286 Q258 316 286 322 L332 333 Q362 332 365 304 Q363 274 335 265 L310 256 Z" fill="var(--fc-hand-color, #ffd43b)" stroke="#6d4c00" stroke-width="6" stroke-linejoin="round"/>',
      '<path d="M279 281 Q303 275 323 290 M274 302 Q303 297 331 311" fill="none" stroke="#795500" stroke-width="4" stroke-linecap="round" opacity=".5"/>',
      '</svg>',
    ].join("");
    document.body.appendChild(gun);
    return gun;
  }

  function isFirstPersonActive() {
    // The perspective button shows the *next* view to switch to.
    const button = document.getElementById("perspective");
    return Boolean(button && button.textContent.trim() === "第三人称");
  }

  function cycleWeapon() {
    const index = WEAPON_ORDER.indexOf(currentWeapon);
    currentWeapon = WEAPON_ORDER[(index + 1) % WEAPON_ORDER.length];
    saveWeaponChoice();
    updateButtonState();
  }

  function syncWaterGunUI() {
    if (!document.body) return;
    const gun = ensureWaterGunUI();
    const visible = Boolean(aim && aim.kind === "water" && isFirstPersonActive());
    gun.hidden = !visible;
    gun.classList.toggle("spraying", Boolean(visible && localSpray));
    document.body.classList.toggle("fc-water-fps", visible);
    if (visible) {
      const swatch = document.querySelector("#lookBtn i");
      if (swatch) {
        const color = window.getComputedStyle(swatch).backgroundColor;
        if (color && color !== "transparent") gun.style.setProperty("--fc-hand-color", color);
      }
    }
  }

  function refreshAimBarCopy() {
    if (!aim) return;
    const firstPerson = isFirstPersonActive();
    const title = document.getElementById("fc-aim-title");
    const mouse = document.getElementById("fc-action-mouse");
    const touch = document.getElementById("fc-action-touch");
    if (title) {
      title.textContent = aim.kind === "water"
        ? `💧 水枪 · ${firstPerson ? "第一人称" : "第三人称"}`
        : "🎯 鞭炮瞄准";
    }
    if (mouse) {
      mouse.textContent = aim.kind === "water"
        ? firstPerson
          ? "拖动画面转动视角 · 按住画面持续喷水"
          : "移动鼠标瞄准 · 按住左键持续喷水"
        : "移动鼠标瞄准 · 左键投掷 · 可连续点击";
    }
    if (touch) {
      touch.textContent = aim.kind === "water"
        ? firstPerson
          ? "拖动屏幕转动视角 · 按住屏幕喷水"
          : "拖动屏幕瞄准 · 按住屏幕喷水"
        : "按住屏幕拖动瞄准 · 松手投掷 · 可连续投";
    }
  }

  function beginAim(kind = currentWeapon) {
    if (window.__defense?.active) return;
    if (aim) return;
    kind = kind === "water" ? "water" : kind === "basketball" ? "basketball" : kind === "gas" ? "gas" : "firecracker";
    if (kind === "basketball") {
      if (window.__basketball?.isAiming?.()) return;
      try { window.__gas?.stop?.(); } catch { /* ignore */ }
      currentWeapon = "basketball";
      saveWeaponChoice();
      updateButtonState();
      window.__basketball?.startAim?.();
      return;
    }
    if (kind === "gas") {
      if (window.__gas?.isActive?.()) return;
      currentWeapon = "gas";
      saveWeaponChoice();
      updateButtonState();
      window.__gas?.start?.();
      return;
    }
    try { window.__basketball?.cancelAim?.(); } catch { /* ignore */ }
    try { window.__gas?.stop?.(); } catch { /* ignore */ }
    if (kind !== "water" && Date.now() < cooldownUntil) return;
    const world = window.__campusWorld;
    if (!world?.isWalking?.()) {
      showBanner("先点「奶娃漫游」切回步行，再使用武器");
      return;
    }
    if (!window.__campusWorld?.getPlayer()) {
      showBanner("场景还在加载，稍等一下再试吧");
      return;
    }
    currentWeapon = kind;
    saveWeaponChoice();
    const water = kind === "water";
    previousHand = window.__campusHands?.weapon || "sword";
    window.__campusHands?.select(water ? "empty" : "firecracker");
    aim = {
      kind: water ? "water" : "firecracker",
      pointerX: viewW / 2,
      pointerY: water && isFirstPersonActive() ? viewH / 2 : viewH * 0.47,
      pointerId: null,
      down: false,
      passThrough: false,
      fps: water && isFirstPersonActive(),
      spec: null,
    };
    document.body.classList.add("fc-aiming");
    document.body.classList.toggle("fc-water-aiming", aim.kind === "water");
    ensureAimBar().classList.add("show");
    refreshAimBarCopy();
    updateButtonState();
    updateAimSpec();
    ensureAnimation();
  }

  function cancelAim() {
    if (!aim) return;
    pendingThrow = false;
    stopSpraying();
    aim = null;
    window.__campusHands?.select(previousHand);
    document.body.classList.remove("fc-aiming");
    document.body.classList.remove("fc-water-aiming");
    document.getElementById("fc-aimbar")?.classList.remove("show");
    updateButtonState();
  }

  function updateAimSpec() {
    if (!aim) return;
    const firstPerson = aim.kind === "water" && isFirstPersonActive();
    const px = firstPerson ? viewW / 2 : aim.pointerX;
    const py = firstPerson ? viewH / 2 : aim.pointerY;
    const spec =
      aim.kind === "water"
        ? computeSpraySpec(px, py)
        : computeThrowSpec(px, py);
    if (spec) aim.spec = spec;
    const label = document.getElementById("fc-aimdistance");
    if (label) {
      label.textContent = aim.spec
        ? `${aim.kind === "water" ? "水枪" : "弹道"} ${aim.spec.distance.toFixed(1)} m`
        : "";
    }
  }

  function updateAimAt(clientX, clientY) {
    if (!aim) return;
    if (aim.kind === "water" && isFirstPersonActive()) {
      aim.pointerX = viewW / 2;
      aim.pointerY = viewH / 2;
    } else {
      aim.pointerX = clamp(clientX, 0, viewW);
      aim.pointerY = clamp(clientY, 0, viewH);
    }
    updateAimSpec();
  }

  function suppressClick() {
    suppressClickUntil = Date.now() + 500;
    blockContextUntil = Date.now() + 500;
  }

  function sendWsEvent(event) {
    if (!funSocket || funSocket.readyState !== WebSocket.OPEN) return false;
    try {
      return Boolean(funSocket.send(JSON.stringify(event)));
    } catch {
      return false;
    }
  }

  function pointDistance(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }

  function sendSprayStart(spec) {
    if (!localSpray || !spec) return;
    localSpray.spec = spec;
    localSpray.anchorStart = [...spec.start];
    localSpray.anchorTarget = [...spec.target];
    localSpray.lastSent = performance.now();
    sendWsEvent(["spray", true, spec.start, spec.target]);
  }

  function sprayMovedBeyondThreshold(spec) {
    if (!localSpray || !spec) return false;
    return (
      pointDistance(spec.start, localSpray.anchorStart) > SPRAY_MOVE_EPS_M ||
      pointDistance(spec.target, localSpray.anchorTarget) > SPRAY_MOVE_EPS_M
    );
  }

  function flushSprayBroadcast(now = performance.now()) {
    if (!localSpray || !aim || aim.kind !== "water") return;
    const spec = aim.spec || localSpray.spec;
    if (!spec || !sprayMovedBeyondThreshold(spec)) return;
    if (localSpray.trailingTimer) {
      window.clearTimeout(localSpray.trailingTimer);
      localSpray.trailingTimer = 0;
    }
    localSpray.spec = spec;
    localSpray.anchorStart = [...spec.start];
    localSpray.anchorTarget = [...spec.target];
    localSpray.lastSent = now;
    sendWsEvent(["spray", true, spec.start, spec.target]);
  }

  function scheduleSprayBroadcast() {
    if (!localSpray || !aim || aim.kind !== "water" || !aim.down) return;
    const spec = aim.spec;
    if (!spec) return;
    localSpray.spec = spec;
    if (!sprayMovedBeyondThreshold(spec)) return;
    const now = performance.now();
    const wait = SPRAY_MIN_INTERVAL_MS - (now - (localSpray.lastSent || 0));
    if (wait <= 0) {
      flushSprayBroadcast(now);
      return;
    }
    if (!localSpray.trailingTimer) {
      localSpray.trailingTimer = window.setTimeout(() => {
        if (!localSpray) return;
        localSpray.trailingTimer = 0;
        scheduleSprayBroadcast();
      }, Math.ceil(wait));
    }
  }

  function startSpraying() {
    if (localSpray || !aim || aim.kind !== "water") return;
    if (!aim.spec) updateAimSpec();
    if (!aim.spec) return;
    localSpray = {
      spec: aim.spec,
      anchorStart: [...aim.spec.start],
      anchorTarget: [...aim.spec.target],
      lastSent: performance.now(),
      trailingTimer: 0,
    };
    startWaterMotorSound();
    // 统一 WS 连接本身会保持喷水状态，不再需要 HTTP 轮询心跳。
    sendWsEvent(["spray", true, aim.spec.start, aim.spec.target]);
    updateButtonState();
  }

  function stopSpraying() {
    if (!localSpray) return;
    const was = localSpray;
    localSpray = null;
    if (was.trailingTimer) window.clearTimeout(was.trailingTimer);
    stopWaterMotorSound();
    // 停止喷水始终立即广播。
    sendWsEvent(["spray", false]);
    updateButtonState();
  }

  function commitThrow() {
    if (!aim || aim.kind !== "firecracker") return;
    // 支持连续投掷：扔完后保持瞄准状态；但严格限流 0.5 秒一个鞭炮，
    // 冷却期间的操作排队到冷却结束后自动扔出。
    aim.down = false;
    aim.pointerId = null;
    if (Date.now() < cooldownUntil) {
      pendingThrow = true;
      return;
    }
    const spec = aim.spec || computeThrowSpec(aim.pointerX, aim.pointerY);
    if (!spec) {
      cancelAim();
      return;
    }
    pendingThrow = false;
    suppressClick();
    startCooldown(THROW_INTERVAL_MS);
    sendThrow(spec);
  }

  function isPassThroughControl(target) {
    // 移动摇杆、跳跃/升降、武器按钮、形象栏始终放行，方便边走边用武器或随时切换。
    return Boolean(target?.closest?.("#touchStick, #touchJump, #touchAltitude, #fc-touch-dock, #liveCard, .fc-launch"));
  }

  function onPointerDown(event) {
    if (!aim) return;
    if (event.target?.closest?.("#fc-aim-cancel")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressClick();
      cancelAim();
      return;
    }
    if (isPassThroughControl(event.target)) return;
    if (aim.kind === "water") {
      if (event.pointerType === "mouse" && event.button === 2) {
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClick();
        cancelAim();
        return;
      }
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (event.target?.closest?.("#perspective")) return;
      if (!event.target?.closest?.("#stage")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (aim.down) return;
      aim.pointerId = event.pointerId;
      aim.down = true;
      aim.passThrough = isFirstPersonActive();
      if (aim.passThrough) {
        aim.pointerX = viewW / 2;
        aim.pointerY = viewH / 2;
        updateAimSpec();
        startSpraying();
        // Deliberately do not stop this pointer event: the first-person view
        // uses the same canvas drag to rotate the camera while water is firing.
        return;
      }
      // Third-person keeps the pointer-aim controls: aim at the mouse/touch
      // position and keep that pointer captured for the hold-to-spray action.
      event.preventDefault();
      event.stopImmediatePropagation();
      updateAimAt(event.clientX, event.clientY);
      try {
        event.target?.setPointerCapture?.(event.pointerId);
      } catch {
        // Pointer capture is best-effort; window-level handlers still work.
      }
      startSpraying();
      return;
    }
    if (event.pointerType === "mouse" && event.button === 2) {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressClick();
      cancelAim();
      return;
    }
    if (aim.down) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    aim.pointerId = event.pointerId;
    aim.down = true;
    updateAimAt(event.clientX, event.clientY);
    try {
      event.target?.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is best-effort; window-level handlers still work.
    }
  }

  function onPointerMove(event) {
    if (!aim) return;
    if (aim.kind === "water") {
      if (aim.down) {
        // 只响应正在喷水的那个指针，摇杆/其他手指的移动不影响瞄准。
        if (event.pointerId !== aim.pointerId) return;
        if (!aim.passThrough) updateAimAt(event.clientX, event.clientY);
        if (localSpray) scheduleSprayBroadcast();
        return;
      }
      if (event.pointerType === "mouse") updateAimAt(event.clientX, event.clientY);
      return;
    }
    if (aim.down) {
      if (event.pointerId !== aim.pointerId) return;
      updateAimAt(event.clientX, event.clientY);
    } else if (event.pointerType === "mouse") {
      updateAimAt(event.clientX, event.clientY);
    }
  }

  function onPointerUp(event) {
    if (!aim) return;
    if (aim.kind === "water") {
      if (event.pointerId !== aim.pointerId) return;
      if (!aim.passThrough) {
        event.preventDefault();
        event.stopImmediatePropagation();
        updateAimAt(event.clientX, event.clientY);
      }
      stopSpraying();
      aim.down = false;
      aim.passThrough = false;
      // Let the same pointerup reach the canvas so its camera drag ends.
      // (When passThrough is false it has been stopped above instead.)
      return;
    }
    if (event.pointerId !== aim.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    updateAimAt(event.clientX, event.clientY);
    if (event.pointerType !== "mouse" || event.button === 0) {
      commitThrow();
    }
  }

  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", (event) => {
    if (!aim) return;
    if (aim.kind === "water") {
      if (aim.down && event.pointerId === aim.pointerId) {
        stopSpraying();
        aim.down = false;
        aim.passThrough = false;
      }
      return;
    }
    if (event.pointerId === aim.pointerId) cancelAim();
  }, true);
  window.addEventListener("contextmenu", (event) => {
    if (aim || Date.now() < blockContextUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (aim) {
        suppressClick();
        cancelAim();
      }
    }
  }, true);
  window.addEventListener("keydown", (event) => {
    if (window.__defense?.active) return;
    const typing = event.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "");
    if (event.code === "Space" && event.target?.closest?.(".fc-launch") &&
        !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Space always belongs to the game's jump. Only cancel the browser's
      // focused-button activation; keep bubbling so the game still jumps.
      event.preventDefault();
      event.target.blur();
    }
    if (aim && (event.key === "Escape" || event.code === "Escape")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelAim();
    } else if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey &&
               (event.key === "q" || event.key === "Q") &&
               window.__campusWorld?.isWalking?.()) {
      // Q 直接切换并装载下一个道具（和点击水枪/鞭炮按钮效果一致）。
      event.preventDefault();
      if (event.repeat) return;
      if (window.__basketball?.isAiming?.()) {
        try { window.__basketball.cancelAim?.(); } catch { /* ignore */ }
      }
      if (window.__gas?.isActive?.()) {
        try { window.__gas.stop?.(); } catch { /* ignore */ }
      }
      if (aim) cancelAim();
      cycleWeapon();
      beginAim(currentWeapon);
      document.activeElement?.blur?.();
    } else if (!aim && !typing && (event.key === "b" || event.key === "B") &&
               !event.ctrlKey && !event.metaKey && !event.altKey) {
      // A quick shortcut for repeated throws; does not fire while typing.
      event.preventDefault();
      beginAim();
    }
  }, true);
  window.addEventListener("click", (event) => {
    if (event.target?.closest?.("#fc-aim-cancel")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelAim();
      return;
    }
    if (aim && aim.kind === "water" && event.target?.closest?.("#perspective")) return;
    // 武器按钮/形象栏的点击由各自按钮处理（用于退出/切换武器或切换形象）。
    if (event.target?.closest?.(".fc-launch, #liveCard")) return;
    if (aim || Date.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("blur", () => { if (aim) cancelAim(); });

  // ------------------------------------------- unified /campus/ws fun listener
  function scheduleFunReconnect() {
    clearTimeout(funRetryTimer);
    const restarting = Date.now() < (window.__campusRestartHintUntil || 0);
    const delay = restarting ? 220 : Math.min(8000, 600 * 2 ** Math.min(funRetry, 4));
    if (restarting) funRetry = 0;
    else funRetry += 1;
    funRetryTimer = window.setTimeout(connectFun, delay);
  }

  function isPointArray(value) {
    return Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n));
  }

  function connectFun() {
    if (!/^https?:$/.test(location.protocol)) return;
    if (funSocket && (funSocket.readyState === WebSocket.OPEN || funSocket.readyState === WebSocket.CONNECTING)) return;
    try {
      // 统一走同一条 /campus/ws 连接（和漫游 live 共用底层 WebSocket）。
      funSocket = window.__campusNet
        ? window.__campusNet.connect("fun")
        : new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/campus/ws`);
    } catch {
      scheduleFunReconnect();
      return;
    }
    funSocket.onopen = () => {
      funRetry = 0;
      // 断线重连时如果本地仍在喷水，重新广播一次开始状态。
      if (localSpray && aim && aim.kind === "water" && aim.spec) {
        sendSprayStart(aim.spec);
      }
    };
    funSocket.onmessage = (message) => {
      if (typeof message.data !== "string") return;
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      if (!Array.isArray(payload)) return;
      if (payload[0] === "throw_error" || payload[0] === "spray_error") {
        const reason = payload[1];
        if (payload[0] === "throw_error") {
          if (reason === "cooldown") {
            startCooldown(THROW_INTERVAL_MS);
            showBanner("鞭炮正在装填，稍后再扔～");
            pendingThrowSpec = null;
          } else if (reason === "not_joined") {
            const spec = pendingThrowSpec;
            pendingThrowSpec = null;
            if (spec) localThrowFallback(spec);
          }
        }
        return;
      }
      if (payload[0] === "spray") {
        const id = Number(payload[1]);
        if (!Number.isFinite(id)) return;
        // Our own jet is already drawn locally from aim.spec every frame.
        // Ignore the server echo so it cannot arrive late or draw twice.
        if (String(payload[2] || "").trim() === currentPlayerName()) return;
        if (payload[3]) {
          const start = payload[4];
          const target = payload[5];
          if (!isPointArray(start) || !isPointArray(target)) return;
          if (!withinFxRange(target)) {
            sprays.delete(id);
            ensureAnimation();
            return;
          }
          while (sprays.size >= 10) {
            const firstKey = sprays.keys().next().value;
            sprays.delete(firstKey);
          }
          sprays.set(id, {
            id,
            name: String(payload[2] || "玩家").slice(0, 24),
            trajectory: makeWaterTrajectory(start, target),
          });
        } else {
          sprays.delete(id);
        }
        ensureAnimation();
        return;
      }
      if (payload[0] !== "throw") return;
      // 服务器已接受本机投掷（会回显同一事件），清除本地兜底状态。
      pendingThrowSpec = null;
      clearTimeout(pendingThrowTimer);
      const start = payload[3];
      const target = payload[4];
      const duration = Number(payload[5]);
      const variant = Number.isInteger(payload[6]) ? clamp(payload[6], 0, 3) : 0;
      if (!isPointArray(start) || !isPointArray(target) || !Number.isFinite(duration)) return;
      if (!withinFxRange(target)) return;
      const trajectory = makeTrajectory(start, target, clamp(duration, 0.35, 3));
      acceptThrow(trajectory, String(payload[2] || "玩家").slice(0, 24), variant, Number(payload[1]) || 0, false);
    };
    funSocket.onerror = () => {
      try {
        funSocket?.close();
      } catch {
        // Ignore: onclose will reconnect.
      }
    };
    funSocket.onclose = () => {
      // 连接断开后清除远端水柱，避免残留“幽灵水柱”。
      if (sprays.size) {
        sprays.clear();
        ensureAnimation();
      }
      scheduleFunReconnect();
    };
  }
  connectFun();

  function localThrowFallback(spec, message = "还没加入联机房间，先体验单机投掷～") {
    const name = currentPlayerName();
    const variant = Math.floor(Math.random() * 4);
    acceptThrow(spec, name, variant, 0, true);
    showBanner(message);
  }

  function sendThrow(spec) {
    window.__campusHands?.onThrow();
    const sent = sendWsEvent(["throw", spec.start, spec.target, spec.duration]);
    if (!sent) {
      localThrowFallback(spec, "单机投掷：服务器未连接，其他玩家暂时看不到");
      return;
    }
    pendingThrowSpec = spec;
    clearTimeout(pendingThrowTimer);
    pendingThrowTimer = window.setTimeout(() => {
      if (pendingThrowSpec === spec) {
        pendingThrowSpec = null;
        localThrowFallback(spec, "单机投掷：未收到服务器响应");
      }
    }, 1800);
  }

  // --------------------------------------------------------------- UI state
  function currentPlayerName() {
    const element = document.getElementById("liveName");
    return element?.textContent?.trim() || "我";
  }

  function updateButtonState() {
    const remaining = Math.max(0, cooldownUntil - Date.now());
    const activeKind = aim ? aim.kind : null;
    for (const button of buttons) {
      if (!button.isConnected) continue;
      const kind = button.dataset.kind || "firecracker";
      const label = button.querySelector(".fc-label");
      if (kind === "water") {
        button.disabled = false;
        if (label) {
          label.textContent = activeKind === "water" && localSpray
            ? " 喷水中"
            : activeKind === "water"
              ? " 瞄准中"
              : " 水枪";
        }
      } else {
        button.disabled = remaining > 0;
        if (label) {
          label.textContent = activeKind === "firecracker"
            ? " 瞄准中"
            : remaining > 0
              ? " 嘶——"
              : " 扔鞭炮";
        }
      }
      button.classList.toggle("fc-current-weapon", kind === currentWeapon);
      button.setAttribute("aria-pressed", String(kind === currentWeapon));
    }
    syncWaterGunUI();
  }

  function startCooldown(ms) {
    cooldownUntil = Date.now() + ms;
    updateButtonState();
    window.clearTimeout(startCooldown.timer);
    startCooldown.timer = window.setTimeout(() => {
      cooldownUntil = 0;
      updateButtonState();
      if (pendingThrow) {
        pendingThrow = false;
        if (aim && aim.kind === "firecracker") commitThrow();
      }
    }, ms);
  }

  function makeButton(id, kind = "firecracker") {
    const isWater = kind === "water";
    const button = document.createElement("button");
    button.id = id;
    button.type = "button";
    button.className = isWater ? "fc-launch fc-water-btn" : "fc-launch";
    button.dataset.kind = kind;
    button.title = isWater
      ? "水枪：跟随当前视角，按住喷水，射程 12 米（Q 切换道具）"
      : "鞭炮：瞄准后投掷（Q 切换道具）";
    button.setAttribute("aria-label", isWater ? "水枪，按住喷水" : "扔鞭炮，先瞄准再投掷");
    button.innerHTML = isWater
      ? '<span aria-hidden="true">💧</span><span class="fc-label"> 水枪</span>'
      : '<span aria-hidden="true">🧨</span><span class="fc-label"> 扔鞭炮</span>';
    const activate = () => {
      button.blur();
      if (aim) {
        // 正在使用水枪/鞭炮时点按钮：先退出当前模式；点同一个按钮则直接收起，
        // 点另一个按钮则切换到对应武器。
        const sameKind = aim.kind === kind;
        cancelAim();
        if (sameKind) return;
      }
      beginAim(kind);
    };
    button.addEventListener("pointerdown", (event) => {
      if (button.disabled) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      // 用 pointerdown 立即响应：多指操作（例如按住喷水/摇杆时）也能可靠切换武器。
      button._fcActivateAt = performance.now();
      event.preventDefault();
      activate();
    });
    button.addEventListener("click", () => {
      // 已由 pointerdown 处理过的点击不重复触发；键盘回车/空格触发的 click 仍可用。
      if (performance.now() - (button._fcActivateAt || 0) < 600) return;
      activate();
    });
    buttons.push(button);
    return button;
  }

  function layoutTouchDock(dock) {
    const jump = document.getElementById("touchJump");
    if (!jump || !dock) return;
    const rect = jump.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    // 按钮尺寸跟随跳跃键，同时给左侧摇杆留出空间；窄屏下自动缩小/竖排。
    let size = Math.min(64, Math.round(rect.width * 0.72));
    let stack = false;
    const buttonCount = Math.max(2, dock.querySelectorAll(".fc-launch").length);
    const gap = 6;
    const stick = document.getElementById("touchStick");
    if (stick) {
      const stickRect = stick.getBoundingClientRect();
      if (stickRect.width > 0) {
        const available = rect.left - 8 - (stickRect.right + 6);
        if (available < 42 * buttonCount + gap * (buttonCount - 1)) {
          // 横排放不下时，按钮竖排在跳跃键正上方。
          stack = true;
          size = 42;
        } else {
          size = Math.min(size, Math.floor((available - gap * (buttonCount - 1)) / buttonCount));
        }
      }
    }
    size = Math.max(42, size);
    dock.classList.toggle("fc-touch-dock-stack", stack);
    dock.style.setProperty("--fc-touch-size", `${size}px`);
    if (stack) {
      dock.style.right = `${Math.max(0, window.innerWidth - rect.right)}px`;
      dock.style.bottom = `${Math.max(0, window.innerHeight - rect.top + 8)}px`;
    } else {
      dock.style.right = `${Math.max(0, window.innerWidth - rect.left + 8)}px`;
      dock.style.bottom = `${Math.max(0, window.innerHeight - rect.bottom + (rect.height - size) / 2)}px`;
    }
  }

  function ensureButtons() {
    if (!document.body) return;
    const liveBar = document.querySelector("#campusLive .bar");
    if (liveBar) {
      if (!document.getElementById("firecracker-live")) {
        liveBar.appendChild(makeButton("firecracker-live"));
      }
      if (!document.getElementById("firecracker-water-live")) {
        liveBar.appendChild(makeButton("firecracker-water-live", "water"));
      }
    }
    const tools = document.getElementById("tools");
    if (tools) {
      const extras = document.getElementById("extras");
      if (!document.getElementById("firecracker-tools")) {
        tools.insertBefore(makeButton("firecracker-tools"), extras || null);
      }
      if (!document.getElementById("firecracker-water-tools")) {
        tools.insertBefore(makeButton("firecracker-water-tools", "water"), extras || null);
      }
    }
    let dock = document.getElementById("fc-touch-dock");
    if (!dock) {
      dock = document.createElement("div");
      dock.id = "fc-touch-dock";
      dock.setAttribute("role", "group");
      dock.setAttribute("aria-label", "道具");
      document.body.appendChild(dock);
    }
    if (!document.getElementById("firecracker-touch")) {
      dock.appendChild(makeButton("firecracker-touch"));
    }
    if (!document.getElementById("firecracker-water-touch")) {
      dock.appendChild(makeButton("firecracker-water-touch", "water"));
    }
    layoutTouchDock(dock);
    updateButtonState();
  }

  window.addEventListener("resize", () => layoutTouchDock(document.getElementById("fc-touch-dock")));
  window.addEventListener("orientationchange", () => {
    window.setTimeout(() => layoutTouchDock(document.getElementById("fc-touch-dock")), 150);
  });

  window.addEventListener("DOMContentLoaded", ensureButtons);
  window.setInterval(ensureButtons, 500);
  ensureButtons();

  // Main loop for both the 3D-projected trajectory layer and explosion FX.
  function step(now) {
    rafId = 0;
    if (!lastFrame) lastFrame = now;
    const dt = Math.min(0.045, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    frameAvgMs = frameAvgMs * 0.9 + dt * 1000 * 0.1;
    fxPerf = frameAvgMs > 34 ? 0.55 : frameAvgMs > 26 ? 0.78 : 1;

    for (const item of [...flashes, ...rings]) item.age += dt;
    for (const puff of smoke) {
      puff.age += dt;
      puff.x += puff.vx * dt;
      puff.y += puff.vy * dt;
      puff.vx *= Math.pow(0.987, dt * 60);
    }

    ctx.clearRect(0, 0, viewW, viewH);
    if (aim) drawAim(now);
    else if (wheelAim) {
      const spec = computeThrowSpec(viewW / 2, viewH / 2);
      if (spec) {
        drawTrajectory(spec, 0.86, {width:2, dash:[7,6], glow:3});
        drawLandingMarker(spec, now, "firecracker");
      }
    }
    drawSprays(now);
    drawThrows(now);
    paintSmoke();
    paintFlashes();
    paintRings();
    paintSparks(dt);
    paintConfetti(dt);
    paintCallouts(dt);

    if (aim || wheelAim || throws.length || sprays.size || localSpray || sparks.length || confetti.length || flashes.length ||
        rings.length || smoke.length || callouts.length) {
      rafId = requestAnimationFrame(step);
    } else {
      lastFrame = 0;
    }
  }

  function ensureAnimation() {
    if (!rafId) {
      lastFrame = performance.now();
      rafId = requestAnimationFrame(step);
    }
  }

  window.__firecracker = {
    notify: showBanner,
    startAim: beginAim,
    cancelAim,
    setWeapon,
    currentWeapon: () => currentWeapon,
    currentAim: () => (aim ? { ...aim, spec: aim.spec ? { ...aim.spec } : null } : null),
    throwNow: commitThrow,
    setWheelAim(on) {
      wheelAim = on;
      if (on) ensureAnimation();
    },
    throwHeld() {
      if (aim || window.__campusDead || window.__campusHands?.weapon !== "firecracker") return;
      if (Date.now() < cooldownUntil) {
        showBanner("鞭炮装填中");
        return;
      }
      const spec = computeThrowSpec(viewW / 2, viewH / 2);
      if (!spec) return;
      startCooldown(THROW_INTERVAL_MS);
      sendThrow(spec);
    },
    hasListenerSocket: () => funSocket?.readyState === WebSocket.OPEN,
    modelMetrics: activeModelMetrics,
    // For tests: use with a real __campusWorld on the page if desired.
    project: (x, y, z) => projectWorld([x, y, z]),
  };
})();
