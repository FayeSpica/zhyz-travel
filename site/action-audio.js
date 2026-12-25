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
  // One preload for both stems. A failed tower download must never mute the player's gun.
  let turretBank, loadingTurrets;
  function loadGuns() {
    loadingTurrets ||= load("/audio/turrets-8b56f71667e17bcd.wav", 7.349)
      .then(decoded => { turretBank = decoded; })
      .catch(() => { loadingTurrets = null; console.warn("塔防音效未载入，使用备用音效"); });
    return Promise.all([loadShots(), loadingTurrets]);
  }
  function loadShots() {
    return loading ||= load("/audio/defense-545d98d8544faca7.wav", 2.009)
      .then(decoded => { bank = decoded; })
      .catch(() => { loading = null; console.warn("未能预载枪械音效"); });
  }

  // [source offset, source length, playback rate, gain, delay]. The existing action
  // clip supplies the short impact (2.4) and cloth swish (1.54) for hand movements.
  // The low thump alone disappears on a phone. Layer a midrange crack on the attack,
  // leaving a short silence before the next machine-gun shot for separation.
  const shots = [
    [[0,.098,.90,.62], [.321,.151,1.62,.49,.007], [2.401,.027,.79,.37,.003]], // 重机枪
    [[.18,.127,.53,.45], [1.29,.42,1.13,.82,.009], [.32,.29,.97,.48,.024],
      [.253,.061,.63,.28,.297], [2.40,.030,.64,.27,.407]], // 霰弹展开、泵动
    [[.32,.295,.91,.64], [2.4,.037,.59,.38], [.85,.43,1.27,.39,.015]], // 榴弹发射
    [[1.29,.71,1,.78], [.32,.52,.79,.58,.036], [.252,.067,.43,.32,.018]], // 爆炸
    [[2.40,.021,1.3,.30], [.253,.046,.87,.22,.013]], // 确认命中
    [[2.40,.033,.71,.31], [.181,.046,.50,.24,.038]], // 退匣
    [[.253,.047,.57,.30], [0,.063,1.17,.33,.027]], // 入匣 / 逐发装填
    [[.181,.056,.64,.32], [2.401,.034,.77,.35,.078], [0,.056,1.06,.26,.08]], // 拉栓
    [[.254,.038,.77,.27], [1.54,.185,.89,.50,.021]], // 拔环投掷
    [[2.401,.018,1.22,.26]], // 空仓
    [[.253,.049,.53,.22], [2.401,.023,.86,.21,.052]], // 切换武器
    null, null, null, null, // 11–14 reserved. Rifle effects have separate IDs on the wire.
    [[.181,.094,.83,.60], [1.291,.122,1.22,.54,.004], [0,.041,1.21,.24,.047]], // 步枪
    [[0,.119,.75,.72], [1.29,.54,.92,.76,.006], [.321,.39,.86,.48,.031],
      [.253,.052,.54,.31,.44], [2.401,.033,.73,.30,.56]], // 狙击 · 回响和拉栓
    [[0,.071,1.21,.58], [.321,.098,1.78,.46,.004]], // 冲锋枪 · 短点射
    [[.85,.36,1.84,.47], [.181,.133,1.18,.55], [1.59,.129,.88,.44,.036]], // 等离子
    [[.181,.137,.78,.57], [.32,.55,1.29,.62,.014], [1.291,.36,.74,.49,.032],
      [1.585,.16,.69,.54,.007]] // 电磁轨道
  ];

  // Offline edits of defense-545d98d8544faca7 and action-c93247f6d3a11eb3.
  // [offset, duration, trim, fallback shot]. Keep the complete volley on one voice.
  const towers = [
    [0,       .238792, .92, 0],  // 双联 · 错峰双响
    [.258792, .389833, .72, 18], // 低温 · 气流和脆裂
    [.668625, .570667, .96, 3],  // 爆破
    [1.259292,.552125, .88, 2],  // 导弹 · 推进尾焰
    [1.831417,.489,    .98, 19], // 磁轨 · 放电后击发
    [2.340417,.375,    .69, 3],  // 喷火
    [2.735417,.296458, .74, 18], // 跳弧
    [3.051875,.633917, .97, 2],  // 迫击炮
    [3.705792,.16675,  .81, 0],  // 加特林
    [3.892542,.2445,   .66, 18], // 激光
    [4.157042,.664,    .85, 19], // 脉冲
    [4.841042,.6345,   .65, 8],  // 释压阀
    [5.495542,.933083, 1,   3],  // 重炮 · 炮闩回位
    [6.448625,.52675,  .91, 2],  // 三连发
    [6.995375,.353083, .83, 7]   // 地刺 · 弹出、复位
  ];

  // One shared mix per device. The distant low-pass is shared by all towers and teammates.
  let mix;
  function gunMix(ctx) {
    if (mix?.ctx === ctx) return mix;
    const local = ctx.createDynamicsCompressor(), distant = ctx.createBiquadFilter(), out = ctx.createGain();
    local.threshold.value = -6;
    local.knee.value = 6;
    local.ratio.value = 10;
    local.attack.value = .002;
    local.release.value = .09;
    distant.type = "lowpass";
    distant.frequency.value = 3400;
    distant.Q.value = .4;
    out.gain.value = .78;
    const field = ctx.createGain();
    field.gain.value = 1;
    distant.connect(field);
    field.connect(local);
    local.connect(out).connect(ctx.destination);
    distantAt = 0;
    return mix = {ctx, local, distant, field, last:[], towerLast:[], farTowerAt:0, towerVoices:0};
  }

  const maxVoices = 16;
  function tower(kind, distance, pan = 0) {
    if ((!bank && !turretBank) || document.hidden || !towers[kind] ||
        !Number.isFinite(distance) || distance < 0 || distance >= 68) return;
    const ctx = getContext();
    if (!ctx) return;
    const bus = gunMix(ctx), now = ctx.currentTime, far = distance > 21;
    if (far && now < bus.farTowerAt) return;
    // Leave five voices free for player weapons. Cull distant repeats first.
    const key = kind + (far ? towers.length : 0);
    if (voices.size >= maxVoices - 5 || bus.towerVoices >= (far ? 3 : 7) ||
        now - bus.towerLast[key] < (far ? .17 : .082)) return;
    if (far) bus.farTowerAt = now + .085;
    bus.towerLast[key] = now;
    const [offset,length,trim,fallback] = towers[kind];
    const volume = trim * Math.min(1,(68-distance)/16) / (1+Math.max(0,distance-5)/15);
    const output = far ? bus.distant : bus.field;
    if (!turretBank) return layers(bus, shots[fallback], volume, 1, output, true);
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    const stereo = ctx.createStereoPanner?.();
    source.buffer = turretBank;
    source.playbackRate.value = .955 + Math.random() * .09;
    gain.gain.value = volume;
    source.connect(gain);
    if (stereo) {
      stereo.pan.value = Number.isFinite(pan) ? Math.max(-.82,Math.min(.82,pan)) : 0;
      gain.connect(stereo).connect(output);
    } else gain.connect(output);
    voices.add(source);
    bus.towerVoices++;
    source.onended = () => {
      if (voices.delete(source)) bus.towerVoices--;
      source.disconnect(); gain.disconnect(); stereo?.disconnect();
    };
    source.start(now, offset, length);
  }

  function gun(kind, volume = 1) {
    if (!Number.isFinite(volume) || volume < .025 || document.hidden || !shots[kind]) return;
    if (!bank) {
      if (volume === 1 && (kind < 3 || kind >= 15)) play("hit");
      return;
    }
    const ctx = getContext();
    if (!ctx || ctx.state === "closed") return;
    const bus = gunMix(ctx), now = ctx.currentTime, remote = volume < .47;
    if (remote) {
      if (now < distantAt || voices.size >= 8) return;
      distantAt = now + .095;
    } else {
      const gap = kind === 9 ? .24 : kind === 3 || kind === 10 ? .1 : .045;
      if (now - bus.last[kind] < gap) return;
      bus.last[kind] = now;
    }
    const playerShot = !remote && (kind < 3 || kind >= 15);
    const limit = Math.min(remote ? 2 : 5, maxVoices - voices.size - (playerShot ? 0 : 5));
    if (limit <= 0) return;
    if (playerShot && bus.field.gain.cancelScheduledValues) {
      // Briefly make room for the player's attack, including over ringing cannon tails.
      const gain = bus.field.gain;
      const current = gain.value;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(current, now);
      gain.linearRampToValueAtTime(.72, now + .004);
      gain.setValueAtTime(.72, now + .058);
      gain.linearRampToValueAtTime(1, now + .16);
    }
    layers(bus, shots[kind], volume, limit, remote ? bus.distant : bus.local, false, kind < 4 || kind >= 15);
  }

  function layers(bus, cue, volume, limit, output, turret, vary = true) {
    const ctx = bus.ctx, now = ctx.currentTime;
    const variation = vary ? .98 + Math.random() * .04 : 1;
    let count = 0;
    for (const [offset, length, rate, level, delay = 0] of cue) {
      if (count >= limit) break;
      const clip = offset >= 1.54 ? buffer : bank;
      if (!clip) continue;
      const speed = rate * variation;
      const start = now + delay, end = start + length / speed;
      const gain = ctx.createGain(), source = ctx.createBufferSource();
      const peak = level * Math.min(1, volume);
      source.buffer = clip;
      source.playbackRate.value = speed;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(peak, start + .001);
      gain.gain.setValueAtTime(peak, end - Math.min(.028, (end - start) * .35));
      gain.gain.linearRampToValueAtTime(0, end);
      source.connect(gain).connect(output);
      voices.add(source);
      if (turret) bus.towerVoices++;
      source.onended = () => {
        if (voices.delete(source) && turret) bus.towerVoices--;
        source.disconnect();
        gain.disconnect();
      };
      source.start(start, offset, length);
      count++;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    for (const source of active.values()) source.stop();
    active.clear();
    for (const source of voices) source.stop();
    voices.clear();
    if (mix) mix.towerVoices = 0;
  });
  window.__campusActionAudio = { getContext, preload, play, loadGuns, gun, tower };
})();
