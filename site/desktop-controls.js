/* 电脑横屏步行。优先原生指针锁，浏览器拒绝时只跟随画布内的鼠标移动。 */
// Run before the walking controls. Their normal Escape handler exits the 3D view.
window.addEventListener("keydown", e => {
  if (window.__defense?.active) window.__defenseMenu?.keydown(e);
}, true);

window.__initDesktopLook = function (canvas, look, resetDrag) {
  const button = document.getElementById("mouseLook");
  const body = document.body;
  const weapons = ["sword", "firecracker", "empty"];
  const names = ["青霜剑", "鞭炮", "空手"];
  const style = document.createElement("style");
  style.textContent = `
    body.walking:not(.touchMode):not(.fc-aiming):not(.bb-aiming) #campusLive .fc-current-weapon{outline:0;box-shadow:none}
    body.walking:not(.touchMode) #campusLive .bar .hand-active{outline:2px solid #ffe699;outline-offset:1px}
    #stage canvas.mouse-follow{cursor:none!important}
    #characterActions #mouseLook{white-space:nowrap;color:#bcebe8;font-size:12px}
    #characterActions #mouseLook[aria-pressed=true]{background:#235969;color:white}
    #weaponDial{position:fixed;left:min(73%,calc(100% - 134px));top:50%;z-index:55;pointer-events:none;
      width:clamp(180px,36vh,248px);aspect-ratio:1;border-radius:50%;opacity:0;visibility:hidden;
      color:white;transform:translate(-50%,-50%) scale(.9);transition:opacity .13s,transform .14s,visibility .14s;
      background:repeating-conic-gradient(from -60deg,#ffffff70 0deg 1deg,transparent 1deg 120deg),
        conic-gradient(from var(--start),#146f74ee 0deg 120deg,#0b2035e8 120deg 360deg);
      box-shadow:0 6px 28px #06172855,inset 0 0 0 2px #ceeff680;isolation:isolate}
    #weaponDial.open{visibility:visible;opacity:1;transform:translate(-50%,-50%)}
    #weaponDial:before{content:"";position:absolute;inset:0;border-radius:50%;
      background:conic-gradient(from var(--start),#ffda80 0deg 120deg,transparent 120deg);
      mask:radial-gradient(closest-side,transparent 94%,black 95%)}
    #weaponDial svg{position:absolute;width:18%;height:18%;transform:translate(-50%,-50%);
      stroke:currentColor;stroke-width:2;fill:none;stroke-linecap:round;stroke-linejoin:round}
    #weaponDial .chosen{color:#ffe198;filter:drop-shadow(0 0 5px #ffd26085)}
    #weaponDial b{position:absolute;inset:29%;display:grid;place-content:center;border-radius:50%;
      text-align:center;background:#102639;border:1px solid #fff6;font-size:16px;color:#fff5d7}
    #weaponDial b:after{content:attr(data-hint);font:11px/1.8 system-ui;color:#b5cdc9}
    #lookDot{position:fixed;pointer-events:none;z-index:2;top:50%;left:50%;transform:translate(-50%,-50%);
      width:5px;height:5px;border-radius:50%;background:#fffe;box-shadow:0 0 0 1px #14354499,0 1px 4px #0006}
    #lookDot[hidden],#mouseLook[hidden]{display:none!important}
    @media(prefers-reduced-motion:reduce){#weaponDial{transition:none}}
  `;
  document.head.append(style);
  const dial = document.createElement("div");
  dial.id = "weaponDial";
  dial.setAttribute("role", "status");
  dial.innerHTML = `<svg style="left:50%;top:15%" viewBox="0 0 40 40"><path d="M14 25 30 5l6-1-1 7-20 16m-7-7 12 12M5 35l8-9m-10 7 4 4M32 9 17 24"/></svg>
    <svg style="left:80%;top:67%" viewBox="0 0 40 40"><g transform="rotate(25 20 20)"><rect x="12" y="10" width="15" height="26" rx="2"/><path d="M12 15h15M12 31h15M20 10Q17 4 24 4m4 1 4-2m-4 5 3 2M16 23l4-4 4 4-4 4Z"/></g></svg>
    <svg style="left:20%;top:67%" viewBox="0 0 40 40"><path d="M12 21V9a2.5 2.5 0 0 1 5 0v9-13a2.5 2.5 0 0 1 5 0v13-11a2.5 2.5 0 0 1 5 0v12-8a2.5 2.5 0 0 1 5 0v13c0 13-14 17-21 8L4 21c-2-4 2-6 5-3l5 6q6 0 8 5"/></svg><b></b>`;
  const dot = document.createElement("i");
  dot.id = "lookDot";
  dot.hidden = true;
  body.append(dial, dot);
  let hideTimer, readyTimer, waveReady = 0, pending = false, tried = false;
  let lastWheel = 0, lastSign = 0, lastDelta = 0, wheelDelta = 0, lastStep = 0;
  let follow = false, nativeLock = false;
  const locked = () => follow || document.pointerLockElement === canvas;
  const desktop = () => innerWidth > innerHeight && !body.classList.contains("touchMode");
  const canSwitch = () => body.classList.contains("walking") && !document.hidden &&
    !window.__campusDead && !window.__campusModeOpen && !window.__campusWorld?.isCarMode?.() &&
    !document.querySelector("#cover,#name-prompt,#liveCard:not([hidden]),#touchMenu:not([hidden]),#tourBox.map-expanded,#teamPanel:not([hidden]),dialog[open]") &&
    !document.activeElement?.matches("input,textarea,select,[contenteditable=true]");
  const available = () => desktop() && canSwitch() && !window.__rocket?.isPlacing?.() &&
    !body.matches(".fc-aiming,.bb-aiming");
  const weapon = () => window.__campusHands?.weapon || "sword";
  function cycle(step) {
    if (window.__defense?.active) return window.__defense.cycle(step);
    if (!window.__campusHands) return;
    window.__rocket?.cancel?.();
    window.__basketball?.cancelAim?.();
    window.__gas?.stop?.();
    window.__firecracker?.cancelAim?.();
    window.__campusHands.select(weapons[(weapons.indexOf(weapon()) + step + weapons.length) % weapons.length]);
    showDial();
  }

  function showDial() {
    const index = weapons.indexOf(weapon());
    dial.style.setProperty("--start", (index * 120 - 60) + "deg");
    dial.querySelector("b").textContent = names[index];
    dial.querySelector("b").dataset.hint = (window.__keyLabel?.("KeyQ") || "Q") + " / 滚轮";
    dial.querySelectorAll("svg").forEach((icon, i) => icon.classList.toggle("chosen", i === index));
    dial.classList.add("open");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => dial.classList.remove("open"), 880);
  }

  function refresh() {
    const active = locked();
    button.hidden = !desktop();
    canvas.classList.toggle("mouse-follow", follow);
    button.setAttribute("aria-pressed", String(active));
    dot.hidden = !active;
    clearTimeout(readyTimer);
    const remaining = Math.ceil((waveReady - performance.now()) / 1000);
    const item = weapon() === "sword" ? (remaining > 0 ? "剑气 " + remaining + "s" : "右键剑气") :
      window.__defense?.active ? (window.__defense.gun === 4 ? "左键投掷" : "右键精瞄") : names[weapons.indexOf(weapon())];
    const lookKey = window.__keyLabel?.("KeyL") || "L";
    button.textContent = active ? item + " · Esc 释放" : "鼠标视角 " + lookKey;
    button.title = "鼠标环视（" + lookKey + "） · 滚轮换武器 · Shift + 滚轮缩放";
    if (remaining > 0 && active) readyTimer = setTimeout(refresh, 1000);
    for (const [id,kind] of [["firecracker-live","firecracker"],["sword-live","sword"]]) {
      document.getElementById(id)?.classList.toggle("hand-active",weapon() === kind);
    }
    window.__firecracker?.setWheelAim(active && weapon() === "firecracker");
  }
  function release() {
    window.__defenseADS?.release();
    window.__campusHands?.cancel("mouse");
    pending = false;
    dial.classList.remove("open");
    if (follow) {
      follow = false;
      refresh();
    }
    // Only a browser-initiated unlock may stand in for an unseen Escape.
    nativeLock = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }
  function failed() {
    if (!pending) return;
    pending = false;
    if (!available()) return;
    follow = true;
    resetDrag();
    refresh();
  }
  function capture() {
    if (!available() || follow || pending || document.pointerLockElement) return;
    tried = pending = true;
    canvas.focus({preventScroll:true});
    try { canvas.requestPointerLock()?.catch(failed); } catch { failed(); }
  }
  document.addEventListener("pointerlockerror", failed);
  document.addEventListener("pointerlockchange", () => {
    resetDrag();
    const lost = nativeLock && !document.pointerLockElement;
    nativeLock = document.pointerLockElement === canvas;
    if (document.pointerLockElement === canvas && (!pending || !available())) { release(); return; }
    pending = false;
    if (!locked()) {
      if (lost && window.__defense?.active) window.__defenseMenu?.unlocked();
      window.__defenseADS?.release();
      window.__campusHands?.cancel("mouse");
      dial.classList.remove("open");
    }
    refresh();
  });
  function check() {
    if ((locked() || pending) && !available()) release();
  }
  const observer = new MutationObserver(check);
  observer.observe(body, {attributes:true,attributeFilter:["class"],childList:true});
  for (const id of ["liveCard","tourBox","teamPanel","modeSelectModal","campus-hp-dead","rocket-live","assetPopup"]) {
    const el = document.getElementById(id);
    if (el) observer.observe(el, {attributes:true,attributeFilter:["hidden","class","open"]});
  }
  window.addEventListener("resize", () => { check(); refresh(); });
  window.addEventListener("blur", release);
  window.addEventListener("campus-keybindings-change", refresh);
  document.addEventListener("visibilitychange", check);
  document.addEventListener("focusin", check);
  button.addEventListener("click", () => locked() ? release() : capture());
  window.addEventListener("keydown", e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === "KeyQ" && canSwitch()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) cycle(1);
      return;
    }
    if (e.repeat) {
      if (e.code === "Escape") e.stopImmediatePropagation();
      return;
    }
    if (e.code === "Escape" && window.__defense?.active && window.__defenseMenu) return;
    if (locked() && ["Escape","Tab","KeyL"].includes(e.code)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      release();
    } else if (e.code === "KeyL" || (!tried && ["KeyW","KeyA","KeyS","KeyD"].includes(e.code))) {
      capture();
    }
  }, true);
  document.addEventListener("mousemove", e => {
    if (!locked() || (follow && e.target !== canvas)) return;
    const ads = window.__defense?.active && window.__defenseADS;
    const scale = ads?.sensitivity || 1;
    if (e.movementX || e.movementY) look(e.movementX * scale, e.movementY * scale);
  });
  canvas.addEventListener("pointerleave", e => {
    if (follow && e.pointerType === "mouse") release();
  });
  canvas.addEventListener("contextmenu", e => {
    if (window.__defense?.active && desktop()) e.preventDefault();
  }, true);
  let dragStart;
  canvas.addEventListener("pointerdown", e => {
    if (e.pointerType !== "mouse" || e.ctrlKey || !available()) return;
    // Keep compatibility mouse events for button chords. Pointer events alone
    // only report down for the first button and up for the last.
    if (e.button === 2 && window.__defenseADS?.start()) {
      // Keep mouse events for held ADS chords, suppress native right-click for the toggle.
      if (window.__defense.gun === 6) e.preventDefault();
      e.stopImmediatePropagation();
      if (!locked()) capture();
      return;
    }
    if (e.button === 0 && window.__defense?.active) window.__defense.press();
    else if (e.button === 0 && weapon() === "sword") window.__campusHands?.press("mouse");
    if (!locked()) {
      if (e.button === 0 && tried) {
        // 主动释放光标后保留原有拖动环视。由主程序单击判定触发 click。
        dragStart = [e.clientX, e.clientY];
        return;
      }
      if (e.button !== 0 && !(e.button === 2 && weapon() === "sword")) return;
      capture();
    }
    dragStart = null;
    if (!window.__defense?.active) e.preventDefault();
    e.stopImmediatePropagation();
    if (e.button === 0 && !window.__defense?.active && weapon() === "firecracker") window.__firecracker?.throwHeld();
    if (e.button === 2 && weapon() === "sword") window.__campusHands?.wave();
  }, true);
  canvas.addEventListener("mousedown", e => {
    if ((e.buttons & 3) !== 3 || e.ctrlKey || !window.__defense?.active || !available()) return;
    if (e.button === 0 && window.__defenseADS?.active) window.__defense.press();
    if (e.button === 2) window.__defenseADS?.start();
  }, true);
  canvas.addEventListener("pointermove", e => {
    if (dragStart && Math.hypot(e.clientX - dragStart[0], e.clientY - dragStart[1]) > 4)
      window.__campusHands?.cancel("mouse");
  });
  function mouseUp(e) {
    if (e.button === 2) window.__defenseADS?.buttonUp();
    if (e.button !== 0 || (e.pointerType && e.pointerType !== "mouse")) return;
    if (window.__defense?.active) { dragStart = null; return; }
    if (!dragStart && available()) window.__campusHands?.release("mouse");
    else window.__campusHands?.cancel("mouse");
    dragStart = null;
  }
  window.addEventListener("pointerup", mouseUp);
  window.addEventListener("mouseup", mouseUp);
  window.addEventListener("pointercancel", e => {
    window.__defenseADS?.release();
    if (e.pointerType === "mouse") window.__campusHands?.cancel("mouse");
  });
  canvas.addEventListener("wheel", e => {
    if (e.ctrlKey || e.metaKey || !available()) return;
    if (e.shiftKey || !e.deltaY) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const sign = Math.sign(e.deltaY), now = performance.now();
    const gap = now - lastWheel, delta = Math.abs(e.deltaY);
    if (!e.deltaMode && Math.abs(e.deltaX) > 2 * delta) return;
    // A new gesture, a reversal or a discrete notch always moves one slot.
    // Trackpads tend to send a burst of unequal deltas every 8–16 ms.
    const ticks = Math.abs(e.wheelDeltaY || 0);
    const mouseTick = ticks > 0 && ticks % 120 === 0 && ticks !== delta * 3;
    const notch = mouseTick || e.deltaMode !== 0 || gap >= 45 || sign !== lastSign ||
      delta >= 50 || (delta >= 3 && delta === lastDelta && Number.isInteger(delta));
    lastWheel = now;
    lastSign = sign;
    lastDelta = delta;
    if (!notch) {
      if (delta < 3) return;
      wheelDelta += delta;
      if (wheelDelta < 88 || now - lastStep < 90) return;
    }
    lastStep = now;
    wheelDelta = 0;
    cycle(sign);
  }, {capture:true, passive:false});
  window.__campusDesktop = {
    locked, release, refresh, capture,
    click() {
      if (!available()) return;
      capture();
      if (window.__defense?.active) return;
      if (weapon() === "sword") window.__campusHands?.release("mouse");
      if (weapon() === "firecracker") window.__firecracker?.throwHeld();
    },
    cooldown(ms) { waveReady = performance.now() + ms; refresh(); },
  };
  refresh();
};

