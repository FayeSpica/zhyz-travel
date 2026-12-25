// Open sight housing. The HUD supplies the only aiming dot, including under recoil.
window.defenseReflex=function(box,accent){
  const steel=0x475664, black=0x141b23;
  box(0,.21,-.04,.144,.036,.11,black);
  box(0,.228,-.04,.113,.018,.082,steel);
  for(const side of [-1,1]){
    box(.067*side,.277,-.043,.015,.115,.065,black);
    box(.067*side,.278,-.077,.014,.106,.008,steel);
    box(.067*side,.28,-.082,.009,.009,.006,accent);
    box(.084*side,.224,-.041,.026,.035,.041,steel);
    box(.084*side,.224,-.063,.014,.012,.006,black);
  }
  box(0,.332,-.043,.141,.013,.061,black);
  box(0,.336,-.075,.136,.008,.008,steel);
  box(0,.231,-.086,.019,.005,.004,accent);
};

// A small, depth-isolated viewmodel pass shares equipment geometry and materials
// with the world. No new canvas, render target, physics or animation loop.
window.createDefenseView=function(kit,{model,gun,grenade,foreGrip,recoil,muzzles}){
  const scene=new kit.Scene(),camera=new kit.PerspectiveCamera(59,1,.012,4);
  const grip=new kit.Group(),tmp=new kit.Vector3(),socket=new kit.Vector3(),muzzle=new kit.Vector3();
  const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)};
  const steel=0x465465,rubber=0x141c27,cloth=0x293946,seam=0x64747b;
  const bladeMaterial=new kit.Basic({vertexColors:true,side:kit.DoubleSide});
  const flashMaterial=new kit.Basic({vertexColors:true,side:kit.DoubleSide,transparent:true,blending:2,depthWrite:false});
  flashMaterial.forceSinglePass=true;
  const flash=model("eye-flash",(_p,_b,_o,face)=>{
    for(let i=0;i<11;i++){
      const a=i*2.399,x=Math.cos(a),y=Math.sin(a),r=.047+.045*(i%3);
      face([.025*y,-.025*x,0],[-.025*y,.025*x,0],[r*x,r*y,.025+i*.016],[0xffc464,0xfff7bc,0x331103]);
    }
  });
  flash.material=flashMaterial;
  function glove(side){
    return model("gun-glove"+side,(part,box,oval)=>{
      oval(0,0,0,.061,.075,.079,rubber,.2*side);
      box(side*.037,.007,-.01,.06,.098,.104,cloth,.016);
      for(let i=0;i<4;i++){
        const y=.05-i*.031;
        box(-.022*side,y,.043,.102,.03,.049,rubber,.009);
        box(-.036*side,y,.061,.059,.023,.02,steel,.006);
        box(side*.052,y,.028,.029,.025,.036,steel,.008);
      }
      oval(-.031*side,.046,-.016,.028,.034,.073,cloth,-.6*side,8);
      box(side*.06,.011,-.013,.016,.06,.058,rubber);
      for(let i=0;i<3;i++)box(side*.069,.026-i*.016,-.015,.007,.008,.042,seam);
      part(0,-.054,-.04,.134,.064,.115,cloth,10,1,true);
    });
  }
  function sleeve(){
    return model("gun-sleeve",(part,box)=>{
      const ring=(z,r,h,c)=>part(0,0,z,r,h,r,c,12,1,true);
      part(0,0,.5,.094,1,.094,cloth,12,1.75,true);
      ring(.06,.097,.105,rubber);ring(.125,.105,.022,seam);
      ring(.17,.109,.061,steel);ring(.217,.112,.032,rubber);
      ring(.236,.115,.012,0x55c6c1);
      for(let i=0;i<5;i++)ring(.32+i*.115,.122+i*.009,.023,0x1d2b36);
      box(0,.058,.34,.062,.016,.17,steel);
      box(0,.069,.34,.046,.009,.142,rubber);
      for(let i=0;i<3;i++)box(0,.075,.302+i*.036,.032,.006,.013,i===2?seam:0x55c6c1);
    });
  }
  const left=glove(1),right=glove(-1),leftArm=sleeve(),rightArm=sleeve();
  scene.add(grip,leftArm,rightArm);
  grip.add(left,right,flash);
  let current,level,weapon,feed,drum,worldCamera,previousTime=-Infinity,stride=0,motion=0;
  const previous=new kit.Vector3();
  function equip(state,now){
    const {k}=state;
    if(weapon)grip.remove(weapon);
    if(feed)grip.remove(feed);
    current=state;level=state.level;
    if(k===3)weapon=new kit.Mesh(window.__campusHands.firstBlade(level,now).geometry,bladeMaterial);
    else weapon=k===4?grenade(level):gun(k,level,true);
    grip.add(weapon);
    drum=state.drum?.clone();
    if(drum)weapon.add(drum);
    feed=state.feed?.clone();
    if(feed)grip.add(feed);
  }
  function arm(hand,sleeve,x){
    hand.getWorldPosition(socket);
    sleeve.position.copy(socket);
    tmp.set(x,-.41,-.065);
    sleeve.scale.z=tmp.distanceTo(socket);
    sleeve.lookAt(tmp);
  }
  function render(renderer,world,state,root){
    const now=performance.now(),{k}=state;
    worldCamera=world;
    if(current!==state||level!==state.level)equip(state,now);
    if(camera.aspect!==world.aspect){camera.aspect=world.aspect;camera.updateProjectionMatrix()}
    const dt=Math.max(0,now-previousTime);
    const distance=root.position.distanceTo(previous);
    previous.copy(root.position);previousTime=now;
    if(dt<150&&distance<1){
      stride+=distance*2.35;
      motion+=(Math.min(1,distance*140/Math.max(1,dt))-motion)*(1-Math.exp(-dt/80));
    }else motion=0;
    const ads=window.__defenseADS.amount;
    const draw=1-smooth((now-state.equip)/260);
    const move=motion*(1-ads);
    const sway=Math.sin(stride)*.007*move,bob=Math.cos(stride*2)*.004*move;
    const age=now-(state.firedAt??-Infinity);
    const kick=window.__defenseRecoil.stock(k,age)*(1-ads*.73);
    const t=state.reloadTime?Math.min(1,(now-state.reloadStart)/state.reloadTime):1;
    const ramp=.2/(state.shells||1);
    const reload=t<1?smooth(t/ramp)*smooth((1-t)/ramp):0;
    flash.visible=false;left.visible=k!==3&&k!==4;weapon.visible=right.visible=true;
    right.position.set(-.025,-.036,-.016);
    right.rotation.set(0,0,0);
    if(k===3){
      const {combo,age:ms,cut,windup,charge}=window.__campusHands.firstBlade(level,now);
      const wind=smooth(ms/windup),slash=smooth((ms-windup)/cut);
      const follow=1-smooth((ms-windup-cut)/265);
      const arc=(wind-2*slash)*follow*(combo===1?-1:1);
      const thrust=Math.sin(slash*Math.PI);
      const heavy=combo===3?1.2:1;
      grip.scale.setScalar(.72);
      grip.position.set(.242+sway+.135*arc-.255*thrust,-.19+bob-.23*draw+.103*arc+.082*charge,-.47-.135*thrust);
      grip.rotation.set(-.98-.45*thrust+.34*charge,.16+arc*heavy,.04-arc*1.47-.43*charge,"ZXY");
      right.position.set(0,-.07,0);
    }else if(k===4){
      const ms=now-(state.toss??-Infinity),throwing=1-smooth(ms/270);
      const ready=smooth((ms-545)/205);
      grip.scale.setScalar(.93);
      grip.position.set(.205+sway-.115*throwing,-.16+bob-.2*draw-.32*(1-ready)+.47*throwing,-.45-.15*throwing);
      grip.rotation.set(.2-throwing,-.42,.29);
      weapon.visible=ms>540;
      right.position.set(.05,-.029,.019);
      right.rotation.y=-.9;
    }else{
      const scale=.70;
      grip.scale.setScalar(scale);
      grip.position.set(.194*(1-ads)+sway+.05*reload,
        -.256+(.256-.28*scale)*ads+bob-.22*draw+.043*reload,
        -.471+.049*ads+.034*kick-.055*reload);
      grip.rotation.set(-.109*(1-ads)-kick*recoil[k]+.44*draw-.22*reload,
        Math.PI+.218*(1-ads)-.28*reload,-.061*(1-ads)+.69*reload,"YXZ");
      // Pivot about the reflex window, leaving the single HUD dot on the actual shot ray.
      if(ads>0&&k!==6){
        tmp.set(0,.28,-.082).multiplyScalar(scale).applyQuaternion(grip.quaternion).add(grip.position);
        grip.position.x-=tmp.x*ads;
        grip.position.y-=tmp.y*ads;
      }
      if(drum)drum.rotation.z=state.drum.rotation.z;
      feed.position.copy(state.feed.position);
      feed.quaternion.copy(state.feed.quaternion);
      feed.visible=state.feed.visible;
      left.position.set(k===0||k===2||k>=8?.094:.068,.017,foreGrip[k]);
      left.rotation.set(.22,-.35,.69);
      if(reload){
        const amount=k===1?reload:smooth((t-.08)/.18)*smooth((.84-t)/.21);
        tmp.copy(feed.position);
        if(k===0)tmp.add(socket.set(.075,.012,.046));
        else if(k>=5)tmp.add(socket.set(.044,-.068,.14));
        else tmp.x+=.066;
        left.position.lerp(tmp,amount);
      }
      muzzle.set(0,k===1?.14:k===0?.111:.123,muzzles[k]+.014);
      if(age>=0&&age<(k===0?34:65)){
        flash.visible=true;
        flash.position.copy(muzzle);
        flash.rotation.z=state.firedAt%6;
        flash.scale.setScalar((1-age/80)*(k===1?1.28:1));
        flashMaterial.opacity=(1-age/65)*.85;
      }
    }
    arm(right,rightArm,.36);
    leftArm.visible=left.visible;
    if(left.visible)arm(left,leftArm,-.27);
    const clear=renderer.autoClear,reset=renderer.info.autoReset;
    renderer.autoClear=false;renderer.info.autoReset=false;
    try{
      renderer.clearDepth();
      renderer.render(scene,camera);
    }finally{
      renderer.autoClear=clear;renderer.info.autoReset=reset;
    }
  }
  return {render,
    origin(start,k){
      if(!worldCamera)return;
      // Project the viewmodel muzzle onto the gameplay camera's ray. This
      // changes only the visible tracer origin, never the server hit ray.
      if(k===current.k&&!window.__defenseADS.scoped){
        if(k===4)tmp.set(0,0,0);else tmp.copy(muzzle);
        grip.localToWorld(tmp).project(camera);
      }else tmp.set(0,0,0);
      const factor=Math.tan(worldCamera.fov*Math.PI/360);
      tmp.set(tmp.x*factor*worldCamera.aspect,tmp.y*factor,-1).applyMatrix4(worldCamera.matrixWorld).toArray(start);
    },
    dispose(){bladeMaterial.dispose();flashMaterial.dispose();scene.clear()}
  };
};
