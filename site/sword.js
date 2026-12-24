/* 武侠近战：主角手持长剑，按 J 或点击「⚔ 挥剑」向前方扇形挥砍。
 * 剑身挂在主角模型右手，命中判定由服务端按位置/朝向计算（姜诗 / 散步 NPC / 其他玩家，同队豁免）。
 * 连招特效（刀光弧）挂在场景中，第一/第三人称都能看到；他人挥剑通过 `sword` 广播同步刀光。 */
(function () {
  if (window.__campusSword) return;
  window.__campusSword = true;

  const SWING_MS = 340;
  const COOLDOWN_MS = 460;

  let net = null;
  let lastAttackAt = 0;
  let swingStart = 0;
  let swordRoot = null;
  let swordHand = null;
  let swordGroup = null;
  let swordParts = null;
  let qHand = null, qRoot = null, qDir = null, qDesired = null, vUp = null, vDir = null;
  const arcs = []; // { mesh, born, dur }

  // ────────── 几何体工具 ──────────
  function makeGeo(positions, indices) {
    const K = window.__campusMobKit;
    const geo = new K.BufferGeo();
    geo.setAttribute("position", new K.F32(positions, 3));
    if (indices && indices.length) geo.setIndex(indices);
    return geo;
  }

  function sphereGeo(r, ws, hs) {
    ws = ws || 10;
    hs = hs || 8;
    const pos = [];
    const idx = [];
    for (let y = 0; y <= hs; y++) {
      const v = (y / hs) * Math.PI;
      const sy = Math.cos(v) * r;
      const sr = Math.sin(v) * r;
      for (let x = 0; x <= ws; x++) {
        const u = (x / ws) * Math.PI * 2;
        pos.push(Math.cos(u) * sr, sy, Math.sin(u) * sr);
      }
    }
    for (let y = 0; y < hs; y++) {
      for (let x = 0; x < ws; x++) {
        const a = y * (ws + 1) + x;
        const b = a + ws + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    return makeGeo(pos, idx);
  }

  function cylGeo(rTop, rBot, h, seg, y0) {
    seg = seg || 10;
    y0 = y0 || 0;
    const pos = [];
    const idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(ca * rBot, y0, sa * rBot, ca * rTop, y0 + h, sa * rTop);
    }
    for (let i = 0; i < seg; i++) {
      const b = i * 2;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    return makeGeo(pos, idx);
  }

  function boxGeo(w, h, d) {
    const x = w / 2, y = h / 2, z = d / 2;
    const v = [
      [-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
      [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z],
    ];
    const pos = [];
    const idx = [];
    const faces = [
      [0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7],
      [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0],
    ];
    for (const f of faces) {
      const base = pos.length / 3;
      for (const k of f) pos.push(v[k][0], v[k][1], v[k][2]);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return makeGeo(pos, idx);
  }

  // 剑身：菱形截面的细长棱柱 + 剑尖（沿 +y 方向）
  function bladeGeo(len, width, thick) {
    const pos = [];
    const idx = [];
    const rings = [
      [0, width, thick],
      [len * 0.94, width * 0.68, thick * 0.7],
    ];
    for (const [y, w, t] of rings) {
      pos.push(w, y, 0, 0, y, t, -w, y, 0, 0, y, -t);
    }
    const tip = pos.length / 3;
    pos.push(0, len, 0);
    for (let i = 0; i < 4; i++) {
      const a = i;
      const b = (i + 1) % 4;
      idx.push(a, b, a + 4, b, b + 4, a + 4);
    }
    for (let i = 0; i < 4; i++) {
      const a = i + 4;
      const b = ((i + 1) % 4) + 4;
      idx.push(a, b, tip);
    }
    return makeGeo(pos, idx);
  }

  // 刀光弧：以玩家为中心、朝向前方的扇形环带（XZ 平面）
  function slashArcGeo(inner, outer, halfAngle, seg) {
    seg = seg || 20;
    const pos = [];
    const idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = -halfAngle + (i / seg) * halfAngle * 2;
      const s = Math.sin(a), c = Math.cos(a);
      pos.push(s * inner, 0, c * inner, s * outer, 0, c * outer);
    }
    for (let i = 0; i < seg; i++) {
      const b = i * 2;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    return makeGeo(pos, idx);
  }

  // ────────── 长剑模型 ──────────
  function buildSword() {
    const K = window.__campusMobKit;
    if (!K) return null;
    const mat = (color, extra) =>
      new K.Basic(Object.assign({ color: color, side: K.DoubleSide }, extra || {}));
    const g = new K.Group();
    // 剑身
    const blade = new K.Mesh(bladeGeo(0.62, 0.045, 0.012), mat(0xeaf4ff));
    blade.position.y = 0.11;
    g.add(blade);
    // 剑脊高光
    const ridge = new K.Mesh(bladeGeo(0.6, 0.013, 0.016), mat(0xffffff));
    ridge.position.y = 0.115;
    g.add(ridge);
    // 护手
    const guard = new K.Mesh(boxGeo(0.18, 0.035, 0.06), mat(0xe8b64c));
    guard.position.y = 0.095;
    g.add(guard);
    // 握柄（深红缠绕）
    const grip = new K.Mesh(cylGeo(0.022, 0.024, 0.18, 8, 0), mat(0x7a2c2c));
    grip.position.y = -0.085;
    g.add(grip);
    // 剑首
    const pommel = new K.Mesh(sphereGeo(0.034, 8, 6), mat(0xe8b64c));
    pommel.position.y = -0.1;
    g.add(pommel);
    return g;
  }

  function ownRoot() {
    try {
      return window.__campusWorld && window.__campusWorld.getActorRoot ? window.__campusWorld.getActorRoot() : null;
    } catch (e) {
      return null;
    }
  }

  function findRightHand(root) {
    if (!root || !root.getObjectByName) return null;
    try {
      const h = root.getObjectByName("HandR");
      if (h) return h;
    } catch (e) {}
    let found = null;
    try {
      root.traverse((o) => {
        if (!found && o && typeof o.name === "string" && o.name.indexOf("HandR") === 0) found = o;
      });
    } catch (e) {}
    return found;
  }

  function ensureSword() {
    const root = ownRoot();
    if (!root) return null;
    if (!swordGroup) {
      swordGroup = buildSword();
      if (!swordGroup) return null;
      swordParts = { blade: true };
    }
    const hand = findRightHand(root);
    const parent = hand || root;
    if (swordRoot !== root || swordHand !== hand || swordGroup.parent !== parent) {
      try {
        if (swordGroup.parent) swordGroup.parent.remove(swordGroup);
        parent.add(swordGroup);
        swordRoot = root;
        swordHand = hand;
        if (hand) {
          // 握在右手掌心：剑柄中心对齐手部中心，先套用待机朝向
          swordGroup.position.set(0, -0.012, 0.006);
          swordGroup.rotation.set(0, 0, 0);
          setSwordDir(IDLE_DIR);
        } else {
          swordGroup.position.set(0.34, 0.86, 0.14);
          swordGroup.rotation.set(0, 0, 0);
          setSwordDir(IDLE_DIR);
        }
      } catch (e) {}
    }
    return swordGroup;
  }

  // 目标朝向以「主角自身坐标系」表示剑身指向（+y 原始剑身，+z 朝前，-x 为角色右手侧）
  const IDLE_DIR = { x: -0.56, y: 0.16, z: 0.81 };
  const UP_DIR = { x: -0.28, y: 0.86, z: -0.36 };
  const CHOP_DIR = { x: 0.06, y: -0.5, z: 0.86 };

  function lerpDir(a, b, t) {
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const z = a.z + (b.z - a.z) * t;
    const len = Math.hypot(x, y, z) || 1;
    return { x: x / len, y: y / len, z: z / len };
  }

  // 把 root 空间的目标剑身方向换算到右手骨骼的局部朝向
  function setSwordDir(dir) {
    const g = swordGroup;
    if (!g) return;
    try {
      if (!qHand) {
        const root0 = ownRoot();
        if (!root0) return;
        qHand = (swordHand || root0).quaternion.clone();
        qRoot = root0.quaternion.clone();
        qDesired = root0.quaternion.clone();
        qDir = root0.quaternion.clone();
        vUp = new (window.__campusMobKit.Vector3)(0, 1, 0);
        vDir = new (window.__campusMobKit.Vector3)();
      }
      vDir.set(dir.x, dir.y, dir.z).normalize();
      qDir.setFromUnitVectors(vUp, vDir);
      if (!swordHand) {
        g.quaternion.copy(qDir);
        return;
      }
      const root = swordRoot || ownRoot();
      if (!root) return;
      qDesired.copy(qDir);
      swordHand.getWorldQuaternion(qHand);
      root.getWorldQuaternion(qRoot);
      qHand.invert().multiply(qRoot).multiply(qDesired);
      g.quaternion.copy(qHand);
    } catch (e) {}
  }

  function applySwordPose(now) {
    const g = ensureSword();
    if (!g) return false;
    let dir = IDLE_DIR;
    if (swingStart) {
      const p = (now - swingStart) / SWING_MS;
      if (p >= 1) {
        swingStart = 0;
      } else if (p < 0.26) {
        const t = p / 0.26;
        const ease = t * t * (3 - 2 * t);
        dir = lerpDir(IDLE_DIR, UP_DIR, ease);
      } else if (p < 0.62) {
        const t = (p - 0.26) / 0.36;
        const ease = t * t;
        dir = lerpDir(UP_DIR, CHOP_DIR, ease);
      } else {
        const t = (p - 0.62) / 0.38;
        const ease = t * t * (3 - 2 * t);
        dir = lerpDir(CHOP_DIR, IDLE_DIR, ease);
      }
    } else {
      // 待机轻微呼吸摆动
      const t = now / 1000;
      dir = { x: IDLE_DIR.x, y: IDLE_DIR.y + Math.sin(t * 1.6) * 0.02, z: IDLE_DIR.z };
    }
    setSwordDir(dir);
    return true;
  }

  // ────────── 刀光特效 ──────────
  function spawnArc(x, y, z, yaw, color) {
    const K = window.__campusMobKit;
    if (!K) return;
    const pivot = new K.Group();
    pivot.position.set(x, y, z);
    pivot.rotation.y = yaw || 0;
    const mesh = new K.Mesh(slashArcGeo(0.8, 2.9, 0.95, 20), new K.Basic({
      color: color || 0xaef4ff, side: K.DoubleSide, transparent: true, opacity: 0.72, depthWrite: false,
    }));
    // 向前方倾斜，呈现自上而下挥劈的刀光
    mesh.rotation.x = -0.32;
    mesh.position.z = 0.35;
    mesh.renderOrder = 7;
    pivot.add(mesh);
    K.scene.add(pivot);
    arcs.push({ mesh: mesh, pivot: pivot, born: performance.now(), dur: 260 });
  }

  function updateArcs(now) {
    for (let i = arcs.length - 1; i >= 0; i--) {
      const a = arcs[i];
      const p = (now - a.born) / a.dur;
      if (p >= 1) {
        try {
          if (a.pivot.parent) a.pivot.parent.remove(a.pivot);
          a.mesh.geometry.dispose();
          a.mesh.material.dispose();
        } catch (e) {}
        arcs.splice(i, 1);
        continue;
      }
      const s = 0.82 + p * 0.32;
      a.pivot.scale.set(s, 1, s);
      a.mesh.material.opacity = 0.72 * (1 - p);
    }
  }

  // ────────── 音效 ──────────
  let audioCtx = null;
  function playWhoosh() {
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      const t0 = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(760, t0);
      osc.frequency.exponentialRampToValueAtTime(180, t0 + 0.16);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.06, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.19);
    } catch (e) {}
  }

  // ────────── 挥剑 ──────────
  function ownName() {
    try {
      return (document.getElementById("liveName")?.textContent || "").trim();
    } catch (e) {
      return "";
    }
  }

  function attack() {
    if (document.getElementById("sword-touch-btn") === document.activeElement) {
      // 允许按钮点击触发
    }
    if (window.__campusDisclaimerOpen && window.__campusDisclaimerOpen()) return;
    if (window.__campusModeOpen) return;
    const now = performance.now();
    if (now - lastAttackAt < COOLDOWN_MS) return;
    const root = ownRoot();
    if (!root) return;
    lastAttackAt = now;
    swingStart = now;
    // 刀光弧
    try {
      const K = window.__campusMobKit;
      const v = K ? new K.Vector3() : null;
      if (v && root.getWorldPosition) root.getWorldPosition(v);
      const wx = v ? v.x : root.position.x;
      const wy = (v ? v.y : root.position.y) + 0.95;
      const wz = v ? v.z : root.position.z;
      spawnArc(wx, wy, wz, root.rotation.y || 0);
    } catch (e) {}
    playWhoosh();
    // 通知服务端判定命中
    try {
      const n = ensureNet();
      if (n) n.send(JSON.stringify(["sword"]));
    } catch (e) {}
    if (window.__campusRequestRender) window.__campusRequestRender();
  }

  function ensureNet() {
    if (net) return net;
    if (!window.__campusNet) return null;
    try {
      net = window.__campusNet.connect("fun");
      net.onmessage = handleMessage;
    } catch (e) {
      net = null;
    }
    return net;
  }

  function handleMessage(ev) {
    let d;
    try { d = JSON.parse(ev.data); } catch (e) { return; }
    if (!Array.isArray(d)) return;
    if (d[0] === "sword") {
      const pid = Number(d[1]) || 0;
      const name = String(d[2] || "");
      const yaw = (Number(d[3]) || 0) / 1000;
      if (!name || name === ownName()) return;
      try {
        const grp = window.__campusWorld && window.__campusWorld.getRemoteGroup
          ? window.__campusWorld.getRemoteGroup(pid) : null;
        if (grp) {
          const p = grp.position || {};
          spawnArc(Number(p.x) || 0, (Number(p.y) || 0) + 0.95, Number(p.z) || 0, yaw, 0xffd166);
          if (window.__campusRequestRender) window.__campusRequestRender();
        }
      } catch (e) {}
      return;
    }
    if (d[0] === "sword_hit") {
      const attackerName = String(d[2] || "");
      const targetName = String(d[4] || "");
      const dmg = Number(d[5]) || 0;
      if (targetName && targetName === ownName()) {
        try {
          window.__campusHealth?.damage?.(dmg, "sword", attackerName);
        } catch (e) {}
      }
      return;
    }
  }

  // ────────── UI：按钮 + 快捷键 ──────────
  const CSS = `
  #sword-live{color:#7a1f2b;font-weight:700}
  #sword-live::before{content:"⚔ ";}
  #sword-touch-btn{display:none;position:fixed;right:calc(var(--rightEdge,16px) + 4px);
    bottom:calc(var(--bottomEdge,16px) + 128px);z-index:9;width:58px;height:58px;border-radius:50%;
    align-items:center;justify-content:center;font-size:24px;color:#fff;
    background:radial-gradient(circle at 35% 30%,#ff7a85,#a8122a);border:2px solid #ffd9de;
    box-shadow:0 4px 14px rgba(0,0,0,.4);touch-action:manipulation;user-select:none}
  #sword-touch-btn:active{transform:scale(.93)}
  body.touchMode #sword-touch-btn{display:flex}`;

  function ensureUi() {
    if (document.getElementById("sword-style")) return;
    const style = document.createElement("style");
    style.id = "sword-style";
    style.textContent = CSS;
    document.head.appendChild(style);
    const btn = document.createElement("button");
    btn.id = "sword-touch-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", "挥剑");
    btn.textContent = "⚔";
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      attack();
    });
    document.body.appendChild(btn);
  }

  function tryAddLiveButton() {
    const liveBar = document.querySelector("#campusLive .bar");
    if (!liveBar || document.getElementById("sword-live")) return;
    const btn = document.createElement("button");
    btn.id = "sword-live";
    btn.type = "button";
    btn.className = "fc-launch";
    btn.textContent = "挥剑";
    btn.title = "挥剑攻击前方（快捷键 J）";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      attack();
    });
    liveBar.appendChild(btn);
  }

  window.addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code !== "KeyJ") return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    e.preventDefault();
    attack();
  });

  // ────────── 主循环：持剑待机 + 挥砍动画 + 刀光淡出 ──────────
  function tick(now) {
    requestAnimationFrame(tick);
    const active = !!swingStart || arcs.length > 0;
    if (active) {
      applySwordPose(now);
      updateArcs(now);
      try { window.__campusRequestRender && window.__campusRequestRender(); } catch (e) {}
    } else if (swordRoot !== ownRoot() || (swordHand !== findRightHand(ownRoot()))) {
      // 主角模型重建后重新挂剑
      applySwordPose(now);
    }
  }
  requestAnimationFrame(tick);

  function boot() {
    ensureUi();
    tryAddLiveButton();
    ensureNet();
    ensureSword();
    window.setInterval(() => {
      if (!document.getElementById("sword-live")) tryAddLiveButton();
      if (!net) ensureNet();
    }, 1000);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
