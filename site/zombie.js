/* 僵尸模式（清代小僵尸）客户端：Q 版 3D 小姜诗模型 + 蹦跳动画 + 模式 HUD。
 * 主程序 tour-*.js 在渲染远程实体时通过 window.__campusMobActor(id, entry) 创建外观，
 * 位置/朝向由主程序按二进制移动包驱动，伤害与血条由 health.js 处理。 */
(function () {
  if (window.__campusZombieMode) return;
  window.__campusZombieMode = true;

  const mobs = new Map(); // id -> { group, body, ..., pace, attackUntil, dead, deadAt }

  // 紫色小鬼先画，玩家圆点和自己的方向箭头留在上层。
  const marker = document.getElementById("mobMarker");
  window.__campusDrawMobs = function (ctx, players, mapX, mapY) {
    if (!marker?.naturalWidth || currentMode !== "jiangshi") return;
    for (const p of players) {
      if (p[6] !== "zombie" || mobs.get(p[4])?.dead) continue;
      ctx.drawImage(marker, mapX(p[0]) - 10, mapY(-p[2]) - 10, 20, 20);
    }
  };

  // ────────── 程序化几何体（不额外下载资源） ──────────
  function makeGeo(positions, indices) {
    const K = window.__campusMobKit;
    const geo = new K.BufferGeo();
    geo.setAttribute("position", new K.F32(positions, 3));
    if (indices && indices.length) geo.setIndex(indices);
    return geo;
  }

  function sphereGeo(r, ws, hs) {
    ws = ws || 12;
    hs = hs || 8;
    const pos = [], uv = [];
    const idx = [];
    for (let y = 0; y <= hs; y++) {
      const v = (y / hs) * Math.PI;
      const sy = Math.cos(v) * r;
      const sr = Math.sin(v) * r;
      for (let x = 0; x <= ws; x++) {
        const u = (1.5 - 2 * x / ws) * Math.PI;
        uv.push(x / ws, 1 - y / hs);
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
    const geo = makeGeo(pos, idx);
    geo.setAttribute("uv", new window.__campusMobKit.F32(uv, 2));
    return geo;
  }

  function cylGeo(rTop, rBot, h, seg, y0) {
    seg = seg || 12;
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
    // 上下底面（扇形）
    const topC = pos.length / 3;
    pos.push(0, y0 + h, 0);
    const botC = pos.length / 3;
    pos.push(0, y0, 0);
    for (let i = 0; i < seg; i++) {
      const a = i * 2;
      idx.push(topC, a + 1, a + 3, botC, a + 2, a);
    }
    return makeGeo(pos, idx);
  }

  function quadGeo(w, h) {
    const K = window.__campusMobKit;
    const hw = w / 2;
    const hh = h / 2;
    const geo = makeGeo(
      [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0],
      [0, 1, 2, 0, 2, 3]
    );
    geo.setAttribute("uv", new K.F32([0, 0, 1, 0, 1, 1, 0, 1], 2));
    return geo;
  }

  function ringGeo(seg) {
    seg = seg || 24;
    const pos = [];
    const idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(ca * 0.72, 0, sa * 0.72, ca, 0, sa);
    }
    for (let i = 0; i < seg; i++) {
      const b = i * 2;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    return makeGeo(pos, idx);
  }

  // ────────── 贴图（符纸 / 补子） ──────────
  function talismanTexture() {
    const K = window.__campusMobKit;
    const cv = document.createElement("canvas");
    cv.width = 64;
    cv.height = 96;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#f6e27a";
    ctx.fillRect(0, 0, 64, 96);
    ctx.strokeStyle = "#d8342a";
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, 56, 88);
    ctx.fillStyle = "#d8342a";
    ctx.font = 'bold 22px "STKaiti","KaiTi","PingFang SC",serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("敕", 32, 26);
    ctx.fillText("令", 32, 52);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(12, 74);
    ctx.bezierCurveTo(24, 66, 40, 84, 52, 74);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(32, 82, 3, 0, Math.PI * 2);
    ctx.fill();
    const tex = new K.CanvasTex(cv);
    try { tex.colorSpace = K.SRGB; } catch (e) {}
    return tex;
  }

  function badgeTexture(ch) {
    const K = window.__campusMobKit;
    const cv = document.createElement("canvas");
    cv.width = 64;
    cv.height = 64;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#e8b64c";
    ctx.beginPath();
    ctx.arc(32, 32, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#b8862a";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(32, 32, 27, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#c0392b";
    ctx.font = 'bold 34px "STKaiti","KaiTi","PingFang SC",serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ch || "姜", 32, 34);
    const tex = new K.CanvasTex(cv);
    try { tex.colorSpace = K.SRGB; } catch (e) {}
    return tex;
  }

  // ────────── 小姜诗模型 ──────────
  // 每个品种只建一次原型，实例共享几何、材质和表情贴图。
  const prototypes = new Map();
  const TYPE_LOOKS = {
    normal: { scale: 1, wide: 1, robe: 0x394589, trim: 0x9482ef, gem: 0xff5257, badge: "姜" },
    hopper: { scale: 0.85, wide: 0.97, robe: 0x704498, trim: 0xff839a, gem: 0xffbc40, badge: "跳",
              ribbons: 2, ribbonColor: 0xff6476, ribbonLen: 0.48 },
    tank: { scale: 1.23, wide: 1.16, robe: 0x652f52, trim: 0xe65c56, gem: 0x54ecc6, badge: "胖" },
    runner: { scale: 0.94, wide: 0.88, robe: 0x14617d, trim: 0x42ddcf, gem: 0xff7143, badge: "风",
              ribbons: 2, ribbonColor: 0x49dfcc, ribbonLen: 0.7 },
  };

  // 整张脸绘在球面上，换表情仅切换共享材质。正面 +Z 对应贴图中心。
  function faceMaterial(type, state) {
    const K = window.__campusMobKit;
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 256;
    const c = canvas.getContext("2d");
    const skin = c.createRadialGradient(250, 130, 20, 256, 125, 112);
    skin.addColorStop(0, "#effff1");
    skin.addColorStop(0.63, "#b2e5db");
    skin.addColorStop(1, "#79aabc");
    c.fillStyle = skin;
    c.fillRect(0, 0, 512, 256);
    const ink = "#30223e";
    function dot(x, y, w, h, color) {
      c.fillStyle = color;
      c.beginPath();
      c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
      c.fill();
    }
    function line(x, y, u, v, w) {
      c.strokeStyle = ink;
      c.lineCap = "round";
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(u, v);
      c.stroke();
    }
    const hurt = state === "hurt", chase = state === "chase";
    for (const side of [-1, 1]) {
      c.save();
      c.translate(256, 0);
      c.scale(side, 1);
      dot(54, 149, 15, 7, "#fc9da1");
      dot(50, 147, 4, 1.7, "#ffe3ca");
      if (hurt) {
        line(44, 119, 26, 130, 6);
        line(44, 138, 26, 130, 6);
      } else {
        dot(34, 128, 13.5, 18, ink);
        dot(34, 132, 10.5, 12, chase ? "#fb7443" : "#615187");
        dot(34, 126, 9, 12, ink);
        dot(34, 140, 6.5, 2.8, chase ? "#ffd652" : "#bfa6ff");
        dot(34 - 4 * side, 119, 5.3, 5.6, "#fff");
        dot(34 + 6 * side, 131, 2.5, 2.5, "#fff");
        line(24, chase ? 109 : 101, 44, chase ? 99 : 97, type === "tank" ? 8 : 4.5);
      }
      c.restore();
    }
    dot(256, 152, hurt ? 8 : 14, hurt ? 11 : 10, ink);
    dot(256, 157, hurt ? 5 : 8, 4, "#ff8794");
    if (!hurt) for (const x of [248, 264]) {
      c.fillStyle = "#fff";
      c.beginPath();
      c.moveTo(x - 4, 144);
      c.lineTo(x + 4, 144);
      c.lineTo(x, 153);
      c.fill();
    }
    const map = new K.CanvasTex(canvas);
    map.colorSpace = K.SRGB;
    return new K.Basic({map, side: K.DoubleSide});
  }

  // 用顶点色烘焙柔和的亮面与下缘阴影，每个独立活动部位仅一次绘制。
  function assemble(parent, draw) {
    const K = window.__campusMobKit;
    const positions = [], indices = [], colors = [];
    const material = new K.Basic({vertexColors: true, side: K.DoubleSide});
    function add(geo, color, x, y, z) {
      const offset = positions.length / 3;
      const pos = geo.attributes.position.array;
      const tint = material.color.setHex(color);
      geo.computeBoundingBox();
      const box = geo.boundingBox;
      for (let i = 0; i < pos.length; i += 3) {
        const u = (pos[i] - box.min.x) / (box.max.x - box.min.x);
        const v = (pos[i+1] - box.min.y) / (box.max.y - box.min.y);
        const k = 0.52 + v * 0.38 + 0.26 * Math.max(0, 1 - Math.abs(u - 0.34) * 2);
        positions.push(pos[i] + x, pos[i+1] + y, pos[i+2] + z);
        colors.push(tint.r * k, tint.g * k, tint.b * k);
      }
      for (const i of geo.index.array) indices.push(offset + i);
    }
    const oval = (color, x, y, z, rx, ry, rz, angle = 0) =>
      add(sphereGeo(1, 12, 8).scale(rx, ry, rz).rotateZ(angle), color, x, y, z);
    const band = (color, top, bottom, y, height) =>
      add(cylGeo(top, bottom, height, 20), color, 0, y, 0);
    draw(oval, band, add);
    const geo = makeGeo(positions, indices);
    geo.setAttribute("color", new K.F32(colors, 3));
    material.color.setHex(0xffffff);
    parent.add(new K.Mesh(geo, material));
  }

  function makePrototype(type, look) {
    const K = window.__campusMobKit;
    const body = new K.Group();
    function joint(parent, name, x, y, z) {
      const part = new K.Group();
      part.name = name;
      part.position.set(x, y, z);
      parent.add(part);
      return part;
    }
    const gold = 0xffcb65, ink = 0x262244, skin = 0xbdebdc;
    const tank = type === "tank", hopper = type === "hopper", runner = type === "runner";
    assemble(body, (oval, band) => {
      for (const side of [-1, 1]) {
        oval(0xffdfa2, side * 0.153, 0.052, 0.06, 0.118, 0.048, 0.176);
        oval(ink, side * 0.153, 0.104, 0.06, 0.118, 0.09, 0.176);
      }
      band(look.robe, 0.245, 0.365, 0.15, 0.52);
      band(look.trim, 0.351, 0.37, 0.15, 0.07);
      band(gold, 0.355, 0.36, 0.209, 0.016);
      if (tank) oval(look.robe, 0, 0.415, 0.05, 0.34, 0.272, 0.34);
      band(ink, 0.32, 0.33, 0.323, 0.05);
      band(look.trim, 0.285, 0.256, 0.604, 0.09);
      band(gold, 0.27, 0.267, 0.611, 0.016);
      if (runner) {
        oval(gold, 0.353, 0.32, 0.07, 0.092, 0.1, 0.092);
        oval(gold, 0.353, 0.43, 0.07, 0.066, 0.067, 0.066);
      }
    });
    const badge = new K.Mesh(quadGeo(0.205, 0.205), new K.Basic({
      map: badgeTexture(look.badge), alphaTest: 0.45, side: K.DoubleSide
    }));
    badge.position.set(0, 0.465, tank ? 0.394 : 0.31);
    badge.rotation.x = -0.21;
    body.add(badge);
    for (const side of [-1, 1]) {
      const arm = joint(body, side < 0 ? "left" : "right", side * 0.28, 0.566, 0.095);
      const end = runner ? 0.39 : 0.32;
      assemble(arm, (oval, band, add) => {
        oval(look.robe, 0, 0, 0.12, 0.112, 0.113, end * 0.63);
        add(cylGeo(0.124, 0.115, 0.105).rotateX(Math.PI / 2), look.trim, 0, 0, end - 0.1);
        add(cylGeo(0.124, 0.124, 0.022).rotateX(Math.PI / 2), gold, 0, 0, end - 0.036);
        oval(skin, 0, 0, end + 0.046, 0.09, 0.088, 0.101);
        oval(skin, -side * 0.073, 0.024, end + 0.026, 0.043, 0.045, 0.049);
        if (tank && side === 1) {
          add(cylGeo(0.03, 0.03, 0.46), 0x964d32, 0, -0.15, end + 0.07);
          add(cylGeo(0.117, 0.117, 0.3).rotateZ(-Math.PI / 2), 0xc87841, -0.15, 0.26, end + 0.07);
          for (const x of [-0.13, 0.1])
            add(cylGeo(0.12, 0.12, 0.03).rotateZ(-Math.PI / 2), gold, x, 0.26, end + 0.07);
        }
      });
    }
    const head = joint(body, "head", 0, 0.984, 0);
    const faces = ["idle", "chase", "hurt"].map(state => faceMaterial(type, state));
    const face = new K.Mesh(sphereGeo(1, 24, 16).scale(0.401, 0.35, 0.365), faces[0]);
    face.name = "face";
    head.add(face);
    const hat = joint(head, "hat", 0, 0, 0);
    hat.rotation.z = hopper ? 0.17 : runner ? -0.09 : 0;
    assemble(hat, (oval, band) => {
      oval(ink, 0, 0.018, -0.074, 0.414, 0.363, 0.339);
      for (const side of [-1, 1]) {
        oval(skin, side * 0.393, -0.046, 0, 0.065, 0.08, 0.065);
        oval(gold, side * 0.417, -0.117, 0, 0.033, 0.045, 0.033);
        if (hopper) oval(look.trim, side * 0.218, 0.415, -0.04, 0.066, 0.175, 0.06, -side * 0.44);
        if (runner) oval(look.trim, side * 0.374, 0.259, 0, 0.142, 0.048, 0.06, side * 0.55);
      }
      if (!runner) for (let i = 0; i < 5; i++)
        oval(i === 4 ? look.trim : ink, 0, -0.23 - i * 0.092, -0.328, 0.072, 0.081, 0.072);
      oval(look.robe, 0, 0.235, 0, 0.369, 0.189, 0.369);
      band(ink, 0.395, 0.412, 0.161, 0.103);
      band(gold, 0.412, 0.421, 0.156, 0.021);
      band(look.trim, 0.397, 0.402, 0.226, 0.029);
      band(gold, 0.064, 0.108, 0.407, 0.034);
      oval(look.gem, 0, 0.48, 0, 0.076, 0.078, 0.076);
      oval(0xfff5cc, -0.026, 0.512, 0.06, 0.019, 0.018, 0.014);
    });
    const talisman = new K.Mesh(quadGeo(0.114, 0.205), new K.Basic({
      map: talismanTexture(), side: K.DoubleSide
    }));
    talisman.name = "paper";
    talisman.position.set(0, 0.131, 0.421);
    talisman.rotation.x = -0.14;
    hat.add(talisman);
    if (look.ribbons) {
      const geo = quadGeo(0.088, look.ribbonLen);
      const mat = new K.Basic({color: look.ribbonColor, side: K.DoubleSide});
      for (let i = 0; i < look.ribbons; i++) {
        const pivot = joint(body, "ribbon" + i, i ? 0.18 : -0.18, 0.65, -0.25);
        const strip = new K.Mesh(geo, mat);
        strip.position.y = -look.ribbonLen / 2;
        strip.rotation.y = i ? 0.4 : -0.4;
        pivot.add(strip);
      }
    }
    return {body, faces};
  }

  function buildZombie(type) {
    const K = window.__campusMobKit;
    const look = TYPE_LOOKS[type];
    if (!prototypes.has(type)) prototypes.set(type, makePrototype(type, look));
    const template = prototypes.get(type);
    const body = template.body.clone();
    body.scale.set(look.scale * look.wide, look.scale, look.scale * look.wide);
    const group = new K.Group();
    group.add(body);
    group.userData.barHeight = 1.65 * look.scale;
    const ribbons = [];
    for (let i = 0; i < look.ribbons; i++) {
      ribbons.push({pivot: body.getObjectByName("ribbon" + i), baseX: 0.88,
                    baseZ: i ? 0.35 : -0.35, phase: i * 1.7 + 0.5});
    }
    return {
      group, body, ribbons, faces: template.faces, face: body.getObjectByName("face"),
      head: body.getObjectByName("head"), talisman: body.getObjectByName("paper"),
      armL: body.getObjectByName("left"), armR: body.getObjectByName("right"),
      baseScale: body.scale.clone(), hitAt: -Infinity,
      papers: [], effects: [], pace: 0, attackUntil: 0, crouchUntil: 0, leapAnimUntil: 0,
      dashAnimUntil: 0, lastTrailAt: 0, dead: false, deadAt: 0, seed: Math.random() * 6.28,
    };
  }

  window.__campusMobImpact = function (id, heavy) {
    const m = mobs.get(id);
    if (!m?.group.parent || !m.group.visible) return null;
    m.hitAt = performance.now();
    m.recoil = (heavy || m.dead ? 1.4 : 1) * (m.type === "tank" ? 0.58 : 1);
    const p = m.group.position;
    const yaw = m.group.rotation.y;
    const offset = 0.36 * m.baseScale.z;
    return {x: p.x + Math.sin(yaw) * offset, y: p.y + 0.79 * m.baseScale.y,
            z: p.z + Math.cos(yaw) * offset};
  };

  // 主程序渲染远程实体时的创建钩子
  window.__campusMobActor = function (id, entry) {
    const spirit = window.__defense?.monster(entry?.type,id);
    if (spirit) return spirit;
    const type = entry && entry.type && TYPE_LOOKS[entry.type] ? entry.type : "normal";
    const mob = buildZombie(type);
    mob.id = id;
    mob.type = type;
    mobs.set(id, mob);
    const stub = {
      root: mob.body,
      pose: function (phase, pace) {
        mob.pace = Number(pace) || 0;
      },
      tint: function () {},
      light: function () {},
    };
    return { group: mob.group, actor: stub };
  };

  // 只在出剑时遍历已渲染的僵尸。先按距离与夹角筛选，再对更优候选做视线检测。
  const assistRange = 3 + 0.45; // 与服务端剑长 + 僵尸碰撞半径一致
  const frontLimit = Math.cos(78 * Math.PI / 180);
  window.__campusSwordTarget = function (root, previousId, yaw = root.rotation.y) {
    const world = window.__campusWorld;
    if (currentMode !== "jiangshi" || !world?.clearStrikePath || !world.isWalking() || world.firstPerson ||
        world.isCarMode?.() || !root.visible) return null;
    const p = root.position;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let best = null, bestScore = Infinity;
    for (const [id, mob] of mobs) {
      const group = mob.group;
      if (mob.dead || !group.visible || !group.parent) continue;
      const q = group.position;
      const dx = q.x - p.x, dz = q.z - p.z;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq < 0.0025 || distanceSq > assistRange ** 2 || Math.abs(q.y + 0.7 - p.y) > 2.6) continue;
      const distance = Math.sqrt(distanceSq);
      const facing = (dx * fx + dz * fz) / distance;
      if (facing < frontLimit) continue;
      const screen = world.project(q.x, q.y + 0.75, q.z);
      if (!screen?.visible || screen.x < 0 || screen.x > innerWidth || screen.y < 0 || screen.y > innerHeight) continue;
      // 正前方、近身和画面中心优先，连招时保留原目标，明显转向仍能换敌。
      const offCenter = Math.abs(screen.x / innerWidth - 0.5);
      const score = distance / assistRange + 0.85 * (1 - facing) + offCenter - (previousId === id ? 0.34 : 0);
      if (score >= bestScore || !world.clearStrikePath(p, q)) continue;
      bestScore = score;
      best = { id, yaw: Math.atan2(dx, dz) };
    }
    return best;
  };

  window.__campusZombieStats = function () {
    return {
      count: mobs.size,
      ids: [...mobs.keys()],
      dead: [...mobs.values()].filter((m) => m.dead).length,
      alive: [...mobs.values()].filter((m) => !m.dead).length,
    };
  };

  // 死亡时飘落的小符纸
  function spawnPaperBurst(mob) {
    const K = window.__campusMobKit;
    for (let i = 0; i < 7; i++) {
      const p = new K.Mesh(quadGeo(0.08, 0.11), new K.Basic({
        color: 0xf6e27a, side: K.DoubleSide, transparent: true, opacity: 0.95,
      }));
      p.position.set((Math.random() - 0.5) * 0.4, 0.9 + Math.random() * 0.3, (Math.random() - 0.5) * 0.4);
      p.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      mob.group.add(p);
      mob.papers.push({
        mesh: p,
        vx: (Math.random() - 0.5) * 1.6,
        vy: 0.9 + Math.random() * 1.2,
        vz: (Math.random() - 0.5) * 1.6,
        rx: (Math.random() - 0.5) * 6,
        rz: (Math.random() - 0.5) * 6,
        born: performance.now(),
      });
    }
  }

  function updatePapers(mob, ts, dt) {
    if (!mob.papers.length) return;
    for (let i = mob.papers.length - 1; i >= 0; i--) {
      const p = mob.papers[i];
      const age = (ts - p.born) / 1000;
      if (age > 1.0) {
        try { mob.group.remove(p.mesh); p.mesh.geometry.dispose(); p.mesh.material.dispose(); } catch (e) {}
        mob.papers.splice(i, 1);
        continue;
      }
      p.vy -= 2.2 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.03, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.rx * dt;
      p.mesh.rotation.z += p.rz * dt;
      p.mesh.material.opacity = Math.max(0, 1 - age);
    }
  }

  function ownName() {
    try {
      return (document.getElementById("liveName")?.textContent || "").trim();
    } catch (e) {
      return "";
    }
  }

  // 震地冲击波 / 冲刺拖尾特效
  function spawnSlamRing(mob) {
    const K = window.__campusMobKit;
    if (!K) return;
    const ring = new K.Mesh(ringGeo(26), new K.Basic({
      color: 0xe8b64c, side: K.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false,
    }));
    ring.position.set(0, 0.06, 0);
    ring.scale.setScalar(0.5);
    mob.group.add(ring);
    mob.effects.push({ mesh: ring, kind: "ring", born: performance.now(), dur: 450, ownGeo: true });
  }

  function spawnTrailParticle(mob) {
    const K = window.__campusMobKit;
    if (!K) return;
    const p = new K.Mesh(quadGeo(0.1, 0.14), new K.Basic({
      color: 0x3fb6c9, side: K.DoubleSide, transparent: true, opacity: 0.55, depthWrite: false,
    }));
    p.position.set((Math.random() - 0.5) * 0.44, 0.35 + Math.random() * 0.65, -0.28);
    p.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    mob.group.add(p);
    mob.effects.push({ mesh: p, kind: "trail", born: performance.now(), dur: 340, ownGeo: true });
  }

  function updateEffects(mob, ts, dt) {
    const fx = mob.effects;
    if (!fx || !fx.length) return;
    for (let i = fx.length - 1; i >= 0; i--) {
      const e = fx[i];
      const pr = (ts - e.born) / e.dur;
      if (pr >= 1) {
        try {
          mob.group.remove(e.mesh);
          e.mesh.material.dispose();
          if (e.ownGeo) e.mesh.geometry.dispose();
        } catch (err) {}
        fx.splice(i, 1);
        continue;
      }
      if (e.kind === "ring") {
        e.mesh.scale.setScalar(0.5 + pr * 2.6);
        e.mesh.material.opacity = 0.85 * (1 - pr);
      } else {
        e.mesh.position.z -= 0.55 * dt;
        e.mesh.position.y += 0.12 * dt;
        e.mesh.material.opacity = 0.55 * (1 - pr);
      }
    }
  }

  // ────────── 动画循环（约 30fps 按需渲染） ──────────
  let lastTs = performance.now();
  let frameSkip = 0;
  function tick(ts) {
    requestAnimationFrame(tick);
    frameSkip ^= 1;
    const dt = Math.min(0.1, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    if (!mobs.size) return;
    // 清理已被主程序销毁的实体
    for (const [id, m] of mobs) {
      if (!m.group.parent) {
        mobs.delete(id);
      }
    }
    if (!mobs.size) return;

    let near = false;
    let me = null;
    try {
      me = window.__campusWorld && window.__campusWorld.getPlayer ? window.__campusWorld.getPlayer() : null;
    } catch (e) {}
    const t = ts / 1000;
    for (const m of mobs.values()) {
      if (me && me.position) {
        const g = m.group.position;
        const dx = g.x - me.position[0];
        const dz = g.z - me.position[2];
        if (dx * dx + dz * dz < 48 * 48) near = true;
      } else {
        near = true;
      }
      const chase = m.pace > 0.5;
      const bs = m.baseScale || { x: 1, y: 1, z: 1 };
      let sx = bs.x, sy = bs.y, sz = bs.z;
      let rotX = null;
      // 待机摇晃 + 头部小幅摆动
      m.body.rotation.z = Math.sin(t * 2.2 + m.seed) * 0.05;
      m.head.rotation.z = Math.sin(t * 1.7 + m.seed) * 0.07;
      m.head.rotation.x = (chase ? -0.06 : Math.sin(t * 1.3 + m.seed) * 0.03);
      // 符纸飘动
      m.talisman.rotation.z = Math.sin(t * 6.5 + m.seed) * 0.09;
      const hitAge = Math.max(0, ts - m.hitAt);
      m.face.material = m.faces[m.dead || hitAge < 173 ? 2 : chase ? 1 : 0];
      let armAmp = chase ? 0.18 : 0.08;
      let armFreq = chase ? 11 : 3.2;
      // 跳跳姜诗：蓄力下蹲
      if (m.crouchUntil > ts) {
        sx = bs.x * 1.12; sy = bs.y * 0.7; sz = bs.z * 1.12;
        rotX = -0.12; armAmp = 0.02; armFreq = 4;
      }
      // 跳跳姜诗：腾空前滚翻
      if (m.leapAnimUntil > ts) {
        const lp = Math.max(0, Math.min(1, 1 - (m.leapAnimUntil - ts) / 380));
        rotX = Math.sin(lp * Math.PI) * 0.95;
        sy = bs.y * 1.12; sz = bs.z * 1.05;
        armAmp = 0.04; armFreq = 18;
      }
      // 疾风姜诗：冲刺前倾 + 拖尾
      if (m.dashAnimUntil > ts) {
        rotX = 0.42; sz = bs.z * 1.08;
        armAmp = 0.1; armFreq = 20;
        if (ts - (m.lastTrailAt || 0) > 90) { m.lastTrailAt = ts; spawnTrailParticle(m); }
      }
      // 攻击前扑（胖姜诗为举锤砸地）
      if (m.attackUntil > ts) {
        const p = 1 - (m.attackUntil - ts) / 280;
        const s = Math.sin(Math.max(0, Math.min(1, p)) * Math.PI);
        m.body.position.z = s * 0.3;
        rotX = s * 0.26;
        if (m.type === "tank") {
          m.armL.rotation.x = -1.1 * s;
          m.armR.rotation.x = -1.3 * s;
        } else {
          const swing = Math.sin(t * armFreq + m.seed) * armAmp;
          m.armL.rotation.x = swing;
          m.armR.rotation.x = -swing;
        }
      } else {
        if (m.body.position.z) {
          m.body.position.z *= 0.7;
          if (Math.abs(m.body.position.z) < 0.01) m.body.position.z = 0;
        }
        const swing = Math.sin(t * armFreq + m.seed) * armAmp;
        m.armL.rotation.x = swing;
        m.armR.rotation.x = -swing;
      }
      if (rotX !== null) {
        m.body.rotation.x = rotX;
      } else if (m.body.rotation.x) {
        m.body.rotation.x *= 0.72;
        if (Math.abs(m.body.rotation.x) < 0.01) m.body.rotation.x = 0;
      }
      // 飘带飘动
      if (m.ribbons && m.ribbons.length) {
        for (const rb of m.ribbons) {
          rb.pivot.rotation.x = rb.baseX + Math.sin(t * (chase ? 9 : 4.5) + rb.phase) * 0.28 + (chase ? 0.12 : 0);
          rb.pivot.rotation.z = rb.baseZ + Math.sin(t * 6 + rb.phase) * 0.12;
        }
      }
      if (hitAge < 245) {
        const k = hitAge / 245;
        const recoil = Math.sin(Math.PI * Math.sqrt(k)) * (1 - k) * m.recoil;
        m.body.rotation.x = -0.27 * recoil;
        m.head.rotation.x -= 0.19 * recoil;
        m.body.rotation.z += Math.sin(m.seed) * 0.14 * recoil;
        m.armL.rotation.x -= 0.5 * recoil;
        m.armR.rotation.x -= 0.5 * recoil;
        sy *= 1 - 0.14 * recoil;
        sx *= 1 + 0.10 * recoil;
      }
      // 死亡：压扁缩小
      if (m.dead) {
        const p = Math.max(0, Math.min(1, (ts - m.deadAt - 155) / 610));
        const sc = 1 - p * 0.45;
        m.body.scale.set(bs.x * sc, bs.y * Math.max(0.22, 1 - p * 0.72), bs.z * sc);
      } else {
        m.body.scale.set(sx, sy, sz);
      }
      updateEffects(m, ts, dt);
      updatePapers(m, ts, dt);
    }
    if (near && frameSkip) {
      try { window.__campusRequestRender && window.__campusRequestRender(); } catch (e) {}
    }
  }
  requestAnimationFrame(tick);

  // ────────── 模式 HUD ──────────
  const CSS = `
  #jsHud{display:none;position:fixed;z-index:6;right:14px;top:70px;align-items:center;gap:10px;
    height:38px;padding:0 13px;border-radius:14px;border:1px solid #d1b4ff73;
    background:linear-gradient(120deg,#35244ef5,#211a36ed);color:#f0e6ff;box-shadow:0 3px 12px #14112640;
    font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}
  body.mode-jiangshi.walking #jsHud{display:flex}
  body.mode-jiangshi.walking #campus-hp{opacity:1!important}
  #jsHud b{color:#ffda79;font-size:15px}
  #jsHud span+span{border-left:1px solid #ffffff38;padding-left:10px}
  #jsHud svg{width:16px;height:16px;color:#ffda79}
  #jsHud:active{scale:.97}
  /* 竖屏把统计、血量和消息排在左侧，给右侧地图单独留出一列。 */
  @media (orientation:portrait){
    body.touchMode.mode-jiangshi{
      --js-map-width:clamp(84px,24vw,112px);
      --js-left-space:calc(100vw - var(--leftEdge) - var(--rightEdge) - var(--js-map-width) - 12px);
      --js-stats-width:min(186px,var(--js-left-space))
    }
    body.touchMode.mode-jiangshi #tourBox.map-only:not(.map-expanded){
      top:var(--panelTop)!important;z-index:4
    }
    body.touchMode.mode-jiangshi #tourBox.map-only:not(.map-expanded) #tourMap{width:var(--js-map-width)!important}
    body.touchMode.mode-jiangshi #jsHud{
      left:var(--leftEdge);right:auto;top:var(--panelTop);width:var(--js-stats-width);
      justify-content:space-between;gap:4px;font-size:12px;padding:0 10px
    }
    body.touchMode.mode-jiangshi #campus-hp{
      width:var(--js-stats-width);left:calc(var(--leftEdge) + var(--js-stats-width) / 2)!important;
      top:calc(var(--panelTop) + 66px)!important
    }
    body.touchMode.mode-jiangshi #campus-hp .hp-track{flex:1}
    body.touchMode.mode-jiangshi #status-hud{
      top:calc(var(--panelTop) + 72px)!important;max-width:var(--js-left-space);overflow:hidden;z-index:2
    }
    body.touchMode.mode-jiangshi :is(#chatOverlay,#touchLocation){
      max-width:var(--js-left-space);font-size:11px
    }
    body.touchMode.mode-jiangshi #touchLocation{top:calc(var(--panelTop) + 92px)}
    body.touchMode.mode-jiangshi #chatOverlay{top:92px}
    body.touchMode.mode-jiangshi:has(#touchLocation:not([hidden])) #chatOverlay{top:124px}
    body.touchMode.mode-jiangshi #chatOverlay p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    body.touchMode.mode-jiangshi #chatOverlay p:not(:nth-last-child(-n+2)){display:none}
    body.touchMode.mode-jiangshi:has(#tourBox.map-expanded) :is(#jsHud,#campus-hp,#chatOverlay,#touchLocation),
    body.touchMode.mode-jiangshi:has(:is(#liveCard,#touchMenu):not([hidden]))
      :is(#jsHud,#campus-hp,#status-hud,#chatOverlay,#touchLocation,#tourBox.map-only:not(.map-expanded)){
      visibility:hidden
    }
  }

  /* 横屏战斗。地图和统计共用右上角，地图展开时沿用全屏布局。 */
  @media (orientation:landscape){
    body.touchMode.mode-jiangshi{
      --js-sword:clamp(68px,20vh,88px);
      --js-jump:clamp(58px,16vh,72px);
      --js-item:clamp(46px,13vh,56px);
      --js-right:calc(var(--rightEdge) + clamp(6px,2vw,28px));
      --js-bottom:calc(var(--bottomEdge) + clamp(10px,4vh,32px));
    }
    body.touchMode.mode-jiangshi #jsHud{
      right:var(--rightEdge);top:calc(var(--topEdge) + 2px);height:40px;
    }
    body.touchMode.mode-jiangshi #touchBar button{padding:0 9px}
    body.touchMode.mode-jiangshi #touchBar :is(#touchChat,#touchAvatarTop){
      font-size:0;gap:0;min-width:42px
    }
    body.touchMode.mode-jiangshi #touchBar svg{width:19px;height:19px}
    body.touchMode.mode-jiangshi #touchBar #unread{font-size:11px}
    body.touchMode.mode-jiangshi #tourBox.map-only:not(.map-expanded):not([hidden]){
      display:block;top:var(--panelTop)!important
    }
    body.touchMode.mode-jiangshi #tourBox.map-only:not(.map-expanded) #tourMap{
      width:min(130px,24vh,calc(var(--js-right) - var(--rightEdge) + var(--js-sword)),calc((100dvh - var(--panelTop) - var(--js-bottom) - var(--js-sword) - 36px) * .6))!important
    }
    /* 自身血量固定在顶栏空隙，近身时不再压住敌方头顶血条。 */
    body.touchMode.mode-jiangshi #campus-hp{
      left:calc((100vw + var(--leftEdge) - var(--rightEdge)) / 2 + 64px)!important;
      top:calc(var(--topEdge) + 35px)!important;gap:5px;padding:4px 9px;font-size:12px;
    }
    body.touchMode.mode-jiangshi #campus-hp .hp-track{width:clamp(54px,calc(100vw - var(--leftEdge) - var(--rightEdge) - 565px),148px)}
    body.mode-jiangshi #chatOverlay{top:calc(100% + 21px);max-width:min(30vw,360px);font-size:12px}
    body.mode-jiangshi #chatOverlay p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    body.mode-jiangshi #chatOverlay p:not(:nth-last-child(-n+3)){display:none}
    body.touchMode.mode-jiangshi:has(#touchLocation:not([hidden])) #chatOverlay{top:calc(100% + 52px)}
    body.mode-jiangshi #status-hud{z-index:2}
    body.touchMode.mode-jiangshi #touchLocation{top:calc(var(--panelTop) + 18px);max-width:28vw}
    body.touchMode.mode-jiangshi #status-hud{max-width:32vw;overflow:hidden}
    /* 挥剑靠右，跳跃靠下，两颗道具键沿左上弧线排列。手动拖动后沿用玩家位置。 */
    body.touchMode.mode-jiangshi #sword-touch-btn{
      right:var(--js-right);bottom:calc(var(--js-bottom) + 20px);z-index:5;
      width:var(--js-sword);height:var(--js-sword);font-size:36px;padding:0;
      box-shadow:0 0 0 4px #34102055,0 4px 16px #24101a59,inset 0 2px 6px #fff4
    }
    body.touchMode.mode-jiangshi:not(.walking) #sword-touch-btn{display:none}
    body.touchMode.mode-jiangshi #touchJump{
      width:var(--js-jump);bottom:var(--js-bottom);right:calc(var(--js-right) + var(--js-sword) + 14px);
      font-size:12px
    }
    body.touchMode.mode-jiangshi #touchJump svg{width:25px;height:25px}
    body.touchMode.mode-jiangshi #fc-touch-dock{
      --fc-touch-size:var(--js-item)!important;flex-direction:row;gap:12px
    }
    body.touchMode.mode-jiangshi #fc-touch-dock:not(.prop-dock-custom){
      width:calc(2 * var(--js-item) + 12px);justify-content:space-between;
      right:calc(var(--js-right) + var(--js-sword) + 14px)!important;
      bottom:calc(var(--js-bottom) + var(--js-jump) + 14px)!important
    }
    body.touchMode.mode-jiangshi #fc-touch-dock:not(.prop-dock-custom) #gas-touch{margin-left:auto}
    body.touchMode.mode-jiangshi #fc-touch-dock:not(.prop-dock-custom) #firecracker-touch{
      translate:calc(var(--js-item) - var(--js-jump)) 26px
    }

    /* 桌面端上方两排分别放校园工具和战斗工具，底部给组队、性能留独立位置。 */
    body.walking:not(.touchMode) :is(#walkHeader,#walkExit,#campusLive,#walkPanel){scale:1}
    body.walking:not(.touchMode) :is(#walkHeader,#walkExit){
      top:12px;height:46px;padding:4px 8px;gap:5px;width:auto
    }
    body.walking:not(.touchMode) #walkHeader{left:14px;max-width:39vw}
    body.walking:not(.touchMode) :is(.wHelp,.wMark,#walkHeader small){display:none}
    body.walking:not(.touchMode) #stairPick{max-width:20vw;font-size:13px;margin:0}
    body.walking:not(.touchMode) #wNow strong{font-size:13px}
    body.walking:not(.touchMode) #walkState{max-width:14vw}
    body.walking:not(.touchMode) #walkExit{left:auto;right:14px}
    body.walking:not(.touchMode) #walkExit :is(button,select){padding:6px 9px;font-size:13px}
    body.walking:not(.touchMode) #campusLive{left:14px;top:70px}
    body.walking:not(.touchMode) #campusLive .bar{max-width:calc(100vw - 28px);overflow-x:auto;scrollbar-width:none;white-space:nowrap}
    body.walking.mode-jiangshi:not(.touchMode) #campusLive .bar{max-width:calc(100vw - 232px)}
    body.walking:not(.touchMode) #campusLive .bar button{flex-shrink:0}
    body.walking:not(.touchMode) #walkPanel #characterActions{flex-wrap:wrap;justify-content:center}
    body.walking:not(.touchMode) #tourBox.map-only:not(.map-expanded){top:120px!important;right:14px!important}
    body.walking:not(.touchMode) #tourBox.map-only:not(.map-expanded) #tourMap{width:min(190px,24vh,16vw)!important}
    body.walking:not(.touchMode) #team-fab{left:14px;bottom:48px;padding:8px 15px;z-index:4}
    body.walking:not(.touchMode) #meter{left:14px;top:auto;bottom:8px}
    body.walking:not(.touchMode) #downloadAssets{left:104px;bottom:9px}
    body.walking:not(.touchMode) #walkPanel{
      left:50%!important;max-width:calc(100vw - 290px);bottom:44px;padding:6px;flex-flow:row wrap;justify-content:center
    }
    body.walking:not(.touchMode):has(#tourBox.map-only) #walkPanel{display:flex}
    body.walking:not(.touchMode) #characterActions{position:static}
    body.walking:not(.touchMode) #campus-hp{top:146px!important;left:50%!important}
  }
  @media (orientation:landscape) and (max-width:960px){
    body.walking:not(.touchMode):has(#liveCard:not([hidden])) #campus-hp{left:calc(50% + 100px)!important}
  }
  @media (orientation:landscape) and (max-width:900px){
    body.walking:not(.touchMode) #campusLive .bar button{padding-inline:6px;gap:4px}
    body.walking:not(.touchMode) #walkExit :is(button,select){padding-inline:5px;font-size:12px}
    body.walking:not(.touchMode) #warp{max-width:90px}
    body.walking:not(.touchMode) #credit{font-size:10px}
  }
  @media (orientation:landscape) and (max-width:800px){
    body.touchMode.mode-jiangshi #campus-hp{
      top:calc(var(--panelTop) + 24px)!important;left:50%!important
    }
    body.touchMode.mode-jiangshi #campus-hp .hp-track{width:17vw}
    body.touchMode.mode-jiangshi:has(:is(#liveCard,#touchMenu):not([hidden])) #campus-hp{visibility:hidden}
  }
  @media (orientation:landscape) and (max-width:720px){
    body.touchMode.mode-jiangshi #touchBar :is(#touchMore,#touchNav){font-size:0;gap:0;min-width:42px}
    body.touchMode.mode-jiangshi #touchNav span{font-size:16px}
    body.touchMode.mode-jiangshi #jsHud{font-size:12px;padding:0 9px;gap:6px}
    body.touchMode.mode-jiangshi #jsHud span+span{padding-left:6px}
    body.touchMode.mode-jiangshi #status-hud span:nth-child(n+4){display:none}
    body.touchMode.mode-jiangshi #chatOverlay{font-size:11px}
    body.touchMode.mode-jiangshi #chatOverlay p:not(:last-child){display:none}
  }
  @media (orientation:landscape) and (max-width:500px){
    body.touchMode.mode-jiangshi #touchBar button{padding:0 5px;min-width:35px}
    body.touchMode.mode-jiangshi #jsHud svg{display:none}
  }
  @media (orientation:landscape) and (min-width:1260px){
    body.walking:not(.touchMode) #campus-hp{top:50px!important;left:calc(50% - 76px)!important}
  }
  #jiangshi{padding:2px 0}
  #jiangshi .js-tab-title{font-weight:800;font-size:15px;color:#173e42;margin:2px 0 8px}
  #jiangshi .js-tab-line{display:flex;gap:18px;font-size:14px;margin-bottom:6px;color:#173e42}
  #jiangshi .js-tab-line b{color:#7c3aed;font-weight:800}
  #jiangshi .js-tab-tip{font-size:12px;color:#5b7a80;line-height:1.6;margin-bottom:8px}
  #jiangshi .js-tab-board{border-top:1px dashed #cfe0dd;padding-top:6px;display:flex;flex-direction:column;gap:3px;font-size:12.5px}
  #jiangshi .js-tab-row{display:flex;justify-content:space-between;color:#173e42}
  #jiangshi .js-tab-row span:last-child{color:#7c3aed;font-weight:700}
  #jiangshi .js-tab-empty{font-size:12px;color:#7a9a9f}
  #jsTabBtn{display:inline-flex;align-items:center}
  #jsTabBtn[hidden]{display:none!important}
  /* 僵尸模式只保留 鞭炮、未名气体、挥剑：其余道具按钮隐藏（手机 dock / 桌面栏 / 工具菜单） */
  body.mode-jiangshi :is(#firecracker-water-touch,#firecracker-water-live,#firecracker-water-tools,
    #rocket-touch,#rocket-live,#rocket-tools,
    #basketball-touch,#basketball-live,#basketball-tools,
    #ice-shield-touch,#ice-shield-live,#ice-shield-tools,
    #laser-touch,#laser-live,#laser-tools){display:none!important}
  /* 默认道具栏紧贴摇杆上方，手动拖动后沿用玩家位置。 */
  @media (orientation:portrait){
    body.touchMode.mode-jiangshi #fc-touch-dock:not(.prop-dock-custom){
      left:var(--leftEdge)!important;right:auto!important;
      bottom:calc(var(--bottomEdge) + var(--stick) + 38px)!important
    }
  }
  @media (orientation:portrait) and (min-width:481px){
    body.touchMode.mode-jiangshi #sword-touch-btn{bottom:calc(var(--bottomEdge) + 164px)}
    body.touchMode.mode-jiangshi #fc-touch-dock:not(.prop-dock-custom){
      bottom:calc(var(--bottomEdge) + var(--stick) + 46px)!important
    }
  }`;

  function ensureHud() {
    if (document.getElementById("jsHud")) return;
    const style = document.createElement("style");
    style.id = "jsHudStyle";
    style.textContent = CSS;
    document.head.appendChild(style);
    const el = document.createElement("button");
    el.id = "jsHud";
    el.type = "button";
    el.title = "查看僵尸击败榜";
    el.setAttribute("aria-controls", "jiangshi");
    el.innerHTML =
      '<span>剩余 <b id="jsAlive">0</b></span><span>我击败 <b id="jsMyKills">0</b></span>' +
      '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M2 17V9h5v8m0 0V3h6v14m0 0v-5h5v5H2Z"/></svg>';
    // 复用「我的奶娃」内的榜单和面板关闭逻辑，避免两份榜单覆盖其他菜单。
    el.addEventListener("pointerdown", (event) => event.stopPropagation());
    el.addEventListener("click", () => {
      if (!injectJiangshiTab()) return;
      const card = document.getElementById("liveCard");
      if (!card.hidden && !document.getElementById("jiangshi").hidden) {
        document.getElementById("closeLive").click();
        return;
      }
      if (card.hidden) {
        const touch = document.body.classList.contains("touchMode");
        document.getElementById(touch ? "touchAvatarTop" : "lookBtn")?.click();
      }
      document.getElementById("jsTabBtn").click();
    });
    document.body.appendChild(el);
  }

  let currentMode = "";
  let lastState = null;

  function applyMode(modeId) {
    currentMode = modeId || "";
    ensureHud();
    document.body.classList.toggle("mode-jiangshi", currentMode === "jiangshi");
    injectJiangshiTab();
    syncTabVisibility();
  }

  function renderHud() {
    if (!lastState) return;
    const aliveText = String(lastState.zombies ?? 0);
    const kills = Array.isArray(lastState.kills) ? lastState.kills : [];
    const mine = ownName();
    let myKills = 0;
    for (const row of kills) {
      if (row && row[0] === mine) myKills = Number(row[1]) || 0;
    }
    const aliveEl = document.getElementById("jsAlive");
    const meEl = document.getElementById("jsMyKills");
    if (aliveEl) aliveEl.textContent = aliveText;
    if (meEl) meEl.textContent = String(myKills);
    const tabAlive = document.getElementById("jsTabAlive");
    const tabMe = document.getElementById("jsTabMyKills");
    const tabBoard = document.getElementById("jsTabBoard");
    if (tabAlive && tabMe && tabBoard) {
      tabAlive.textContent = aliveText;
      tabMe.textContent = String(myKills);
      if (kills.length) {
        tabBoard.innerHTML = kills.slice(0, 8).map((row, i) =>
          '<div class="js-tab-row"><span>' + (i + 1) + ". " + escapeHtml(String(row[0] || "")) +
          "</span><span>" + (Number(row[1]) || 0) + " 击败</span></div>"
        ).join("");
      } else {
        tabBoard.innerHTML = '<div class="js-tab-empty">暂无击败记录，快去击败僵尸吧</div>';
      }
    }
  }

  // ────────── 「我的奶娃」面板里的「僵尸」子项（竖屏下统计信息收纳于此） ──────────
  function syncTabVisibility() {
    const btn = document.getElementById("jsTabBtn");
    if (!btn) return;
    const show = currentMode === "jiangshi";
    btn.hidden = !show;
    if (!show) {
      const pane = document.getElementById("jiangshi");
      if (pane && !pane.hidden) {
        pane.hidden = true;
        const look = document.getElementById("look");
        if (look) look.hidden = false;
        const card = document.getElementById("liveCard");
        if (card) {
          card.querySelectorAll("[data-tab]").forEach((b) =>
            b.setAttribute("aria-selected", String(b.dataset.tab === "look")));
        }
      }
    }
  }

  function injectJiangshiTab() {
    const card = document.getElementById("liveCard");
    if (!card) return false;
    if (card.querySelector("#jsTabBtn")) {
      syncTabVisibility();
      return true;
    }
    const tabs = card.querySelector(".tabs");
    if (!tabs) return false;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "jsTabBtn";
    btn.dataset.tab = "jiangshi";
    btn.textContent = "僵尸";
    btn.hidden = true;
    const close = tabs.querySelector("#closeLive");
    if (close) tabs.insertBefore(btn, close);
    else tabs.appendChild(btn);
    const pane = document.createElement("div");
    pane.id = "jiangshi";
    pane.hidden = true;
    pane.innerHTML =
      '<div class="js-tab-title">🧟 僵尸模式</div>' +
      '<div class="js-tab-line"><span>剩余僵尸 <b id="jsTabAlive">0</b></span><span>我击败 <b id="jsTabMyKills">0</b></span></div>' +
      '<div class="js-tab-tip">鞭炮 / 未名气体 / 挥剑可击败僵尸得积分；随机金币在僵尸模式中不刷新。</div>' +
      '<div class="js-tab-board" id="jsTabBoard"></div>';
    card.appendChild(pane);
    btn.addEventListener("click", () => {
      card.querySelectorAll("[data-tab]").forEach((b) => {
        const on = b.dataset.tab === "jiangshi";
        const el = document.getElementById(b.dataset.tab);
        if (el) el.hidden = !on;
        b.setAttribute("aria-selected", String(on));
      });
      const toast = document.getElementById("liveToast");
      if (toast) toast.hidden = true;
      renderHud();
    });
    syncTabVisibility();
    renderHud();
    return true;
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ────────── 网络事件 ──────────
  function handleMessage(ev) {
    let d;
    try { d = JSON.parse(ev.data); } catch (e) { return; }
    if (!Array.isArray(d)) return;
    const kind = d[0];
    if (kind === "room_info") {
      window.__campusRoom = { id: Number(d[1]) || 0, modeId: String(d[2] || ""), modeName: String(d[3] || ""), max: Number(d[4]) || 0 };
      applyMode(d[2] === "jiangshi" || d[2] === "defense" ? "jiangshi" : "free");
      return;
    }
    if (kind === "mode_state" && d[1] === "jiangshi") {
      lastState = d[2] || {};
      currentMode = "jiangshi";
      document.body.classList.add("mode-jiangshi");
      renderHud();
      return;
    }
    if (kind === "hp") {
      const id = Number(d[1]) || 0;
      if (id < 64000) return;
      const mob = mobs.get(id);
      if (!mob) return;
      const hp = Number(d[3]) || 0;
      if (hp <= 0) {
        if (!mob.dead) {
          mob.dead = true;
          mob.deadAt = performance.now();
          mob.papers.length = 0;
          spawnPaperBurst(mob);
        }
      } else if (mob.dead) {
        mob.dead = false;
        const bs = mob.baseScale || { x: 1, y: 1, z: 1 };
        mob.body.scale.set(bs.x, bs.y, bs.z);
        mob.body.rotation.y = 0;
      }
      return;
    }
    if (kind === "zombie_action") {
      const zid = Number(d[1]) || 0;
      const action = String(d[2] || "");
      const mob = mobs.get(zid);
      if (!mob) return;
      if (action === "hop_windup") {
        mob.crouchUntil = performance.now() + 360;
      } else if (action === "hop_leap") {
        mob.crouchUntil = 0;
        mob.leapAnimUntil = performance.now() + 380;
      } else if (action === "slam") {
        mob.attackUntil = performance.now() + 320;
        spawnSlamRing(mob);
      } else if (action === "dash") {
        mob.dashAnimUntil = performance.now() + 560;
      }
      return;
    }
    if (kind === "zombie_attack") {
      const zid = Number(d[1]) || 0;
      const zname = String(d[2] || "姜诗");
      const targetId = Number(d[3]) || 0;
      const targetName = String(d[4] || "");
      const dmg = Number(d[5]) || 0;
      const mob = mobs.get(zid);
      if (mob) mob.attackUntil = performance.now() + 280;
      const mine = ownName();
      const world = window.__campusWorld;
      let myId = 0;
      try { myId = world && world.getPlayer ? Number(world.getPlayer()?.id) || 0 : 0; } catch (e) {}
      if ((myId && targetId === myId && targetName === mine) || (mine && targetName === mine)) {
        try {
          window.__campusHealth?.damage?.(dmg, "zombie", zname);
        } catch (e) {}
      }
    }
  }

  function attachNet() {
    if (!window.__campusNet) {
      window.setTimeout(attachNet, 300);
      return;
    }
    try {
      const net = window.__campusNet.connect("fun");
      net.onmessage = handleMessage;
    } catch (e) {
      window.setTimeout(attachNet, 500);
    }
  }
  attachNet();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureHud);
  } else {
    ensureHud();
  }
  const __jsTabTimer = window.setInterval(() => {
    if (injectJiangshiTab()) window.clearInterval(__jsTabTimer);
  }, 600);
})();
