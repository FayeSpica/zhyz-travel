// Exercise the same player motor and tower index used in the browser.
const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../site/tour-3c5557f5aaed.js"), "utf8");
const window = {__defense:{active:true}};
const context = {window};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../site/defense-platforms.js"),"utf8"),context);
const start = source.indexOf("function x9(world");
const end = source.indexOf(";var{sin:je",start);
const {motor,config} = vm.runInNewContext(source.slice(start,end)+";({motor:x9,config:g8})",context);
const pads=window.__defensePlatforms;
const catalog={unit:1.3,towerHeights:[1.9]};
const world={killY:-3,slide(){},ground:()=>0,ceiling:()=>40};
const spot=[0,0,1,[-4,0,-4]];
for (const fps of [10,30,60,120]) {
  const m=motor(world,config);
  const step=(x=0)=>m.step({x,z:0},1/fps);
  window.__campusWorld={
    getPlayer:()=>({position:[m.position.x,m.position.y,m.position.z]}),
    recheckFooting:()=>m.step({x:0,z:0},0)
  };
  pads.update([spot,[1,0,1,[-4,6,-4]]],catalog);
  m.position.x=-6; m.position.z=-4;
  for(let i=0;i<fps;i++)step(3);
  assert(m.position.x < -4.9, "cannot walk through turret");
  assert(m.jump());
  step();
  assert(m.jump());
  for(let i=0;i<fps*3 && m.state.air;i++)step(m.position.x < -4.2 ? 3 : 0);
  assert(!m.state.air);
  assert.equal(m.position.y,1.9*1.3,"should land on lower turret");
  pads.update([[1,0,1,[-4,6,-4]]],catalog);
  assert(m.state.air,"moving or removing support wakes an idle player");
  for(let i=0;i<fps && m.state.air;i++)step();
  assert.equal(m.position.y,0);
  pads.update([],catalog);
}
console.log("Tower platforms: wall, double jump, stacked floors and removal passed at 10–120 FPS");
