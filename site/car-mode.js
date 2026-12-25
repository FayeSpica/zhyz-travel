(() => {
  "use strict";
  if (window.__carModeUi) return;
  window.__carModeUi = true;

  const choiceButtons = [];
  let carOn = false;
  let busy = false;
  let spinRaf = 0;
  let wheelBaseline = [];
  let wheelAngle = 0;
  let lastCarPos = null;
  let lastWheelTime = 0;
  let engineLevel = 0;
  let audioCtx = null;
  let engine = null;
  const CAR_MODE_STORAGE_KEY = "zhyz.carMode.v1";
  let savedCarOn = false;
  let carRestoreTried = false;
  let netSocket = null;
  let netRetry = 0;
  let netRetryTimer = 0;
  try { savedCarOn = localStorage.getItem(CAR_MODE_STORAGE_KEY) === "1"; } catch { savedCarOn = false; }

  function saveCarState(on) {
    try { localStorage.setItem(CAR_MODE_STORAGE_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  }

  // 把当前人物/汽车状态同步给其他玩家。
  function sendCarState() {
    if (!netSocket || netSocket.readyState !== WebSocket.OPEN) return false;
    try {
      return netSocket.send(JSON.stringify(["car", Boolean(carOn)])) !== false;
    } catch {
      return false;
    }
  }

  function scheduleCarNetReconnect() {
    window.clearTimeout(netRetryTimer);
    const restarting = Date.now() < (window.__campusRestartHintUntil || 0);
    const delay = restarting ? 220 : Math.min(8000, 600 * 2 ** Math.min(netRetry, 4));
    if (restarting) netRetry = 0;
    else netRetry += 1;
    netRetryTimer = window.setTimeout(connectCarNet, delay);
  }

  function connectCarNet() {
    if (!/^https?:$/.test(location.protocol)) return;
    if (netSocket && (netSocket.readyState === WebSocket.OPEN || netSocket.readyState === WebSocket.CONNECTING)) return;
    try {
      netSocket = window.__campusNet
        ? window.__campusNet.connect("fun")
        : new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/campus/ws`);
    } catch {
      scheduleCarNetReconnect();
      return;
    }
    netSocket.onopen = () => {
      netRetry = 0;
      if (carOn) sendCarState();
    };
    netSocket.onmessage = (message) => {
      if (typeof message.data !== "string") return;
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      if (Array.isArray(payload) && payload[0] === "self" && carOn) {
        // 重连/重新加入后同步汽车状态。
        sendCarState();
      }
    };
    netSocket.onerror = () => {
      try { netSocket?.close(); } catch { /* ignore */ }
    };
    netSocket.onclose = () => {
      netSocket = null;
      scheduleCarNetReconnect();
    };
  }

  function maybeRestoreCarMode() {
    if (carRestoreTried || !savedCarOn) return;
    const world = window.__campusWorld;
    if (!world?.getPlayer?.() || !world?.loadCar || !world?.setCarMode) return;
    carRestoreTried = true;
    void setCar(true, { silent: true });
  }

  const style = document.createElement("style");
  style.id = "car-mode-style";
  style.textContent = `
    /* 人物 / 汽车形象切换，放在「修改」（我的奶娃）子菜单里 */
    #car-look-section { margin-bottom: 4px; }
    #car-look-choices {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 7px;
    }
    #campusLive #car-look-choices .car-choice {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 36px;
      padding: 7px 8px;
      border: 1px solid #dae8e6;
      border-radius: 9px;
      background: #f1f7f6;
      color: #15343e;
      font: inherit;
      font-weight: 600;
      white-space: nowrap;
      touch-action: manipulation;
      transition: background .12s ease, color .12s ease, border-color .12s ease, transform .12s ease;
    }
    #campusLive #car-look-choices .car-choice:hover { background: #dff3ee; color: #00645a; }
    #campusLive #car-look-choices .car-choice:active:not(:disabled) { transform: scale(.97); }
    #campusLive #car-look-choices .car-choice[aria-pressed="true"][data-car-mode="person"] {
      background: #157366;
      border-color: #006c60;
      color: #fff;
    }
    #campusLive #car-look-choices .car-choice[aria-pressed="true"][data-car-mode="car"] {
      background: #b47b1f;
      border-color: #8c5d13;
      color: #fff8db;
    }
    #campusLive #car-look-choices .car-choice:disabled { opacity: .6; cursor: wait; }
    #campusLive #dyes button[data-kit]:disabled {
      opacity: .42;
      filter: grayscale(1);
      cursor: not-allowed;
    }
  `;
  document.head.appendChild(style);

  function notify(text) {
    try {
      window.__firecracker?.notify?.(text);
    } catch {
      // The car toggle remains usable when the firecracker overlay is absent.
    }
  }

  // ------------------------------------------------------------ engine sound
  function unlockCarAudio() {
    if (!audioCtx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return null;
      try {
        audioCtx = new AudioCtor();
      } catch {
        audioCtx = null;
        return null;
      }
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  window.addEventListener("pointerdown", unlockCarAudio, { passive: true });
  window.addEventListener("keydown", unlockCarAudio, { passive: true });

  function startEngineSound() {
    if (engine) return;
    const ctx = unlockCarAudio();
    if (!ctx) return;
    try {
      const at = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, at);
      master.gain.exponentialRampToValueAtTime(0.05, at + 0.22);
      master.connect(ctx.destination);

      const low = ctx.createOscillator();
      low.type = "sawtooth";
      low.frequency.setValueAtTime(52, at);
      const high = ctx.createOscillator();
      high.type = "triangle";
      high.frequency.setValueAtTime(104, at);
      const lowGain = ctx.createGain();
      lowGain.gain.value = 0.34;
      const highGain = ctx.createGain();
      highGain.gain.value = 0.16;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 420;
      filter.Q.value = 1.1;
      low.connect(lowGain);
      high.connect(highGain);
      lowGain.connect(filter);
      highGain.connect(filter);
      filter.connect(master);

      // 轻微怠速抖动
      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 7.5;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.006;
      lfo.connect(lfoGain);
      lfoGain.connect(master.gain);

      // 发动机/路面噪声
      const noiseBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.2), ctx.sampleRate);
      const noiseData = noiseBuffer.getChannelData(0);
      for (let i = 0; i < noiseData.length; i += 1) noiseData[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      noise.loop = true;
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = "bandpass";
      noiseFilter.frequency.value = 480;
      noiseFilter.Q.value = 0.8;
      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.012;
      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(master);

      const sources = [low, high, lfo, noise];
      for (const source of sources) source.start(at);
      engineLevel = 0;
      lastWheelTime = performance.now();
      engine = { ctx, master, low, high, lfo, filter, noiseFilter, noiseGain, sources, lfoGain };
    } catch {
      engine = null;
    }
  }

  function stopEngineSound() {
    if (!engine) return;
    const old = engine;
    engine = null;
    try {
      const at = old.ctx.currentTime;
      old.master.gain.cancelScheduledValues(at);
      old.master.gain.setValueAtTime(Math.max(0.0001, old.master.gain.value), at);
      old.master.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      window.setTimeout(() => {
        for (const source of old.sources) {
          try { source.stop(); } catch { /* ignore */ }
        }
        try {
          old.master.disconnect();
          old.filter.disconnect();
          old.noiseFilter.disconnect();
          old.lfoGain.disconnect();
        } catch { /* ignore */ }
      }, 260);
    } catch {
      // ignore
    }
  }

  function updateEngineSound(speed) {
    if (!engine) return;
    const ratio = Math.max(0, Math.min(1, speed / 8));
    engineLevel += (ratio - engineLevel) * 0.12;
    const at = engine.ctx.currentTime;
    const freq = 52 + engineLevel * 115;
    engine.low.frequency.setTargetAtTime(freq, at, 0.08);
    engine.high.frequency.setTargetAtTime(freq * 2.02, at, 0.08);
    engine.filter.frequency.setTargetAtTime(420 + engineLevel * 1300, at, 0.1);
    engine.noiseFilter.frequency.setTargetAtTime(480 + engineLevel * 900, at, 0.12);
    engine.noiseGain.gain.setTargetAtTime(0.012 + engineLevel * 0.055, at, 0.1);
    engine.master.gain.setTargetAtTime(0.05 + engineLevel * 0.15, at, 0.12);
  }

  function updateButtons() {
    for (const button of choiceButtons) {
      if (!button.isConnected) continue;
      const isCar = button.dataset.carMode === "car";
      const active = isCar ? carOn : !carOn;
      const icon = button.querySelector(".car-choice-icon");
      const label = button.querySelector(".car-choice-label");
      if (isCar) {
        if (icon) icon.textContent = busy ? "⌛" : "🚗";
        if (label) label.textContent = busy ? "加载中" : "汽车";
      } else {
        if (icon) icon.textContent = "🚶";
        if (label) label.textContent = "人物";
      }
      button.disabled = busy;
      button.setAttribute("aria-pressed", String(active));
      button.title = isCar ? "切换为约 1 米长的汽车模型" : "切换回原人物模型";
    }
    // 汽车模式下人物服装不适用：蓝精灵 / 红蓝校服按钮置灰禁用。
    for (const dye of document.querySelectorAll("#dyes button[data-kit], #dyes button[data-shuffle]")) {
      const disable = busy || carOn;
      if (dye.disabled !== disable) dye.disabled = disable;
      dye.setAttribute("aria-disabled", String(disable));
    }
  }

  function ensureLookSection() {
    const look = document.getElementById("look");
    if (!look) return null;
    let section = document.getElementById("car-look-section");
    if (!section) {
      section = document.createElement("div");
      section.id = "car-look-section";
      section.innerHTML =
        '<label>人物 / 汽车形象</label>' +
        '<div id="car-look-choices" role="group" aria-label="人物或汽车形象">' +
        '<button type="button" class="car-choice" data-car-mode="person" aria-pressed="true">' +
        '<span class="car-choice-icon" aria-hidden="true">🚶</span>' +
        '<span class="car-choice-label">人物</span></button>' +
        '<button type="button" class="car-choice" data-car-mode="car" aria-pressed="false">' +
        '<span class="car-choice-icon" aria-hidden="true">🚗</span>' +
        '<span class="car-choice-label">汽车</span></button>' +
        '</div>';
      // 放在「修改 / 我的奶娃」面板最前面，手机横屏较矮时也无需滚动即可看到。
      look.insertBefore(section, look.firstChild);
    }
    for (const button of section.querySelectorAll(".car-choice")) {
      if (button._carChoiceBound) continue;
      button._carChoiceBound = true;
      const targetOn = button.dataset.carMode === "car";
      const activate = () => {
        if (busy || targetOn === carOn) return;
        void setCar(targetOn);
      };
      button.addEventListener("pointerdown", (event) => {
        if (button.disabled) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        button._lastActivateAt = performance.now();
        event.preventDefault();
        activate();
      });
      button.addEventListener("click", () => {
        if (performance.now() - (button._lastActivateAt || 0) < 600) return;
        activate();
      });
      choiceButtons.push(button);
    }
    return section;
  }

  function ensureButtons() {
    if (!document.body) return;
    ensureLookSection();
    // 清理旧版独立形象栏/工具栏按钮，统一收进「修改」子菜单。
    for (const id of ["car-appearance-bar", "car-mode-tools", "car-mode-live", "car-mode-touch"]) {
      document.getElementById(id)?.remove();
    }
    // 提前把汽车模型解析好，点击「汽车/人物」时可以立刻切换，无需等待加载。
    const world = window.__campusWorld;
    if (world?.loadCar && world?.getActorRoot?.() && !world.car && !world.carLoading) {
      world.loadCar().catch(() => {});
    }
    maybeRestoreCarMode();
    updateButtons();
  }

  async function setCar(targetOn, options = {}) {
    if (targetOn && (window.__defense?.active || window.__campusRoomId >= 100000)) return;
    if (busy || targetOn === carOn) return;
    const silent = Boolean(options && options.silent);
    const say = (text) => { if (!silent) notify(text); };
    const world = window.__campusWorld;
    if (!world?.loadCar || !world?.setCarMode) {
      if (!silent) notify("汽车模型尚未就绪，请先进入「奶娃漫游」");
      return;
    }
    carRestoreTried = true;
    // 切换形象时自动退出正在使用的鞭炮/水枪模式。
    try {
      window.__firecracker?.cancelAim?.();
    } catch {
      // ignore
    }
    try {
      window.__campusCarResetInertia?.();
    } catch {
      // ignore
    }
    if (targetOn && !world.car) {
      busy = true;
      updateButtons();
      say("🚗 正在加载汽车模型…");
    }
    try {
      if (targetOn) {
        const car = world.car || (await world.loadCar());
        const perspective = document.getElementById("perspective");
        if (perspective && perspective.textContent.trim() === "第三人称") {
          perspective.click();
        }
        if (!world.setCarMode(true)) throw new Error("setCarMode failed");
        try { window.__campusRequestRender?.(); } catch { /* ignore */ }
        carOn = true;
        saveCarState(true);
        sendCarState();
        startWheelSpin(car);
        startEngineSound();
        say("🚗 已切换为汽车（约 1 米长）");
      } else {
        if (!world.setCarMode(false)) throw new Error("setCarMode failed");
        try { window.__campusRequestRender?.(); } catch { /* ignore */ }
        carOn = false;
        saveCarState(false);
        sendCarState();
        stopWheelSpin();
        stopEngineSound();
        say("已切换回人物模型");
      }
    } catch (error) {
      console.warn("car mode error", error);
      if (!silent) notify("汽车模型加载失败，请刷新页面后再试");
    } finally {
      busy = false;
      updateButtons();
    }
  }

  async function toggleCar() {
    return setCar(!carOn);
  }

  function startWheelSpin(car) {
    stopWheelSpin();
    wheelBaseline = (car.wheels || []).map((wheel) => wheel.rotation.x);
    wheelAngle = 0;
    const player = window.__campusWorld?.getPlayer?.();
    lastCarPos = player ? [...player.position] : null;
    lastWheelTime = performance.now();
    engineLevel = 0;
    spinRaf = requestAnimationFrame(stepWheelSpin);
  }

  function stopWheelSpin() {
    if (spinRaf) cancelAnimationFrame(spinRaf);
    spinRaf = 0;
    wheelBaseline = [];
    wheelAngle = 0;
    lastCarPos = null;
    lastWheelTime = 0;
    engineLevel = 0;
  }

  function stepWheelSpin() {
    spinRaf = 0;
    if (!carOn) return;
    const car = window.__campusWorld?.car;
    const player = window.__campusWorld?.getPlayer?.();
    let speed = 0;
    if (car && player) {
      const now = performance.now();
      const dt = lastWheelTime ? Math.min(0.1, Math.max(0.001, (now - lastWheelTime) / 1000)) : 0.016;
      lastWheelTime = now;
      if (lastCarPos) {
        const distance = Math.hypot(
          player.position[0] - lastCarPos[0],
          player.position[2] - lastCarPos[2],
        );
        if (distance < 1.25) {
          speed = distance / dt;
          wheelAngle = (wheelAngle + distance / 0.062) % (Math.PI * 2);
          for (let i = 0; i < (car.wheels || []).length; i += 1) {
            const wheel = car.wheels[i];
            wheel.rotation.x = (wheelBaseline[i] || 0) - wheelAngle;
          }
        }
      }
      lastCarPos = [...player.position];
    }
    updateEngineSound(speed);
    spinRaf = requestAnimationFrame(stepWheelSpin);
  }

  window.__carMode = {
    isOn: () => carOn,
    toggle: toggleCar,
    set: setCar,
    engineState: () => engine
      ? { running: true, level: engineLevel, gain: engine.master.gain.value, freq: engine.low.frequency.value }
      : null,
  };

  window.addEventListener("DOMContentLoaded", ensureButtons);
  window.setInterval(ensureButtons, 500);
  ensureButtons();
  connectCarNet();
})();