// Five slots share one static SVG. Switching only moves the highlight and changes the centre label.
(() => {
  "use strict";
  const slots = [0,1,2,3,4];
  const dial = document.createElement("div");
  dial.id = "defenseDial";
  dial.setAttribute("role", "status");
  dial.setAttribute("aria-atomic", "true");
  const css = document.createElement("style");
  css.textContent = `
    #defenseDial{position:fixed;z-index:53;top:47%;left:71%;pointer-events:none;user-select:none;
      width:min(29vw,48dvh,284px);aspect-ratio:1;container-type:inline-size;isolation:isolate;
      color:#ebf4ff;visibility:hidden;opacity:0;transform:translate(-50%,-50%) scale(.94);
      transition:opacity .12s ease,transform .14s ease-out,visibility .14s;font-family:system-ui,sans-serif}
    #defenseDial.show{opacity:1;visibility:visible;transform:translate(-50%,-50%)}
    #defenseDial>svg{width:100%;height:100%;filter:drop-shadow(0 3px 7px #08141f55)}
    #defenseDial .dd-sector{fill:#091722e6;stroke:#bed5df48;stroke-width:1}
    #defenseDial .dd-mark{fill:none;stroke:var(--mark);stroke-width:3;opacity:.48}
    #defenseDial .dd-icon{color:#c3d0dc}
    #defenseDial .dd-icon svg{width:204px;height:64px}
    #defenseDial .active .dd-sector{fill:#2f4b59;stroke:var(--mark);stroke-width:1.6}
    #defenseDial .active .dd-icon{color:white}
    #defenseDial .active .dd-mark{stroke-width:5;opacity:1}
    #defenseDial .dd-center{position:absolute;inset:27%;display:flex;flex-direction:column;align-items:center;
      justify-content:center;border-radius:50%;box-sizing:border-box;white-space:nowrap;font:600 6.7cqw/1.4 system-ui;
      box-shadow:inset 0 0 0 1px #c7effa50,inset 0 0 0 4px #182932;background:radial-gradient(#162c37,#08131bed)}
    #defenseDial .dd-center small{font-size:5cqw;color:var(--tint);letter-spacing:.08em}
    #defenseDial .dd-center span{font-size:4.7cqw;color:#b3c6d2;font-weight:500}
    @media(orientation:portrait){#defenseDial{top:52%;left:74%;width:min(42vw,35vh,256px)}}
    @media(prefers-reduced-motion:reduce){#defenseDial{transition:none}}
    body:not(.mode-defense) #defenseDial, body:has(dialog[open],#liveCard:not([hidden]),#tourBox.map-expanded) #defenseDial{display:none}
  `;
  document.head.append(css);
  const point = (r, degrees) => {
    const a = degrees * Math.PI / 180;
    return [120 + r * Math.sin(a), 120 - r * Math.cos(a)];
  };
  dial.innerHTML = `<svg viewBox="0 0 240 240" aria-hidden="true">${slots.map(index => {
    const angle = index * 72, a = angle - 35, b = angle + 35;
    const [x,y] = point(83, angle);
    return `<g data-index="${index}">
      <path class="dd-sector" d="M${point(112,a)}A112 112 0 0 1 ${point(112,b)}L${point(57,b)}A57 57 0 0 0 ${point(57,a)}Z"/>
      <path class="dd-mark" d="M${point(116,a)}A116 116 0 0 1 ${point(116,b)}"/>
      <g class="dd-icon" transform="translate(${x} ${y})"><g></g></g></g>`;
  }).join("")}</svg><div class="dd-center"><small></small><b></b><span></span></div>`;
  document.body.append(dial);
  const sectors = dial.querySelectorAll("[data-index]");
  let timer;
  function hide() {
    clearTimeout(timer);
    dial.classList.remove("show");
  }
  function show(index, loadout = slots) {
    if (loadout[index] == null) return;
    clearTimeout(timer);
    sectors.forEach((el, i) => {
      const k = loadout[i];
      el.classList.toggle("active", i === index);
      if (el.dataset.item === String(k)) return;
      el.dataset.item = k;
      el.style.setProperty("--mark", window.__defenseTint(k));
      const icon = el.querySelector(".dd-icon g");
      icon.setAttribute("transform", `scale(${k === 4 ? .51 : i === 0 ? .31 : .23}) translate(-102 -32)`);
      icon.innerHTML = window.__defenseIcon(k);
      // Nested SVG viewports otherwise default to the full 240×240 dial.
      icon.firstElementChild.setAttribute("width",204);
      icon.firstElementChild.setAttribute("height",64);
    });
    const item = loadout[index];
    dial.style.setProperty("--tint", window.__defenseTint(item));
    const touch = document.body.classList.contains("touchMode");
    const slot = touch ? "0" + (index + 1) : window.__keyLabel("Digit" + (index + 1));
    dial.querySelector("small").textContent = slot + " · LV " + window.__defense.level(window.__defense.self,item);
    dial.querySelector("b").textContent = window.__defense.names[item];
    dial.querySelector("span").textContent = touch ? "轻触切换" : window.__keyLabel("KeyQ") + " / 滚轮";
    dial.classList.add("show");
    timer = setTimeout(hide, 920);
  }
  window.addEventListener("blur", hide);
  window.__defenseDial = {show, hide};
})();
