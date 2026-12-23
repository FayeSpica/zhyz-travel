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
  let shieldCooldownUntil = 0;
  const SHIELD_COOLDOWN_MS = 5000;

  // ── 音效：布隆举盾——沉重夯实（瞬态撞击 + 重型低频 + 金属余震） ──
  function playShieldSound() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const t0 = ctx.currentTime;

      // 母总线：软削波 + 压缩器，提升低频厚实度与冲击力
      const master = ctx.createGain();
      master.gain.value = 0.62;
      const shaper = ctx.createWaveShaper();
      const N = 1024, curve = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const x = (i / (N - 1)) * 2 - 1;
        curve[i] = Math.tanh(x * 1.6);
      }
      shaper.curve = curve;
      shaper.oversample = "2x";
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 10;
      comp.ratio.value = 7;
      comp.attack.value = 0.003;
      comp.release.value = 0.22;
      master.connect(shaper).connect(comp).connect(ctx.destination);

      // 1) 瞬态撞击：盾沿砸地的金属"咔"声（极短，高频噪声 + 带通）
      {
        const len = Math.floor(ctx.sampleRate * 0.08);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 5);
        const src = ctx.createBufferSource(); src.buffer = buf;
        const bp = ctx.createBiquadFilter(); bp.type = "bandpass";
        bp.frequency.value = 1900; bp.Q.value = 0.9;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.08);
        src.connect(bp).connect(g).connect(master);
        src.start(t0);
      }

      // 2) 重型主体：110→42Hz 快速下坠的低频"咚"
      {
        const o = ctx.createOscillator(); o.type = "sine";
        o.frequency.setValueAtTime(110, t0);
        o.frequency.exponentialRampToValueAtTime(42, t0 + 0.16);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(1.0, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);
        o.connect(g).connect(master);
        o.start(t0); o.stop(t0 + 0.6);
      }

      // 3) 次低频地板层：52→28Hz 长尾，提供"稳稳压在地面"的重量
      {
        const o = ctx.createOscillator(); o.type = "sine";
        o.frequency.setValueAtTime(52, t0);
        o.frequency.exponentialRampToValueAtTime(28, t0 + 0.5);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.75, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.85);
        o.connect(g).connect(master);
        o.start(t0); o.stop(t0 + 0.9);
      }

      // 4) 中频夯实感：220→95Hz 三角波短促"夯"声
      {
        const o = ctx.createOscillator(); o.type = "triangle";
        o.frequency.setValueAtTime(220, t0);
        o.frequency.exponentialRampToValueAtTime(95, t0 + 0.12);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.25);
        o.connect(g).connect(master);
        o.start(t0); o.stop(t0 + 0.3);
      }

      // 5) 金属残响：非谐波泛音，给盾牌一点钢铁/冰晶的尾韵
      {
        const partials = [
          { f: 370, g: 0.12, d: 0.32 },
          { f: 512, g: 0.08, d: 0.26 },
          { f: 786, g: 0.05, d: 0.20 },
        ];
        for (const p of partials) {
          const o = ctx.createOscillator(); o.type = "triangle";
          o.frequency.setValueAtTime(p.f, t0);
          const g = ctx.createGain();
          g.gain.setValueAtTime(p.g, t0);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + p.d);
          o.connect(g).connect(master);
          o.start(t0); o.stop(t0 + p.d + 0.02);
        }
      }

      // 6) 地面震颤：低频噪声长尾（棕噪声 + 低通）
      {
        const len = Math.floor(ctx.sampleRate * 0.9);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = buf.getChannelData(0);
        let last = 0;
        for (let i = 0; i < len; i++) {
          const white = Math.random() * 2 - 1;
          last = last * 0.97 + white * 0.03;
          d[i] = last * 5.5 * Math.pow(1 - i / len, 1.4);
        }
        const src = ctx.createBufferSource(); src.buffer = buf;
        const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 180;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.45, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.9);
        src.connect(lp).connect(g).connect(master);
        src.start(t0);
      }

      setTimeout(() => ctx.close(), 1700);
    } catch (e) {}
  }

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
    if (h) { handles.push(h); playShieldSound(); }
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

  window.__iceShield = { summon, clearAll, count: () => handles.filter((h) => h && h.scene).length, isActive: () => handles.some((h) => h && h.scene) };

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
  let offSyncTimer = 0;
  function sendShieldState(on) {
    const n = getNet();
    if (n) n.send(JSON.stringify(["shield", on]));
  }
  const _origSummon = summon;
  summon = function () {
    if (Date.now() < shieldCooldownUntil) return;
    // 注意：GLB 是异步加载，刚 spawn 时 h.scene 还是 null，不能靠 scene 判断是否成功开启
    const wasActive = handles.some(h => h && h.scene);
    _origSummon();
    if (wasActive) {
      clearTimeout(offSyncTimer); offSyncTimer = 0;
      sendShieldState(false);
    } else {
      shieldCooldownUntil = Date.now() + SHIELD_COOLDOWN_MS;
      sendShieldState(true);
      clearTimeout(offSyncTimer);
      offSyncTimer = setTimeout(() => { offSyncTimer = 0; sendShieldState(false); }, LIFETIME);
    }
    updateShieldButtons();
  };

  function updateShieldButtons() {
    const remain = Math.max(0, shieldCooldownUntil - Date.now());
    for (const b of buttons) {
      if (!b.isConnected) continue;
      const dis = remain > 0;
      if (b.disabled !== dis) b.disabled = dis;
      const label = b.querySelector(".fc-label");
      if (label) {
        const txt = dis ? ` 冰盾 ${Math.ceil(remain / 1000)}s` : " 冰盾";
        if (label.textContent !== txt) label.textContent = txt;
      }
    }
  }
  window.setInterval(updateShieldButtons, 200);
  const _origClear = clearAll;
  clearAll = function () {
    _origClear();
    clearTimeout(offSyncTimer); offSyncTimer = 0;
    sendShieldState(false);
  };
  window.setInterval(getNet, 1000);
})();
