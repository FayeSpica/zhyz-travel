/* 手机端道具按钮自定义：
 * 1) 长按道具栏（#fc-touch-dock）任意道具按钮约 0.4 秒进入拖动模式，可把整排道具按钮拖到屏幕任意位置（位置存 localStorage）；
 * 2) 在「更多」菜单（#touchMenu）中新增「道具显示」子菜单，可勾选隐藏/显示各类型道具按钮（存 localStorage）。
 */
(function () {
  if (window.__campusTouchProps) return;
  window.__campusTouchProps = true;

  const HIDDEN_KEY = "zhyz.propHidden.v1";
  const POS_KEY = "zhyz.touchDockPos.v1";
  const LONG_PRESS_MS = 420;
  const MOVE_CANCEL_PX = 12;

  const PROPS = [
    { key: "firecracker", label: "🧨 鞭炮", ids: ["firecracker-touch", "firecracker-live", "firecracker-tools"] },
    { key: "water", label: "💧 水枪", ids: ["firecracker-water-touch", "firecracker-water-live", "firecracker-water-tools"] },
    { key: "rocket", label: "🚀 火箭", ids: ["rocket-touch", "rocket-live", "rocket-tools"] },
    { key: "basketball", label: "🏀 篮球", ids: ["basketball-touch", "basketball-live", "basketball-tools"] },
    { key: "gas", label: "☠️ 未名气体", ids: ["gas-touch", "gas-live", "gas-tools"] },
    { key: "shield", label: "❄ 冰盾", ids: ["ice-shield-touch", "ice-shield-live", "ice-shield-tools"] },
    { key: "laser", label: "👁 激光", ids: ["laser-touch", "laser-live", "laser-tools"] },
    { key: "sword", label: "⚔ 挥剑", ids: ["sword-touch-btn", "sword-live"] },
  ];

  // ────────── 隐藏/显示偏好 ──────────
  let hidden = {};
  try {
    const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "{}");
    if (raw && typeof raw === "object") hidden = raw;
  } catch (e) {}

  function saveHidden() {
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden)); } catch (e) {}
  }

  function applyHiddenCss() {
    let style = document.getElementById("prop-hide-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "prop-hide-style";
      document.head.appendChild(style);
    }
    const selectors = [];
    for (const p of PROPS) {
      if (hidden[p.key]) {
        for (const id of p.ids) selectors.push("#" + id);
      }
    }
    style.textContent = selectors.length ? selectors.join(",") + "{display:none!important}" : "";
  }

  // ────────── 道具栏拖动（长按后移动） ──────────
  let customPos = null;
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) || "null");
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) customPos = { x: p.x, y: p.y };
  } catch (e) {}

  let gesture = null;
  let longPressTimer = 0;
  let pendingTap = null;

  function dispatchTapClick(btn) {
    try {
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    } catch (err) {}
  }

  function onDockClickCapture(e) {
    // 真实原生 click 先到：说明已经由浏览器触发按钮 click 逻辑，取消兜底的合成 click
    if (pendingTap && !pendingTap.done) {
      pendingTap.done = true;
      window.clearTimeout(pendingTap.timer);
    }
  }

  function clampPos(x, y, dock) {
    const rect = dock.getBoundingClientRect();
    const w = rect.width || 220;
    const h = rect.height || 56;
    const maxX = Math.max(4, window.innerWidth - w - 4);
    const maxY = Math.max(4, window.innerHeight - h - 4);
    return {
      x: Math.max(4, Math.min(maxX, x)),
      y: Math.max(4, Math.min(maxY, y)),
    };
  }

  function applyCustomPos(dock) {
    if (!dock) return;
    if (!customPos) {
      dock.classList.remove("prop-dock-custom", "prop-dock-dragging");
      return;
    }
    const p = clampPos(customPos.x, customPos.y, dock);
    customPos = p;
    dock.classList.add("prop-dock-custom");
    dock.style.setProperty("--dock-x", p.x + "px");
    dock.style.setProperty("--dock-y", p.y + "px");
  }

  function savePos() {
    try {
      if (customPos) localStorage.setItem(POS_KEY, JSON.stringify(customPos));
      else localStorage.removeItem(POS_KEY);
    } catch (e) {}
  }

  function startDrag() {
    if (!gesture || !gesture.dock) return;
    const dock = gesture.dock;
    const rect = dock.getBoundingClientRect();
    gesture.dragging = true;
    gesture.offX = gesture.startX - rect.left;
    gesture.offY = gesture.startY - rect.top;
    dock.classList.add("prop-dock-dragging");
    dock.classList.add("prop-dock-custom");
    try { navigator.vibrate && navigator.vibrate(15); } catch (e) {}
  }

  function onDockPointerDown(e) {
    if (e.__propReplay) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (gesture) return; // 已有一个拖动/按压手势
    const dock = e.currentTarget;
    const btn = e.target && e.target.closest ? e.target.closest(".fc-launch") : null;
    if (!btn || !dock.contains(btn)) return;
    e.stopPropagation();
    e.preventDefault();
    gesture = {
      pointerId: e.pointerId,
      button: btn,
      dock: dock,
      startX: e.clientX,
      startY: e.clientY,
      startT: performance.now(),
      dragging: false,
      canceled: false,
    };
    try { btn.setPointerCapture && btn.setPointerCapture(e.pointerId); } catch (err) {}
    longPressTimer = window.setTimeout(startDrag, LONG_PRESS_MS);
  }

  function onWinPointerMove(e) {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    const dx = e.clientX - gesture.startX;
    const dy = e.clientY - gesture.startY;
    if (!gesture.dragging) {
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
        gesture.canceled = true;
        window.clearTimeout(longPressTimer);
      }
      return;
    }
    e.preventDefault();
    const dock = gesture.dock;
    const p = clampPos(e.clientX - gesture.offX, e.clientY - gesture.offY, dock);
    customPos = p;
    dock.style.setProperty("--dock-x", p.x + "px");
    dock.style.setProperty("--dock-y", p.y + "px");
  }

  function onWinPointerUp(e) {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    window.clearTimeout(longPressTimer);
    longPressTimer = 0;
    const g = gesture;
    gesture = null;
    const dock = g.dock;
    dock.classList.remove("prop-dock-dragging");
    if (g.dragging) {
      // 拖动结束：保存位置，不触发道具
      try { e.preventDefault(); } catch (err) {}
      const rect = dock.getBoundingClientRect();
      customPos = clampPos(rect.left, rect.top, dock);
      applyCustomPos(dock);
      savePos();
      return;
    }
    if (g.canceled) return;
    if (performance.now() - g.startT < LONG_PRESS_MS + 60) {
      // 短按：pointerdown 已被拦截，需要保证按钮 click 逻辑恰好触发一次。
      // 先等浏览器原生 click（若 preventDefault 未阻止）；60ms 内没来再补发合成 click。
      const btn = g.button;
      pendingTap = { button: btn, done: false, timer: 0 };
      pendingTap.timer = window.setTimeout(() => {
        if (pendingTap && !pendingTap.done) {
          pendingTap.done = true;
          dispatchTapClick(btn);
        }
      }, 60);
    }
  }

  function onWinPointerCancel(e) {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    window.clearTimeout(longPressTimer);
    longPressTimer = 0;
    const dock = gesture.dock;
    gesture = null;
    dock.classList.remove("prop-dock-dragging");
  }

  function bindDock(dock) {
    if (!dock || dock.__propBound) return;
    dock.__propBound = true;
    dock.addEventListener("pointerdown", onDockPointerDown, true);
    dock.addEventListener("click", onDockClickCapture, true);
    dock.addEventListener("contextmenu", (e) => e.preventDefault());
    if (customPos) applyCustomPos(dock);
  }

  window.addEventListener("pointermove", onWinPointerMove, { capture: true, passive: false });
  window.addEventListener("pointerup", onWinPointerUp, true);
  window.addEventListener("pointercancel", onWinPointerCancel, true);
  window.addEventListener("resize", () => {
    const dock = document.getElementById("fc-touch-dock");
    if (dock && customPos) applyCustomPos(dock);
  });

  // ────────── 「更多」菜单里的「道具显示」子菜单 ──────────
  const CSS = `
  #fc-touch-dock.prop-dock-custom{left:var(--dock-x)!important;top:var(--dock-y)!important;right:auto!important;bottom:auto!important}
  #fc-touch-dock.prop-dock-dragging .fc-launch{transform:none!important;opacity:.92}
  #fc-touch-dock.prop-dock-dragging{filter:drop-shadow(0 0 10px #ffe28a);}
  body.touchMode #touchMenu .touchTitle #touchFullscreen{
    margin:0 8px 0 auto;padding-inline:12px;background:#087366;color:white
  }
  #touchFullscreenHint{margin:8px 0;padding:8px 10px;border-radius:9px;background:#eef6f5;font-size:13px;line-height:1.6}
  #touchPropsMenu{margin:10px 0 0;padding:9px 11px;border-radius:11px;background:#eef6f5;border:1px solid #d3e4e1;color:#163a41;font-size:13px}
  #touchPropsMenu summary{cursor:pointer;font-weight:700;list-style:none;display:flex;align-items:center;justify-content:space-between;user-select:none;white-space:nowrap}
  #touchPropsMenu summary::-webkit-details-marker{display:none}
  #touchPropsMenu summary::after{content:"▾";font-size:12px;opacity:.65;transition:transform .15s}
  #touchPropsMenu[open] summary::after{transform:rotate(180deg)}
  #touchPropsMenu .tp-list{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:9px}
  #touchPropsMenu label{display:flex;align-items:center;gap:6px;margin:0;padding:6px 8px;border-radius:8px;background:#fff;border:1px solid #dbe9e7;font-size:12px;color:#163a41;white-space:nowrap}
  #touchPropsMenu input[type=checkbox]{width:16px;height:16px;margin:0;accent-color:#0d8a7c;flex:none}
  #touchPropsMenu .tp-tip{margin-top:8px;font-size:11px;line-height:1.5;color:#5b7a80}
  #touchPropsMenu .tp-reset{width:100%;margin-top:8px;padding:7px 10px;border-radius:8px;border:1px solid #c8dcd9;background:#fff;color:#0d6a61;font-size:12px;font-weight:600;cursor:pointer}
  body.mode-jiangshi #touchPropsMenu label[data-row="water"],
  body.mode-jiangshi #touchPropsMenu label[data-row="rocket"],
  body.mode-jiangshi #touchPropsMenu label[data-row="basketball"],
  body.mode-jiangshi #touchPropsMenu label[data-row="shield"],
  body.mode-jiangshi #touchPropsMenu label[data-row="laser"]{display:none!important}
  `;

  function ensureStyle() {
    if (document.getElementById("touch-props-style")) return;
    const style = document.createElement("style");
    style.id = "touch-props-style";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  // 在用户点击的同一事件内请求整个页面全屏，让画布、触控键和弹窗一起显示。
  function addFullscreenToggle(menu) {
    const close = menu.querySelector("#touchClose");
    if (!close || navigator.standalone || matchMedia("(display-mode: standalone)").matches) return;
    const root = document.documentElement;
    const button = document.createElement("button");
    button.id = "touchFullscreen";
    button.type = "button";
    button.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path/></svg><span></span>';
    close.before(button);
    const hint = document.createElement("p");
    hint.id = "touchFullscreenHint";
    hint.setAttribute("role", "status");
    hint.hidden = true;
    close.parentElement.after(hint);

    const active = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
    function refresh() {
      const full = active();
      button.querySelector("span").textContent = full ? "退出全屏" : "全屏";
      button.querySelector("path").setAttribute("d", full
        ? "M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6"
        : "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6");
      hint.hidden = true;
    }
    function explain() {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
      hint.textContent = active() ? "请使用浏览器的退出全屏按钮或返回手势。"
        : ios ? "当前浏览器无法直接全屏。请用 Safari 打开，点「分享」→「添加到主屏幕」，再从主屏幕启动。"
        : "浏览器未允许全屏。请在系统浏览器中打开游戏，再点「全屏」。";
      hint.hidden = false;
    }
    button.addEventListener("click", async () => {
      try {
        if (active()) {
          const exit = document.exitFullscreen || document.webkitExitFullscreen;
          await exit.call(document);
        } else if (root.requestFullscreen && document.fullscreenEnabled !== false) {
          await root.requestFullscreen({ navigationUI: "hide" });
        } else if (root.webkitRequestFullscreen && document.webkitFullscreenEnabled !== false) {
          await root.webkitRequestFullscreen();
        } else explain();
      } catch (_) { explain(); }
    });
    function changed() {
      refresh();
      if (active() && !menu.hidden) close.click();
    }
    for (const prefix of ["", "webkit"]) {
      document.addEventListener(prefix + "fullscreenchange", changed);
      document.addEventListener(prefix + "fullscreenerror", explain);
    }
    document.getElementById("touchMore")?.addEventListener("click", refresh);
    refresh();
  }

  function injectMenu() {
    const menu = document.getElementById("touchMenu");
    if (!menu || document.getElementById("touchPropsMenu")) return false;
    ensureStyle();
    addFullscreenToggle(menu);
    const details = document.createElement("details");
    details.id = "touchPropsMenu";
    let inner = "<summary>🎒 道具显示</summary><div class=\"tp-list\">";
    for (const p of PROPS) {
      inner += '<label data-row="' + p.key + '"><input type="checkbox" data-prop="' + p.key + '"' +
        (hidden[p.key] ? "" : " checked") + '><span>' + p.label + "</span></label>";
    }
    inner += '</div><div class="tp-tip">勾选显示 / 取消隐藏对应道具按钮；长按道具栏可拖动整排按钮位置</div>' +
      '<button type="button" class="tp-reset" id="touchDockReset">恢复道具栏默认位置</button>';
    details.innerHTML = inner;
    const anchor = menu.querySelector("#touchInfo");
    if (anchor && anchor.parentNode === menu) menu.insertBefore(details, anchor);
    else menu.appendChild(details);
    details.querySelectorAll("input[data-prop]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const key = cb.getAttribute("data-prop");
        if (cb.checked) delete hidden[key];
        else hidden[key] = true;
        saveHidden();
        applyHiddenCss();
      });
    });
    const resetBtn = details.querySelector("#touchDockReset");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        customPos = null;
        savePos();
        const dock = document.getElementById("fc-touch-dock");
        if (dock) {
          dock.classList.remove("prop-dock-custom", "prop-dock-dragging");
          dock.style.removeProperty("--dock-x");
          dock.style.removeProperty("--dock-y");
        }
        try { window.dispatchEvent(new Event("resize")); } catch (e) {}
      });
    }
    return true;
  }

  function boot() {
    applyHiddenCss();
    ensureStyle();
    injectMenu();
    const dock = document.getElementById("fc-touch-dock");
    if (dock) bindDock(dock);
    window.setInterval(() => {
      const d = document.getElementById("fc-touch-dock");
      if (d && !d.__propBound) bindDock(d);
      if (!document.getElementById("touchPropsMenu")) injectMenu();
    }, 700);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
