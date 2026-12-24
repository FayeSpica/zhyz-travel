/* 武侠近战与轻功：
 * - 主角右手持长剑（绑定角色右手骨骼 HandR），按 J / 点击「⚔ 挥剑」向前方挥劈；
 *   三连击变招（劈 / 撩 / 横扫）：举剑蓄力 → 前劈 → 收剑，角色随剑拧身垫步，多层刀光 + 火花 + 命中反馈；
 * - 奔跑中二段跳触发「轻功前空翻」：角色以自身中心为轴向前翻一圈，带气流拖尾与音效。
 * 命中判定由服务端按位置/朝向扇形计算（姜诗 / 散步 NPC / 其他玩家，同队豁免），命中后回发 sword_fx 触发打击反馈。 */
(function () {
  if (window.__campusSword) return;
  window.__campusSword = true;

  const SWING_MS = 330;
  const COOLDOWN_MS = 420;
  const COMBO_RESET_MS = 900;
  const FLIP_MS = 430;
  const FLIP_CENTER_H = 0.56; // 角色本地坐标系中的身体中心高度
  const FLIP_LEG_TARGETS = {  // 翻滚时收腿（大腿向胸腹抬起、小腿折叠、脚尖勾起）
    hip: -1.72, knee: 2.25, ankle: 0.55,
  };

  let net = null;
  let lastAttackAt = 0;
  let swingStart = 0;
  let comboIdx = 0;
  let comboAt = -99999;
  let swordRoot = null;
  let swordHand = null;
  let swordGroup = null;
  let bodyWrap = null;
  let bodyWrapRoot = null;
  let flip = null;
  let qHand = null, qRoot = null, qDesired = null, qDir = null, vUp = null, vDir = null;
  const effects = [];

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

  function quadGeo(w, h) {
    const K = window.__campusMobKit;
    const hw = w / 2, hh = h / 2;
    const geo = makeGeo(
      [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0],
      [0, 1, 2, 0, 2, 3]
    );
    geo.setAttribute("uv", new K.F32([0, 0, 1, 0, 1, 1, 0, 1], 2));
    return geo;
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
    const blade = new K.Mesh(bladeGeo(0.62, 0.045, 0.012), mat(0xeaf4ff));
    blade.position.y = 0.11;
    g.add(blade);
    const ridge = new K.Mesh(bladeGeo(0.6, 0.013, 0.016), mat(0xffffff));
    ridge.position.y = 0.115;
    g.add(ridge);
    // 剑身寒光（挥剑时短暂显示）
    const glow = new K.Mesh(quadGeo(0.13, 0.66), new K.Basic({
      color: 0x7fe8ff, side: K.DoubleSide, transparent: true, opacity: 0.0, depthWrite: false, blending: 2,
    }));
    glow.position.y = 0.42;
    glow.name = "SwordGlow";
    g.add(glow);
    const guard = new K.Mesh(boxGeo(0.18, 0.035, 0.06), mat(0xe8b64c));
    guard.position.y = 0.095;
    g.add(guard);
    const grip = new K.Mesh(cylGeo(0.022, 0.024, 0.18, 8, 0), mat(0x7a2c2c));
    grip.position.y = -0.085;
    g.add(grip);
    const pommel = new K.Mesh(sphereGeo(0.034, 8, 6), mat(0xe8b64c));
    pommel.position.y = -0.1;
    g.add(pommel);
    g.userData.glow = glow;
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

  // 给角色 Body 套一层包裹组：用于前空翻旋转与挥剑拧身（不影响移动/相机）
  function ensureBodyWrap(root) {
    if (!root) return null;
    if (bodyWrapRoot === root && bodyWrap && bodyWrap.parent === root) return bodyWrap;
    let body = null;
    try { body = root.getObjectByName("Body"); } catch (e) {}
    if (!body) { bodyWrap = null; bodyWrapRoot = null; return null; }
    if (body.parent === root) {
      const K = window.__campusMobKit;
      const wrap = new K.Group();
      root.add(wrap);
      wrap.add(body);
      bodyWrap = wrap;
      bodyWrapRoot = root;
    } else {
      bodyWrap = body.parent;
      bodyWrapRoot = root;
    }
    return bodyWrap;
  }

  function ensureSword() {
    const root = ownRoot();
    if (!root) return null;
    if (!swordGroup) {
      swordGroup = buildSword();
      if (!swordGroup) return null;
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
          swordGroup.position.set(0, -0.012, 0.006);
        } else {
          swordGroup.position.set(0.34, 0.86, 0.14);
        }
        swordGroup.rotation.set(0, 0, 0);
        setSwordDir(IDLE_DIR);
      } catch (e) {}
    }
    return swordGroup;
  }

  // ────────── 剑身朝向（角色坐标系方向向量） ──────────
  const IDLE_DIR = { x: -0.56, y: 0.16, z: 0.81 };

  // 三连击变招：劈 / 撩 / 横扫
  const COMBOS = [
    {
      prep: { x: -0.28, y: 0.92, z: -0.3 },
      end: { x: 0.08, y: -0.52, z: 0.85 },
      tilt: -0.34, scale: 1.0, half: 0.95,
      twistPrep: -0.3, twistEnd: 0.34, lunge: 0.16,
      color: 0x6fe8ff, color2: 0x2aa8ff,
    },
    {
      prep: { x: -0.52, y: -0.46, z: 0.72 },
      end: { x: 0.38, y: 0.64, z: 0.67 },
      tilt: 0.36, scale: 1.05, half: 1.0,
      twistPrep: 0.32, twistEnd: -0.34, lunge: 0.12,
      color: 0xffe066, color2: 0xffa31a,
    },
    {
      prep: { x: -0.95, y: 0.14, z: 0.28 },
      end: { x: 0.95, y: 0.06, z: 0.3 },
      tilt: 0.0, scale: 1.22, half: 1.25,
      twistPrep: -0.7, twistEnd: Math.PI * 2, spin: true, lunge: 0.22,
      color: 0xcaa8ff, color2: 0x8a55ff,
    },
  ];

  function lerpDir(a, b, t) {
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const z = a.z + (b.z - a.z) * t;
    const len = Math.hypot(x, y, z) || 1;
    return { x: x / len, y: y / len, z: z / len };
  }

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

  function swingPose(now) {
    const combo = COMBOS[comboIdx] || COMBOS[0];
    let dir = IDLE_DIR;
    let twist = 0;
    let lunge = 0;
    let glow = 0;
    if (swingStart) {
      const p = (now - swingStart) / SWING_MS;
      if (p >= 1) {
        swingStart = 0;
      } else {
        if (p < 0.24) {
          const t = p / 0.24;
          const ease = t * t * (3 - 2 * t);
          dir = lerpDir(IDLE_DIR, combo.prep, ease);
          twist = combo.twistPrep * ease;
          lunge = combo.lunge * 0.35 * ease;
          glow = 0.5 * ease;
        } else if (p < 0.6) {
          const t = (p - 0.24) / 0.36;
          const ease = t * t * (3 - 2 * t);
          dir = lerpDir(combo.prep, combo.end, ease);
          twist = combo.twistPrep + (combo.twistEnd - combo.twistPrep) * ease;
          lunge = combo.lunge * (0.35 + 0.65 * Math.sin(ease * Math.PI));
          glow = 1.0;
        } else {
          const t = (p - 0.6) / 0.4;
          const ease = t * t * (3 - 2 * t);
          dir = lerpDir(combo.end, IDLE_DIR, ease);
          twist = combo.spin ? combo.twistEnd : combo.twistEnd * (1 - ease);
          lunge = combo.lunge * (1 - ease);
          glow = 1 - ease;
        }
      }
    } else {
      const t = now / 1000;
      dir = { x: IDLE_DIR.x, y: IDLE_DIR.y + Math.sin(t * 1.6) * 0.02, z: IDLE_DIR.z };
    }
    setSwordDir(dir);
    if (swordGroup && swordGroup.userData.glow) {
      swordGroup.userData.glow.material.opacity = 0.95 * Math.max(0, Math.min(1, glow));
    }
    return { twist: twist, lunge: lunge };
  }

  // 收集角色腿部骨骼（用于翻滚收腿），并记录原始旋转
  function collectFlipLegs(root) {
    const bones = [];
    if (!root || !root.getObjectByName) return bones;
    for (const [name, kind] of [
      ["HipR", "hip"], ["HipL", "hip"],
      ["KneeR", "knee"], ["KneeL", "knee"],
      ["AnkleR", "ankle"], ["AnkleL", "ankle"],
    ]) {
      let b = null;
      try { b = root.getObjectByName(name); } catch (e) {}
      if (b && b.rotation) {
        bones.push({ bone: b, kind: kind, ox: b.rotation.x, oz: b.rotation.z });
      }
    }
    return bones;
  }

  function applyFlipTuck(flipObj, tuck) {
    if (!flipObj.legs) return;
    for (const L of flipObj.legs) {
      const target = FLIP_LEG_TARGETS[L.kind];
      if (typeof target === "number") {
        L.bone.rotation.x = L.ox + (target - L.ox) * tuck;
      }
      if (L.kind === "hip") {
        L.bone.rotation.z = L.oz * (1 - tuck * 0.6);
      }
    }
  }

  function restoreFlipLegs(flipObj) {
    if (!flipObj || !flipObj.legs) return;
    for (const L of flipObj.legs) {
      L.bone.rotation.x = L.ox;
      L.bone.rotation.z = L.oz;
    }
    flipObj.legs = null;
  }

  // ────────── 角色身体动作：前空翻 + 挥剑拧身 ──────────
  function updateBodyMotion(now, swingInfo) {
    const root = ownRoot();
    const wrap = ensureBodyWrap(root);
    if (!wrap) return;
    let rotX = 0, rotY = 0, posY = 0, posZ = 0;
    if (flip) {
      const p = (now - flip.start) / flip.dur;
      if (p >= 1) {
        restoreFlipLegs(flip);
        flip = null;
      } else {
        const ease = p * p * (3 - 2 * p);
        const ang = ease * Math.PI * 2;
        rotX = ang;
        posY = FLIP_CENTER_H * (1 - Math.cos(ang));
        posZ = -FLIP_CENTER_H * Math.sin(ang);
        // 收腿：起跳后快速收起，落地前展开
        let tuck = 1;
        if (p < 0.16) tuck = p / 0.16;
        else if (p > 0.8) tuck = Math.max(0, (1 - p) / 0.2);
        tuck = tuck * tuck * (3 - 2 * tuck);
        flip.currentTuck = tuck;
        applyFlipTuck(flip, tuck);
        if (now - (flip.lastTrail || 0) > 55) {
          flip.lastTrail = now;
          spawnSpeedLine();
        }
      }
    }
    if (swingInfo) {
      rotY = swingInfo.twist;
      posZ += swingInfo.lunge;
    }
    wrap.rotation.x = rotX;
    wrap.rotation.y = rotY;
    wrap.position.y = posY;
    wrap.position.z = posZ;
  }

  // ────────── 特效：剑光拖尾、月牙剑气、星芒闪光、命中爆发 ──────────
  function addEffect(e) {
    effects.push(e);
    return e;
  }

  function rgbOf(hex) {
    return [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255];
  }

  // ── 画布贴图（黑底 + 加色混合：黑色即透明）──
  const TEX = {};
  function makeTex(key, w, h, draw) {
    if (TEX[key]) return TEX[key];
    const K = window.__campusMobKit;
    if (!K) return null;
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    draw(ctx, w, h);
    const tex = new K.CanvasTex(cv);
    try { tex.colorSpace = K.SRGB; } catch (e) {}
    TEX[key] = tex;
    return tex;
  }

  function crescentTex() {
    return makeTex("crescent", 512, 512, (ctx) => {
      ctx.globalCompositeOperation = "lighter";
      const cx = 256, cy = 330, rOuter = 226, rInner = 148;
      const a0 = -Math.PI * 0.86, a1 = -Math.PI * 0.14;
      const rMid = (rOuter + rInner) / 2;
      // 外发光晕
      for (const [lw, alpha] of [[170, 0.1], [120, 0.16], [76, 0.26], [44, 0.42], [22, 0.62], [10, 1.0]]) {
        ctx.strokeStyle = "rgba(255,255,255," + alpha + ")";
        ctx.lineWidth = lw;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, cy, rMid, a0, a1);
        ctx.stroke();
      }
      // 实心月牙（横向渐变：两端渐隐，中间高亮）
      const grad = ctx.createLinearGradient(0, 0, 512, 0);
      grad.addColorStop(0.0, "rgba(255,255,255,0)");
      grad.addColorStop(0.1, "rgba(255,255,255,0.55)");
      grad.addColorStop(0.32, "rgba(255,255,255,1)");
      grad.addColorStop(0.68, "rgba(255,255,255,1)");
      grad.addColorStop(0.9, "rgba(255,255,255,0.55)");
      grad.addColorStop(1.0, "rgba(255,255,255,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, a0, a1);
      ctx.arc(cx, cy, rInner, a1, a0, true);
      ctx.closePath();
      ctx.fill();
      // 外缘白热细线
      ctx.strokeStyle = "rgba(255,255,255,0.98)";
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter - 10, a0 + 0.05, a1 - 0.05);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, rInner + 12, a0 + 0.12, a1 - 0.12);
      ctx.stroke();
      // 速度流线
      for (let i = 0; i < 44; i++) {
        const a = a0 + (a1 - a0) * ((i + Math.random() * 0.6) / 44);
        const r1 = rOuter + 12 + Math.random() * 90;
        const r2 = r1 + 20 + Math.random() * 70;
        ctx.strokeStyle = "rgba(255,255,255," + (0.2 + Math.random() * 0.6).toFixed(2) + ")";
        ctx.lineWidth = 2 + Math.random() * 5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        ctx.stroke();
      }
    });
  }

  function starTex() {
    return makeTex("star", 256, 256, (ctx) => {
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.22, "rgba(255,255,255,0.85)");
      g.addColorStop(0.5, "rgba(255,255,255,0.22)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
      // 十字与斜向星芒
      ctx.strokeStyle = "rgba(255,255,255,0.95)";
      ctx.lineCap = "round";
      for (const [ang, len, w] of [[0, 122, 7], [Math.PI / 2, 122, 7], [Math.PI / 4, 70, 4], [-Math.PI / 4, 70, 4]]) {
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(128 - Math.cos(ang) * len, 128 - Math.sin(ang) * len);
        ctx.lineTo(128 + Math.cos(ang) * len, 128 + Math.sin(ang) * len);
        ctx.stroke();
      }
    });
  }

  function ringTex() {
    return makeTex("ring", 256, 256, (ctx) => {
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(128, 128, 70, 128, 128, 124);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.55, "rgba(255,255,255,0.18)");
      g.addColorStop(0.78, "rgba(255,255,255,1)");
      g.addColorStop(0.92, "rgba(255,255,255,0.35)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(128, 128, 124, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function billboardPlane(tex, color, size) {
    const K = window.__campusMobKit;
    const mesh = new K.Mesh(quadGeo(1, 1), new K.Basic({
      map: tex, color: color, side: K.DoubleSide, transparent: true, opacity: 1,
      depthWrite: false, blending: 2,
    }));
    mesh.scale.set(size, size, 1);
    mesh.renderOrder = 20;
    return mesh;
  }

  function spawnSpiritArc(root, yaw, combo = null) {
    const kit = window.__campusMobKit;
    if (!kit || !root || !document.body.classList.contains('mode-jiangshi')) return;
    const wind = !combo;
    const spin = combo?.spin;
    const tint = rgbOf(wind ? 0x32ffdb : combo.color2);
    const positions = [], colors = [], indices = [];
    const radius = wind ? 0.68 : 2.65 * combo.scale;
    const span = wind ? 5.8 : spin ? 3.05 : combo.half * 2;
    const width = wind ? 0.19 : 0.52;
    for (let arm = 0; arm < (wind || spin ? 2 : 1); arm++) {
      for (let step = 0; step <= 48; step++) {
        const phase = step / 48;
        const angle = (phase - 0.5) * span + arm * Math.PI;
        const taper = Math.sin(phase * Math.PI);
        const height = wind ? (phase - 0.5) * 1.65 : 0;
        const base = positions.length / 3;
        for (const offset of [-1, -0.14, 0, 0.16]) {
          const distance = radius + offset * width * taper;
          positions.push(Math.sin(angle) * distance, height + (wind ? offset * width * taper : 0), Math.cos(angle) * distance);
        }
        colors.push(0, 0, 0, ...tint, 1, 1, 1, 0, 0, 0);
        if (!step) continue;
        for (let edge = base; edge < base + 3; edge++) {
          indices.push(edge - 4, edge, edge + 1, edge - 4, edge + 1, edge - 3);
        }
      }
    }
    const geometry = makeGeo(positions, indices);
    geometry.setAttribute('color', new kit.F32(colors, 3));
    const mesh = new kit.Mesh(geometry, new kit.Basic({
      vertexColors: true, side: kit.DoubleSide, transparent: true, opacity: 0, depthWrite: false, blending: 2,
    }));
    mesh.renderOrder = 19;
    const pivot = new kit.Group();
    root.getWorldPosition(pivot.position);
    pivot.position.y += wind ? 0.86 : 1.1;
    pivot.rotation.set(0, yaw, wind ? 0 : combo.tilt, 'YXZ');
    pivot.add(mesh);
    kit.scene.add(pivot);
    addEffect({ kind: 'spirit', pivot, mesh, follow: wind ? root : null,
      born: performance.now(), dur: wind ? FLIP_MS : spin ? 410 : 320,
      turn: wind ? 6.8 : spin ? 4.6 : Math.sign(combo.tilt) * 1.45 });
    if (wind) {
      const ring = billboardPlane(ringTex(), 0x69ffea, 0.4);
      root.getWorldPosition(ring.position);
      ring.rotation.x = -Math.PI / 2;
      kit.scene.add(ring);
      addEffect({ kind: 'ring', mesh: ring, born: performance.now(), dur: 360, size0: 0.4, size1: 3.6 });
    }
  }

  function spawnSlashFx(yaw, combo, comboId) {
    const K = window.__campusMobKit;
    const root = ownRoot();
    if (!K || !root) return;
    const v = new K.Vector3();
    try { root.getWorldPosition(v); } catch (e) {}
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const cx = v.x + fx * 1.75, cy = v.y + 1.0, cz = v.z + fz * 1.75;
    const camQ = K.camera && K.camera.quaternion;
    const PRESETS = [
      { size: 3.5, rot0: 0.95, rot1: 0.15, spin: -1, dur: 300 },
      { size: 3.4, rot0: -0.95, rot1: -0.15, spin: 1, dur: 300 },
      { size: 4.6, rot0: Math.PI / 2 + 0.25, rot1: Math.PI / 2 - 0.35, spin: -1, dur: 360 },
    ];
    const pre = PRESETS[comboId] || PRESETS[0];

    // 月牙剑气（面向相机的 billboard，多层残影增强挥砍速度感）
    const nowMs = performance.now();
    const enhanced = document.body.classList.contains('mode-jiangshi');
    if (enhanced) spawnSpiritArc(root, yaw, combo);
    const ghosts = enhanced ? 1 : comboId === 2 ? 4 : 3;
    for (let k = 0; k < ghosts; k++) {
      const pivot = new K.Group();
      pivot.position.set(cx + fx * k * 0.25, cy, cz + fz * k * 0.25);
      if (camQ && pivot.quaternion) pivot.quaternion.copy(camQ);
      K.scene.add(pivot);
      const sz = pre.size * (1 - k * 0.09);
      const col = k === 0 ? combo.color : combo.color2;
      const cres = billboardPlane(crescentTex(), col, sz);
      cres.rotation.z = pre.rot0 - k * 0.08 * pre.spin;
      if (comboId === 1) cres.scale.y = -sz;
      pivot.add(cres);
      const core = billboardPlane(crescentTex(), 0xffffff, sz * 0.7);
      core.rotation.z = pre.rot0 - k * 0.08 * pre.spin;
      if (comboId === 1) core.scale.y = -sz * 0.7;
      core.position.z = 0.02;
      pivot.add(core);
      addEffect({
        kind: "crescent", pivot: pivot,
        meshes: [
          { mesh: cres, size: sz, y: comboId === 1 ? -sz : sz, opMul: 0.82 * (1 - k * 0.28) },
          { mesh: core, size: sz * 0.7, y: comboId === 1 ? -sz * 0.7 : sz * 0.7, opMul: 0.42 * (1 - k * 0.25) },
        ],
        born: nowMs + k * 42, dur: pre.dur - k * 26,
        rot0: pre.rot0 - k * 0.08 * pre.spin, rot1: pre.rot1 - k * 0.08 * pre.spin,
        dirX: fx, dirZ: fz, comboColor: combo.color,
      });
    }

    // 剑光一闪：星芒 + 柔光
    const star = billboardPlane(starTex(), 0xffffff, 0.9);
    star.position.set(cx, cy, cz);
    if (camQ && star.quaternion) star.quaternion.copy(camQ);
    K.scene.add(star);
    addEffect({ kind: "star", mesh: star, born: nowMs, dur: 175, size0: 0.55, size1: pre.size * 0.92, rot: Math.random() * 0.6 });

    // 地面剑气扇面（3D 纵深）
    const fan = new K.Mesh(slashArcGeo(0.7, 3.2 * (comboId === 2 ? 1.14 : 1), combo.half + 0.1, 26), new K.Basic({
      color: combo.color, side: K.DoubleSide, transparent: true, opacity: 0.5, depthWrite: false, blending: 2,
    }));
    fan.position.set(v.x, v.y + 0.18, v.z);
    fan.rotation.y = yaw;
    fan.rotation.x = -0.16;
    fan.renderOrder = 6;
    K.scene.add(fan);
    addEffect({ kind: "fan", mesh: fan, born: performance.now(), dur: 340, baseYaw: yaw, sweep: (comboId === 1 ? 1 : -1) * 0.35 });

    // 三连（回旋斩）：地面扩散光环
    if (comboId === 2) {
      const ring = billboardPlane(ringTex(), combo.color, 1.2);
      const rp = new K.Group();
      rp.position.set(v.x, v.y + 0.25, v.z);
      rp.add(ring);
      ring.rotation.x = -Math.PI / 2;
      K.scene.add(rp);
      addEffect({ kind: "groundring", pivot: rp, mesh: ring, born: performance.now(), dur: 420 });
    }

    // 弧缘火花（加色发光粒子）
    for (let i = 0; i < 16; i++) {
      const a = (Math.random() * 2 - 1) * combo.half;
      const r = 1.4 + Math.random() * 1.6;
      const sp = new K.Mesh(quadGeo(0.08, 0.32), new K.Basic({
        color: i % 2 ? 0xffffff : combo.color, side: K.DoubleSide, transparent: true, opacity: 1, depthWrite: false, blending: 2,
      }));
      sp.position.set(v.x + Math.sin(a + yaw) * 0 + Math.sin(yaw + a) * r, v.y + 0.5 + Math.random() * 0.9, v.z + Math.cos(yaw + a) * r);
      sp.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      sp.renderOrder = 21;
      K.scene.add(sp);
      const spd = 2.0 + Math.random() * 2.8;
      addEffect({
        kind: "particle", mesh: sp, born: performance.now(), dur: 420,
        vx: Math.sin(yaw + a) * spd, vy: 0.5 + Math.random() * 1.6, vz: Math.cos(yaw + a) * spd,
        rx: (Math.random() - 0.5) * 10, rz: (Math.random() - 0.5) * 10, fadePow: 1.2,
      });
    }
  }

  // ── 真实剑光拖尾：跟随剑尖扫过的轨迹生成发光丝带 ──
  const TRAIL_MAX = 28;
  let trail = null;
  function stopTrail() {
    if (!trail) return;
    try {
      const K = window.__campusMobKit;
      if (trail.mesh.parent) trail.mesh.parent.remove(trail.mesh);
      trail.geo.dispose();
      trail.mat.dispose();
    } catch (e) {}
    trail = null;
  }

  function startTrail(comboId) {
    stopTrail();
    const K = window.__campusMobKit;
    if (!K || !K.BufferGeo) return;
    const posArr = new Float32Array(TRAIL_MAX * 2 * 3);
    const colArr = new Float32Array(TRAIL_MAX * 2 * 3);
    const geo = new K.BufferGeo();
    geo.setAttribute("position", new K.F32(posArr, 3));
    geo.setAttribute("color", new K.F32(colArr, 3));
    const idx = [];
    for (let i = 0; i < TRAIL_MAX - 1; i++) {
      const b = i * 2;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    geo.setIndex(idx);
    const mat = new K.Basic({
      vertexColors: true, side: K.DoubleSide, transparent: true, opacity: 1,
      depthWrite: false, blending: 2,
    });
    const mesh = new K.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 22;
    K.scene.add(mesh);
    trail = { mesh: mesh, geo: geo, mat: mat, posAttr: geo.attributes.position, colAttr: geo.attributes.color, samples: [], comboId: comboId };
  }

  function updateTrail(now) {
    if (!trail) return false;
    const K = window.__campusMobKit;
    const LIFE = 210;
    if (swingStart && swordGroup) {
      const t = (now - swingStart) / SWING_MS;
      if (t > 0.17 && t < 0.74) {
        try {
          swordGroup.updateWorldMatrix(true, false);
          const vi = new K.Vector3(0, 0.14, 0);
          const vo = new K.Vector3(0, 0.76, 0);
          swordGroup.localToWorld(vi);
          swordGroup.localToWorld(vo);
          trail.samples.push({ ix: vi.x, iy: vi.y, iz: vi.z, ox: vo.x, oy: vo.y, oz: vo.z, t: now });
        } catch (e) {}
      }
    }
    while (trail.samples.length && now - trail.samples[0].t > LIFE) trail.samples.shift();
    if (trail.samples.length > TRAIL_MAX) trail.samples.splice(0, trail.samples.length - TRAIL_MAX);
    if (!trail.samples.length && !swingStart) {
      stopTrail();
      return false;
    }
    const posA = trail.posAttr.array;
    const colA = trail.colAttr.array;
    posA.fill(0);
    colA.fill(0);
    const combo = COMBOS[trail.comboId] || COMBOS[0];
    const c1 = rgbOf(combo.color);
    const c2 = rgbOf(combo.color2);
    const n = trail.samples.length;
    for (let i = 0; i < n; i++) {
      const s = trail.samples[i];
      const age = Math.max(0, Math.min(1, (now - s.t) / LIFE));
      const fade = Math.pow(1 - age, 1.1);
      const k = i * 6;
      posA[k] = s.ix; posA[k + 1] = s.iy; posA[k + 2] = s.iz;
      posA[k + 3] = s.ox; posA[k + 4] = s.oy; posA[k + 5] = s.oz;
      const fi = 0.5 * fade;
      colA[k] = c2[0] * fi; colA[k + 1] = c2[1] * fi; colA[k + 2] = c2[2] * fi;
      const fo = fade;
      colA[k + 3] = Math.min(1.6, c1[0] * 0.7 * fo + 0.5 * fo);
      colA[k + 4] = Math.min(1.6, c1[1] * 0.7 * fo + 0.5 * fo);
      colA[k + 5] = Math.min(1.6, c1[2] * 0.7 * fo + 0.5 * fo);
    }
    trail.posAttr.needsUpdate = true;
    trail.colAttr.needsUpdate = true;
    return true;
  }

  function spawnHitBurst() {
    const K = window.__campusMobKit;
    const root = ownRoot();
    if (!K || !root) return;
    const v = new K.Vector3();
    try { root.getWorldPosition(v); } catch (e) {}
    const yaw = root.rotation.y || 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const cx = v.x + fx * 1.85, cy = v.y + 0.95, cz = v.z + fz * 1.85;
    const camQ = K.camera && K.camera.quaternion;
    // 命中星芒 + 冲击波环
    const star = billboardPlane(starTex(), 0xfff6c2, 0.7);
    star.position.set(cx, cy, cz);
    if (camQ && star.quaternion) star.quaternion.copy(camQ);
    K.scene.add(star);
    addEffect({ kind: "star", mesh: star, born: performance.now(), dur: 240, size0: 0.7, size1: 3.4, rot: 0.4 });
    const ring = billboardPlane(ringTex(), 0xaef4ff, 0.8);
    ring.position.set(cx, cy, cz);
    if (camQ && ring.quaternion) ring.quaternion.copy(camQ);
    K.scene.add(ring);
    addEffect({ kind: "ring", mesh: ring, born: performance.now(), dur: 340, size0: 0.8, size1: 3.6 });
    // 火花
    for (let i = 0; i < 22; i++) {
      const sp = new K.Mesh(quadGeo(0.09, 0.3), new K.Basic({
        color: i % 3 === 0 ? 0xfff3b0 : (i % 3 === 1 ? 0x8fe8ff : 0xffffff),
        side: K.DoubleSide, transparent: true, opacity: 1, depthWrite: false, blending: 2,
      }));
      sp.position.set(cx + (Math.random() - 0.5) * 0.5, cy + (Math.random() - 0.5) * 0.6, cz + (Math.random() - 0.5) * 0.5);
      sp.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      sp.renderOrder = 22;
      K.scene.add(sp);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.4 + Math.random() * 3.4;
      addEffect({
        kind: "particle", mesh: sp, born: performance.now(), dur: 380,
        vx: Math.cos(ang) * spd, vy: 0.8 + Math.random() * 2.4, vz: Math.sin(ang) * spd,
        rx: (Math.random() - 0.5) * 14, rz: (Math.random() - 0.5) * 14, fadePow: 1.2,
      });
    }
  }

  function spawnSpeedLine() {
    const K = window.__campusMobKit;
    const root = ownRoot();
    if (!K || !root) return;
    const v = new K.Vector3();
    try { root.getWorldPosition(v); } catch (e) {}
    const yaw = root.rotation.y || 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx;
    const side = (Math.random() - 0.5) * 1.1;
    const back = 0.2 + Math.random() * 0.6;
    const h = 0.35 + Math.random() * 0.85;
    const m = new K.Mesh(quadGeo(0.06, 0.5), new K.Basic({
      color: 0xd6f6ff, side: K.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false, blending: 2,
    }));
    m.position.set(v.x + rx * side - fx * back, v.y + h, v.z + rz * side - fz * back);
    m.rotation.set(0.2, yaw + Math.PI / 2, 0.35);
    m.renderOrder = 21;
    K.scene.add(m);
    addEffect({
      kind: "particle", mesh: m, born: performance.now(), dur: 300,
      vx: -fx * 2.2, vy: -0.4, vz: -fz * 2.2, rx: 0, rz: 0, fadePow: 1,
    });
  }

  function disposeMeshTree(obj) {
    try {
      obj.traverse && obj.traverse((o) => {
        if (o.isMesh) {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        }
      });
    } catch (e) {}
  }

  function updateEffects(now, dt) {
    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i];
      const p = (now - e.born) / e.dur;
      if (p < 0) continue;
      if (p >= 1) {
        try {
          if (e.kind === "slash") {
            if (e.pivot.parent) e.pivot.parent.remove(e.pivot);
            for (const it of e.meshes) { it.mesh.geometry.dispose(); it.mesh.material.dispose(); }
            for (const s of e.sparks) { s.mesh.geometry.dispose(); s.mesh.material.dispose(); }
          } else if (e.kind === "crescent" || e.kind === "groundring" || e.kind === 'spirit') {
            if (e.pivot.parent) e.pivot.parent.remove(e.pivot);
            disposeMeshTree(e.pivot);
          } else {
            if (e.mesh.parent) e.mesh.parent.remove(e.mesh);
            if (e.mesh.geometry) e.mesh.geometry.dispose();
            if (e.mesh.material) e.mesh.material.dispose();
          }
        } catch (err) {}
        effects.splice(i, 1);
        continue;
      }
      if (e.kind === "slash") {
        const sweep = e.sweep * p;
        e.pivot.rotation.y = e.baseYaw + sweep;
        const sc = 0.78 + p * 0.46;
        e.pivot.scale.set(sc, 1, sc);
        for (const it of e.meshes) it.mesh.material.opacity = it.op * Math.min(1, Math.pow(1 - p, 0.85) * 1.15);
        for (const s of e.sparks) {
          s.mesh.position.x += s.vx * dt;
          s.mesh.position.y += s.vy * dt;
          s.mesh.position.z += s.vz * dt;
          s.vy -= 2.0 * dt;
          s.mesh.material.opacity = 0.95 * (1 - p);
        }
      } else if (e.kind === 'spirit') {
        const ease = 1 - (1 - p) ** 2;
        if (e.follow) {
          e.follow.getWorldPosition(e.pivot.position);
          e.pivot.position.y += 0.86;
        }
        e.mesh.rotation.y = e.turn * (ease - 0.5);
        const size = e.follow ? 0.72 + 0.42 * Math.sin(Math.PI * p) : 0.63 + ease * 0.49;
        e.mesh.scale.set(size, 1, size);
        e.mesh.material.opacity = Math.min(1, p * 6, (1 - p) * 2.2);
      } else if (e.kind === "crescent") {
        const K2 = window.__campusMobKit;
        if (K2 && K2.camera && e.pivot.quaternion) e.pivot.quaternion.copy(K2.camera.quaternion);
        const ease = 1 - Math.pow(1 - p, 2);
        const sc = 0.66 + ease * 0.66;
        e.pivot.position.x += e.dirX * 2.0 * dt;
        e.pivot.position.z += e.dirZ * 2.0 * dt;
        e.pivot.scale.set(sc, sc, 1);
        const rot = e.rot0 + (e.rot1 - e.rot0) * ease;
        const grow = p < 0.18 ? 0.7 + (p / 0.18) * 0.45 : 1.15 - 0.15 * (p - 0.18) / 0.82;
        const fade = p < 0.18 ? p / 0.18 : Math.pow(1 - (p - 0.18) / 0.82, 1.15);
        for (const it of e.meshes) {
          it.mesh.rotation.z = rot;
          it.mesh.scale.set(it.size * grow, it.y * grow, 1);
          it.mesh.material.opacity = Math.max(0, Math.min(1, fade * (it.opMul || 1)));
        }
      } else if (e.kind === "star") {
        const ease = 1 - Math.pow(1 - p, 3);
        const s = e.size0 + (e.size1 - e.size0) * ease;
        e.mesh.scale.set(s, s, 1);
        e.mesh.rotation.z += (e.rot || 0) * dt * 4;
        e.mesh.material.opacity = Math.pow(1 - p, 1.4);
      } else if (e.kind === "ring") {
        const s = e.size0 + (e.size1 - e.size0) * (1 - Math.pow(1 - p, 2));
        e.mesh.scale.set(s, s, 1);
        e.mesh.material.opacity = Math.pow(1 - p, 1.2);
      } else if (e.kind === "groundring") {
        const s = 1.0 + p * 3.4;
        e.mesh.scale.set(s, s, 1);
        e.mesh.material.opacity = Math.pow(1 - p, 1.3) * 0.95;
      } else if (e.kind === "fan") {
        e.mesh.rotation.y = e.baseYaw + e.sweep * p;
        const s = 0.8 + p * 0.5;
        e.mesh.scale.set(s, 1, s);
        e.mesh.material.opacity = 0.5 * Math.pow(1 - p, 1.15);
      } else {
        e.mesh.position.x += e.vx * dt;
        e.mesh.position.y += e.vy * dt;
        e.mesh.position.z += e.vz * dt;
        e.vy -= 4.5 * dt;
        if (e.rx) e.mesh.rotation.x += e.rx * dt;
        if (e.rz) e.mesh.rotation.z += e.rz * dt;
        e.mesh.material.opacity = Math.pow(1 - p, e.fadePow || 1);
      }
    }
  }

  // ────────── 音效 ──────────
  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      try { audioCtx.resume(); } catch (e) {}
    }
    return audioCtx;
  }

  function playWhoosh(pitch) {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const t0 = ctx.currentTime;
      const k = pitch || 1;
      // 剑风：锯齿波快速下滑 + 高频三角波“咻”
      const o1 = ctx.createOscillator();
      const g1 = ctx.createGain();
      o1.type = "sawtooth";
      o1.frequency.setValueAtTime(900 * k, t0);
      o1.frequency.exponentialRampToValueAtTime(170 * k, t0 + 0.17);
      g1.gain.setValueAtTime(0.0001, t0);
      g1.gain.exponentialRampToValueAtTime(0.07, t0 + 0.02);
      g1.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);
      o1.connect(g1).connect(ctx.destination);
      o1.start(t0); o1.stop(t0 + 0.2);
      const o2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      o2.type = "triangle";
      o2.frequency.setValueAtTime(2400 * k, t0 + 0.02);
      o2.frequency.exponentialRampToValueAtTime(1200 * k, t0 + 0.12);
      g2.gain.setValueAtTime(0.0001, t0 + 0.02);
      g2.gain.exponentialRampToValueAtTime(0.035, t0 + 0.04);
      g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      o2.connect(g2).connect(ctx.destination);
      o2.start(t0 + 0.02); o2.stop(t0 + 0.15);
    } catch (e) {}
  }

  function playClang() {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const t0 = ctx.currentTime;
      for (const [freq, gainVal, dur] of [[1300, 0.06, 0.16], [1970, 0.04, 0.12], [320, 0.05, 0.08]]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "square";
        o.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(gainVal, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g).connect(ctx.destination);
        o.start(t0); o.stop(t0 + dur + 0.01);
      }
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
    if (window.__campusDisclaimerOpen && window.__campusDisclaimerOpen()) return;
    if (window.__campusModeOpen) return;
    const now = performance.now();
    if (now - lastAttackAt < COOLDOWN_MS) return;
    const root = ownRoot();
    if (!root) return;
    lastAttackAt = now;
    if (now - comboAt > COMBO_RESET_MS) comboIdx = 0;
    else comboIdx = (comboIdx + 1) % COMBOS.length;
    comboAt = now;
    swingStart = now;
    spawnSlashFx(root.rotation.y || 0, COMBOS[comboIdx], comboIdx);
    startTrail(comboIdx);
    playWhoosh(1 + comboIdx * 0.12);
    try { window.__campusScreenShake?.(0.05 + comboIdx * 0.025); } catch (e) {}
    try {
      const n = ensureNet();
      if (n) n.send(JSON.stringify(["sword"]));
    } catch (e) {}
    if (window.__campusRequestRender) window.__campusRequestRender();
  }

  // 主程序每帧角色 pose 之后立即收腿，避免被走路/跳跃姿态覆盖
  window.__campusAfterActorPose = function () {
    if (flip && flip.legs) applyFlipTuck(flip, flip.currentTuck || 0);
  };

  // ────────── 二段跳：轻功前空翻 ──────────
  window.__campusOnDoubleJump = function (dx, dz) {
    const mag = Math.hypot(Number(dx) || 0, Number(dz) || 0);
    if (mag < 0.25) return; // 只有移动/奔跑中的二段跳才翻
    const now = performance.now();
    if (flip && now - flip.start < 280) return;
    flip = { start: now, dur: FLIP_MS, lastTrail: 0, legs: collectFlipLegs(ownRoot()) };
    playWhoosh(1.45);
    spawnSpiritArc(ownRoot(), Math.atan2(dx, dz));
    try { spawnSpeedLine(); } catch (e) {}
  };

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
          spawnRemoteArc(Number(p.x) || 0, (Number(p.y) || 0) + 0.95, Number(p.z) || 0, yaw);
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
        try { window.__campusHealth?.damage?.(dmg, "sword", attackerName); } catch (e) {}
      }
      return;
    }
    if (d[0] === "sword_fx" && d[1] === "hit") {
      // 服务端确认命中：火花爆发 + 微震屏 + 金属声
      try { spawnHitBurst(); } catch (e) {}
      try { window.__campusScreenShake?.(0.14); } catch (e) {}
      playClang();
      if (window.__campusRequestRender) window.__campusRequestRender();
      return;
    }
  }

  function spawnRemoteArc(x, y, z, yaw) {
    const K = window.__campusMobKit;
    if (!K) return;
    const pivot = new K.Group();
    pivot.position.set(x, y, z);
    pivot.rotation.y = yaw || 0;
    const meshes = [];
    for (const L of [
      { inner: 0.7, outer: 3.0, half: 1.0, color: 0xffd166, op: 0.5 },
      { inner: 0.9, outer: 2.8, half: 0.85, color: 0xfff3c2, op: 0.75 },
    ]) {
      const m = new K.Mesh(slashArcGeo(L.inner, L.outer, L.half, 20), new K.Basic({
        color: L.color, side: K.DoubleSide, transparent: true, opacity: L.op, depthWrite: false,
      }));
      m.rotation.x = -0.2;
      m.renderOrder = 7;
      pivot.add(m);
      meshes.push({ mesh: m, op: L.op });
    }
    K.scene.add(pivot);
    addEffect({ kind: "slash", pivot: pivot, meshes: meshes, sparks: [], baseYaw: yaw || 0, born: performance.now(), dur: 300, sweep: 0.35 });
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
    btn.title = "挥剑攻击前方（快捷键 J，可三连击）";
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

  // ────────── 主循环 ──────────
  let lastTs = performance.now();
  function tick(now) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    let active = false;
    const root = ownRoot();
    if (root && (swordRoot !== root || swordHand !== findRightHand(root))) {
      ensureSword();
      active = true;
    }
    let swingInfo = null;
    if (swingStart) {
      swingInfo = swingPose(now);
      active = true;
    }
    if (updateTrail(now)) active = true;
    if (effects.length) {
      updateEffects(now, dt);
      active = true;
    }
    if (flip) {
      updateBodyMotion(now, swingInfo);
      active = true;
    } else if (swingInfo) {
      updateBodyMotion(now, swingInfo);
    } else if (bodyWrap && (bodyWrap.rotation.x || bodyWrap.rotation.y || bodyWrap.position.y || bodyWrap.position.z)) {
      updateBodyMotion(now, null);
      active = true;
    }
    if (active) {
      try { window.__campusRequestRender && window.__campusRequestRender(); } catch (e) {}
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
