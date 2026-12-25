// Exercise the shipped WAV boundaries and voice budget without an audio device.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const started = [], pans = [];
const param = () => ({value:0,setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){}});
const node = () => ({connect(next){return next},disconnect(){}});
class Device {
  currentTime = 1;
  createGain(){return {...node(),gain:param()}}
  createBiquadFilter(){return {...node(),frequency:param(),Q:param()}}
  createDynamicsCompressor(){
    return {...node(),threshold:param(),knee:param(),ratio:param(),attack:param(),release:param()};
  }
  createStereoPanner(){
    const pan=param();pans.push(pan);
    return {...node(),pan};
  }
  createBufferSource(){
    return {...node(),playbackRate:param(),start(time,offset,duration){
      assert(offset>=0 && duration>0 && offset+duration<=this.buffer.duration);
      started.push({source:this,offset,duration});
    }};
  }
  decodeAudioData(bytes,ok){
    assert.equal(bytes.toString("ascii",0,4),"RIFF");
    const start=bytes.indexOf("data")+8,rate=bytes.readUInt32LE(28);
    ok({duration:(bytes.length-start)/rate,bytes,start,rate});
  }
}
async function test(){
  const window={AudioContext:Device,OfflineAudioContext:Device,addEventListener(){}};
  const site=path.join(__dirname,"../site");
  const fetch=async url=>({ok:true,arrayBuffer:async()=>fs.readFileSync(path.join(site,url))});
  vm.runInNewContext(fs.readFileSync(path.join(site,"action-audio.js"),"utf8"),
    {window,document:{addEventListener(){}},console,fetch,AbortController,setTimeout,clearTimeout});
  const audio=window.__campusActionAudio,ctx=audio.getContext();
  await Promise.all([audio.loadGuns(),audio.loadGuns(),audio.preload(null,"/audio/action-c93247f6d3a11eb3.wav")]);
  let last=0;
  for(let i=0;i<15;i++){
    audio.tower(i,3,i%2?1:-1);
    assert.equal(started.length,1);
    const {source,offset,duration}=started.pop();
    assert(offset>=last);
    last=offset+duration;
    const {bytes,start,rate}=source.buffer;
    const at=start+2*Math.round(offset*rate/2),end=at+2*Math.round(duration*rate/2);
    let peak=0;
    for(let j=at;j<end;j+=2)peak=Math.max(peak,Math.abs(bytes.readInt16LE(j)));
    assert(peak>10000 && peak<32000);
    assert.equal(pans.pop().value,i%2?.82:-.82);
    source.onended();
    ctx.currentTime++;
  }
  audio.tower(0,69);
  assert.equal(started.length,0);
  for(let i=0;i<36;i++)audio.tower(i%15,3);
  assert.equal(started.length,7);
  audio.gun(1);
  assert.equal(started.length,12); // The full five-layer player shotgun still fires.
  for(const {source} of started.splice(0))source.onended();
  ctx.currentTime++;
  audio.tower(2,38);
  audio.tower(2,4);
  assert.equal(started.length,2); // A distant repeat can't silence a near one.
  console.log("15 turret clips, stereo, simultaneous fire and cleanup OK");
}
test().catch(error=>{console.error(error);process.exitCode=1});
