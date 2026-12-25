// Sample the last impulse by elapsed time. Extra network renders must not
// advance the kick, and missed frames must not slow down recovery.
(() => {
  "use strict";
  // Angles in degrees, times in ms. Lift persists between rounds of a burst,
  // punch is the short impact felt even when the sustained lift has capped.
  const profiles = [
    {lift:.21, punch:.08, cap:3.1, side:.068, ads:.56, rise:19, hold:80, recover:415, pulseEnd:36},
    {lift:1.3, punch:1.05, cap:1.3, side:.19, ads:.65, rise:51, hold:90, recover:400},
    {lift:1.8, punch:1.12, cap:1.8, side:.22, ads:.61, rise:60, hold:115, recover:530},
    null, null, // sword, grenade
    {lift:.33, punch:.18, cap:2.25, side:.1, ads:.49, rise:31, hold:111, recover:355},
    {lift:1.42, punch:.96, cap:1.42, side:.12, ads:.29, rise:49, hold:100, recover:485},
    {lift:.19, punch:.13, cap:1.65, side:.12, ads:.58, rise:27, hold:83, recover:290, pulseEnd:72},
    {lift:.28, punch:.24, cap:.86, side:.04, ads:.54, rise:42, hold:175, recover:381},
    {lift:1.05, punch:.83, cap:1.05, side:.06, ads:.43, rise:46, hold:91, recover:418}
  ];
  const rad=Math.PI/180;
  const drift=[0,-.32,-.74,-.85,-.52,.15,.63,.92,.54,.12,-.56,-.73];
  let profile, start, step, fromX, fromY, toX, toY, punch, paid, spread;
  let pitch=0, yaw=0;
  function smooth(t){
    t=Math.max(0,Math.min(1,t));
    return t*t*(3-2*t);
  }
  function reset(){
    profile=null;
    pitch=yaw=0;
    window.__defenseADS?.bloom(0);
  }
  function sample(now){
    if(!profile)return false;
    const age=Math.max(0,now-start), {rise,hold,recover}=profile;
    if(age>=recover){reset();return false}
    const up=1-Math.max(0,1-age/rise)**3;
    const settle=1-smooth((age-hold)/(recover-hold));
    // Finish the transient before the next legal shot, even on the 74 ms SMG.
    const pulseEnd=profile.pulseEnd??rise*3.5;
    const pulse=up*(1-smooth((age-rise)/(pulseEnd-rise)));
    pitch=Math.max(0,(fromX+(toX-fromX)*up)*settle+punch*pulse-paid);
    yaw=(fromY+(toY-fromY)*up)*settle;
    return true;
  }
  window.__defenseRecoil={
    reset,
    shot(k,zoom,now){
      const p=profiles[k];
      if(!p)return;
      if(profile!==p||!sample(now)){step=0;pitch=yaw=0}
      const scale=rad*(1-(1-p.ads)*zoom);
      fromX=pitch;
      fromY=yaw;
      // Ease into the ceiling. Going into ADS during a burst should never
      // snap the muzzle down to the lower ADS cap.
      toX=pitch+p.lift*scale*Math.max(0,1-pitch/(p.cap*scale));
      toY=.53*yaw+drift[step%drift.length]*p.side*scale;
      punch=p.punch*scale;
      spread=Math.min(.56,.12+p.punch*.4+Math.min(step,6)*.035)*(1-zoom*.53);
      step++;
      profile=p;start=now;paid=0;
      window.__campusRequestRender?.();
    },
    // Spend downward input on visible kick first. Only the excess changes
    // the resting aim, so recovery never undoes a player's correction.
    compensate(delta,now){
      if(delta>=0||!sample(now))return delta;
      const used=Math.min(pitch,-delta);
      paid+=used;
      return delta+used;
    },
    apply(camera,now){
      if(!sample(now))return false;
      camera.rotation.x=Math.min(1.54,camera.rotation.x+pitch);
      camera.rotation.y+=yaw;
      const age=now-start;
      window.__defenseADS?.bloom(spread*(1-smooth(age/(profile.rise*4.7))));
      return true;
    },
    // The stock moves back immediately, then settles more slowly than the muzzle.
    stock(k,age){
      const p=profiles[k];
      if(!p||age<0||age>=p.rise*5)return 0;
      return (1-Math.max(0,1-age/(p.rise*.60))**3)*(1-smooth((age-p.rise*.60)/(p.rise*4.4)));
    }
  };
})();

// Integrate a linear motor ramp analytically, so barrel angle is independent
// of frame rate and a second trigger pull picks up the coasting rotor.
window.DefenseRotor=class {
  constructor({spinUp,spinDown}){
    this.up=spinUp*1000;this.down=spinDown*1000;
    this.on=false;this.start=this.initial=this.phase=0;
  }
  speed(now){
    const ms=Math.max(0,now-this.start);
    return this.on?Math.min(1,this.initial+ms/this.up):Math.max(0,this.initial-ms/this.down);
  }
  angle(now){
    const ms=Math.max(0,now-this.start);
    const ramp=Math.min(ms,this.on?(1-this.initial)*this.up:this.initial*this.down);
    const area=(this.initial+this.speed(now))*.5*ramp+(this.on?ms-ramp:0);
    return this.phase+area*Math.PI/50; // 600 rpm
  }
  set(on,now,speed=this.speed(now)){
    this.phase=this.angle(now)%(Math.PI*2);
    this.initial=speed;this.on=on;this.start=now;
  }
};
