// node tests/air-dash.cjs — 直接运行前端的移动和碰撞逻辑，无需启动 WebGL。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../site/tour-3c5557f5aaed.js"), "utf8");
const start = source.indexOf("function x9(world");
const end = source.indexOf(";var{sin:je", start);
assert(start > 0 && end > start);
const { motor, config } = vm.runInNewContext(
  source.slice(start, end) + ";({motor:x9,config:g8})", { window: {} }
);

for (const fps of [10, 15, 30, 60, 120]) {
  let wall = false, ceiling = 100;
  const world = {
    killY: -3, ground: () => 0, ceiling: () => ceiling,
    slide(p, next, air, config, contact) {
      if (!wall || next.z <= 1) return;
      next.z = 1;
      if (contact) Object.assign(contact, {x: 0, z: -1, depth: .1});
    },
  };
  const m = motor(world, config);
  const step = () => m.step({x: 0, z: 0}, 1 / fps);
  function land() {
    for (let i = 0; i < 5 * fps && m.state.air; i++) {
      step();
      assert(m.position.y + config.height <= ceiling + .011);
    }
    assert(!m.state.air && !m.state.dashed && !m.state.dashJump && !m.state.glide);
    assert.equal(m.state.dashCount, 0);
  }
  for (const delay of [0, .18, .40]) {
    m.position.x = m.position.z = 0;
    m.reset();
    assert(!m.dash(0));
    assert(m.jump());
    step();
    if (delay === 0) assert(m.jump()); // 起冲前已用完二段跳。
    for (let stage = 1; stage <= 3; stage++) {
      const yaw = stage === 2 ? Math.PI / 2 : 0;
      assert(m.dash(yaw));
      assert(!m.dash(yaw)); // 单独连按 Shift 不刷新。
      assert.equal(m.state.dashCount, stage);
      assert.equal(m.state.dashJump, stage < 3);
      if (stage === 3) break;
      for (let i = 0; i < delay * fps; i++) step();
      assert(m.jump());
      assert(!m.jump());
      assert(m.state.vy > 12 && !m.state.glide);
    }
    let peak = 0;
    const z = m.position.z;
    for (let i = 0; i < fps && m.state.dashTime > 0; i++) {
      step();
      peak = Math.max(peak, m.state.glide);
    }
    assert(peak > .99);
    assert(m.position.z - z >= 3.19);
    assert(!m.jump() && !m.dash(0));
    land();
  }
  wall = true;
  m.position.z = 0;
  m.reset();
  m.jump();
  m.dash(0);
  for (let i = 0; i < fps && !m.state.wallReady; i++) step();
  assert(m.state.wallReady && m.position.z <= 1 && !m.dash(0));
  assert(m.jump() && m.state.wallJump && m.state.dashCount === 0);
  assert(m.dash(Math.PI));
  wall = false;
  land();
  ceiling = 1.6;
  m.jump();
  m.dash(0);
  step();
  m.jump();
  land();
}
console.log("PASS 10–120 FPS: three dashes, linked jumps, wall kick, ceiling and landing");
