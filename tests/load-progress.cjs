// No network or real timers. Campus chunks expand 5x in the browser.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const code = fs.readFileSync(path.join(__dirname, "../site/load-progress.js"), "utf8");
const models = {campus:1000000, car:200000, ice:300000};
const window = {__DEPLOY_CONFIG__:{assets:{models}}};
const dom = {cover:{dataset:{model:"map",bytes:"5000000"}}, progress:{}, loadEta:{}, loadState:{}};
let now = 0, tick;
vm.runInNewContext(code, {
  window, document:{getElementById:k=>dom[k]}, performance:{now:()=>now},
  setInterval:f=>{tick=f;return 1},clearInterval:()=>{tick=null}
});
const loader = window.__campusLoad;
async function test() {
  loader.start();
  assert.match(dom.loadEta.textContent,/估算/);
  let resume;
  const waiting = new Promise(resolve=>{resume=resolve});
  async function* chunks(){
    yield new Uint8Array(500000);
    await waiting;
    yield new Uint8Array(4500000);
  }
  const it=chunks();
  const map=loader.read({body:{getReader:()=>({read:()=>it.next()})}},"campus");
  const car=await loader.read({arrayBuffer:async()=>new ArrayBuffer(models.car)},"car");
  assert.equal(car.byteLength, models.car);
  now=1000;
  tick();
  assert.match(dom.loadState.textContent,/20%/);
  assert.match(dom.loadEta.textContent,/4 秒.*300 KB\/s/);
  now=5100;
  tick();
  assert.match(dom.loadEta.textContent,/等待网络/);
  resume();
  assert.equal((await map).byteLength,5000000);
  loader.building();
  dom.loadState.textContent="正在构建场景";
  now=5500;
  tick();
  assert.equal(dom.loadState.textContent,"正在构建场景");
  await assert.rejects(loader.read({arrayBuffer:async()=>new ArrayBuffer(0)},"ice"),/Incomplete/);
  loader.skip("ice");
  assert.equal(dom.loadEta.hidden,true);
  assert.equal(tick,null);
  console.log("Download ETA: concurrent gzip, stall, scene, fallback and cleanup passed");
}
test().catch(error=>{console.error(error);process.exitCode=1});
