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
    #weaponDial b:after{content:"滚轮切换";font:11px/1.8 system-ui;color:#b5cdc9}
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
  const available = () => desktop() && body.classList.contains("walking") && !document.hidden &&
    !window.__campusDead && !window.__campusModeOpen && !window.__campusWorld?.isCarMode?.() &&
    !window.__rocket?.isPlacing?.() && !body.matches(".fc-aiming,.bb-aiming") &&
    !document.querySelector("#cover,#name-prompt,#liveCard:not([hidden]),#tourBox.map-expanded,#teamPanel:not([hidden]),dialog[open]") &&
    !document.activeElement?.matches("input,textarea,select,[contenteditable=true]");
  const weapon = () => window.__campusHands?.weapon || "sword";
  function showDial() {
    const index = weapons.indexOf(weapon());
    dial.style.setProperty("--start", (index * 120 - 60) + "deg");
    dial.querySelector("b").textContent = names[index];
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
    const item = window.__defense?.active ? "左键连射" : weapon() === "sword" ? (remaining > 0 ? "剑气 " + remaining + "s" : "右键剑气") :
      names[weapons.indexOf(weapon())];
    button.textContent = active ? item + " · Esc 释放" : "鼠标视角 L";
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
  document.addEventListener("visibilitychange", check);
  document.addEventListener("focusin", check);
  button.addEventListener("click", () => locked() ? release() : capture());
  window.addEventListener("keydown", e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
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
    if (e.button === 0 && weapon() === "sword") window.__campusHands?.press("mouse");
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
    if (e.button === 0 && weapon() === "firecracker") window.__firecracker?.throwHeld();
    if (e.button === 2 && weapon() === "sword") window.__campusHands?.wave();
  }, true);
  canvas.addEventListener("pointermove", e => {
    if (dragStart && Math.hypot(e.clientX - dragStart[0], e.clientY - dragStart[1]) > 4)
      window.__campusHands?.cancel("mouse");
  });
  function mouseUp(e) {
    if (e.button !== 0 || (e.pointerType && e.pointerType !== "mouse")) return;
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
    if (window.__defense?.active) return window.__defense.cycle(sign);
    window.__campusHands.select(weapons[(weapons.indexOf(weapon()) + sign + 3) % 3]);
    showDial();
  }, {capture:true, passive:false});
  window.__campusDesktop = {
    locked, release, refresh,
    click() {
      if (!available()) return;
      capture();
      if (weapon() === "sword") window.__campusHands?.release("mouse");
      if (weapon() === "firecracker") window.__firecracker?.throwHeld();
    },
    cooldown(ms) { waveReady = performance.now() + ms; refresh(); },
  };
  refresh();
};
