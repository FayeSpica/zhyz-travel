/*
 * 血量与伤害系统：
 *   - 满血 100；未名气体 2HP/s(每0.5s -1)、篮球 10/次、炸弹(鞭炮) 25/次；其余道具暂不扣血
 *   - 冰盾在场时所有伤害 ×0.5（向下取整，最低 1）
 *   - 8 秒未受伤后自然回血 4HP/s
 *   - HP 归零显示「你倒下了」，3 秒后满血复活
 *   - 顶部居中血条 + 受伤飘字 + 抖动
 */
(() => {
  "use strict";
  if (window.__campusHealth) return;

  const MAX_HP = 100;
  const REGEN_DELAY_MS = 8000;
  const REGEN_PER_S = 4;
  const RESPAWN_MS = 3000;

  let hp = MAX_HP;
  let dead = false;
  let lastDamageAt = 0;
  let respawnTimer = 0;
  let countTimer = 0;
  let deathPos = null;
  let deadCountEl = null;
  let barEl = null;
  let fillEl = null;
  let textEl = null;
  let deadEl = null;

  function ensureStyle() {
    if (document.getElementById("health-style")) return;
    const st = document.createElement("style");
    st.id = "health-style";
    st.textContent = `
      #campus-hp{position:fixed;left:50%;top:10%;transform:translate(-50%,-100%);z-index:1;
        display:flex;align-items:center;gap:8px;padding:6px 12px;border-radius:14px;
        background:rgba(6,30,40,.72);color:#eafff5;
        font:700 13px/1.2 "Microsoft YaHei UI","PingFang SC",sans-serif;
        backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);
        pointer-events:none;white-space:nowrap;opacity:0;transition:opacity .15s}
      #campus-hp .hp-heart{font-size:14px}
      #campus-hp .hp-track{position:relative;width:170px;height:10px;border-radius:6px;
        background:rgba(255,255,255,.18);overflow:hidden}
      #campus-hp .hp-fill{height:100%;width:100%;border-radius:6px;
        background:linear-gradient(90deg,#35c76e,#8cf27a);
        transition:width .25s ease,background .3s}
      #campus-hp.hp-mid .hp-fill{background:linear-gradient(90deg,#e9b52e,#ffe066)}
      #campus-hp.hp-low .hp-fill{background:linear-gradient(90deg,#ff4d3d,#ff7a5a);
        animation:hpPulse .8s ease-in-out infinite alternate}
      #campus-hp .hp-text{font-variant-numeric:tabular-nums;min-width:54px;text-align:right}
      #campus-hp.hp-shake{animation:hpShake .32s}
      #campus-hp .hp-float{position:absolute;left:50%;top:100%;transform:translate(-50%,0);
        margin-top:4px;font-size:18px;font-weight:900;color:#ff5a4a;
        text-shadow:0 1px 4px #000a;animation:hpFloat 1s ease-out forwards;pointer-events:none}
      @keyframes hpFloat{
        0%{opacity:1;transform:translate(-50%,0) scale(.8)}
        20%{transform:translate(-50%,-6px) scale(1.15)}
        100%{opacity:0;transform:translate(-50%,-26px) scale(1)}
      }
      @keyframes hpShake{
        0%,100%{transform:translate(-50%,-100%)}
        20%{transform:translate(calc(-50% - 4px),-100%)}
        40%{transform:translate(calc(-50% + 4px),-100%)}
        60%{transform:translate(calc(-50% - 3px),-100%)}
        80%{transform:translate(calc(-50% + 3px),-100%)}
      }
      @keyframes hpPulse{from{filter:brightness(.9)}to{filter:brightness(1.25)}}
      #campus-hp-dead{position:fixed;inset:0;z-index:340;display:none;
        flex-direction:column;gap:14px;align-items:center;justify-content:center;
        background:rgba(16,16,18,.68);pointer-events:none}
      #campus-hp-dead.show{display:flex;animation:hpDeadIn .35s ease}
      #campus-hp-dead .hp-dead-text{font:900 clamp(30px,6vw,58px)/1.2 "Microsoft YaHei UI","PingFang SC",sans-serif;
        color:#e6e6e6;letter-spacing:6px;text-shadow:0 2px 10px #000}
      #campus-hp-dead .hp-dead-count{font:700 18px/1.2 "Microsoft YaHei UI","PingFang SC",sans-serif;
        color:#bdbdbd;letter-spacing:2px}
      @keyframes hpDeadIn{from{opacity:0;transform:scale(1.3)}to{opacity:1;transform:scale(1)}}
      .campus-hp-remote{position:fixed;left:0;top:0;z-index:1;transform:translate(-50%,-100%);
        display:flex;flex-direction:column;align-items:center;gap:2px;pointer-events:none;
        opacity:0;transition:opacity .15s}
      .campus-hp-remote .hp-r-name{font:600 10px/1.1 "Microsoft YaHei UI","PingFang SC",sans-serif;
        color:#eaf7ff;text-shadow:0 1px 3px #000b;white-space:nowrap;max-width:120px;
        overflow:hidden;text-overflow:ellipsis}
      .campus-hp-remote .hp-r-track{width:64px;height:5px;border-radius:4px;
        background:rgba(0,0,0,.45);overflow:hidden}
      .campus-hp-remote .hp-r-fill{height:100%;width:100%;border-radius:4px;
        background:linear-gradient(90deg,#35c76e,#8cf27a);transition:width .2s}
      @media (orientation:portrait),(max-width:630px){
        #campus-hp{padding:4px 8px;gap:5px;font-size:11px;border-radius:10px}
        #campus-hp .hp-heart{font-size:11px}
        #campus-hp .hp-track{width:92px;height:7px}
        #campus-hp .hp-text{min-width:40px;font-size:11px}
      }
      #campus-heal-fx{position:fixed;inset:0;z-index:3;pointer-events:none;overflow:hidden}
      .campus-heal-cross{position:absolute;bottom:-30px;width:var(--s,16px);height:var(--s,16px);
        color:#4ade80;filter:drop-shadow(0 0 6px rgba(74,222,128,.9));
        opacity:0;animation:campusHealRise var(--dur,1900ms) ease-out var(--delay,0ms) forwards}
      .campus-heal-cross::before,.campus-heal-cross::after{content:"";position:absolute;background:currentColor;border-radius:2px}
      .campus-heal-cross::before{left:50%;top:0;width:32%;height:100%;transform:translateX(-50%)}
      .campus-heal-cross::after{top:50%;left:0;height:32%;width:100%;transform:translateY(-50%)}
      @keyframes campusHealRise{
        0%{opacity:0;transform:translate(0,0) scale(.55) rotate(0deg)}
        12%{opacity:.95}
        70%{opacity:.8}
        100%{opacity:0;transform:translate(var(--dx,0px),calc(-100vh - 40px)) scale(1.15) rotate(25deg)}
      }
    `;
    document.head.appendChild(st);
  }

  let posLoop = false;
  const remoteHp = new Map();
  const remoteEls = new Map();
  let net = null;
  let lastSentHp = -1;
  let lastSentAt = 0;
  function getNet() {
    if (!net && window.__campusNet) {
      net = window.__campusNet.connect("fun");
      net.onmessage = (ev) => {
        try {
          const d = JSON.parse(ev.data);
          if (Array.isArray(d) && d[0] === "hp") {
            remoteHp.set(d[1], { name: String(d[2] || ""), hp: Number(d[3]) || 0,
              max: remoteHp.get(d[1])?.max || 100 });
          } else if (Array.isArray(d) && d[0] === "list") {
            for (const entry of d[1]) {
              if (entry[5] === "zombie" && entry[8] > 0)
                remoteHp.set(entry[0], {name: entry[1], hp: entry[7], max: entry[8]});
            }
          }
        } catch (e) {}
      };
    }
    return net;
  }
  function sendHp(force) {
    try {
      const n = getNet();
      if (!n) return;
      const now = performance.now();
      const v = Math.round(hp);
      if (!force && now - lastSentAt < 150) return;
      if (!force && lastSentHp === v) return;
      lastSentHp = v;
      lastSentAt = now;
      n.send(JSON.stringify(["hp", v]));
    } catch (e) {}
  }
  function hpGradient(pct) {
    if (pct <= 30) return "linear-gradient(90deg,#ff4d3d,#ff7a5a)";
    if (pct <= 60) return "linear-gradient(90deg,#e9b52e,#ffe066)";
    return "linear-gradient(90deg,#35c76e,#8cf27a)";
  }
  function createRemoteBar() {
    const el = document.createElement("div");
    el.className = "campus-hp-remote";
    el.innerHTML = '<span class="hp-r-name"></span><div class="hp-r-track"><div class="hp-r-fill"></div></div>';
    document.body.appendChild(el);
    el._name = el.querySelector(".hp-r-name");
    el._fill = el.querySelector(".hp-r-fill");
    return el;
  }
  function updateRemoteBars() {
    try {
      const world = window.__campusWorld;
      if (!world || !world.getRemotePlayers) return;
      const players = world.getRemotePlayers();
      let me = null;
      try { me = world.getPlayer ? world.getPlayer() : null; } catch (e) {}
      const mx = me && me.position ? me.position[0] : null;
      const my = me && me.position ? me.position[1] : null;
      const mz = me && me.position ? me.position[2] : null;
      const alive = new Set();
      for (const rp of players) {
        const id = rp[4];
        if (id === undefined) continue;
        const info = remoteHp.get(id);
        if (!info) continue;
        const zombie = rp[6] === "zombie";
        const mob = zombie && world.getRemoteGroup(id);
        if (zombie && (!mob?.visible || info.hp <= 0)) continue;
        // 姜诗有独立倒地动作，人物才需要平躺。
        if (!zombie) {
          const grp = world.getRemoteGroup?.(id);
          if (grp?.rotation) {
            const wx = info.hp <= 0 ? -Math.PI / 2 : 0;
            if (Math.abs((grp.rotation.x || 0) - wx) > 0.01) {
              grp.rotation.x = wx;
              try { window.__campusRequestRender && window.__campusRequestRender(); } catch (e) {}
              window.setTimeout(() => { try { window.__campusRequestRender && window.__campusRequestRender(); } catch (e) {} }, 60);
            }
          }
        }
        if (mx !== null && Math.abs(rp[1] - my) > 8) continue;
        if (mx !== null && Math.hypot(rp[0] - mx, rp[2] - mz) > 30) continue;
        let screen = null;
        try {
          screen = zombie ? world.project(mob.position.x, mob.position.y + mob.userData.barHeight, mob.position.z)
                          : world.project(rp[0], rp[1] + 1.75, rp[2]);
        } catch (e) {}
        if (!screen || !screen.visible) continue;
        let el = remoteEls.get(id);
        if (!el) { el = createRemoteBar(); remoteEls.set(id, el); }
        el.style.left = screen.x.toFixed(1) + "px";
        el.style.top = screen.y.toFixed(1) + "px";
        el.style.opacity = "1";
        const name = rp[5] || info.name || "玩家";
        if (el._name.textContent !== name) el._name.textContent = name;
        const pct = Math.max(0, Math.min(100, info.hp * 100 / info.max));
        if (el._hp !== pct) {
          el._hp = pct;
          el._fill.style.width = pct + "%";
          el._fill.style.background = hpGradient(pct);
        }
        alive.add(id);
      }
      for (const [id, el] of remoteEls) {
        if (!alive.has(id)) { el.remove(); remoteEls.delete(id); }
      }
    } catch (e) {}
  }
  function updateBarPosition() {
    try {
      if (!barEl) return;
      let screen = null;
      const world = window.__campusWorld;
      const p = world && world.getPlayer ? world.getPlayer() : null;
      if (p && p.position && world.project) {
        let headH = 1.45;
        try {
          const m = window.__firecracker?.modelMetrics?.();
          if (m && Number.isFinite(m.height) && m.height > 0.2) headH = (m.bottom || 0) + m.height;
        } catch (e) {}
        screen = world.project(p.position[0], p.position[1] + headH + 0.35, p.position[2]);
      }
      if (screen && screen.visible) {
        barEl.style.left = screen.x.toFixed(1) + "px";
        barEl.style.top = screen.y.toFixed(1) + "px";
        barEl.style.opacity = "1";
      } else {
        barEl.style.opacity = "0";
      }
    } catch (e) {}
    updateRemoteBars();
    window.requestAnimationFrame(updateBarPosition);
  }

  function ensureDom() {
    if (barEl && barEl.isConnected) return;
    ensureStyle();
    barEl = document.createElement("div");
    barEl.id = "campus-hp";
    barEl.innerHTML =
      '<span class="hp-heart" aria-hidden="true">❤️</span>' +
      '<div class="hp-track"><div class="hp-fill"></div></div>' +
      '<span class="hp-text">100/100</span>';
    document.body.appendChild(barEl);
    fillEl = barEl.querySelector(".hp-fill");
    textEl = barEl.querySelector(".hp-text");
    deadEl = document.createElement("div");
    deadEl.id = "campus-hp-dead";
    deadEl.innerHTML = '<div class="hp-dead-text">你倒下了</div><div class="hp-dead-count"></div>';
    deadCountEl = deadEl.querySelector(".hp-dead-count");
    document.body.appendChild(deadEl);
    updateUI();
    if (!posLoop) { posLoop = true; window.requestAnimationFrame(updateBarPosition); }
  }

  function updateUI() {
    if (!barEl) return;
    const pct = Math.max(0, Math.min(100, (hp / MAX_HP) * 100));
    if (fillEl) fillEl.style.width = pct + "%";
    if (textEl) textEl.textContent = Math.max(0, Math.round(hp)) + "/" + MAX_HP;
    barEl.classList.toggle("hp-mid", pct > 30 && pct <= 60);
    barEl.classList.toggle("hp-low", pct <= 30);
  }

  function showFloat(text, shielded) {
    if (!barEl) return;
    const el = document.createElement("div");
    el.className = "hp-float";
    el.textContent = (shielded ? "🛡" : "") + text;
    barEl.appendChild(el);
    window.setTimeout(() => { if (el.isConnected) el.remove(); }, 1000);
  }

  function shake() {
    if (!barEl) return;
    barEl.classList.remove("hp-shake");
    void barEl.offsetWidth;
    barEl.classList.add("hp-shake");
    window.setTimeout(() => barEl && barEl.classList.remove("hp-shake"), 340);
  }

  function isTeammate(attackerName) {
    try {
      const team = window.__campusTeam;
      if (!team || !Array.isArray(team.memberNames) || !attackerName) return false;
      const ownName = document.getElementById("liveName")?.textContent?.trim() || "";
      if (attackerName === ownName) return false;
      return team.memberNames.includes(attackerName);
    } catch (e) {
      return false;
    }
  }

  function damage(amount, source, attackerName) {
    ensureDom();
    if (dead) return 0;
    if (isTeammate(attackerName)) return 0;
    let dmg = Number(amount);
    if (!Number.isFinite(dmg) || dmg <= 0) return 0;
    let shielded = false;
    try {
      if (window.__iceShield && typeof window.__iceShield.isActive === "function" && window.__iceShield.isActive()) {
        dmg = Math.max(1, Math.floor(dmg * 0.5));
        shielded = true;
      }
    } catch (e) {}
    hp = Math.max(0, hp - dmg);
    lastDamageAt = performance.now();
    updateUI();
    sendHp(true);
    showFloat("-" + dmg, shielded);
    shake();
    if (hp <= 0 && !dead) enterDeath(attackerName);
    return dmg;
  }

  function startDeathCountdown() {
    window.clearInterval(countTimer);
    const start = performance.now();
    const render = () => {
      const remain = Math.max(0, RESPAWN_MS - (performance.now() - start));
      const sec = Math.max(0, Math.ceil(remain / 1000));
      if (deadCountEl) deadCountEl.textContent = sec + " 秒后复活";
    };
    render();
    countTimer = window.setInterval(render, 200);
  }

  function enterDeath(attackerName) {
    dead = true;
    window.__campusDead = true;
    window.__campusHands?.cancel();
    window.__campusDesktop?.release();
    try {
      const ownName = document.getElementById("liveName")?.textContent?.trim() || "";
      if (attackerName && typeof attackerName === "string" && attackerName !== ownName) {
        const n = getNet();
        if (n) n.send(JSON.stringify(["kill", attackerName.slice(0, 24)]));
      }
    } catch (e) {}
    try {
      const p = window.__campusWorld && window.__campusWorld.getPlayer && window.__campusWorld.getPlayer();
      if (p && p.position) deathPos = [p.position[0], p.position[1], p.position[2]];
    } catch (e) {}
    try {
      const r = window.__campusWorld && window.__campusWorld.getActorRoot && window.__campusWorld.getActorRoot();
      if (r) { r.rotation.set(-Math.PI / 2, r.rotation.y, 0); }
    } catch (e) {}
    try { window.__campusRequestRender && window.__campusRequestRender(); } catch (e) {}
    window.setTimeout(() => { try { window.__campusRequestRender && window.__campusRequestRender(); } catch (e) {} }, 80);
    if (deadEl) deadEl.classList.add("show");
    startDeathCountdown();
    window.clearTimeout(respawnTimer);
    respawnTimer = window.setTimeout(revive, RESPAWN_MS);
  }

  function revive() {
    window.clearTimeout(respawnTimer);
    window.clearInterval(countTimer);
    hp = MAX_HP;
    dead = false;
    window.__campusDead = false;
    if (deadEl) deadEl.classList.remove("show");
    try {
      const r = window.__campusWorld && window.__campusWorld.getActorRoot && window.__campusWorld.getActorRoot();
      if (r) { r.rotation.x = 0; r.rotation.z = 0; }
    } catch (e) {}
    try {
      const pos = deathPos;
      if (pos && window.__campusWorld && window.__campusWorld.teleportPlayer) {
        const ang = Math.random() * Math.PI * 2;
        // 死亡点 5m 范围内；sqrt 采样使距离越远概率越大（密度随距离线性递增）
        const rad = 5 * Math.sqrt(Math.random());
        const nx = pos[0] + Math.cos(ang) * rad;
        const nz = pos[2] + Math.sin(ang) * rad;
        window.__campusWorld.teleportPlayer(nx, nz);
        window.__campusRequestRender && window.__campusRequestRender();
        window.setTimeout(() => { try { window.__campusRequestRender && window.__campusRequestRender(); } catch (e) {} }, 80);
      }
    } catch (e) {}
    deathPos = null;
    updateUI();
    sendHp(true);
  }

  function reset() {
    window.clearTimeout(respawnTimer);
    window.clearInterval(countTimer);
    hp = MAX_HP;
    dead = false;
    window.__campusDead = false;
    if (deadEl) deadEl.classList.remove("show");
    try {
      const r = window.__campusWorld && window.__campusWorld.getActorRoot && window.__campusWorld.getActorRoot();
      if (r) { r.rotation.x = 0; r.rotation.z = 0; }
    } catch (e) {}
    updateUI();
    sendHp(true);
  }

  // 队伍基地圈内判定：站在自己队伍基地圈内快速回血（20 HP/s）
  function inTeamBase() {
    try {
      const t = window.__campusTeam;
      const base = t && t.base;
      if (!base) return false;
      const p = window.__campusWorld && window.__campusWorld.getPlayer && window.__campusWorld.getPlayer();
      if (!p || !p.position) return false;
      const dx = p.position[0] - Number(base.x);
      const dz = p.position[2] - Number(base.z);
      const r = Number(base.r) || 6;
      return dx * dx + dz * dz <= r * r;
    } catch (e) {
      return false;
    }
  }

  // 基地回血特效：屏幕自底向上漂浮小十字
  let healFxLayer = null;
  function ensureHealFx() {
    ensureDom();
    if (!healFxLayer || !healFxLayer.isConnected) {
      healFxLayer = document.createElement("div");
      healFxLayer.id = "campus-heal-fx";
      document.body.appendChild(healFxLayer);
    }
    return healFxLayer;
  }
  function spawnBaseHealFx(count) {
    try {
      const layer = ensureHealFx();
      for (let i = 0; i < count; i++) {
        const cross = document.createElement("div");
        cross.className = "campus-heal-cross";
        const size = 10 + Math.round(Math.random() * 16);
        const dur = 1500 + Math.round(Math.random() * 900);
        const delay = Math.round(Math.random() * 260);
        const dx = Math.round((Math.random() * 2 - 1) * 60);
        cross.style.left = (3 + Math.random() * 94) + "%";
        cross.style.setProperty("--s", size + "px");
        cross.style.setProperty("--dur", dur + "ms");
        cross.style.setProperty("--delay", delay + "ms");
        cross.style.setProperty("--dx", dx + "px");
        layer.appendChild(cross);
        window.setTimeout(() => { if (cross.isConnected) cross.remove(); }, dur + delay + 120);
      }
    } catch (e) {}
  }

  // 自然回血 / 基地快速回血（基地内 20 HP/s，每 0.5s +10；平时 4 HP/s，每 0.5s +2）
  window.setInterval(() => {
    if (dead) return;
    if (hp >= MAX_HP) return;
    if (inTeamBase()) {
      hp = Math.min(MAX_HP, hp + 10);
      updateUI();
      sendHp();
      spawnBaseHealFx(14);
      return;
    }
    if (performance.now() - lastDamageAt < REGEN_DELAY_MS) return;
    hp = Math.min(MAX_HP, hp + REGEN_PER_S / 2);
    updateUI();
    sendHp();
  }, 500);

  // 炸弹（鞭炮）击退命中 → 扣血 25
  function wrapKnockback() {
    if (window.__campusKnockback && !window.__campusKnockback.__healthWrapped) {
      const orig = window.__campusKnockback;
      const wrapped = function () {
        const attacker = (arguments && arguments[4]) || "";
        if (isTeammate(attacker)) return;
        try { orig.apply(this, arguments); } catch (e) {}
        damage(25, "bomb", attacker);
      };
      wrapped.__healthWrapped = true;
      window.__campusKnockback = wrapped;
    }
  }
  window.setInterval(wrapKnockback, 500);
  wrapKnockback();
  window.addEventListener("DOMContentLoaded", ensureDom);
  if (document.readyState !== "loading") ensureDom();

  getNet();
  window.setInterval(getNet, 1000);
  window.setInterval(() => sendHp(true), 3000);
  window.__campusHealth = {
    MAX_HP,
    damage,
    reset,
    get: () => hp,
    isDead: () => dead,
  };
})();
