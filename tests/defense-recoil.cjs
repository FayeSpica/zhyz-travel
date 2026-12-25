// Exercise the same controller the game samples after zoom and before rendering.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
let spread;
const window = { __defenseADS:{bloom(value){spread=value}} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../site/defense-recoil.js"),"utf8"),{window});
const recoil=window.__defenseRecoil;
function view(now){
  const rotation={x:0,y:0};
  recoil.apply({rotation},now);
  return rotation;
}
function burst(k,interval,zoom,hz){
  recoil.reset();
  const frames=[];
  for(let i=0;i<40;i++){
    const at=i*interval;
    const before=view(at);
    recoil.shot(k,zoom,at);
    assert.deepEqual(view(at),before); // no instant jump between rounds
    for(let j=1;j*1000/hz<45;j++)view(at+j*1000/hz);
    const sample=view(at+45);
    assert(sample.x>0 && sample.x<.065 && Math.abs(sample.y)<.01,JSON.stringify({k,i,sample}));
    frames.push(sample);
    for(let j=1;45+j*1000/hz<interval;j++)view(at+45+j*1000/hz);
  }
  assert.deepEqual(view(40*interval+600),{x:0,y:0});
  assert.equal(spread,0);
  return frames;
}
for(const [k,interval] of [[0,50],[1,680],[2,1240],[5,110],[6,1050],[7,74],[8,280],[9,1480]]){
  const hip=burst(k,interval,0,30), aimed=burst(k,interval,1,60);
  assert.deepEqual(burst(k,interval,0,144),hip);
  assert(aimed.every((v,i)=>v.x<hip[i].x));
  if(interval<150)assert(hip[8].x>hip[0].x*2);
  if(k===7)assert(hip.at(-1).x<1.8*Math.PI/180);
  if(interval>600)assert.deepEqual(hip[0],hip.at(-1));
  assert(recoil.stock(k,20)>0 && recoil.stock(k,500)===0);
}
for(const k of [3,4]){
  recoil.shot(k,0,1);
  assert.deepEqual(view(35),{x:0,y:0});
}
const rotor=new window.DefenseRotor({spinUp:.48,spinDown:.72});
rotor.set(true,0);
assert.equal(rotor.speed(240),.5);
assert.equal(rotor.speed(480),1);
assert(Math.abs(rotor.angle(480)/(Math.PI*2)-2.4)<1e-6);
rotor.set(false,480);
assert.equal(rotor.speed(840),.5);
rotor.set(true,840);
assert.equal(rotor.speed(1080),1);
rotor.set(false,1200);
assert.equal(rotor.speed(1920),0);
assert.equal(rotor.angle(1920),rotor.angle(2400));
recoil.shot(0,0,0);
const kick=view(50).x;
assert.equal(recoil.compensate(.01,50),.01);
assert.equal(recoil.compensate(-kick/2,50),0);
assert.equal(view(50).x,kick/2);
assert.equal(recoil.compensate(-kick,50),-kick/2);
assert.equal(view(50).x,0);
assert.equal(view(302).x,0);
recoil.shot(5,0,600);
recoil.reset();
assert.deepEqual(view(650),{x:0,y:0});
console.log("8 firearms, frame-rate independence, ADS, recovery and manual compensation OK");
