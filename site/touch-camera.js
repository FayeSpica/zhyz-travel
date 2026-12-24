/* 手机第三人称镜头。移动输入仍按原相机计算，观察、跟随和拉远只叠加在渲染相机上。 */
window.__createTouchCamera = function (hud, axis, input, render) {
  const eye = document.createElement("button");
  eye.id = "touchLook";
  eye.type = "button";
  eye.title = "按住滑动，自由观察";
  eye.setAttribute("aria-label", eye.title);
  eye.innerHTML = '<svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12Q6 5 12 5T22 12Q18 19 12 19T2 12Z"/><circle cx="12" cy="12" r="3.5"/></svg>';
  hud.appendChild(eye);
  document.getElementById("touchInfo").textContent =
    "左手推动摇杆，滑动空白处转向，双指缩放。按住眼睛滑动可边跑边看，松开回到原视角。停止滑屏后，镜头会慢慢回到人物身后。";

  const rotation = input.rotation;
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
  const wrap = x => Math.atan2(Math.sin(x), Math.cos(x));
  let eyeId = null, x, y, sensitivity;
  let peek = 0, tilt = 0, returning = 0, fromYaw, fromPitch;
  let follow = 0, resumeAt = 0, manual = false, wakeTimer = 0;
  // 静止时场景按需绘制。到点只唤醒一帧，回正期间再连续绘制。
  function deferFollow() {
    clearTimeout(wakeTimer);
    resumeAt = performance.now() + 1200;
    wakeTimer = setTimeout(render, 1210);
  }
  let spread = 0;
  const view = {
    yaw: 0, pitch: 0, distance: 1, moving: false,
    get holding() { return eyeId !== null; },
    get observing() { return eyeId !== null || !!returning; },
    get manual() { return manual || view.observing; },
    reset, pan, update,
    dragSight(dx, dy) {
      if (eyeId !== null) return;
      const rate = Math.PI / clamp(Math.min(innerWidth, innerHeight) * 1.55, 490, 940);
      rotation.y -= dx * rate;
      rotation.x = clamp(rotation.x - dy * rate * .72, -1.01, .63);
      render();
    },
    onStrike: deferFollow
  };

  function reset() {
    eyeId = null;
    eye.classList.remove("observing");
    manual = false;
    clearTimeout(wakeTimer);
    peek = tilt = returning = follow = spread = 0;
    resumeAt = performance.now() + 1200;
    view.moving = false;
    view.distance = 1;
    view.yaw = view.pitch = 0;
  }

  // 主动滑屏接管当前画面，不能让跟随角度反复传入摇杆，导致斜跑绕圈。
  function pan(active) {
    if (active && eyeId !== null) return;
    if (active && !manual) {
      rotation.y += follow + peek;
      if (tilt) rotation.x = clamp(rotation.x + tilt, -1.01, 0.63);
      follow = peek = tilt = returning = 0;
      window.__campusSwordTurn = null;
    }
    manual = active;
    if (active) clearTimeout(wakeTimer);
    else deferFollow();
  }

  eye.addEventListener("pointerdown", e => {
    e.preventDefault();
    if (manual || eyeId !== null || eye.hidden) return;
    eyeId = e.pointerId;
    eye.setPointerCapture(eyeId);
    x = e.clientX;
    y = e.clientY;
    sensitivity = Math.PI / clamp(Math.min(innerWidth, innerHeight) * 0.5, 145, 275);
    returning = 0;
    window.__campusSwordTurn = null;
    eye.classList.add("observing");
  });
  eye.addEventListener("pointermove", e => {
    if (eyeId !== e.pointerId) return;
    peek = clamp(peek - (e.clientX - x) * sensitivity, -Math.PI, Math.PI);
    tilt = clamp(tilt - (e.clientY - y) * sensitivity * 0.45, -1.01 - rotation.x, 0.63 - rotation.x);
    x = e.clientX;
    y = e.clientY;
    render();
  });
  function release(e) {
    if (eyeId !== e.pointerId) return;
    eyeId = null;
    eye.classList.remove("observing");
    fromYaw = peek;
    fromPitch = tilt;
    returning = performance.now();
    deferFollow();
    render();
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) eye.addEventListener(event, release);

  function update(now, dt, restart, first, guide, motor, moved, heading) {
    const disabled = first || window.__campusWorld?.isCarMode?.() || window.__rocket?.isPlacing?.();
    if (eye.hidden !== !!disabled) eye.hidden = !!disabled;
    if (restart || disabled || window.__campusDead) {
      reset();
      return;
    }
    if (returning) {
      const t = clamp((now - returning) / 340, 0, 1);
      const weight = 1 - t * t * (3 - 2 * t);
      peek = fromYaw * weight;
      tilt = fromPitch * weight;
      if (t === 1) returning = 0;
    }
    const aiming = window.__defense?.active || document.body.classList.contains("fc-aiming") || document.body.classList.contains("bb-aiming");
    const kick = motor.wallJump && motor.air && moved;
    let centering = false;
    if (!view.manual && !aiming && !guide && now >= resumeAt && (!motor.air || kick)) {
      // 用角色实际朝向，沿最短弧回正。移动时只改渲染偏移，松开摇杆再合并到输入相机。
      const delta = wrap(heading - Math.PI - rotation.y - follow);
      const step = Math.min(dt, 0.05);
      const limit = (kick ? 2.45 : 1.55) * step;
      const pitch = 0.08 - rotation.x;
      follow += Math.abs(delta) < 0.002 ? delta :
        clamp(delta * (1 - Math.exp(-step * 3.5)), -limit, limit);
      if (!kick) rotation.x += Math.abs(pitch) < 0.002 ? pitch : pitch * (1 - Math.exp(-step * 2.7));
      centering = Math.abs(delta) >= 0.002 || (!kick && Math.abs(pitch) >= 0.002);
    }
    if (!axis.power && !motor.air && !view.observing) {
      rotation.y += follow;
      follow = 0;
    }
    // 在原有相机碰撞检测之前调整理想距离，贴墙仍由原来的探测射线收镜。
    const goal = motor.air && motor.qinggong && !aiming ? 0.16 : 0;
    spread += (goal - spread) * (1 - Math.exp(-dt * (goal ? 6 : 8)));
    if (Math.abs(goal - spread) < 0.001) spread = goal;
    view.distance = 1 + spread;
    view.yaw = follow + peek;
    view.pitch = tilt;
    view.moving = centering || !!returning || spread !== goal;
  }
  return view;
};
