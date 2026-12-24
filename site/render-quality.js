// 画质只改变主相机的绘制负载，不修改场景、导航网格或战斗距离。
window.__initRenderQuality = function (renderer, redraw) {
  const touch = matchMedia("(pointer:coarse)").matches;
  let light = false;
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const name = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    light = /Intel.*\bU?HD Graphics|SwiftShader|llvmpipe/i.test(name);
  } catch {} // 禁止读取显卡信息时仍可按连续渲染的帧间隔调整。
  const byId = id => document.getElementById(id);
  const profiles = ["autoQuality", "fullQuality", "fastMotion"];
  let mode = 0, level = light ? 1 : 0, last = 0, elapsed = 0, count = 0, fast = 0;
  let idleFrames = 0, watching = false;
  // 同一帧允许多个模块请求绘制。按浏览器帧计空闲，长帧不会被当作玩家停下。
  function watchIdle() {
    if (++idleFrames < 3) requestAnimationFrame(watchIdle);
    else {
      watching = false;
      reset();
    }
  }
  let siegeActive = false;
  let ratio = 0, width = 0, height = 0, dpr = 0;

  function apply() {
    width = innerWidth;
    height = innerHeight;
    dpr = devicePixelRatio || 1;
    const base = Math.min(dpr, touch ? 1.25 : 1.65);
    // 为大屏设置像素预算，避免窗口拖到 Retina 屏幕后继续沿用旧 DPR。
    siegeActive = !!window.__defense?.active;
    const combat = siegeActive && level >= 2;
    const budget = combat ? (level === 3 ? 660000 : 1100000) : level === 1 ? 2400000 : 1550000;
    const cap = combat && level === 3 ? .82 : level === 1 ? 1.22 : 1;
    document.body?.classList.toggle("siege-low", combat);
    const next = !level ? base : Math.min(base, Math.max(.75, Math.min(
      cap, Math.sqrt(budget / Math.max(1, width * height))
    )));
    if (next !== ratio) {
      ratio = next;
      renderer.setPixelRatio(next);
    }
    byId("perfNote").textContent = mode === 1 ? "原分辨率和完整植被。" :
      mode === 2 ? "优先流畅，简化远树和远处室内细节。" :
      "自动 · " + ["高清", "均衡", "流畅", "近景"][level] + "。按帧率调节分辨率和远景，低帧时缩短步行视距。";
  }
  function reset() {
    last = elapsed = count = fast = 0;
  }
  for (const [index, id] of profiles.entries()) {
    byId(id).onclick = () => {
      mode = index;
      level = mode === 2 ? 2 : mode === 1 ? 0 : light ? 1 : 0;
      for (const [i, key] of profiles.entries()) {
        byId(key).classList.toggle("active", mode === i);
        byId(key).setAttribute("aria-pressed", String(mode === i));
      }
      reset();
      apply();
      redraw();
    };
  }
  document.addEventListener("visibilitychange", () => {
    reset();
    if (!document.hidden) redraw();
  });
  apply();
  return {
    shadowSize: light ? 1536 : touch ? 2048 : 3072,
    // 仅在持续严重掉帧时缩短步行远景。全景、剖视、自由飞行和战斗判定保持原样。
    view(camera, fog, walking, night, tier) {
      const near = walking && tier === 3;
      // Keep the longest sight line (110 m plus the camera offset) visible.
      const far = near ? 165 : walking && siegeActive && tier === 2 ? 215 : 4500;
      if (camera.far !== far) {
        camera.far = far;
        camera.updateProjectionMatrix();
      }
      const siege = walking && window.__defense?.active;
      fog.density = siege ? .013 - .006 * (window.__defenseADS?.amount || 0) : near ? .0105 : night ? .00345 : .0025;
      if (siege) fog.color.setHex(night ? 0x192535 : 0x637987);
    },
    frame(active, section) {
      if (siegeActive !== !!window.__defense?.active || width !== innerWidth || height !== innerHeight || dpr !== devicePixelRatio) {
        reset();
        apply();
      }
      // 分层查看和原画不裁剪远处的家具。自动高清只省略远处室内摆设。
      if (section || mode === 1) return -1;
      if (!mode && active && !document.hidden) {
        idleFrames = 0;
        if (!watching) {
          watching = true;
          requestAnimationFrame(watchIdle);
        }
        const now = document.timeline?.currentTime ?? performance.now();
        const dt = now - last;
        if (dt >= 4) {
          if (!last || dt > 1200) reset();
          else {
            elapsed += dt;
            count++;
          }
          last = now;
          if (elapsed >= 1600 && count >= 5) {
            const fps = count * 1000 / elapsed;
            const previous = level;
            // 降档需要一整段持续低帧，恢复需三段，防止反复重建帧缓冲。
            fast = fps > (level === 3 ? 36 : 53) ? fast + 1 : 0;
            if (fps < (level === 0 ? 41 : level === 1 ? 30 : 23)) level = Math.min(3, level + 1);
            else if (fast >= 3) level = Math.max(0, level - 1);
            count = elapsed = 0;
            if (level !== previous) {
              reset();
              apply();
            }
          }
        }
      }
      return level;
    },
  };
};
