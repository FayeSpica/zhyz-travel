// Exercise the shipped WAV boundaries and voice budget without an audio device.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const started = [], pans = [];
const param = () => ({value:0,events:[],
  setValueAtTime(value,at){this.value=value;this.events.push([value,at])},
  linearRampToValueAtTime(value,at){this.value=value;this.events.push([value,at])},
  cancelScheduledValues(at){this.events=this.events.filter(([,t])=>t<at)}
});
const node = () => ({connect(next){this.next=next;return next},disconnect(){this.disconnected=true}});
class Device {
  currentTime = 1;
  createBuffer(channels,length,sampleRate){
    assert.equal(channels,1);
    const data=new Float32Array(length);
    return {sampleRate,duration:length/sampleRate,getChannelData(){return data}};
  }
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
    return {...node(),playbackRate:param(),stop(time=0){this.stopAt=time},start(time,offset,duration){
      if(!this.loop)assert(offset>=0 && duration>0 && offset+duration<=this.buffer.duration);
      started.push({source:this,offset,duration});
    }};
  }
  decodeAudioData(bytes,ok){
    assert.equal(bytes.toString("ascii",0,4),"RIFF");
    const start=bytes.indexOf("data")+8,rate=bytes.readUInt32LE(28);
    const clip=this.createBuffer(1,(bytes.length-start)/2,rate/2), data=clip.getChannelData(0);
    for(let i=0;i<data.length;i++)data[i]=bytes.readInt16LE(start+2*i)/32768;
    ok({...clip,bytes,start,rate});
  }
}
async function test(){
  const window={AudioContext:Device,OfflineAudioContext:Device,addEventListener(){}};
  const document={addEventListener(type,fn){this[type]=fn}};
  const site=path.join(__dirname,"../site");
  const fetch=async url=>({ok:true,arrayBuffer:async()=>fs.readFileSync(path.join(site,url))});
  vm.runInNewContext(fs.readFileSync(path.join(site,"action-audio.js"),"utf8"),
    {window,document,console,fetch,AbortController,setTimeout,clearTimeout});
  const audio=window.__campusActionAudio,ctx=audio.getContext();
  assert.equal(audio.loadGuns,undefined);
  vm.runInNewContext(fs.readFileSync(path.join(site,"defense-audio.js"),"utf8"),{window,document,console});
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
  for(const {source} of started.splice(0))source.onended();

  ctx.currentTime=30;
  audio.motor(false,0);
  audio.motor(true,0);
  audio.motor(true,1);
  assert.equal(started.length,1);
  const rotor=started.pop().source, loop=rotor.buffer.getChannelData(0);
  assert(rotor.loop && loop[0]===0 && loop.at(-1)===0);
  assert(Math.max(...loop)<1 && Math.min(...loop)>-1 && Math.max(...loop)>.4);
  assert.deepEqual(rotor.playbackRate.events.at(-1),[1,30.48]);
  ctx.currentTime+=.48;
  for(let i=0;i<7;i++)audio.tower(i,4);
  const field=started.splice(0);
  assert.equal(field.length,7);
  // Jitter around 50 ms; each discharge must occupy just one voice,
  // even with nearby towers and the tail of the preceding shot.
  let prev;
  for(let i=0;i<30;i++){
    ctx.currentTime+=i%2?.042:.058;
    audio.gun(0);
    audio.gun(0); // A duplicate in the same audio frame must be ignored.
    assert.equal(started.length,1);
    const shot=started.pop().source;
    const pcm=shot.buffer.getChannelData(0), peak=Math.max(...pcm.map(Math.abs));
    assert(peak>.4 && peak<.9);
    assert(pcm[0]===0 && Math.abs(pcm.at(-1))<.001);
    assert(shot.buffer.duration<.075);
    prev?.onended();
    prev=shot;
  }
  prev.onended();
  for(const {source} of field)source.onended();
  audio.motor(false,1);
  assert.equal(rotor.stopAt,ctx.currentTime+.72);
  assert.deepEqual(rotor.next.gain.events.at(-1),[0,rotor.stopAt]);
  assert(rotor.playbackRate.events.at(-1)[0]<.25);
  ctx.currentTime+=.36;
  audio.motor(true,.5);
  const resumed=started.pop().source;
  assert.equal(rotor.stopAt,ctx.currentTime+.012);
  assert.equal(resumed.buffer,rotor.buffer);
  assert.equal(resumed.playbackRate.events.at(-1)[1],ctx.currentTime+.24);
  rotor.onended();
  assert(rotor.disconnected && rotor.next.disconnected);
  audio.motor(false,.5);
  assert.equal(resumed.stopAt,ctx.currentTime+.36);
  audio.motor(false,0);
  assert.equal(resumed.stopAt,ctx.currentTime+.012);
  resumed.onended();
  assert(resumed.disconnected && resumed.next.disconnected);
  audio.motor(true,0);
  const tap=started.pop().source;
  audio.motor(false,0);
  assert(tap.stopAt<=ctx.currentTime+.015);
  tap.onended();
  audio.motor(true,0);
  const hidden=started.pop().source;
  document.hidden=true;
  document.visibilitychange();
  audio.motor(true,0);
  assert.equal(started.length,0);
  assert(hidden.stopAt===0 && hidden.disconnected && hidden.next.disconnected);
  console.log("15 turret clips, stereo, 20 rounds/s, rotor ramps, retrigger and cleanup OK");
}
test().catch(error=>{console.error(error);process.exitCode=1});
