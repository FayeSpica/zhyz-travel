// 动作音效共享播放设备。手机端在用户手势内解锁，通话或切到后台后可恢复。
(() => {
  "use strict";
  let context = null;

  function getContext() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      if (!context || context.state === "closed") context = new Ctor();
      if (context.state === "suspended" || context.state === "interrupted") {
        context.resume().catch(() => {});
      }
      return context;
    } catch {
      return null;
    }
  }

  for (const type of ["pointerdown", "touchend", "keydown"]) {
    window.addEventListener(type, getContext, { capture: true, passive: true });
  }

  // 一个单声道文件，按秒切分。加载时解码一次，播放只创建轻量的源节点。
  const clips = {
    flight: [0, 1.18, 0.52],
    // 三剑共用短破风段，避开持续的有调尾音。
    cut: [1.54, 0.19, 0.54],
    hit: [2.40, 0.34, 0.76],
  };
  let buffer = null;
  const active = new Map();

  async function load(url, minimum) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch(url, { cache: "force-cache", signal: controller.signal });
      if (!response.ok) throw Error("audio HTTP " + response.status);
      const bytes = await response.arrayBuffer();
      const decoder = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 24000);
      const decoded = await new Promise((resolve, reject) => decoder.decodeAudioData(bytes, resolve, reject));
      if (decoded.duration < minimum) throw Error("incomplete action audio");
      return decoded;
    } finally {
      clearTimeout(timer);
    }
  }

  async function preload(remote, local) {
    if (!window.OfflineAudioContext && !window.webkitOfflineAudioContext) return false;
    for (const url of remote ? [remote, local] : [local]) {
      try {
        buffer = await load(url, 2.739);
        return true;
      } catch {}
    }
    console.warn("动作音效未能加载");
    return false;
  }

  function play(name, delay = 0) {
    if (!buffer || !clips[name] || document.hidden) return;
    try {
      const ctx = getContext();
      if (!ctx) return;
      const [offset, duration, level] = clips[name];
      const at = ctx.currentTime + delay;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = level;
      if (name === "cut") {
        gain.gain.setValueAtTime(level, at + 0.125);
        gain.gain.linearRampToValueAtTime(0, at + duration);
      }
      source.connect(gain).connect(ctx.destination);
      const previous = active.get(name);
      if (previous) previous.stop(at);
      active.set(name, source);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        if (active.get(name) === source) active.delete(name);
      };
      source.start(at, offset, duration);
    } catch {}
  }

  // CC0 samples by rubberduck, https://opengameart.org/content/50-cc0-sci-fi-sfx
  // Mono excerpts of shoot_01, shoot_02, explosion_01, rocket_01 and explosion_02.
  let bank, loading, distantAt = 0;
  const voices = new Set();
  function loadGuns() {
    return loading ||= load("/audio/defense-545d98d8544faca7.wav", 2.009)
      .then(decoded => { bank = decoded; })
      .catch(() => { loading = null; console.warn("未能预载枪械音效"); });
  }

  // Each layer is [offset, length, playback rate, gain, delay] in the shared sample bank.
  const shots = [
    [[0,.14,.88,.73], [.32,.15,1.48,.35]],
    [[.18,.14,.74,.65], [.32,.51,.96,.75], [.18,.065,.8,.25,.32]],
    [[.32,.23,.74,.64], [.85,.43,1.16,.42]],
    [[1.29,.71,.91,.94], [.32,.43,.8,.42,.04]],
    [[.18,.062,1.36,.39]]
  ];
  function gun(kind, volume = 1) {
    if (volume < .025 || document.hidden || !shots[kind]) return;
    if (!bank) {
      if (volume === 1 && kind < 3) play("hit");
      return;
    }
    const ctx = getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (volume < .47) {
      if (now < distantAt || voices.size >= 8) return;
      distantAt = now + .085;
    }
    for (const [offset, length, rate, level, delay = 0] of shots[kind]) {
      if (voices.size >= 16) break;
      const source = ctx.createBufferSource(), gain = ctx.createGain();
      const start = now + delay, end = start + length / rate;
      source.buffer = bank;
      source.playbackRate.value = rate;
      gain.gain.setValueAtTime(level * volume, start);
      gain.gain.setValueAtTime(level * volume, end - .022);
      gain.gain.linearRampToValueAtTime(0, end);
      source.connect(gain).connect(ctx.destination);
      voices.add(source);
      source.onended = () => { voices.delete(source); source.disconnect(); gain.disconnect(); };
      source.start(start, offset, length);
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    for (const source of active.values()) source.stop();
    active.clear();
    for (const source of voices) source.stop();
    voices.clear();
  });
  window.__campusActionAudio = { getContext, preload, play, loadGuns, gun };
})();
