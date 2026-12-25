// Tower actions use the weapon reticle, including while the mouse is captured.
(() => {
  "use strict";
  const hud = document.getElementById("df");
  const panel = document.createElement("div");
  panel.id = "dfTowerFocus";
  panel.hidden = true;
  panel.setAttribute("role", "status");
  panel.innerHTML = `
    <strong></strong><small></small>
    <span><kbd data-code="KeyE">E</kbd><b></b></span>
    <span><kbd data-code="KeyM">M</kbd>移动</span>
    <span><kbd data-code="KeyX">X</kbd><b>拆除</b></span>
    <div class="dfUpStats"></div>`;
  const [name, level, upgrade, , remove, stats] = panel.children;
  const style = document.createElement("style");
  style.textContent = `
    #dfTowerFocus{
      left:50%;top:calc(var(--dfSight,43%) + 46px);transform:translateX(-50%);display:grid;align-items:center;
      grid-template-columns:repeat(5,auto);gap:6px 13px;white-space:nowrap;padding:8px 14px;background:var(--dfPanel);border:1px solid #bbecff42;
      border-left:3px solid var(--grade);border-radius:5px;box-shadow:0 4px 16px #02131d52;
      pointer-events:none;font-variant-numeric:tabular-nums}
    #dfTowerFocus .dfUpStats{grid-column:1/-1;border-top:1px solid #bbecff24;padding-top:4px}
    #dfTowerFocus strong{color:var(--grade);letter-spacing:.04em}
    #dfTowerFocus small{margin-left:-7px;color:var(--grade);font:700 12px/1.6 system-ui;
      padding-right:11px;border-right:1px solid #bbecff42}
    #dfTowerFocus>span{display:flex;align-items:center;gap:5px}
    #dfTowerFocus b{font-weight:600}
    #dfTowerFocus kbd{box-sizing:border-box;background:#e4f7ff12;line-height:16px;color:var(--dfGold)}
    #dfTowerFocus .unavailable{color:#adbbc7}
    #dfTowerFocus .confirm{color:#ffac92}
    #dfTowerFocus .confirm kbd{color:#24130d;border-color:#ffccb4;background:#ffac92}
    @media(max-height:560px),(max-width:990px){
      #dfTowerFocus{top:calc(var(--dfSight,43%) + 32px);font-size:12px;padding:5px 10px;gap:3px 10px}
      #dfTowerFocus:not([hidden])~#dfNotice{top:calc(var(--dfSight,43%) + 99px)}
    }
    @media(max-width:990px){
      #df:has(#dfTowerFocus:not([hidden])) #dfIntel ul{display:none}
    }`;
  document.head.append(style);
  hud.insertBefore(panel, document.getElementById("dfNotice"));

  let target, world, state, config, actions, nextCheck = 0, confirmUntil = 0;
  // Tops in model metres. A retracted spike bed is much lower than a turret head.
  const heights = [1.9, 2.5, 2, 2.1, 1.9, 2, 2.8, 2.7, 1.9, 2.1, 2.8, 2.4, 2, 2.1, .34];

  function entry(ray, tower, unit, limit) {
    const [,kind,,p] = tower;
    const half = (kind === 14 ? 1 : .86) * unit;
    let lo = 0, hi = limit;
    for (let axis = 0; axis < 3; axis++) {
      const offset = p[axis] - ray.origin[axis], direction = ray.direction[axis];
      const low = offset - (axis === 1 ? 0 : half);
      const high = offset + (axis === 1 ? heights[kind] * unit : half);
      if (Math.abs(direction) < 1e-7) {
        if (low > 0 || high < 0) return Infinity;
        continue;
      }
      const a = low / direction, b = high / direction;
      lo = Math.max(lo, Math.min(a,b));
      hi = Math.min(hi, Math.max(a,b));
      if (lo > hi) return Infinity;
    }
    // A camera inside a tower is not targeting that tower through its back.
    return lo > 0 ? lo : Infinity;
  }

  function pick(pos) {
    const unit = config.unit, range2 = (10 * unit) ** 2;
    let ray, nearest, depth = Infinity;
    for (const tower of state.towers) {
      const p = tower[3], dx = pos[0]-p[0], dy = pos[1]-p[1], dz = pos[2]-p[2];
      if (dx*dx + dy*dy + dz*dz > range2) continue;
      ray ||= world.aimRay(innerWidth * .5, innerHeight * window.__defense.sight);
      if (!ray) return;
      const hit = entry(ray, tower, unit, depth);
      if (hit < depth) {
        depth = hit;
        nearest = tower;
      }
    }
    if (!nearest || !(world.sightDistance(ray,depth) >= depth - .015)) return;
    // An offset third-person camera may peek around a corner the player cannot reach through.
    const origin = [pos[0], pos[1] + 1.1 * unit, pos[2]];
    const direction = ray.origin.map((v,i) => v + ray.direction[i] * depth - origin[i]);
    const distance = Math.hypot(...direction);
    if (distance < .02) return nearest;
    for (let i=0; i<3; i++) direction[i] /= distance;
    if (world.sightDistance({origin,direction},distance) >= distance - .015) return nearest;
  }

  function same(a,b) {
    return a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] &&
      a[3].every((v,i) => v === b[3][i]);
  }
  function cost() {
    return config.towers[target[1]][0] + target[2] * 20;
  }
  function paint() {
    const [,kind,tier] = target;
    name.textContent = window.__defenseStore.names[kind];
    panel.dataset.tier = tier;
    level.textContent = "Lv." + tier;
    stats.innerHTML = window.__defenseStore.towerStats(config,kind,tier);
    const maxed = tier >= 3, poor = !state.unlimited && state.cash < cost();
    upgrade.classList.toggle("unavailable", maxed || poor);
    upgrade.firstElementChild.hidden = maxed || poor;
    upgrade.lastElementChild.textContent = maxed ? "已满级" : poor ? "补给不足" :
      state.unlimited ? "升级" : "升级 · " + cost();
    remove.classList.toggle("confirm", !!confirmUntil);
    remove.lastElementChild.textContent = confirmUntil ? "再按一次拆除" : "拆除";
    panel.hidden = false;
  }
  function clear() {
    if (target) {
      actions.focus(null);
      panel.hidden = true;
    }
    target = actions = world = state = config = null;
    nextCheck = confirmUntil = 0;
  }
  function frame(now,w,pos,s,c,callbacks) {
    if (!s?.towers?.length || s.phase === "lost") {
      if (target) clear();
      return;
    }
    const changed = s.towers !== state?.towers;
    const repaint = s.unlimited !== state?.unlimited || (!s.unlimited && s.cash !== state?.cash);
    world = w;
    state = s;
    config = c;
    actions = callbacks;
    if (!changed && !repaint && now < nextCheck) return;
    nextCheck = now + 50;
    const hit = pick(pos);
    if (!hit) {
      if (target) clear();
      return;
    }
    if (!same(target,hit)) {
      target = hit;
      confirmUntil = 0;
      actions.focus(hit[0]);
    } else if (confirmUntil && now >= confirmUntil) {
      confirmUntil = 0;
    } else if (!repaint) return;
    paint();
  }
  window.addEventListener("keydown", e => {
    if (!target || (e.code !== "KeyE" && e.code !== "KeyM" && e.code !== "KeyX") ||
        e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.defaultPrevented ||
        e.target?.closest?.("input,textarea,select,[contenteditable=true]")) return;
    if (!window.__defense?.active || window.__defense.placing || window.__campusModeOpen ||
        window.__campusDead || document.hidden || !world.isWalking() ||
        document.querySelector("dialog[open],#cover,#name-prompt,#liveCard:not([hidden]),#tourBox.map-expanded")) return clear();
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    // Recast on keydown; even fast camera movement must not confirm a previous tower.
    const pos = world.getPlayer()?.position;
    if (!pos || !same(target,pick(pos))) return clear();
    const [id,,tier] = target, run = actions;
    if (e.code === "KeyX") {
      const now = performance.now();
      if (now >= confirmUntil) {
        confirmUntil = now + 1800;
        return paint();
      }
      clear();
      run.remove(id);
    } else if (e.code === "KeyM") {
      clear();
      run.relocate(id);
    } else if (tier < 3 && (state.unlimited || state.cash >= cost())) {
      clear();
      run.upgrade(id,tier);
    } else if (confirmUntil) {
      confirmUntil = 0;
      paint();
    }
  },true);
  window.addEventListener("blur",clear);
  document.addEventListener("visibilitychange",clear);
  window.__defenseInteract = {frame,clear};
})();
