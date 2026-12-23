/*
 * 激光眼（祖国人风格）：Canvas 动效，模仿水流的多层辉光 + 粒子流。
 * 从角色双眼射出红色激光束，2.5s 后消失。全服同步。
 */
(() => {
  "use strict";
  if (window.__laserEyesUi) return;
  window.__laserEyesUi = true;

  const DURATION = 2500;
  const TAU = Math.PI * 2;
  let active = false;
  let rafId = 0;

  // ── 音效：持续激光切割声 ──
  function startLaserSound() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const t = ctx.currentTime;
      const dur = DURATION / 1000;
      // 主光束: 锯齿波 + 频率抖动
      const osc = ctx.createOscillator(); osc.type = "sawtooth";
      osc.frequency.setValueAtTime(160, t);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 28;
      const lfoG = ctx.createGain(); lfoG.gain.value = 50;
      lfo.connect(lfoG).connect(osc.frequency);
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1400; bp.Q.value = 1.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.08);
      g.gain.setValueAtTime(0.22, t + dur - 0.4);
      g.gain.linearRampToValueAtTime(0, t + dur);
      osc.connect(bp).connect(g).connect(ctx.destination);
      osc.start(t); osc.stop(t + dur);
      lfo.start(t); lfo.stop(t + dur);
      // 高频爆裂噪声层
      const nLen = Math.floor(ctx.sampleRate * dur);
      const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
      const nd = nBuf.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = (Math.random() * 2 - 1) * (Math.random() > 0.96 ? 1 : 0.08);
      const ns = ctx.createBufferSource(); ns.buffer = nBuf;
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 3200;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.1, t);
      ng.gain.linearRampToValueAtTime(0, t + dur);
      ns.connect(hp).connect(ng).connect(ctx.destination);
      ns.start(t);
      setTimeout(() => ctx.close(), DURATION + 600);
    } catch (e) {}
  }

  // ── Canvas 叠加层 ──
  const canvas = document.createElement("canvas");
  canvas.id = "laser-fx";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:60;";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  let viewW = 0, viewH = 0, dpr = 1;
  function resize() {
    viewW = window.innerWidth; viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  // ── 工具 ──
  function project(x, y, z) {
    const w = window.__campusWorld;
    if (!w || !w.project) return null;
    const p = w.project(x, y, z);
    return p && p.visible ? p : null;
  }

  function getEyes() {
    const w = window.__campusWorld;
    if (!w || !w.getActorRoot) return null;
    const root = w.getActorRoot();
    if (!root) return null;
    const eyes = [];
    root.traverse(ch => {
      if (ch.isMesh && ch.material) {
        const mn = (ch.material.name || "").toLowerCase();
        if (mn === "iris" || mn === "pupil") eyes.push(ch);
      }
    });
    if (eyes.length === 0) return null;
    // 取世界坐标（直接读 matrixWorld 平移分量，避免依赖 THREE.Vector3）
    const result = [];
    for (const eye of eyes) {
      try { eye.updateWorldMatrix(true, false); } catch (e) {}
      const m = eye.matrixWorld;
      if (m && m.elements) result.push([m.elements[12], m.elements[13], m.elements[14]]);
    }
    if (result.length === 0) return null;
    // 前方方向: root 朝向 +Z
    const fwd = { x: 0, y: 0, z: 1 };
    const q = root.quaternion;
    // applyQuaternion manually
    const { x: qx, y: qy, z: qz, w: qw } = q;
    const fx = 0, fy = 0, fz = 1;
    const ix = qw * fx + qy * fz - qz * fy;
    const iy = qw * fy + qz * fx - qx * fz;
    const iz = qw * fz + qx * fy - qy * fx;
    const iw = -qx * fx - qy * fy - qz * fz;
    fwd.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
    fwd.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
    fwd.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
    return { eyes: result, fwd, root };
  }

  function strokeLine(x1, y1, x2, y2, color, width, alpha) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // ── 渲染帧 ──
  function remoteLaserInfos() {
    try { return window.__campusRemoteLaserInfo ? window.__campusRemoteLaserInfo() : []; }
    catch (e) { return []; }
  }
  function ensureLoop() { if (!rafId) rafId = requestAnimationFrame(drawFrame); }
  function drawFrame(now) {
    try { drawFrameInner(now); } catch (e) { console.warn("laser draw error", e); }
    if (active || remoteLaserInfos().length > 0) {
      rafId = requestAnimationFrame(drawFrame);
    } else {
      rafId = 0;
      ctx.clearRect(0, 0, viewW, viewH);
    }
  }
  function drawFrameInner(now) {
    ctx.clearRect(0, 0, viewW, viewH);
    const beams = [];
    const data = active ? getEyes() : null;
    if (data) beams.push({ eyes: data.eyes, fwd: data.fwd });
    const remote = remoteLaserInfos();
    for (const r of remote) {
      if (r && r.eyes && r.fwd) beams.push({ eyes: r.eyes, fwd: { x: r.fwd[0], y: r.fwd[1], z: r.fwd[2] } });
    }
    let idx = 0;
    for (const b of beams) {
      for (const eye of b.eyes) drawOneBeam(eye, b.fwd, now, idx++);
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }
  function drawOneBeam(eye, fwd, now, idx) {
    const BEAM_LEN = 60;
    const ex = eye[0], ey = eye[1], ez = eye[2];
    const tx = ex + fwd.x * BEAM_LEN;
    const ty = ey + fwd.y * BEAM_LEN;
    const tz = ez + fwd.z * BEAM_LEN;
    const sp = project(ex, ey, ez);
    const tp = project(tx, ty, tz);
    if (!sp) return;
    let x2, y2;
    if (tp) { x2 = tp.x; y2 = tp.y; }
    else {
      const dx = sp.x - viewW / 2, dy = sp.y - viewH / 2;
      const len = Math.hypot(dx, dy) || 1;
      x2 = sp.x + (dx / len) * viewW;
      y2 = sp.y + (dy / len) * viewH;
    }
    const x1 = sp.x, y1 = sp.y;
    ctx.globalCompositeOperation = "source-over";
    strokeLine(x1, y1, x2, y2, "#8b0000", 14, 0.12);
    strokeLine(x1, y1, x2, y2, "#cc1100", 8, 0.28);
    strokeLine(x1, y1, x2, y2, "#ff3300", 3.5, 0.6);
    strokeLine(x1, y1, x2, y2, "#ffaa66", 1.5, 0.85);
    ctx.globalCompositeOperation = "lighter";
    const flow = (now / 1000) * 4;
    const particles = 12;
    for (let i = 0; i < particles; i++) {
      const frac = ((flow + i / particles) % 1 + 1) % 1;
      const px = x1 + (x2 - x1) * frac;
      const py = y1 + (y2 - y1) * frac;
      const wobble = Math.sin(i * 5.7 + now / 80) * 1.8;
      ctx.globalAlpha = 0.4 + 0.35 * Math.pow(Math.sin(i * 2.1 + now / 120), 2);
      ctx.fillStyle = i % 3 === 0 ? "#ffddaa" : i % 3 === 1 ? "#ff6633" : "#ff2200";
      ctx.beginPath();
      ctx.arc(px + wobble, py + Math.cos(i * 3.3 + now / 100) * 1.5,
        i % 4 === 0 ? 3.2 : i % 4 === 1 ? 2.4 : 1.8, 0, TAU);
      ctx.fill();
    }
    const pulse = 0.6 + 0.4 * Math.sin(now / 90 + idx * 2);
    ctx.globalAlpha = pulse;
    const grad = ctx.createRadialGradient(x1, y1, 0, x1, y1, 12);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.3, "#ff6600");
    grad.addColorStop(1, "rgba(255,34,0,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x1, y1, 12, 0, TAU);
    ctx.fill();
  }

  // ── 触发 ──
  function fire() {
    if (active) return;
    if (!window.__campusWorld || !window.__campusWorld.getActorRoot) { console.warn("激光眼：引擎未就绪"); return; }
    active = true;
    startLaserSound();
    document.querySelectorAll(".laser-eyes-btn").forEach(b => b.classList.add("laser-active"));
    ensureLoop();
    setTimeout(() => {
      active = false;
      document.querySelectorAll(".laser-eyes-btn").forEach(b => b.classList.remove("laser-active"));
    }, DURATION);
  }

  // ── 按钮 ──
  const style = document.createElement("style");
  style.id = "laser-eyes-style";
  style.textContent = `.laser-eyes-btn.laser-active { color: #ff2200 !important; text-shadow: 0 0 6px #ff4400; }`;
  document.head.appendChild(style);

  function makeButton(id) {
    const button = document.createElement("button");
    button.id = id; button.type = "button";
    button.className = "laser-eyes-btn fc-launch";
    button.title = "激光眼：从双眼射出激光（祖国人风格）";
    button.setAttribute("aria-label", "激光眼");
    button.innerHTML = '<span aria-hidden="true">👁</span><span class="fc-label"> 激光</span>';
    let lastAt = 0;
    button.addEventListener("pointerdown", e => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      lastAt = performance.now(); e.preventDefault(); fire();
    });
    button.addEventListener("click", () => { if (performance.now() - lastAt < 600) return; fire(); });
    return button;
  }
  function ensureButtons() {
    if (!document.body) return;
    const dock = document.getElementById("fc-touch-dock");
    if (dock && !document.getElementById("laser-touch")) dock.appendChild(makeButton("laser-touch"));
    const tools = document.getElementById("tools");
    if (tools && !document.getElementById("laser-tools")) {
      const extras = document.getElementById("extras");
      tools.insertBefore(makeButton("laser-tools"), extras || null);
    }
    const liveBar = document.querySelector("#campusLive .bar");
    if (liveBar && !document.getElementById("laser-live")) liveBar.appendChild(makeButton("laser-live"));
  }
  window.addEventListener("DOMContentLoaded", ensureButtons);
  window.setInterval(ensureButtons, 500);
  ensureButtons();

  window.__laserEyes = { fire };

  // ── 全服同步 ──
  let net = null;
  function getNet() {
    if (!net && window.__campusNet) {
      net = window.__campusNet.connect("fun");
      net.onmessage = ev => {
        try {
          const d = JSON.parse(ev.data);
          if (Array.isArray(d) && d[0] === "laser" && window.__campusRemoteFx) {
            window.__campusRemoteFx("laser", d[1], d[3], d[4], d[5]);
            if (d[3]) ensureLoop();
          }
        } catch (e) {}
      };
    }
    return net;
  }
  const _origFire = fire;
  fire = function () {
    _origFire();
    const n = getNet();
    if (n) n.send(JSON.stringify(["laser", true]));
    setTimeout(() => { if (n) n.send(JSON.stringify(["laser", false])); }, DURATION);
  };
  window.setInterval(getNet, 1000);
})();
