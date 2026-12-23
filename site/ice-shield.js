/*
 * 冰盾道具：按钮与其它道具（火箭/篮球/气体等）并排显示在工具条，点击在玩家正前方
 * 立起一面 3D 冰盾。GLB 由引擎 __campusWorld.spawnGlb 载入场景；URL 走本地/OSS。
 * 先做本地可见，暂不做全服同步。
 */
(() => {
  "use strict";
  if (window.__iceShieldUi) return;
  window.__iceShieldUi = true;

  const MAX_SHIELDS = 3;
  const DISTANCE = 2.6;
  const SCALE = 0.25;
  const LIFETIME = 5000;

  // 与其它道具按钮同款样式（复用 .fc-launch），仅加一点冰蓝点缀
  const style = document.createElement("style");
  style.id = "ice-shield-style";
  style.textContent = `
    #tools button.ice-shield-btn, #campusLive .bar button.ice-shield-btn { color:#0d5f78; }
    .ice-shield-btn .fc-label { margin-left:2px; }
  `;
  document.head.appendChild(style);

  let handles = [];
  const buttons = [];

  function clean() {
    handles = handles.filter((h) => h && h.scene);
    while (handles.length >= MAX_SHIELDS) {
      const oldest = handles.shift();
      try { window.__campusDespawnGlb(oldest); } catch (e) {}
    }
  }

  function summon() {
    const url = window.__campusIceUrl;
    if (typeof window.__campusSpawnGlb !== "function") { console.warn("冰盾：引擎未就绪"); return; }
    if (!url) { console.warn("冰盾：缺少 __campusIceUrl"); return; }
    // 切换：已有冰盾则移除，否则召唤
    const active = handles.filter(h => h && h.scene);
    if (active.length > 0) { clearAll(); return; }
    const h = window.__campusSpawnGlb(url, { distance: DISTANCE, scale: SCALE, lifetime: LIFETIME });
    if (h) handles.push(h);
  }

  function clearAll() {
    for (const h of handles) { try { window.__campusDespawnGlb(h); } catch (e) {} }
    handles = [];
  }

  function makeButton(id) {
    const button = document.createElement("button");
    button.id = id;
    button.type = "button";
    button.className = "ice-shield-btn fc-launch";
    button.title = "冰盾：在面前召唤一面五年高考三年模拟冰盾";
    button.setAttribute("aria-label", "召唤冰盾");
    button.innerHTML = '<span aria-hidden="true">❄</span><span class="fc-label"> 冰盾</span>';
    const activate = () => { button.blur(); summon(); };
    let lastAt = 0;
    button.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      lastAt = performance.now(); e.preventDefault(); activate();
    });
    button.addEventListener("click", () => {
      if (performance.now() - lastAt < 600) return;
      activate();
    });
    buttons.push(button);
    return button;
  }

  function ensureButtons() {
    if (!document.body) return;
    const dock = document.getElementById("fc-touch-dock");
    if (dock && !document.getElementById("ice-shield-touch")) {
      dock.appendChild(makeButton("ice-shield-touch"));
      try { window.dispatchEvent(new Event("resize")); } catch (e) {}
    }
    const tools = document.getElementById("tools");
    if (tools && !document.getElementById("ice-shield-tools")) {
      const extras = document.getElementById("extras");
      tools.insertBefore(makeButton("ice-shield-tools"), extras || null);
    }
    const liveBar = document.querySelector("#campusLive .bar");
    if (liveBar && !document.getElementById("ice-shield-live")) {
      liveBar.appendChild(makeButton("ice-shield-live"));
    }
  }

  window.addEventListener("DOMContentLoaded", ensureButtons);
  window.setInterval(ensureButtons, 500);
  ensureButtons();

  window.__iceShield = { summon, clearAll, count: () => handles.filter((h) => h && h.scene).length };

  // ── 全服同步 ──
  let net = null;
  function getNet() {
    if (!net && window.__campusNet) {
      net = window.__campusNet.connect("fun");
      net.onmessage = (ev) => {
        try {
          const d = JSON.parse(ev.data);
          if (Array.isArray(d) && d[0] === "shield" && window.__campusRemoteFx) {
            window.__campusRemoteFx("shield", d[1], d[3], d[4], d[5]);
          }
        } catch (e) {}
      };
    }
    return net;
  }
  const _origSummon = summon;
  summon = function () {
    _origSummon();
    const n = getNet();
    if (n) { const active = handles.filter(h => h && h.scene).length > 0; n.send(JSON.stringify(["shield", active])); }
  };
  const _origClear = clearAll;
  clearAll = function () {
    _origClear();
    const n = getNet();
    if (n) n.send(JSON.stringify(["shield", false]));
  };
  window.setInterval(getNet, 1000);
})();
