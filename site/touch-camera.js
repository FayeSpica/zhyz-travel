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
    "左手推动摇杆，滑动空白处转向，双指缩放。按住眼睛滑动可边跑边看，松开回到原视角。持续前跑时镜头会慢慢跟上。";

  const rotation = input.rotation;
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
  const wrap = x => Math.atan2(Math.sin(x), Math.cos(x));
  let eyeId = null, x, y, sensitivity;
  let peek = 0, tilt = 0, returning = 0, fromYaw, fromPitch;
  let follow = 0, runSince = 0, resumeAt = 0, manual = false;
  let spread = 0;
  const view = {
    yaw: 0, pitch: 0, distance: 1, moving: false,
    get holding() { return eyeId !== null; },
    get observing() { return eyeId !== null || !!returning; },
    get manual() { return manual || view.observing; },
    reset, pan, update,
    onStrike() { resumeAt = performance.now() + 1200; }
  };

  function reset() {
    eyeId = null;
    eye.classList.remove("observing");
    manual = false;
    peek = tilt = returning = follow = spread = runSince = 0;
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
    resumeAt = performance.now() + 1200;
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
    resumeAt = returning + 1200;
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
    const running = axis.power >= 0.8 && axis.z < -0.72 && !guide;
    if (!running) runSince = 0;
    else if (!runSince) runSince = now;
    const aiming = document.body.classList.contains("fc-aiming") || document.body.classList.contains("bb-aiming");
    const canFollow = !view.manual && !aiming && !guide && now >= resumeAt;
    if (canFollow) {
      const kick = motor.wallJump && motor.air;
      const chase = running && now - runSince >= 1200 && !motor.air;
      if (moved && (kick || chase)) {
        const target = wrap(heading - Math.PI - rotation.y);
        // 只追随前跑和蹬墙的实际位移。限速避免正对墙体反弹时瞬间翻转。
        const speed = kick ? 2.45 : 1.15;
        const delta = wrap(target - follow);
        follow += clamp(delta * (1 - Math.exp(-dt * 4)), -speed * dt, speed * dt);
        if (chase) rotation.x += (0.08 - rotation.x) * (1 - Math.exp(-dt * 1.7));
      } else if (!motor.air && axis.power && !running) {
        follow *= Math.exp(-dt * 6);
      }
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
    view.moving = !!returning || spread !== goal;
  }
  return view;
};
