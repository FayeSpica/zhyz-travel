/* 电脑横屏步行。优先原生指针锁，浏览器拒绝时只跟随画布内的鼠标移动。 */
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
  let lastWheel = 0, lastSign = 0, wheelDelta = 0;
  let follow = false;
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
      window.__defense?.active ? "左键使用" : names[weapons.indexOf(weapon())];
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
    window.__campusHands?.cancel("mouse");
    pending = false;
    dial.classList.remove("open");
    if (follow) {
      follow = false;
      refresh();
    }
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
    if (document.pointerLockElement === canvas && (!pending || !available())) { release(); return; }
    pending = false;
    if (!locked()) {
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
    if (e.movementX || e.movementY) look(e.movementX, e.movementY);
  });
  canvas.addEventListener("pointerleave", e => {
    if (follow && e.pointerType === "mouse") release();
  });
  let dragStart;
  canvas.addEventListener("pointerdown", e => {
    if (e.pointerType !== "mouse" || e.ctrlKey || !available()) return;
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
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.button === 0 && !window.__defense?.active && weapon() === "firecracker") window.__firecracker?.throwHeld();
    if (e.button === 2 && weapon() === "sword") window.__campusHands?.wave();
  }, true);
  canvas.addEventListener("pointermove", e => {
    if (dragStart && Math.hypot(e.clientX - dragStart[0], e.clientY - dragStart[1]) > 4)
      window.__campusHands?.cancel("mouse");
  });
  function mouseUp(e) {
    if (e.button !== 0 || (e.pointerType && e.pointerType !== "mouse")) return;
    if (window.__defense?.active) { dragStart = null; return; }
    if (!dragStart && available()) window.__campusHands?.release("mouse");
    else window.__campusHands?.cancel("mouse");
    dragStart = null;
  }
  window.addEventListener("pointerup", mouseUp);
  window.addEventListener("mouseup", mouseUp);
  window.addEventListener("pointercancel", e => {
    if (e.pointerType === "mouse") window.__campusHands?.cancel("mouse");
  });
  canvas.addEventListener("wheel", e => {
    if (e.ctrlKey || e.metaKey || !available()) return;
    if (e.shiftKey || !e.deltaY) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const sign = Math.sign(e.deltaY), now = performance.now();
    const gap = now - lastWheel;
    lastWheel = now;
    if (sign !== lastSign || gap > 160) wheelDelta = 0;
    lastSign = sign;
    // 普通滚轮每格换一件，触控板累计小位移，过滤惯性尾段。
    const delta = Math.abs(e.deltaY);
    if (!e.deltaMode && delta < 48) {
      wheelDelta += delta;
      if (wheelDelta < 48 || (delta < 4 && gap < 60)) return;
    }
    wheelDelta = 0;
    cycle(sign);
  }, {capture:true, passive:false});
  window.__campusDesktop = {
    locked, release, refresh,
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
  const slots = [
    ["水瓶重机枪", "#79defd", `
      <path d="M2 13l9-1 5 3v-3h20l4 2h4v10H30l-3 7h-6l1-8h-5L3 26z"/>
      <path d="M36 14h23v8H36zm21-1h4v10h-4zM33 24h9v7h-9zM19 9h12v4H19z"/>
      <path class="cut" d="M38 16h19m-19 4h19m-10-6v8m5-8v8M17 16h15v4H17zm18 11h5M6 16v6l7-4z"/>`],
    ["墨水霰弹枪", "#d5a8ff", `
      <path d="M2 21l16-6h42v4H35l-4 3H21l-4 1L4 31zm18-8V9h4v4zm35 0V9h3l2 4z"/>
      <path d="M32 19h17v5H32zm-13 2h8l-2 5h-7z"/>
      <path class="cut" d="M35 18h25m-40 0h8m8 2v3m4-3v3m4-3v3M5 24l10-5"/>`],
    ["汽水榴弹炮", "#ffab77", `
      <path d="M2 14h13l4 2v-4h30v12H27l-6 7h-6l3-10-5-2-11 4zM44 12h14v12H44zm14-2h4v16h-4z"/>
      <path d="M21 8h10v4H21zm22 15h4l-1 7h-4z"/>
      <circle cx="33" cy="22" r="10"/><circle class="cut" cx="33" cy="22" r="8"/>
      <path class="cut" d="M33 15v3m6 1-3 1m3 5-3-1m-3 5v-3m-6-1 3-1m-3-5 3 1M48 14v8m4-8v8"/>`],
    ["青霜剑", "#84f0d5", `
      <path d="M19 23L52 4l6-1-4 6-31 20zM13 21l6-1 8 10-3 5-2-6-4-6zM6 31l10-6 3 3-10 7z"/>
      <path class="cut" d="M21 26L52 6m-38 21 2 3m-6-1 2 3"/><path d="M5 31l4 5-4 1-3-4z"/>`],
    ["手雷", "#d8df90", `
      <g transform="rotate(20 32 20)">
       <path d="M26 9V4h10l10 8v13h-2l-2-12-7-4zM27 8h9v5h-9z"/>
       <path d="M25 12h12l5 6v10l-5 8H25l-5-8V18z"/>
       <path class="cut" d="M21 19h20m-20 6h20m-19 6h18M28 13l-2 6v8l2 8m6-22 2 6v8l-2 8"/>
       <circle cx="21" cy="8" r="5" fill="none" stroke-width="2.5"/>
      </g>`]
  ];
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
    #defenseDial .dd-icon{color:#c3d0dc;stroke:currentColor;fill:currentColor;stroke-linejoin:round;stroke-width:1.2}
    #defenseDial .cut{stroke:#162534;stroke-width:1.6;fill:none}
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
  dial.innerHTML = `<svg viewBox="0 0 240 240" aria-hidden="true">${slots.map(([, color, shape], index) => {
    const angle = index * 72, a = angle - 35, b = angle + 35;
    const [x,y] = point(83, angle);
    return `<g data-index="${index}" style="--mark:${color}">
      <path class="dd-sector" d="M${point(112,a)}A112 112 0 0 1 ${point(112,b)}L${point(57,b)}A57 57 0 0 0 ${point(57,a)}Z"/>
      <path class="dd-mark" d="M${point(116,a)}A116 116 0 0 1 ${point(116,b)}"/>
      <g class="dd-icon" transform="translate(${x-24} ${y-15}) scale(.75)">${shape}</g></g>`;
  }).join("")}</svg><div class="dd-center"><small></small><b></b><span></span></div>`;
  document.body.append(dial);
  const sectors = dial.querySelectorAll("[data-index]");
  let timer;
  function hide() {
    clearTimeout(timer);
    dial.classList.remove("show");
  }
  function show(index) {
    if (!slots[index]) return;
    clearTimeout(timer);
    sectors.forEach((el, i) => el.classList.toggle("active", i === index));
    dial.style.setProperty("--tint", slots[index][1]);
    const touch = document.body.classList.contains("touchMode");
    dial.querySelector("small").textContent = touch ? "0" + (index + 1) : window.__keyLabel("Digit" + (index + 1));
    dial.querySelector("b").textContent = slots[index][0];
    dial.querySelector("span").textContent = touch ? "轻触切换" : window.__keyLabel("KeyQ") + " / 滚轮";
    dial.classList.add("show");
    timer = setTimeout(hide, 920);
  }
  window.addEventListener("blur", hide);
  window.__defenseDial = {show, hide};
})();
