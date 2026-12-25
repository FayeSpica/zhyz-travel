/* 武侠近战与轻功：
 * - 主角右手持长剑（绑定角色右手骨骼 HandR），按 J / 点击「⚔ 挥剑」向前方挥劈；
 *   三连击变招（劈 / 撩 / 横扫）：举剑蓄力 → 前劈 → 收剑，角色随剑拧身垫步，多层刀光 + 火花 + 命中反馈；
 * - 奔跑中二段跳触发「轻功前空翻」：角色以自身中心为轴向前翻一圈，带气流拖尾与音效。
 * 命中判定由服务端按位置/朝向扇形计算（姜诗 / 散步 NPC / 其他玩家，同队豁免），命中后回发 sword_fx 触发打击反馈。 */
(function () {
  if (window.__campusSword) return;
  window.__campusSword = true;

  const RECOVER_MS = 560;
  const COOLDOWN_MS = 450;
  const MOB_COOLDOWN_MS = 400;
  const BUFFER_MS = 165;
  const HALF_CONE = Math.PI / 3;
  const COMBO_RESET_MS = 900;
  const FLIP_MS = 430;
  const FLIP_CENTER_H = 0.56; // 角色本地坐标系中的身体中心高度
  const FLIP_LEG_TARGETS = {  // 翻滚时收腿（大腿向胸腹抬起、小腿折叠、脚尖勾起）
    hip: -1.72, knee: 2.25, ankle: 0.55,
  };

  let net = null;
  let lastAttackAt = -Infinity;
  let bufferTimer = 0, strikeId = 0;
  const recentStrikes = new Map();
  function pauseOffset(now, strike) {
    return strike?.pause ? Math.min(strike.pause, Math.max(0, now - strike.pauseAt)) : 0;
  }
  function clearInput() {
    cancel();
    clearTimeout(bufferTimer);
    recentStrikes.clear();
    comboAt = -99999;
    lastTarget = null;
  }
  window.addEventListener("blur", clearInput);
  document.addEventListener("visibilitychange", clearInput);
  let lastStrike = null;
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

  let weapon = "sword", cracker, crackerModel, paper, thrownAt = -Infinity;
  let throwPoint, waveReady = 0;
  const WAVE_COOLDOWN_MS = 4000;
  const remoteWeapons = new WeakMap();

  // 纸筒、箍边、端盖和弯曲的引线共用一套网格和纹样。
  function newCracker() {
    const K = window.__campusMobKit;
    if (crackerModel) return crackerModel.clone();
    paper = document.createElement("canvas");
    paper.width = 256;
    paper.height = 256;
    const ctx = paper.getContext("2d");
    for (const offset of [0, 128]) {
      const red = ctx.createLinearGradient(offset, 0, offset + 128, 0);
      for (const [t, c] of [[0,"#7c1027"],[.28,"#e32620"],[.41,"#ff593c"],[.65,"#ea221c"],[1,"#7c1027"]])
        red.addColorStop(t,c);
      ctx.fillStyle = red;
      ctx.fillRect(offset,0,128,256);
      const gold = ctx.createLinearGradient(offset,0,offset+128,0);
      gold.addColorStop(0,"#bf6614");
      gold.addColorStop(.43,"#fff4ac");
      gold.addColorStop(1,"#ef9c25");
      ctx.fillStyle = gold;
      for (const y of [0,232]) {
        ctx.fillRect(offset,y,128,24);
        ctx.fillRect(offset,y ? 222 : 30,128,4);
      }
      ctx.save();
      ctx.translate(offset+64,120);
      ctx.scale(1,.9);
      ctx.rotate(Math.PI/4);
      ctx.fillRect(-41,-41,82,82);
      ctx.fillStyle = "#920e18";
      ctx.fillRect(-36,-36,72,72);
      ctx.rotate(-Math.PI/4);
      ctx.fillStyle = "#ffdf69";
      ctx.font = 'bold 52px KaiTi,serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("福",0,2);
      ctx.restore();
    }
    ctx.fillStyle = "#352634";
    ctx.fillRect(0,40,10,20);
    const positions = [], uv = [], indices = [];
    function row(x,y,r,v,u) {
      const base = positions.length / 3;
      for (let i = 0; i <= 16; i++) {
        const a = Math.PI * 2 * i / 16;
        positions.push(x + r*Math.cos(a), y, r*Math.sin(a));
        uv.push(u ?? i/16,v);
        const j = base + i;
        if (base && i) indices.push(j-18,j-17,j,j-18,j,j-1);
      }
    }
    row(0,-.115,0,.5);
    row(0,-.112,.061,.01);
    row(0,-.089,.063,.092);
    row(0,-.086,.058,.10);
    row(0,.168,.058,.90);
    row(0,.171,.063,.91);
    row(0,.194,.061,.99);
    row(0,.195,.05,.985);
    row(0,.196,.046,.48);
    row(0,.197,.009,.48);
    row(0,.201,.009,.8,.02);
    row(.01,.237,.008,.8,.02);
    row(.039,.259,.008,.8,.02);
    row(.045,.292,.007,.8,.02);
    row(.045,.293,.012,.98,.25);
    row(.045,.306,0,.98,.25);
    const geo = makeGeo(positions, indices);
    geo.setAttribute("uv",new K.F32(uv,2));
    const map = new K.CanvasTex(paper);
    map.colorSpace = K.SRGB;
    crackerModel = new K.Mesh(geo,new K.Basic({map,side:K.DoubleSide}));
    crackerModel.name = "Firecracker";
    return crackerModel.clone();
  }

  function select(kind) {
    if (window.__defense?.active && kind !== "empty" && !(kind === "sword" && window.__defense.sword)) return;
    if (weapon === kind) return;
    cancel();
    clearTimeout(bufferTimer);
    comboAt = -99999;
    swingStart = 0;
    for (let i = 0; i < REST.length; i++) pose[i] = REST[i];
    stopTrail();
    weapon = kind;
    if (swordGroup) {
      swordGroup.visible = kind === "sword";
      swordGroup.userData.glow.visible = false;
    }
    if (cracker) cracker.visible = kind === "firecracker";
    ensureNet()?.send(JSON.stringify(["equip",kind]));
    window.__campusDesktop?.refresh();
    window.__campusRequestRender?.();
  }

  function holdCracker(mesh, root, hand, shoulder, age) {
    mesh.visible = age > 380;
    const toss = age < 380 ? Math.sin(Math.PI * age / 380) : 0;
    if (shoulder) {
      shoulder.rotation.x = -0.86 - toss * 1.18;
      shoulder.rotation.z = -0.33;
    }
    setSwordDir({x:-.18,y:.95,z:.26},mesh,hand,root);
  }

  window.__campusHands = {
    get weapon() { return weapon; },
    firstBlade(level,now){
      const move=COMBOS[comboIdx];
      return {geometry:bladeGeometry(level),combo:comboIdx,
        age:swingStart?now-swingStart-pauseOffset(now,lastStrike):Infinity,
        windup:move.windup,cut:move.cut,charge:held?.base?weight:0};
    },
    select, press, release, cancel,
    onThrow() { thrownAt = performance.now(); },
    paper: () => paper,
    throwOrigin() {
      if (!cracker?.parent || weapon !== "firecracker" || window.__campusWorld?.firstPerson) return null;
      const p = cracker.getWorldPosition(throwPoint ||= new window.__campusMobKit.Vector3());
      return [p.x,p.y,p.z];
    },
    wave() {
      const now = performance.now();
      if (held || weapon !== "sword" || inputBlocked() || now < recoveryUntil || now < waveReady || now - lastAttackAt < 230) return;
      const root = ownRoot();
      if (!root) return;
      const yaw = aimStrike(root, now, true);
      clearTimeout(bufferTimer);
      waveReady = now + WAVE_COOLDOWN_MS + 50;
      lastAttackAt = now;
      comboAt = -99999;
      startSwing(now,2);
      const pos = root.position.toArray();
      spawnWave(pos,yaw,now);
      window.__campusWorld.syncMovement(yaw);
      ensureNet()?.send(JSON.stringify(["wave"]));
      window.__campusDesktop?.cooldown(WAVE_COOLDOWN_MS);
    }
  };

  // 只给正在渲染的真实玩家挂武器。复用本地的剑身和鞭炮，不复制剑穗物理。
  window.__campusRemotePose = function (entry, kind, now, distance) {
    const root = entry.actor.root;
    if (window.__defense?.active) window.__defense.pose(root, entry.group, distance);
    if (!root.visible) return;
    let state = remoteWeapons.get(entry.group);
    if (!state) {
      state = {hand: findRightHand(root), shoulder: root.getObjectByName("ShoulderR"),
        body: root.getObjectByName("Body"), swing: -Infinity, thrown: -Infinity};
      remoteWeapons.set(entry.group,state);
    }
    if (distance > 36) kind = "empty";
    if (state.kind !== kind) {
      entry.held?.removeFromParent();
      entry.held = null;
      if (kind === "sword") {
        const blade = ensureSword()?.children[0];
        if (!blade) return;
        entry.held = blade.clone();
        entry.held.name = "Qingshuang";
      }
      if (kind === "firecracker") entry.held = newCracker();
      if (entry.held) {
        (state.hand || root).add(entry.held);
        if (!state.hand) entry.held.position.set(.34,.86,.14);
      }
      state.kind = kind;
    }
    if (kind === "firecracker") {
      holdCracker(entry.held,root,state.hand,state.shoulder,now - state.thrown);
    } else if (kind === "sword") {
      entry.held.geometry = bladeGeometry(swordLevel(root));
      const ms = now - state.swing;
      if (ms >= 0 && ms < RECOVER_MS) {
        const move = COMBOS[state.combo];
        const sample = i => sampleMove(move, ms, i, REST);
        if (state.body) {
          state.body.rotation.y += sample(0);
          state.body.rotation.x += sample(1);
        }
        if (state.shoulder) {
          state.shoulder.rotation.x = sample(3);
          state.shoulder.rotation.z = sample(4);
        }
        const a = sample(7), b = sample(8);
        setSwordDir({x:Math.sin(a)*Math.cos(b),y:Math.sin(b),z:Math.cos(a)*Math.cos(b)},entry.held,state.hand,root);
      } else setSwordDir(carryDirection(entry.glide),entry.held,state.hand,root);
    }
    if (now - state.swing < RECOVER_MS || now - state.thrown < 420) return true;
  };

  // 青霜剑。以握持点为原点，剑尖沿 +Y。金属切面、嵌玉和柄缠合批为一个网格。
  const BLADE_TIP = 0.88;
  const swordGeos = [], temper = [null,null,
    {color:0x55ffe0,color2:0x00a59d}, {color:0xffdf80,color2:0xf07c1b}];
  function swordLevel(root) {
    return window.__defense?.active ? root?.userData.bladeLevel || 1 : 1;
  }
  function bladeGeometry(level) {
    if (swordGeos[level]) return swordGeos[level];
    const K = window.__campusMobKit;
    const pos = [], colors = [], idx = [];
    const dark = 0x16323c, jade = 0x167a78, mint = 0x83ffdd;
    const bronze = 0x75401c, gold = 0xe4a543, light = 0xffedaa;
    function vertex(x, y, z, tint) {
      pos.push(x, y, z);
      for (const c of rgbOf(tint)) colors.push(c ** 2.2);
    }
    // 将相邻两行顶点连成切面，闭合时用于剑柄及剑首。
    function strip(a, b, closed = false) {
      const base = pos.length / 3;
      for (let i = 0; i < a.length; i++) {
        vertex(...a[i]);
        vertex(...b[i]);
        if (!i && !closed) continue;
        const j = base + 2 * i, k = i ? j - 2 : base + 2 * a.length - 2;
        idx.push(k, j, k + 1, k + 1, j, j + 1);
      }
    }
    function collar(y, top, r, r2, palette, aspect = 1) {
      const row = (h, radius) => palette.map((color, i) => {
        const a = i * Math.PI * 2 / palette.length;
        return [Math.sin(a) * radius, h, Math.cos(a) * radius * aspect, color];
      });
      strip(row(y, r), row(top, r2), true);
    }
    const metal = [gold, light, gold, bronze, gold, light, gold, bronze];
    const lacquer = [jade, dark, 0x081d2b, dark, jade, dark, 0x081d2b, dark];
    collar(-0.135, 0.093, 0.021, 0.023, lacquer);
    // 两股反向绕柄，在青漆底上露出菱形花纹。
    for (const sense of [-1, 1]) {
      const braid = [];
      for (let i = 0; i <= 48; i++) {
        const a = sense * i * Math.PI / 6;
        braid.push([0.024 * Math.sin(a), -0.115 + i * 0.00385, 0.024 * Math.cos(a),
          sense < 0 ? 0x3da89d : 0x53b5a3]);
      }
      strip(braid, braid.map(([x,y,z]) => [x, y+0.009, z, 0x061f2a]));
    }
    collar(-0.127,-0.112,0.026,0.026,metal);
    collar(0.063,0.076,0.026,0.026,metal);
    collar(-0.19, -0.166, 0.009, 0.043, metal, 0.72);
    collar(-0.166, -0.143, 0.043, 0.043, lacquer, 0.72);
    collar(-0.143, -0.124, 0.043, 0.022, metal, 0.72);
    collar(0.072, 0.115, 0.026, 0.048, metal, 0.7);
    collar(0.115, 0.165, 0.048, 0.032, lacquer, 0.62);
    collar(0.158, 0.171, 0.038, 0.035, metal, 0.58);

    for (const face of [-1, 1]) {
      // 双刃从剑格渐收至一点。剑脊两侧用不同明度，细白边勾出开刃。
      const line = (y, w, h, shadow, shine) => [
        [-w,y,0,0xffffff],[-w*0.79,y,h*face*0.36,0xdffaff],
        [-w*0.73,y,h*face*0.4,shadow],[-w*0.07,y,h*face*0.94,0x81abba],
        [0,y,h*face,0xffffff],[w*0.08,y,h*face*0.94,shine],
        [w*0.76,y,h*face*0.38,0xb8e4ed],[w,y,0,0xffffff],
      ];
      const rows = [
        line(0.15,0.037,0.016,0x305c77,0x81b5c3),
        line(0.31,0.033,0.013,0x52879e,0xcdfbff),
        line(0.53,0.030,0.011,0x92becc,0xffffff),
        line(0.79,0.022,0.008,0x46718b,0xb5e0eb),
        line(BLADE_TIP,0,0,0xffffff,0xffffff),
      ];
      for (let i = 1; i < rows.length; i++) strip(rows[i - 1], rows[i]);
      // 双侧如意云头护手，金边包裹青玉芯。
      for (const side of [-1, 1]) {
        let last;
        for (const [x, y, width, depth] of [
          [0,0.112,0.037,0.037],[0.046,0.116,0.030,0.031],
          [0.085,0.101,0.021,0.024],[0.114,0.105,0.017,0.020],
          [0.131,0.126,0.013,0.014],[0.143,0.153,0,0],
        ]) {
          const profile = [[-1,0,bronze],[-0.72,0.85,gold],[-0.55,1,dark],
            [0.3,1,jade],[0.48,1,light],[0.80,0.86,gold],[1,0,light]]
            .map(([dy, z, c]) => [x * side, y + dy * width, depth * z * face, c]);
          if (last) strip(last, profile);
          last = profile;
        }
      }
      // 菱形镶座、剑根金错与玉质剑首。
      function jewel(y, z, w, h, inset, rim) {
        const edge = (x, dy, c) => [x, y + dy, face * z, c];
        strip([edge(0,-h,rim),edge(0,-h,rim),edge(0,-h,rim)],
          [edge(-w,0,rim),[0,y,face*(z+0.009),inset],edge(w,0,rim)]);
        strip([edge(-w,0,rim),[0,y,face*(z+0.009),inset],edge(w,0,rim)],
          [edge(0,h,light),edge(0,h,light),edge(0,h,light)]);
      }
      jewel(0.116,0.038,0.045,0.055,light,bronze);
      jewel(0.116,0.048,0.029,0.036,mint,0x005359);
      jewel(0.216,0.016,0.013,0.059,gold,bronze);
      jewel(0.293,0.014,0.006,0.012,light,gold);
      // 剑根回纹，左右对称镶金线。
      for (const sign of [-1,1]) {
        const scroll = [[0.006,0.355],[0.009,0.276],[0.022,0.232],[0.019,0.193],
          [0.012,0.184],[0.009,0.201],[0.016,0.209],[0.014,0.201]];
        const path = scroll.map(([x,y]) => [x*sign,y,face*(0.016-x*0.38),gold]);
        strip(path,path.map(([x,y,z]) => [x+0.0026*sign,y,z,light]));
      }
      jewel(-0.155,0.032,0.016,0.019,mint,jade);
      if (level > 1) {
        // Twin swept quillons framing a luminous inlay along the fuller.
        const tone = temper[level];
        jewel(.421,.014,.009,.196,tone.color,tone.color2);
        for (const sign of [-1,1]) {
          const wing = [[.038,.124,.018],[.094,.173,.023],[.123,.241,.009],[.116,.275,0]];
          if (level===3) wing.splice(3,1,[.116,.275,.007],[.094,.332,0]);
          const edge = (x,y,w)=>[[x*sign,y-w,.013*face,bronze],
            [(x-w*.48)*sign,y,.025*face,tone.color],[(x-w)*sign,y+w,.01*face,gold]];
          for(let i=1;i<wing.length;i++)strip(edge(...wing[i-1]),edge(...wing[i]));
          if (level===3) {
            const path = [[.028,.171],[.058,.261],[.047,.398],[.022,.555]];
            strip(path.map(([x,y])=>[x*sign,y,face*.009,light]),
              path.map(([x,y],i)=>[(x+(i===1?.014:.002))*sign,y,face*.004,gold]));
          }
        }
      }
    }
    const geo = makeGeo(pos, idx);
    geo.setAttribute("color", new K.F32(colors, 3));
    return swordGeos[level]=geo;
  }
  function buildSword() {
    const K = window.__campusMobKit;
    if (!K) return null;
    const g = new K.Group();
    g.name = "Qingshuang";
    const geo = bladeGeometry(1);
    const steel = new K.Mesh(geo, new K.Basic({ vertexColors: true, side: K.DoubleSide, toneMapped: false }));
    g.add(steel);
    // 把光晕收在剑刃两侧，避免挥剑时整块矩形变白。
    const glowPos = [], glowColor = [], glowIdx = [];
    for (const [y,w] of [[0.17,0.052],[0.55,0.045],[0.79,0.034],[BLADE_TIP,0]]) {
      const base = glowPos.length / 3;
      for (const x of [-1.6,-0.62,0.62,1.6]) {
        glowPos.push(x*w,y,0);
        const k = Math.abs(x) > 1 ? 0 : 1;
        glowColor.push(k,k,k);
      }
      if (base) for (let i = base; i < base + 3; i++) glowIdx.push(i-4,i,i+1,i-4,i+1,i-3);
    }
    const halo = makeGeo(glowPos, glowIdx);
    halo.setAttribute("color", new K.F32(glowColor, 3));
    const glow = new K.Mesh(halo, new K.Basic({ vertexColors: true, transparent: true, opacity: 0,
      side: K.DoubleSide, blending: 2, depthWrite: false }));
    glow.name = "SwordGlow";
    glow.material.forceSinglePass = true;
    glow.visible = false;
    g.add(glow);
    g.userData.glow = glow;
    g.userData.updateSilk = buildSilk(g, K);
    return g;
  }

  // 剑穗沿重力下垂。用定长约束求解穗尾惯性，传送或长帧后重置。
  function buildSilk(group, K) {
    const sections = 10, length = 0.029;
    const pos = [], idx = [], colors = [], points = [], old = [];
    for (let i = 0; i <= sections; i++) {
      points.push(new K.Vector3());
      old.push(new K.Vector3());
      for (let j = 0; j < 12; j++) {
        pos.push(0,0,0);
        const tint = i === 2 ? 0xffce55 : [0xeb2534,0x770518,0xff603c,0xb10a21,0x650820,0xff4044][j%6];
        for (const c of rgbOf(tint)) colors.push(c ** 2.2);
        const a = i*12+j, b = j%3 === 2 ? a-2 : a+1;
        if (i) idx.push(a-12,b-12,a,a,b-12,b);
      }
    }
    const geo = makeGeo(pos, idx);
    geo.setAttribute("color", new K.F32(colors, 3));
    const silk = new K.Mesh(geo, new K.Basic({vertexColors:true, side:K.DoubleSide}));
    silk.frustumCulled = false;
    group.add(silk);
    const anchor = new K.Vector3(), v = new K.Vector3(), side = new K.Vector3(), up = new K.Vector3();
    const local = new K.Vector3(), inverse = group.matrixWorld.clone();
    const circle = Array.from({ length: 12 }, (_, i) => {
      const a = Math.floor(i/3) * Math.PI/2 + 0.4;
      const b = i%3 * Math.PI*2/3;
      return [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
    });
    let last = 0;
    return function updateSilk(now) {
      const elapsed = (now-last)/1000;
      last = now;
      group.updateWorldMatrix(true, false);
      inverse.copy(group.matrixWorld).invert();
      const len = length * v.setFromMatrixColumn(group.matrixWorld, 1).length();
      anchor.set(0,-0.19,0).applyMatrix4(group.matrixWorld);
      if (elapsed > 0.2 || anchor.distanceToSquared(points[0]) > 2.25) {
        for (let i = 0; i <= sections; i++) {
          points[i].copy(anchor).y -= i * len;
          old[i].copy(points[i]);
        }
      }
      points[0].copy(anchor);
      const dt = Math.min(elapsed, 0.04);
      const drag = Math.exp(-8 * dt);
      for (let i = 1; i <= sections; i++) {
        const p = points[i];
        v.subVectors(p,old[i]).multiplyScalar(drag);
        old[i].copy(p);
        p.add(v);
        p.y -= 12 * dt * dt;
        v.subVectors(p,points[i-1]).setLength(len);
        p.copy(points[i-1]).add(v);
      }
      for (let i = 0; i <= sections; i++) {
        v.subVectors(points[Math.min(i+1,sections)],points[Math.max(i-1,0)]).normalize();
        side.set(0,0,1);
        if (Math.abs(v.z) > 0.95) side.set(1,0,0);
        side.cross(v).normalize();
        up.crossVectors(v,side);
        const width = len * (i < 2 ? 0.13 : i === 2 ? 0.47 : 0.27);
        const spread = len * (i < 3 ? 0.04 : 0.15 + 0.48 * (i/sections)**2);
        for (let j = 0; j < circle.length; j++) {
          const [x, y, a, b] = circle[j];
          local.copy(points[i]).addScaledVector(side, x*spread+a*width).addScaledVector(up, y*spread+b*width);
          if (i === sections) local.addScaledVector(v, len * (0.46*x + 0.24*a));
          local.applyMatrix4(inverse);
          geo.attributes.position.setXYZ(i*12+j, local.x, local.y, local.z);
        }
      }
      geo.attributes.position.needsUpdate = true;
    };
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
      // 两条腿的蒙皮是根节点的直接子级，随躯干一起翻转。
      for (const name of ["LegR","LegL"]) {
        const leg = root.getObjectByName(name);
        if (leg?.parent === root) wrap.add(leg);
      }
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
    swordGroup.visible = weapon === "sword";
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
  // 平飞时把剑沿右臂向后带。按角度过渡，避免剑锋从身体中间穿过。
  const glideDir = { ...IDLE_DIR };
  function carryDirection(glide) {
    if (!glide) return IDLE_DIR;
    const yaw = -.605 - 2.26 * glide;
    glideDir.x = Math.sin(yaw);
    glideDir.y = .16 + .08 * glide;
    glideDir.z = Math.cos(yaw);
    return glideDir;
  }

  // 关键姿势为蓄力、过中线、随势、收势。角度为弧度，位移为模型局部单位。
  // 每行依次是腰转/前倾/侧倾、右肩俯仰/外展、左肩俯仰/外展、剑尖方位/仰角、沉胯/进步。
  const REST = [0, 0, 0, -0.012, -0.07, -0.012, 0.07, -0.605, 0.161, 0, 0];
  const COMBOS = [
    { // 提腕过肩，踏步斜劈，剑尖压向左前方
      windup: 88, cut: 128, tilt: -0.37, scale: 1, half: 0.94,
      color: 0x6fe8ff, color2: 0x2aa8ff,
      ready: [-0.52,-0.14, 0.14, -1.99,-0.54, -0.80,0.46, -0.99, 0.98, 0.025,-0.026],
      strike:[ 0.35, 0.23,-0.08, -1.25, 0.17,  0.51,0.97,  0.00, 0.08, 0.055, 0.082],
      finish:[ 0.78, 0.32,-0.19, -0.65, 0.62,  0.86,0.68,  1.02,-0.35, 0.064, 0.092],
      guard: [ 0.30, 0.10,-0.05, -0.72, 0.24,  0.12,0.44,  0.48,-0.12, 0.023, 0.024],
    },
    { // 从上一剑落点反手挑起，重心从低到高
      windup: 75, cut: 145, reverse: true, tilt: -0.43, scale: 1.05, half: 1,
      color: 0xffe066, color2: 0xffa31a,
      ready: [ 0.65, 0.28,-0.20, -0.54, 0.53,  0.51,0.82,  1.06,-0.31, 0.079, 0.028],
      strike:[ 0.18, 0.12, 0.08, -1.04, 0.13, -0.08,1.23,  0.00, 0.10, 0.027, 0.068],
      finish:[-0.55,-0.18, 0.19, -2.22,-0.61, -0.61,0.62, -1.08, 0.91, 0.006, 0.018],
      guard: [-0.32,-0.06, 0.09, -1.38,-0.83, -0.44,0.41, -0.89, 0.55, 0.017,-0.016],
    },
    { // 开肩蓄力，压低重心横扫，刹住剑势后回锋
      windup: 116, cut: 142, finisher: true, tilt: 0.07, scale: 1.07, half: HALF_CONE,
      color: 0xcaa8ff, color2: 0x8a55ff,
      ready: [-0.78, 0.08, 0.14, -1.11,-1.05, -0.93,0.26, -1.39, 0.32, 0.072,-0.046],
      strike:[ 0.38, 0.30,-0.07, -1.32, 0.10,  0.69,1.14,  0.00, 0.01, 0.073, 0.108],
      finish:[ 0.95, 0.26,-0.16, -1.08, 0.82,  0.97,0.85,  1.37, 0.16, 0.078, 0.102],
      guard: [ 0.28, 0.04,-0.09, -0.86, 0.25,  0.26,0.45,  0.28, 0.47, 0.027, 0.029],
    },
    { // 重击：抬肘引剑过肩，沉身踏前，一剑斜落。
      windup: 56, cut: 164, finisher: true, tilt: -0.8, scale: 1.29, half: 0.69,
      color: 0xffec99, color2: 0xff7316,
      ready: [-0.74,-0.17, 0.16, -2.48,-0.66, -1.10,0.36, -1.08, 1.21, 0.055,-0.044],
      strike:[ 0.30, 0.32,-0.10, -1.49, 0.16,  0.62,1.02,  0.00, 0.04, 0.084, 0.124],
      finish:[ 0.86, 0.48,-0.22, -0.51, 0.49,  1.04,0.69,  0.83,-0.60, 0.095, 0.118],
      guard: [ 0.38, 0.19,-0.08, -0.60, 0.18,  0.16,0.49,  0.41,-0.32, 0.040, 0.042],
    },
  ];

  const pose = REST.slice();
  const initialPose = REST.slice();
  const direction = { ...IDLE_DIR };
  let rig = null;
  let weight = 0;
  function smooth(x) {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
  }

  // 两段三次曲线在中线共享切速，避免挥到目标时停顿。
  function sampleMove(move, ms, i, startPose = initialPose) {
    const start = move.windup, end = start + move.cut;
    if (ms < start) return startPose[i] + (move.ready[i] - startPose[i]) * smooth(ms / start);
    if (ms < end) {
      const t = (ms - start) / move.cut * 2;
      const u = t < 1 ? t : t - 1;
      const a = t < 1 ? move.ready[i] : move.strike[i];
      const b = t < 1 ? move.strike[i] : move.finish[i];
      const velocity = (move.finish[i] - move.ready[i]) * 0.82;
      return a + (b - a) * smooth(u) + velocity * u * (1 - u) * (t < 1 ? -u : 1 - u);
    }
    const settle = move.finisher ? 420 : 382;
    const t = smooth((ms - end - 28) / (settle - end - 28));
    const guard = move.finish[i] + (move.guard[i] - move.finish[i]) * t;
    return guard + (REST[i] - guard) * smooth((ms - settle) / (RECOVER_MS - settle));
  }

  function setSwordDir(dir, g = swordGroup, hand = swordHand, root = swordRoot) {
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
      if (!hand) {
        g.quaternion.copy(qDir);
        return;
      }
      if (!root) return;
      qDesired.copy(qDir);
      hand.getWorldQuaternion(qHand);
      root.getWorldQuaternion(qRoot);
      qHand.invert().multiply(qRoot).multiply(qDesired);
      g.quaternion.copy(qHand);
    } catch (e) {}
  }

  function updateDirection() {
    const reach = Math.cos(pose[8]);
    direction.x = Math.sin(pose[7]) * reach;
    direction.y = Math.sin(pose[8]);
    direction.z = Math.cos(pose[7]) * reach;
  }

  function swingPose(now) {
    const move = COMBOS[comboIdx];
    const ms = Math.max(0, now - swingStart - pauseOffset(now, lastStrike));
    // 腿先蹬、腰再转、肩带腕，剑锋最后通过中线。
    for (let i = 0; i < pose.length; i++) {
      const lead = i >= 9 ? 27 : i < 3 ? 18 : i < 7 ? 9 : 0;
      pose[i] = sampleMove(move, ms + lead * smooth(ms / move.windup), i);
    }
    weight = (comboIdx === HEAVY ? 1 : smooth(ms / 65)) * (1 - smooth((ms - 360) / (RECOVER_MS - 360)));
    updateDirection();
    if (swordGroup?.userData.glow) {
      swordGroup.userData.glow.visible = ms < move.windup + move.cut + 112;
      swordGroup.userData.glow.material.opacity = 0.72 * (comboIdx === HEAVY ? 1 : smooth(ms / move.windup))
        * (1 - smooth((ms - move.windup - move.cut) / 112));
    }
    if (ms >= RECOVER_MS) {
      swingStart = 0;
      setSwordDir(IDLE_DIR);
    }
  }

  function getRig(root) {
    if (rig?.root === root) return rig;
    const bone = name => root.getObjectByName(name);
    const leg = side => ({ hip: bone("Hip" + side), knee: bone("Knee" + side), ankle: bone("Ankle" + side) });
    rig = { root, body: bone("Body"), right: bone("ShoulderR"), left: bone("ShoulderL"),
      hand: bone("HandR"), lead: leg("R"), rear: leg("L") };
    return rig;
  }

  // 以脚踝为支点解两节腿骨，保留走跑时原有步幅。
  function stance(leg, advance, bend, spread, blend) {
    const { hip, knee, ankle } = leg;
    if (!hip || !knee || !ankle) return;
    const thigh = -advance - bend * 0.5;
    const shin = thigh + bend;
    const height = 0.044 + 0.127 * Math.cos(thigh) + 0.02 * Math.sin(thigh)
      + 0.121 * Math.cos(shin) - 0.013 * Math.sin(shin);
    hip.position.y += (height - hip.position.y) * blend;
    hip.rotation.x += (thigh - hip.rotation.x) * blend;
    hip.rotation.z += (spread - hip.rotation.z) * blend;
    knee.rotation.x += (bend - knee.rotation.x) * blend;
    ankle.rotation.x += (-shin - ankle.rotation.x) * blend;
  }

  // 在基础姿态之后叠加；这些通道每帧由角色动画重置，不累积旋转。
  function applyStrike(root, running, air) {
    const { body, right, left, hand, lead, rear } = getRig(root);
    if (body && right && left) {
      const planted = air || flip ? 0 : 1 - running;
      body.rotation.y += pose[0];
      body.rotation.x += pose[1];
      body.rotation.z += pose[2];
      body.position.y -= pose[9] * (0.4 + 0.6 * planted);
      right.rotation.x += (pose[3] - right.rotation.x) * weight;
      right.rotation.z += (pose[4] - right.rotation.z) * weight;
      left.rotation.x += (pose[5] - left.rotation.x) * weight;
      left.rotation.z += (pose[6] - left.rotation.z) * weight;
      if (hand) hand.rotation.x += (pose[8] * 0.32 - hand.rotation.x) * weight;
      if (planted > 0) {
        const step = pose[10];
        stance(lead, 0.19 + step * 3.1, 0.48 + pose[9] * 6, -0.20, weight * planted);
        stance(rear, -0.24 - step * 2, 0.40 + pose[9] * 3, 0.23, weight * planted);
      }
    }
    setSwordDir(direction);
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

  // ────────── 角色身体动作：前空翻 ──────────
  function updateBodyMotion(now) {
    const root = ownRoot();
    const wrap = ensureBodyWrap(root);
    if (!wrap) return;
    let rotX = 0, posY = 0, posZ = 0;
    if (flip?.exit) {
      // 翻滚途中转入平飞，沿最近的角度回正，由步行骨架接管俯身。
      const u = smooth((now - flip.exit) / 100);
      rotX = flip.from * (1-u);
      posY = FLIP_CENTER_H * (1-Math.cos(rotX));
      posZ = -FLIP_CENTER_H * Math.sin(rotX);
      if (u >= 1) flip = null;
    } else if (flip) {
      const p = Math.max(0, (now - flip.start) / flip.dur);
      if (p >= 1) {
        restoreFlipLegs(flip);
        flip = null;
      } else {
        const ease = p * p * (3 - 2 * p);
        const ang = flip.from + ease * (Math.PI * 2 - flip.from);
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
    wrap.rotation.x = rotX;
    wrap.position.y = posY;
    wrap.position.z = posZ;
  }

  // ────────── 特效：剑光拖尾、弧面剑气、星芒闪光、命中爆发 ──────────
  function addEffect(e) {
    effects.push(e);
    return e;
  }

  function rgbOf(hex) {
    return [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255];
  }

  // ── 画布贴图（默认黑底用于加色混合）──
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

  function spawnWindArc(root, yaw, wall) {
    const kit = window.__campusMobKit;
    if (!kit || !root) return;
    const tint = rgbOf(0x32ffdb);
    const positions = [], colors = [], indices = [];
    const radius = 0.68, span = 5.8, width = 0.19;
    for (let arm = 0; arm < 2; arm++) {
      for (let step = 0; step <= 48; step++) {
        const phase = step / 48;
        const angle = (phase - 0.5) * span + arm * Math.PI;
        const taper = Math.sin(phase * Math.PI);
        const height = (phase - 0.5) * 1.65;
        const base = positions.length / 3;
        for (const offset of [-1, -0.14, 0, 0.16]) {
          const distance = radius + offset * width * taper;
          positions.push(Math.sin(angle) * distance, height + offset * width * taper, Math.cos(angle) * distance);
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
    pivot.position.y += 0.86;
    pivot.rotation.y = yaw;
    pivot.add(mesh);
    kit.scene.add(pivot);
    addEffect({ kind: 'spirit', pivot, mesh, follow: root,
      born: performance.now(), dur: FLIP_MS, turn: 6.8 });
    const ring = billboardPlane(ringTex(), 0x69ffea, 0.4);
    root.getWorldPosition(ring.position);
    if (wall) {
      // 沿碰撞法线把脚下的气环贴到墙面，稍微离开墙壁以免闪烁。
      ring.position.x -= Math.sin(yaw) * 0.22;
      ring.position.z -= Math.cos(yaw) * 0.22;
      ring.position.y += 0.32;
      ring.rotation.y = yaw;
    } else {
      ring.rotation.x = -Math.PI / 2;
    }
    kit.scene.add(ring);
    addEffect({ kind: 'ring', mesh: ring, born: performance.now(), dur: 360, size0: 0.4, size1: wall ? 2.25 : 3.6 });
  }

  // 横向为挥砍进度，纵向为半径。将锋线、薄雾与碎光烘在同一张透明贴图上。
  function bladeTexture(combo) {
    return makeTex("blade-" + combo.color, 512, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const edge = "#" + combo.color.toString(16).padStart(6, "0");
      const deep = "#" + combo.color2.toString(16).padStart(6, "0");
      function stroke(start, end, offset, bend, width, color, alpha, blur = 0) {
        ctx.beginPath();
        for (const side of [1, -1]) {
          for (let i = 0; i <= 64; i++) {
            const u = side > 0 ? i / 64 : 1 - i / 64;
            const x = start + u * (end - start);
            const taper = Math.sin(u * Math.PI);
            const y = 44 + offset + taper * (bend + side * width * (0.45 + u));
            ctx.lineTo(x, y);
          }
        }
        ctx.closePath();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = ctx.shadowColor = color;
        ctx.shadowBlur = blur;
        ctx.fill();
      }
      stroke(18, 502, 2, 22, 24, deep, 0.38, 15);
      stroke(12, 505, 0, 8, 12, deep, 0.85, 13);
      stroke(24, 505, 0, 3, 6, edge, 1, 8);
      stroke(38, 505, 0, 0, 2.7, "#ffffff", 1, 5);
      stroke(98, 480, -3, -9, 0.95, edge, 0.95, 3);
      stroke(3, 434, 14, 22, 1.4, edge, 0.9);
      stroke(148, 490, 10, 12, 1, "#ffffff", 0.8);
      for (let i = 0; i < 24; i++) {
        const x = 35 + i * 139 % 420;
        const y = i % 2 ? -18 - i * 7 % 19 : 42 + i * 11 % 32;
        stroke(x, x + 5 + i * 13 % 36, y, 0, 0.7 + i % 3 * 0.45, i % 3 ? edge : "#ffffff", 0.85, 2);
      }
    });
  }

  // 冷却时间比剑光长，三招各复用一份网格。弧面只在建模时计算三角函数。
  const blades = new Map();
  function tintBlade(blade,combo,level) {
    const tone=temper[level]||combo;
    blade.arc.material.map=bladeTexture(tone);
    blade.flash.material.color.setHex(tone.color);
  }
  function buildBlade(K, combo) {
    const pos = [], uv = [], idx = [];
    const steps = combo.finisher ? 80 : 48;
    const span = combo.half * 2;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const a = (u - 0.5) * span * (combo.reverse ? -1 : 1);
      for (const r of [1.35, 2.95]) {
        pos.push(Math.sin(a) * r, combo.finisher ? 0.48 * (u - 0.5) : 0, Math.cos(a) * r);
      }
      uv.push(u, 0, u, 1);
      const b = i * 2;
      if (i) idx.push(b - 2, b - 1, b, b, b - 1, b + 1);
    }
    const geo = makeGeo(pos, idx);
    geo.setAttribute("uv", new K.F32(uv, 2));
    const mat = new K.Basic({
      map: bladeTexture(combo), side: K.DoubleSide, transparent: true, depthWrite: false,
    });
    mat.forceSinglePass = true;
    mat.toneMapped = false;
    const arc = new K.Mesh(geo, mat);
    arc.renderOrder = 19;
    const pivot = new K.Group();
    pivot.add(arc);
    const flash = billboardPlane(starTex(), combo.color, 1);
    flash.material.forceSinglePass = true;
    return { pivot, arc, flash, steps, span };
  }

  function spawnSlashFx(yaw, combo) {
    const K = window.__campusMobKit;
    const root = ownRoot();
    if (!K || !root) return;
    if (!blades.has(combo)) blades.set(combo, buildBlade(K, combo));
    const blade = blades.get(combo);
    tintBlade(blade,combo,swordLevel(root));
    const { pivot, flash } = blade;
    root.getWorldPosition(pivot.position);
    strikeId = strikeId % 65535 + 1;
    lastStrike = { x: pivot.position.x, y: pivot.position.y, z: pivot.position.z, yaw,
      combo: comboIdx, target: lastTarget, room: window.__campusRoomId, time: swingStart,
      contactAt: swingStart + combo.windup + combo.cut * 0.5 };
    if (recentStrikes.size >= 4) recentStrikes.delete(recentStrikes.keys().next().value);
    recentStrikes.set(strikeId, lastStrike);
    pivot.position.y += 1.12;
    pivot.rotation.set(0, yaw, combo.tilt, "YXZ");
    pivot.visible = flash.visible = false;
    K.scene.add(pivot);
    K.scene.add(flash);
    addEffect({ kind: "blade", blade, combo, strike: lastStrike, born: swingStart + combo.windup,
      dur: combo.finisher ? 330 : 285 });
  }

  function updateBlade(e, p) {
    const { arc, pivot, flash, steps, span } = e.blade;
    const { combo } = e;
    const cut = Math.min(1, p * e.dur / combo.cut);
    const sweep = smooth(cut);
    const fade = Math.max(0, (p * e.dur - combo.cut) / (e.dur - combo.cut));
    const start = Math.floor(steps * fade * fade);
    const end = Math.ceil(steps * sweep);
    arc.geometry.setDrawRange(start * 6, (end - start) * 6);
    pivot.visible = true;
    // 用索引范围推进剑锋，保持整段弧面在服务端判定扇区内。
    const radius = combo.scale * (0.56 + 0.28 * sweep + 0.10 * fade);
    arc.scale.set(radius, 1, radius);
    arc.material.opacity = Math.min(1, cut * 5) * (1 - fade ** 1.5);
    // 锋尖闪光跟随弧面前缘，在收剑前熄灭。
    flash.visible = cut < 1;
    if (flash.visible) {
      const angle = (sweep - 0.5) * span * (combo.reverse ? -1 : 1);
      flash.position.set(Math.sin(angle) * 2.4, combo.finisher ? 0.48 * (sweep - 0.5) : 0, Math.cos(angle) * 2.4);
      arc.localToWorld(flash.position);
      const camera = window.__campusMobKit.camera;
      if (camera) flash.quaternion.copy(camera.quaternion);
      const pulse = Math.sin(cut * Math.PI);
      flash.scale.set(1.85 * pulse, 1.15 * pulse, 1);
      flash.material.opacity = pulse;
    }
  }

  // ── 真实剑光拖尾：跟随剑尖扫过的轨迹生成发光丝带 ──
  const TRAIL_MAX = 28;
  let trail = null, spareTrail = null;
  function stopTrail() {
    if (!trail) return;
    trail.mesh.removeFromParent();
    trail.samples.length = 0;
    spareTrail = trail;
    trail = null;
  }

  function buildTrail(K) {
    const geo = new K.BufferGeo();
    geo.setAttribute("position", new K.F32(new Float32Array(TRAIL_MAX * 6), 3));
    geo.setAttribute("color", new K.F32(new Float32Array(TRAIL_MAX * 6), 3));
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
    mat.forceSinglePass = true;
    const mesh = new K.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 22;
    return { mesh, geo, posAttr: geo.attributes.position, colAttr: geo.attributes.color,
      vi: new K.Vector3(), vo: new K.Vector3(), samples: [] };
  }

  function startTrail(comboId) {
    stopTrail();
    const K = window.__campusMobKit;
    if (!K || !K.BufferGeo) return;
    trail = spareTrail || buildTrail(K);
    spareTrail = null;
    const tone=temper[swordLevel(swordRoot)]||COMBOS[comboId];
    trail.c1 = rgbOf(tone.color);
    trail.c2 = rgbOf(tone.color2);
    trail.geo.setDrawRange(0, 0);
    K.scene.add(trail.mesh);
  }

  function updateTrail(now) {
    if (!trail) return false;
    const LIFE = 135;
    if (swingStart && swordGroup) {
      const move = COMBOS[comboIdx];
      const t = now - swingStart - move.windup;
      if (t > -20 && t < move.cut + 30 && trail.samples[trail.samples.length - 1]?.t !== now) {
        try {
          swordGroup.updateWorldMatrix(true, false);
          const vi = trail.vi.set(0, 0.14, 0);
          const vo = trail.vo.set(0, BLADE_TIP, 0);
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

    const { c1, c2 } = trail;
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
    trail.geo.setDrawRange(0, Math.max(0, n - 1) * 6);
    trail.posAttr.needsUpdate = true;
    trail.colAttr.needsUpdate = true;
    return true;
  }

  // 同一剑只画一个主爆点。光芯和碎金两张面片常驻复用，无逐粒子 Mesh。
  let burst = null;
  function spawnHitBurst(strike, point, heavy) {
    const K = window.__campusMobKit;
    if (!K || !strike) return;
    if (!burst) {
      const sparks = makeTex("sparks", 256, 256, ctx => {
        ctx.translate(128, 128);
        for (let i = 0; i < 14; i++) {
          ctx.rotate(Math.PI / 7);
          ctx.fillStyle = i % 2 ? "#ffbd51" : "#fff7cd";
          const radius = 76 + (i * 23) % 49;
          ctx.beginPath();
          ctx.moveTo(radius * 0.38, 0);
          ctx.lineTo(radius * 0.77, 3.5);
          ctx.lineTo(radius, 0);
          ctx.lineTo(radius * 0.77, -3.5);
          ctx.fill();
        }
      });
      const pivot = new K.Group();
      const core = billboardPlane(starTex(), 0xfff2c4, 1);
      const rays = billboardPlane(sparks, 0xffffff, 1);
      core.material.forceSinglePass = rays.material.forceSinglePass = true;
      pivot.add(core, rays);
      burst = { kind: "impact", pivot, core, rays };
    }
    const { pivot, core, rays } = burst;
    if (!pivot.parent) {
      K.scene.add(pivot);
      addEffect(burst);
    }
    burst.born = performance.now();
    burst.dur = heavy ? 270 : 210;
    burst.size = heavy ? 2.25 : 1.58;
    core.material.opacity = rays.material.opacity = 1;
    core.scale.setScalar(0.65);
    rays.scale.setScalar(0.35);
    rays.rotation.z = strike.combo * 0.65;
    if (point) pivot.position.set(point.x, point.y, point.z);
    else pivot.position.set(strike.x + Math.sin(strike.yaw) * 1.85, strike.y + 0.95,
                            strike.z + Math.cos(strike.yaw) * 1.85);
    pivot.quaternion.copy(K.camera.quaternion);
  }

  const damageLabels = [];
  let labelIndex = 0;
  function showDamage(point, heavy) {
    const screen = window.__campusWorld.project(point.x, point.y + 0.42, point.z);
    if (!screen?.visible) return;
    let label = damageLabels[labelIndex];
    if (!label) {
      label = document.createElement("b");
      label.className = "sword-damage";
      document.body.appendChild(label);
      damageLabels.push(label);
    }
    labelIndex = (labelIndex + 1) % 6;
    label.style.left = screen.x + "px";
    label.style.top = screen.y + "px";
    label.style.color = heavy ? "#ffdb59" : "#fff6df";
    label.textContent = "−" + point.damage + (point.kill ? " 击败" : "");
    label.motion?.cancel();
    const x = labelIndex % 2 ? 18 : -42;
    label.motion = label.animate([
      { opacity: 1, transform: "translate(-50%,0) scale(.72)" },
      { opacity: 1, transform: `translate(${x}px,-18px) scale(${heavy ? 1.4 : 1.15})`, offset: 0.22 },
      { opacity: 0, transform: `translate(${x}px,-58px) scale(.94)` }
    ], { duration: 550, easing: "ease-out" });
  }

  function impact(strike, contacts) {
    if (document.hidden || window.__campusModeOpen || strike.room !== window.__campusRoomId || performance.now() - strike.time > 850) return;
    let primary = null, count = 0;
    for (const [id, damage, remaining] of contacts) {
      const point = window.__campusMobImpact?.(id, strike.combo >= 2);
      if (!point) continue;
      point.damage = damage;
      point.kill = remaining === 0;
      if (!primary || id === strike.target) primary = point;
      if (++count <= 3) showDamage(point, point.kill || strike.combo >= 2);
    }
    const heavy = strike.combo >= 2 || primary?.kill;
    if (primary && strike === lastStrike && performance.now() < strike.contactAt + 65) {
      // 只让剑和剑光短暂停在接触帧，不阻塞移动、相机和输入。
      strike.pauseAt = performance.now();
      strike.pause = strike.combo === HEAVY ? 75 : heavy ? 54 : 32;
    }
    if (primary || !contacts.length) spawnHitBurst(strike, primary, heavy);
    window.__campusActionAudio?.play("hit");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const dx = (strike.combo === 1 ? -1 : 1) * (heavy ? 3 : 1.6);
      document.getElementById("stage")?.animate([
        {transform:"translate(0,0)"}, {transform:`translate(${dx}px,-1px)`},
        {transform:`translate(${-dx * 0.42}px,1px)`}, {transform:"translate(0,0)"}
      ], heavy ? 135 : 95);
    }
    window.__campusRequestRender?.();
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
      const p = (now - e.born - pauseOffset(now, e.strike)) / e.dur;
      if (p < 0) continue;
      if (p >= 1) {
        try {
          if (e.kind === "impact") {
            e.pivot.removeFromParent();
          } else if (e.kind === "blade") {
            e.blade.pivot.removeFromParent();
            e.blade.flash.removeFromParent();
            if (e.pool) e.pool.push(e.blade);
          } else if (e.kind === "wave") {
            e.mesh.removeFromParent();
            e.mesh.material.dispose();
          } else if (e.kind === 'spirit') {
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
      if (e.kind === "wave") {
        const radius = .65 + 6.35 * (1 - (1-p)**1.6);
        e.mesh.scale.set(radius, 1 + p, radius);
        e.mesh.material.opacity = Math.min(1,p*12,(1-p)*3);
      } else if (e.kind === 'spirit') {
        const ease = 1 - (1 - p) ** 2;
        if (e.follow) {
          e.follow.getWorldPosition(e.pivot.position);
          e.pivot.position.y += 0.86;
        }
        e.mesh.rotation.y = e.turn * (ease - 0.5);
        const size = 0.72 + 0.42 * Math.sin(Math.PI * p);
        e.mesh.scale.set(size, 1, size);
        e.mesh.material.opacity = Math.min(1, p * 6, (1 - p) * 2.2);
      } else if (e.kind === "blade") {
        updateBlade(e, p);
      } else if (e.kind === "impact") {
        const ease = 1 - (1 - p) ** 3;
        e.pivot.quaternion.copy(window.__campusMobKit.camera.quaternion);
        e.core.scale.setScalar(e.size * (0.38 + ease * 0.35));
        e.rays.scale.setScalar(e.size * (0.26 + ease));
        e.core.material.opacity = Math.max(0, 1 - p * 1.9);
        e.rays.material.opacity = 1 - p * p;
      } else if (e.kind === "ring") {
        const s = e.size0 + (e.size1 - e.size0) * (1 - Math.pow(1 - p, 2));
        e.mesh.scale.set(s, s, 1);
        e.mesh.material.opacity = Math.pow(1 - p, 1.2);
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

  // ────────── 挥剑 ──────────
  function ownName() {
    try {
      return (document.getElementById("liveName")?.textContent || "").trim();
    } catch (e) {
      return "";
    }
  }

  const angleDelta = (to, from) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const limitTurn = (delta, degrees) => {
    const max = degrees * Math.PI / 180;
    return Math.max(-max, Math.min(max, delta));
  };
  let lastTarget = null;

  function aimStrike(root, now, wave = false) {
    window.__campusSwordTurn = null;
    window.__campusTouchCamera?.onStrike();
    const previous = now - comboAt <= COMBO_RESET_MS ? lastTarget : null;
    const mouse = window.__campusDesktop?.locked();
    const yaw = mouse ? window.__campusMobKit.camera.rotation.y + Math.PI : root.rotation.y;
    const target = wave ? null : window.__campusSwordTarget?.(root, previous, yaw);
    lastTarget = target?.id ?? null;
    const strikeYaw = target ? yaw + limitTurn(angleDelta(target.yaw, yaw), mouse ? 16 : 29) : yaw;
    if (mouse) {
      // 锁定时以画面正前方为准，角色随出招转身，镜头始终由鼠标控制。
      window.__campusSwordTurn = (view, time, reset, facing) => {
        if (reset || time - now > 245) {
          window.__campusSwordTurn = null;
          return facing;
        }
        return strikeYaw;
      };
      return strikeYaw;
    }
    if (!target) return yaw;
    const camera = window.__campusMobKit.camera;
    const start = camera.rotation.y, pitch = camera.rotation.x;
    const error = angleDelta(target.yaw, start + Math.PI);
    const nudge = window.__campusTouchCamera?.manual || Math.abs(error) > Math.PI / 2 ? 0 : limitTurn(error * 0.32, 12);
    let expected = start;
    // 步行动画本身负责平滑转身。只在起手阶段给出目标方向，镜头仅水平微调。
    window.__campusSwordTurn = (view, time, reset, facing) => {
      if (reset || time - now > 280 || Math.abs(view.rotation.x - pitch) > 0.001 ||
          Math.abs(angleDelta(view.rotation.y, expected)) > 0.001) {
        window.__campusSwordTurn = null;
        return facing;
      }
      const t = (time - now) / 170;
      expected = start + nudge * smooth(t);
      view.rotation.y = expected;
      if (t >= 1) window.__campusSwordTurn = null;
      return strikeYaw;
    };
    return strikeYaw;
  }

  function startSwing(now, index) {
    comboIdx = index;
    for (let i = 0; i < pose.length; i++) initialPose[i] = pose[i];
    swingStart = now;
    swordGroup?.userData.glow.material.color.setHex((temper[swordLevel(swordRoot)]||COMBOS[index]).color);
    startTrail(index);
    window.__campusActionAudio?.play("cut", COMBOS[index].windup / 1000);
  }

  // 同一时刻只认一个按键或触点。短按松手走三连击，蓄满后也等松手才结算。
  const HOLD_MS = 600, HEAVY = 3;
  let held = null, meter, recoveryUntil = 0;
  function press(source) {
    if (window.__defense?.active && !window.__defense.sword) return;
    if (held || inputBlocked() || !ownRoot() || window.__campusDisclaimerOpen?.()) return;
    if (weapon !== "sword") select("sword");
    clearTimeout(bufferTimer);
    held = { source, start: Math.max(performance.now(), lastAttackAt + 340) };
    ensureNet()?.send(JSON.stringify(["sword_charge",true]));
  }

  function cancel(source, releasing = false) {
    if (!held || (source != null && source !== held.source)) return;
    if (!releasing) net?.send(JSON.stringify(["sword_charge",false]));
    if (held.base) {
      if (swordGroup) swordGroup.userData.glow.visible = false;
      if (!releasing) pose.splice(0, pose.length, ...REST);
      meter.hidden = true;
      window.__campusRequestRender?.();
    }
    held = null;
  }

  function release(source) {
    if (!held || source !== held.source) return;
    if (inputBlocked()) return cancel();
    const heavy = performance.now() - held.start >= HOLD_MS;
    cancel(source, true);
    attack(heavy);
  }

  function updateHold(now) {
    if (inputBlocked() || !ownRoot()) return cancel();
    const age = now - held.start;
    if (age < 135) return;
    if (!held.base) {
      swingStart = 0;
      stopTrail();
      held.base = pose.slice();
      meter.classList.remove("full");
      meter.firstChild.textContent = "蓄力";
      meter.hidden = false;
    }
    const t = Math.min(1, age / HOLD_MS);
    const move = COMBOS[HEAVY];
    weight = smooth((age - 135) / 365);
    for (let i = 0; i < pose.length; i++)
      pose[i] = held.base[i] + (move.ready[i] - held.base[i]) * weight;
    pose[9] += 0.004 * Math.sin(age / 145);
    updateDirection();
    if (swordGroup) {
      const glow = swordGroup.userData.glow;
      glow.visible = true;
      glow.material.color.setHex((temper[swordLevel(swordRoot)]||move).color);
      glow.material.opacity = t < 1 ? t * .7 : .9 + .1 * Math.sin(age / 72);
    }
    if (!held.full) {
      meter.lastChild.style.transform = 'scaleX(' + t + ')';
      if (t === 1) {
        held.full = true;
        meter.firstChild.textContent = "松开重击";
        meter.classList.add("full");
      }
    }
  }

  function bindSwordButton(btn) {
    btn.addEventListener("contextmenu", e => e.preventDefault());
    btn.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      btn.setPointerCapture(e.pointerId);
      press(e.pointerId);
    });
    btn.addEventListener("pointerup", e => release(e.pointerId));
    for (const type of ["pointercancel","lostpointercapture"])
      btn.addEventListener(type, e => cancel(e.pointerId));
    btn.addEventListener("click", e => {
      e.preventDefault();
      if (!e.detail && !held) attack();
    });
  }

  function attack(heavy = false) {
    if (window.__defense?.active && !window.__defense.sword) return;
    if (window.__campusDisclaimerOpen && window.__campusDisclaimerOpen()) return;
    if (inputBlocked()) return;
    if (weapon !== "sword") select("sword");
    const now = performance.now();
    const fighting = window.__campusRoom?.modeId === "jiangshi" || window.__defense?.active;
    const remaining = Math.max(recoveryUntil, lastAttackAt + (fighting ? MOB_COOLDOWN_MS : COOLDOWN_MS)) - now;
    if (remaining > 0) {
      if (fighting && remaining <= BUFFER_MS) {
        // 冷却末段只预存一剑。定时触发，不等低帧率设备的下一帧。
        clearTimeout(bufferTimer);
        const ready = now + remaining;
        bufferTimer = setTimeout(() => {
          if (performance.now() < ready + 150 && window.__campusRoomId === window.__campusRoom?.id) attack();
        }, Math.ceil(remaining));
      }
      return;
    }
    clearTimeout(bufferTimer);
    const root = ownRoot();
    if (!root) return;
    const strikeYaw = aimStrike(root, now);
    lastAttackAt = now;
    if (heavy) {
      recoveryUntil = now + 680;
      comboAt = -99999;
      comboIdx = HEAVY;
    } else {
      comboIdx = now - comboAt > COMBO_RESET_MS ? 0 : (comboIdx + 1) % 3;
      comboAt = now;
    }
    startSwing(now,comboIdx);
    spawnSlashFx(strikeYaw, COMBOS[comboIdx]);
    try {
      const n = ensureNet();
      if (n) {
        // 转身后立刻出剑时，先同步当前朝向，不等下一次移动定时器。
        window.__campusWorld?.syncMovement?.(strikeYaw);
        n.send(JSON.stringify(["sword", strikeId, comboIdx]));
      }
    } catch (e) {}
    if (window.__campusRequestRender) window.__campusRequestRender();
  }

  // 与主程序的步行和跳跃共用同一帧，先处理肩腕再更新剑穗和拖尾。
  window.__campusAfterActorPose = function (running = 0, air = false, glide = 0, left = 0) {
    const root = ownRoot();
    if (root && window.__defense?.active) window.__defense.pose(root);
    if (weapon === "firecracker" && root && !window.__campusWorld?.isCarMode?.()) {
      if (!cracker) cracker = newCracker();
      const hand = swordHand || findRightHand(root);
      if (cracker.parent !== (hand || root)) {
        (hand || root).add(cracker);
        if (!hand) cracker.position.set(.34,.86,.14);
      }
      holdCracker(cracker,root,hand,getRig(root).right,performance.now() - thrownAt);
    } else if (held?.base && root) {
      applyStrike(root, running, air);
    } else if (swingStart && root) {
      swingPose(document.timeline?.currentTime ?? performance.now());
      applyStrike(root, running, air);
    } else if (swordGroup?.visible) {
      setSwordDir(carryDirection(glide));
    }
    if (glide || wake?.mesh.visible) updateWake(glide,root,left);
    if (swordGroup?.visible) {
      swordGroup.children[0].geometry=bladeGeometry(swordLevel(root));
      swordGroup.userData.updateSilk(performance.now());
    }
    if (trail && swingStart) updateTrail(document.timeline?.currentTime ?? performance.now());
    if (flip && flip.legs) applyFlipTuck(flip, flip.currentTuck || 0);
  };

  // ────────── 二段跳：轻功前空翻 ──────────
  window.__campusOnDoubleJump = function (dx, dz, wall = false, lean = 0) {
    const now = performance.now();
    // 二段跳紧接蹬墙时保留正在进行的空翻，避免骨骼瞬间跳回起始姿势。
    if (!flip || flip.exit || now - flip.start >= flip.dur) {
      if (flip) restoreFlipLegs(flip);
      const from = 1.22*lean + (flip?.exit ? bodyWrap?.rotation.x || 0 : 0);
      flip = { start: now, from, dur: wall ? 360 : FLIP_MS, lastTrail: 0, legs: collectFlipLegs(ownRoot()) };
      updateBodyMotion(now);
    }
    window.__campusActionAudio?.play("flight");
    spawnWindArc(ownRoot(), Math.atan2(dx, dz), wall);
    try { spawnSpeedLine(); } catch (e) {}
  };

  function ensureNet() {
    if (net) return net;
    if (!window.__campusNet) return null;
    try {
      net = window.__campusNet.connect("fun");
      net.onmessage = handleMessage;
      net.onclose = () => { net = null; clearInput(); setTimeout(ensureNet,100); };
    } catch (e) {
      net = null;
    }
    return net;
  }

  function handleMessage(ev) {
    let d;
    try { d = JSON.parse(ev.data); } catch (e) { return; }
    if (!Array.isArray(d)) return;
    if (d[0] === "room_info") {
      clearInput();
      if (weapon !== "sword") net?.send(JSON.stringify(["equip",weapon]));
    }
    if (d[0] === "throw") {
      const state = remoteWeapons.get(window.__campusWorld?.getRemoteGroup(d[1]));
      if (state) state.thrown = performance.now();
      window.__campusRequestRender?.();
      return;
    }
    if (d[0] === "wave_push") {
      window.__campusWavePush?.(d[1],d[2],d[3],d[4]);
      return;
    }
    if (d[0] === "wave") {
      remoteMove(d[1],2,d[2]/1000,d[3]);
      return;
    }
    if (d[0] === "sword") {
      remoteMove(d[1],d[4] || 0,d[3]/1000);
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
      const strike = d[4] ? recentStrikes.get(d[4]) : lastStrike;
      if (!strike) return;
      recentStrikes.delete(d[4]);
      const delay = strike.contactAt - performance.now();
      if (delay > 0) setTimeout(impact, delay, strike, d[3] || []);
      else impact(strike, d[3] || []);
      return;
    }
  }

  // 剑气由一道弧形亮刃和两缕错开的尾流组成，随距离展开。
  const waveGeos=[];
  function spawnWave(pos,yaw,now,level=swordLevel(swordRoot)) {
    const K = window.__campusMobKit;
    let waveGeo=waveGeos[level];
    if (!waveGeo) {
      const verts = [], colors = [], idx = [];
      for (let band = 0; band < 2+level; band++) {
        for (let i=0;i<=48;i++) {
          const t = i/48, a = (t-.5)*1.326;
          const width = Math.sin(t*Math.PI);
          const base = verts.length/3;
          for (const offset of [-1,-.24,0,.16]) {
            const r = 1 - band*.062 + offset*width*(band ? .047 : .14);
            verts.push(Math.sin(a)*r, Math.sin(a*3+band)*.19+band*.125, Math.cos(a)*r);
          }
          if(level===3)colors.push(0,0,0,.75,.27,.01,1,.91,.49,0,0,0);
          else colors.push(0,0,0, .02,level===2?.74:.46,.66, .75,1,.96, 0,0,0);
          if (i) for (let j=base;j<base+3;j++) idx.push(j-4,j,j+1,j-4,j+1,j-3);
        }
      }
      waveGeo = makeGeo(verts,idx);
      waveGeos[level]=waveGeo;
      waveGeo.setAttribute("color",new K.F32(colors,3));
    }
    const mesh = new K.Mesh(waveGeo,new K.Basic({vertexColors:true,side:K.DoubleSide,
      transparent:true,depthWrite:false,opacity:0,blending:2}));
    mesh.material.forceSinglePass = true;
    mesh.position.set(pos[0],pos[1]+.92,pos[2]);
    mesh.rotation.y = yaw;
    mesh.renderOrder = 18;
    K.scene.add(mesh);
    addEffect({kind:"wave",mesh,born:now+117,dur:385});
  }

  // 多人三连击使用与本地相同的弧面和贴图。每个同时挥剑的人独立控制绘制进度。
  const remoteBlades = new Map();
  function remoteMove(id, index, yaw, origin) {
    const group = window.__campusWorld?.getRemoteGroup(id);
    if (!group?.visible || !ownRoot() || group.position.distanceToSquared(ownRoot().position) > 36*36) return;
    const now = performance.now();
    const state = remoteWeapons.get(group);
    if (state) {
      state.swing = now;
      state.combo = index;
    }
    const level=window.__defense?.active?window.__defense.level(id,3):1;
    if (origin) return spawnWave(origin,yaw,now,level);
    const combo = COMBOS[index];
    if (!remoteBlades.has(combo)) remoteBlades.set(combo,[]);
    const pool = remoteBlades.get(combo);
    const blade = pool.pop() || buildBlade(window.__campusMobKit,combo);
    tintBlade(blade,combo,level);
    blade.pivot.position.copy(group.position);
    blade.pivot.position.y += 1.12;
    blade.pivot.rotation.set(0,yaw,combo.tilt,"YXZ");
    blade.pivot.visible = blade.flash.visible = false;
    window.__campusMobKit.scene.add(blade.pivot,blade.flash);
    addEffect({kind:"blade",blade,combo,pool,born:now+combo.windup,dur:combo.finisher ? 330 : 285});
  }

  // 只在冲刺时更新这一份网格。带边、亮芯、碎风和起步的弧形风环合为一次绘制。
  let wake, wakeYaw, wakeStage, wakeTail = 0, wakePhase = 0;
  function makeWake(K) {
    const strips = [], indices = [];
    let count = 0;
    function strip(side, lane, steps, width, tint, seed = 0) {
      const base = count;
      // 横截面两边透明，迎风面收成一道白线，背面晕开青色。
      const profile = lane === "spark" ? [-1,0,1] : [-1,-.53,-.19,0,.13,.38,1];
      strips.push({base,side,lane,steps,width,tint,seed,profile});
      const n = profile.length;
      count += (steps+1)*n;
      for (let i=0; i<steps; i++) for (let j=0; j<n-1; j++) {
        const k = base + i*n + j;
        indices.push(k,k+n,k+1,k+1,k+n,k+n+1);
      }
    }
    for (const side of [-1,1]) {
      strip(side,"ring",32,.108,0);
      strip(side,"silk",32,.145,0);
      strip(side,"curl",26,.082,1);
      strip(side,"thread",22,.023,2);
      for (let i=0;i<10;i++) strip(side,"spark",4,.015+.007*(i%3),i%3,i);
    }
    const geo = makeGeo(new Float32Array(count*3),indices);
    geo.setAttribute("color",new K.F32(new Float32Array(count*4),4));
    const mat = new K.Basic({vertexColors:true,side:K.DoubleSide,transparent:true,
      depthWrite:false,toneMapped:false});
    mat.forceSinglePass = true;
    const mesh = new K.Mesh(geo,mat);
    mesh.renderOrder = 19;
    mesh.name = "GlideWake";
    mesh.frustumCulled = false;
    mesh.visible = false;
    K.scene.add(mesh);
    return {mesh,strips,xyz:geo.attributes.position,rgba:geo.attributes.color};
  }
  // Three 的顶点颜色按线性空间写入，保留浅色地面前的蓝绿色轮廓。
  const winds = [[.002,.58,.55],[.009,.29,.78],[1,.54,.075]];
  function drawWake(phase, tail) {
    const {mesh,strips,xyz,rgba} = wake;
    const extent = .12 + .88*smooth(phase/.46);
    const flow = phase + tail*.32;
    const strength = smooth(phase/.16)*(1-smooth(tail));
    mesh.material.opacity = strength;
    for (const {base,side,lane,steps,width,tint,seed,profile} of strips) {
      const [r,g,b] = winds[wakeStage===3 && lane==="curl" ? 2 : tint];
      const ring = lane==="ring", spark = lane==="spark";
      const age = (flow*1.72 + seed*.618 + (side>0?.31:0))%1;
      const offset = seed*2.4 + side*.41;
      let k = base;
      for (let i=0;i<=steps;i++) {
        const u = i/steps;
        let x,y,z,wx,wy,wz,fade;
        if (ring) {
          // 破风起势：上下错开的弧从肩前向两侧撑开，经过身侧后消隐。
          const a = (u-.5)*2.43 + side*(.48-flow*.69);
          const radius = .31 + .64*smooth(flow/.71) + .06*u;
          wx = side*Math.cos(a); wy = Math.sin(a); wz = .25;
          x = wx*radius; y = wy*radius; z = .52 - 1.46*flow + .29*u;
          fade = 1-smooth((flow-.32)/.52);
        } else if (spark) {
          const t = age + (u-.5)*(.032+.13*(seed%4)/3);
          x = side*(.29 + .3*t + .22*(1+Math.cos(offset)));
          y = Math.sin(offset)*(.33+.51*t) + .13*t;
          z = .24 - 2.1*t;
          wx = -side*Math.sin(offset)*.85; wy = .94; wz = 0;
          fade = Math.sin(age*Math.PI)*.94;
        } else {
          // 两股风错相绕肩，随前进向后翻卷。两侧留出中间的角色和准星。
          const curl = lane==="curl", thread = lane==="thread";
          const t = u*extent;
          const a = t*4.62 - flow*3.15 + side*.21 + (curl?2.52:thread?-.14:0);
          const spread = .11 + .27*t;
          const rise = curl ? -.115 : thread ? .205 : .125;
          x = side*(.285 + .58*t + spread*.42*Math.cos(a));
          y = rise + spread*Math.sin(a) + .065*side;
          z = .48 - t*(curl?1.9:thread?2.31:2.16) - (curl?.14:0);
          wx = -side*(.66*Math.cos(a)+rise);
          wy = .96+.22*Math.sin(a);
          wz = .22;
          fade = (thread?.97:curl?.86:.98) * (.86+.14*Math.cos(13*u-16*flow));
        }
        const edge = Math.sin(u*Math.PI);
        const w = width*edge*(1.24-.60*u)*(1+.45*tail);
        const alpha = fade * Math.min(1,edge*3.8);
        for (const v of profile) {
          const d = v*w, core = Math.max(0,1-4*Math.abs(v));
          xyz.setXYZ(k,x+d*wx,y+d*wy,z+d*wz);
          rgba.setXYZW(k,r+(1-r)*core,g+(1-g)*core,b+(1-b)*core,
            alpha*(1-Math.abs(v))*(core*.22+.78));
          k++;
        }
      }
    }
    xyz.needsUpdate = rgba.needsUpdate = true;
  }
  function updateWake(glide,root,left) {
    if (!root || window.__campusWorld?.firstPerson || window.__campusDead) {
      if (wake) wake.mesh.visible = false;
      return;
    }
    if (glide > 0) {
      if (!wake) wake = makeWake(window.__campusMobKit);
      wakeTail = 0;
      wakePhase = 1-left/.36;
      wake.mesh.visible = true;
      wake.mesh.position.copy(root.position);
      wake.mesh.position.y += .81;
      wake.mesh.rotation.y = wakeYaw;
      drawWake(wakePhase,0);
    } else if (wake?.mesh.visible && !wakeTail) {
      // 停在脱离点让余风自然散掉，接跳时不把风环带到头顶。
      wakeTail = performance.now();
    }
  }
  window.__campusOnDash = function (yaw, stage) {
    wakeYaw = yaw;
    wakeStage = stage;
    wakeTail = 0;
    if (wake) wake.mesh.visible = false;
    if (flip) {
      restoreFlipLegs(flip);
      const angle = bodyWrap?.rotation.x || 0;
      flip = {exit:performance.now(), from:Math.atan2(Math.sin(angle),Math.cos(angle))};
    }
    window.__campusActionAudio?.play("flight");
  };

  // ────────── UI：按钮 + 快捷键 ──────────
  const CSS = `
  .sword-damage{position:fixed;z-index:3;pointer-events:none;opacity:0;font:900 21px/1 system-ui;
    white-space:nowrap;text-shadow:0 2px 2px #562019,1px 0 2px #562019,-1px 0 2px #562019}
  #sword-live{color:#7a1f2b;font-weight:700}
  #sword-live::before{content:"⚔ ";}
  #sword-touch-btn{display:none;position:fixed;right:calc(var(--rightEdge,16px) + 4px);
    bottom:calc(var(--bottomEdge,16px) + 128px);z-index:9;width:58px;height:58px;border-radius:50%;
    align-items:center;justify-content:center;font-size:24px;color:#fff;
    background:radial-gradient(circle at 35% 30%,#ff7a85,#a8122a);border:2px solid #ffd9de;
    box-shadow:0 4px 14px rgba(0,0,0,.4);touch-action:manipulation;user-select:none}
  #sword-live,#sword-touch-btn{touch-action:none;-webkit-touch-callout:none;user-select:none}
  #sword-charge{position:fixed;pointer-events:none;z-index:6;left:50%;top:74%;transform:translateX(-50%);
    padding:4px 0 7px;border-radius:6px;background:#142534dc;width:100px;color:#fff8da;
    font:bold 13px/18px system-ui;letter-spacing:2px;text-align:center;overflow:hidden}
  body.touchMode #sword-charge{top:76%}
  #sword-charge i{position:absolute;left:0;bottom:0;width:100%;height:3px;transform-origin:left;
    background:linear-gradient(90deg,#ed8b36,#fff7ac)}
  #sword-charge.full{box-shadow:0 0 0 1px #ffe49b,0 0 14px #fea8188a;color:#ffe59e}
  #sword-touch-btn:active{transform:scale(.93)}
  body.touchMode #sword-touch-btn{display:flex}`;

  function ensureUi() {
    if (document.getElementById("sword-style")) return;
    const style = document.createElement("style");
    style.id = "sword-style";
    style.textContent = CSS;
    document.head.appendChild(style);
    const btn = document.createElement("button");
    meter = document.createElement("div");
    meter.id = "sword-charge";
    meter.hidden = true;
    meter.innerHTML = "<span>蓄力</span><i></i>";
    document.body.appendChild(meter);
    btn.id = "sword-touch-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", "挥剑，长按松开重击");
    btn.textContent = "⚔";
    bindSwordButton(btn);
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
    btn.title = "左键或 J 连点三连击，长按 0.6 秒松开重击";
    bindSwordButton(btn);
    liveBar.appendChild(btn);
  }

  window.__campusSwordClick = function () {
    if (innerWidth <= innerHeight || document.body.classList.contains("touchMode")) return;
    if (document.getElementById("cover") || window.__campusWorld?.isCarMode?.()) return;
    // 第一人称水枪会把按键透传给转镜头逻辑，交给当前道具处理。
    if (document.body.matches(".fc-aiming,.bb-aiming") || window.__rocket?.isPlacing?.()) return;
    attack();
  };

  window.addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code !== "KeyJ") return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    e.preventDefault();
    press("J");
  });
  window.addEventListener("keyup", e => {
    if (e.code === "KeyJ") release("J");
  });

  function inputBlocked() {
    return document.hidden || window.__campusModeOpen || window.__defense?.placing || document.querySelector("dialog[open]") || window.__campusHealth?.isDead() ||
      window.__campusWorld?.isCarMode?.() || window.__rocket?.isPlacing?.() || document.body.matches(".fc-aiming,.bb-aiming") ||
      document.querySelector("#name-prompt,#teamPanel:not([hidden]),#touchMenu:not([hidden]),#liveCard:not([hidden]),#tourBox.map-expanded") ||
      document.activeElement?.matches("input,textarea,[contenteditable=true]");
  }

  // ────────── 主循环 ──────────
  let lastTs = performance.now();
  function tick(now) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    let active = weapon === "firecracker" && now - thrownAt < 450;
    const root = ownRoot();
    if (root && (swordRoot !== root || !swordGroup?.parent || swordHand !== findRightHand(root))) {
      ensureSword();
      active = true;
    }
    if (held) {
      updateHold(now);
      active = true;
    }
    if (swingStart) {
      if (now - swingStart - pauseOffset(now, lastStrike) >= RECOVER_MS) swingPose(now);
      active = true;
    }
    if (flip || bodyWrap?.rotation.x) {
      updateBodyMotion(now);
      active = true;
    }
    if (wake?.mesh.visible && (!root || !window.__campusWorld?.isWalking?.() || window.__campusDead)) {
      wake.mesh.visible = false;
      wakeTail = 0;
      active = true;
    }
    if (wakeTail) {
      const tail = Math.max(0,(now-wakeTail)/140);
      if (tail >= 1) {
        wake.mesh.visible = false;
        wakeTail = 0;
      } else drawWake(wakePhase,tail);
      active = true;
    }
    if (!swingStart && updateTrail(now)) active = true;
    if (effects.length) {
      updateEffects(now, dt);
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
