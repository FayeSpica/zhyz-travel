(() => {
  "use strict";
  const $=id=>document.getElementById(id),world=()=>window.__campusWorld;
  const hud=$("df"),shop=$("dfShop"),prompt=$("dfPrompt"),aim=$("dfAim");
  const health=$("dfHealth"),threat=$("dfThreat");
  let lastHealth,threatUntil=0;
  const names=["水瓶加特林","墨水霰弹枪","汽水榴弹炮","青霜剑","手雷","突击步枪","狙击步枪","冲锋枪","电浆步枪","磁轨步枪"];
  const store=window.__defenseStore,towers=store.names,gates=["南门","东门","西门"];
  let loadout=[0,1,2,3,4],owned=[0,1,2];
  const initialLevels=names.map(()=>1);
  let levels={};
  const level=(id,k)=>levels[id]?.[k]??1;
  const sound=(n,v)=>window.__campusActionAudio?.gun(n,v);
  let active=false,socket,self,config,state,art,guns={},pending,raf,noticeTimer,hitTimer;
  let holding=false,aimUntil=0,nextFire=0,travelAt=0,selected=null,lastArea=0;
  let moving=null,decals,lastCount=0,placing=null,site,previewAt=0,ammo=[],loading,grenadeAt=0,lastTimer=-1;
  let first=false,preparedSight=false;
  const sight=()=>first ? .5 : placing!=null ? .515 : .43;
  const motors=new Map(),spinRing=$("dfSpin");
  // Reserve unacknowledged rounds near the end of a belt. Ignore stale
  // reservations if a shot missed the server's timing window.
  const inFlight=[];
  function motor(id){
    if(!motors.has(id))motors.set(id,new window.DefenseRotor(config));
    return motors.get(id);
  }
  function stopMotor(reset=false){
    const rotor=motors.get(self);
    if(!rotor)return;
    if(rotor.on||reset){
      const now=performance.now();
      if(rotor.on)send("df_spin",false);
      window.__campusActionAudio?.motor?.(false,reset?0:rotor.speed(now));
      if(reset)motors.delete(self);
      else rotor.set(false,now);
      spinRing.style.display="none";
    }
  }
  function spin(now){
    const rotor=motor(self);
    if(!rotor.on){
      rotor.set(true,now);
      send("df_spin",true);
      window.__campusActionAudio?.motor?.(true,rotor.initial);
      spinRing.style.display="";
    }
    const speed=rotor.speed(now);
    if(speed<1){spinRing.style.strokeDashoffset=100*(1-speed);return false}
    if(spinRing.style.display!=="none")spinRing.style.display="none";
    return true;
  }
  const send=(...data)=>{if(active&&socket?.readyState===1)socket.send(JSON.stringify(data))};
  const playing=()=>active&&config&&state&&state.phase!=="lost";
  const blocked=()=>window.__campusModeOpen||window.__campusDead||document.hidden||shop.open||
    document.querySelector("#dfMenu[open],#dfLink:not([hidden]),#name-prompt,#cover,#liveCard:not([hidden]),#tourBox.map-expanded,#roomOrientation:not([hidden]),#keyBindings[open]");
  function notice(msg){
    if(shop.open)return store.notice(msg);
    $("dfNotice").textContent=msg;clearTimeout(noticeTimer);
    noticeTimer=setTimeout(()=>$("dfNotice").textContent="",1600);
  }
  function keys(){
    for(const key of hud.querySelectorAll("kbd"))key.textContent=window.__keyLabel?.(key.dataset.code)||key.dataset.code.slice(3);
  }
  window.addEventListener("campus-keybindings-change",keys);keys();
  const supply=$("dfSupply"),supplyKey=supply.querySelector("kbd");
  const specials={
    orbital:["天穹轨道炮","轰击最前方敌群 · 半径 9 米","M5 6l9 9m-7 0h7V8M4 19l8 8m4-9 6-6 6 6-6 6zM19 27h10"],
    frost:["极寒脉冲","全场冰封 4 秒 · 首领 1.5 秒","M16 2v28M4 9l24 14M4 23 28 9M11 5l5 5 5-5M11 27l5-5 5 5M4 15l6-3-1-6M28 17l-6 3 1 6"],
    repair:["时光回溯","修复水晶 · 恢复 30 点耐久","M9 7h14l5 7-12 15L4 14zM4 14h24M16 9v11M11 15h10"]
  };
  const supplyIcon=supply.querySelector("path"),crateIcon=supplyIcon.getAttribute("d");
  let reward=null,nearest=null,nextSupplyHUD=0,supplyReady=0;
  function setSupply(item){
    reward=item;nearest=null;nextSupplyHUD=0;
    supply.hidden=true;
    supplyKey.dataset.code=item?"KeyZ":"KeyT";keys();
    supply.dataset.kind=item?.[1]||"";
    supplyIcon.setAttribute("d",item?specials[item[1]][2]:crateIcon);
  }
  function updateSupply(now,pos){
    if((!reward&&!state.crates?.length)||placing!=null||!playing()){
      if(!supply.hidden)supply.hidden=true;
      return;
    }
    if(now<nextSupplyHUD)return;
    nextSupplyHUD=now+100;
    let title,hint,ready;
    if(reward){
      const [,kind,count]=reward;
      title=specials[kind][0]+"  ×"+count;
      ready=kind==="repair"?state.hp<100:state.phase==="fight"&&state.hasTargets;
      hint=ready?specials[kind][1]:kind==="repair"?"水晶已满 · 受损后使用":"等待敌人进场";
      if(now<supplyReady){ready=false;hint="充能中…"}
    }else{
      let distance=Infinity,point;
      for(const [id,p] of state.crates){
        const d=Math.hypot(pos[0]-p[0],pos[1]-p[1],pos[2]-p[2]);
        if(d<distance){nearest=id;distance=d;point=p}
      }
      ready=distance<=config.crateReach;
      const heading=Math.atan2(point[0]-pos[0],pos[2]-point[2]);
      const direction=["北","东北","东","东南","南","西南","西","西北"][(Math.round(heading*4/Math.PI)+8)%8];
      title="补给宝箱 · "+(ready?"":direction+" ")+(distance/config.unit).toFixed(distance<13?1:0)+" m";
      hint=ready?"开启宝箱 · 随机限次奖励":distance>30?"按 "+(window.__keyLabel?.("KeyH")||"H")+" 回防至三拱内院":"三拱内院 · 靠近后开启";
    }
    const head=supply.querySelector("b"),desc=supply.querySelector("small");
    if(head.textContent!==title)head.textContent=title;
    if(desc.textContent!==hint)desc.textContent=hint;
    supply.classList.toggle("ready",ready);supply.hidden=false;
  }
  function supplyAction(use){
    if(!playing()||blocked()||placing!=null)return;
    if(use){
      if(!reward)return notice("靠近金色宝箱领取奖励");
      if(performance.now()<supplyReady)return;
      if(reward[1]==="repair"){
        if(state.hp>=100)return notice("水晶耐久已满 · 奖励已保留");
      }else if(state.phase!=="fight"||!state.hasTargets)return notice("等待敌人进场 · 奖励已保留");
      send("df_use_supply",reward[0],reward[2]);
    }else{
      if(reward)return notice("请先用完当前宝箱奖励");
      if(!state.crates?.length)return notice("暂无落地宝箱");
      const w=world(),pos=w?.getPlayer()?.position;
      if(!pos)return;
      nextSupplyHUD=0;updateSupply(performance.now(),pos);
      if(!supply.classList.contains("ready"))return notice("请靠近三拱内院的金色宝箱");
      w.syncMovement();send("df_open_crate",nearest);
    }
  }
  supply.onclick=()=>supplyAction(!!reward);
  const tower=id=>state?.towers.find(t=>t[0]===id);
  const actions={
    focus:id=>art?.focus(id),
    upgrade(id,level){
      const t=tower(id);
      if(t)send("df_build",id,t[1],level);
    },
    remove(id){
      const t=tower(id);
      if(t)send("df_remove",id,t[2],t[3]);
    },
    relocate(id){
      const t=tower(id);
      if(!t)return;
      release(true);moving=t;place(t[1]);
    }
  };
  function renderShop(){
    if(shop.open)store.render({state,loadout,owned,config,names,place,levels:levels[self]||initialLevels,
      upgradeWeapon(k,tier){
        if(playing()&&tier<3&&level(self,k)===tier)send("df_upgrade",k,tier);
      },
      buy(slot,k){
        shop.close();selected=k;
        send("df_buy",slot,k);
        if(!window.__campusDesktop?.locked())$("mouseLook")?.click();
      },
      ...actions
    });
  }
  function stopPlacing(){
    moving=placing=site=null;art?.preview(null);$("dfPlace").hidden=true;
    if(state)draw(state);
    window.__campusRequestRender?.();
  }
  function toggleShop(){
    if(shop.open)return shop.close();
    if(placing!=null)return stopPlacing();
    if(!playing()||blocked())return;
    release(true);
    window.__campusDesktop?.release();
    window.__defenseDial?.hide();
    store.open(loadout.indexOf(selected));shop.showModal();renderShop();
  }
  $("dfBuild").onclick=toggleShop;
  $("dfClose").onclick=()=>shop.close();
  function place(k){
    if(shop.open)shop.close();placing=k;previewAt=0;site=null;
    $("dfPlace").hidden=false;draw(state);
    if(!window.__campusDesktop?.locked())$("mouseLook")?.click();
  }
  function preview(w,pos){
    const ray=w.aimRay(innerWidth*.5,innerHeight*sight());
    if(!ray){site=null;return}
    const limit=28,dist=w.sightDistance(ray,limit);
    const p=ray.origin.map((v,i)=>v+ray.direction[i]*dist);
    const [x,y,z]=p,home=config.roads[0].at(-1);
    let error="";
    if(dist>=limit||Math.hypot(pos[0]-x,pos[1]-y,pos[2]-z)>24)error="请瞄准附近的地面、楼板或屋顶";
    else if(Math.hypot(x-home[0],y-home[1],z-home[2])<4.2||state.towers.some(t=>t[0]!==moving?.[0]&&Math.hypot(x-t[3][0],y-t[3][1],z-t[3][2])<3.1))error="与水晶或其他塔太近";
    else if(state.crates?.some(([,c])=>Math.hypot(x-c[0],y-c[1],z-c[2])<2.7))error="请避开补给宝箱";
    else if(!moving&&state.towers.length>=config.maxTowers)error="已达房间布防上限";
    else if(!moving&&!state.unlimited&&state.cash<config.towers[placing][0])error="补给不足";
    else if(!window.__defensePlatforms.clearSite(w,p,config.towerHeights[placing]*config.unit))
      error="需要平整的落点和足够的净空";
    site=error?null:p;
    art.preview(placing,dist<limit?p:null,!error,moving?.[0]);
    $("dfPlace").textContent=towers[placing]+"　·　"+(error||(moving?"左键移动":"左键建造"))+"　/　右键取消";
    $("dfPlace").style.color=error?"#ff9b7e":"#84f7e1";
  }
  window.addEventListener("pointerdown",e=>{
    if(placing!=null&&e.button===2){e.stopImmediatePropagation();e.preventDefault();stopPlacing()}
  },true);
  let nextRift=0;
  function travel(front,rift=false){
    if(placing!=null)stopPlacing();
    if(performance.now()<travelAt)return notice("传送冷却中");
    if(rift&&state?.intel&&state.rifts?.length){
      send("df_travel",2+(nextRift++%state.rifts.length));
    }else send("df_travel",front?1:0);
  }
  $("dfFront").onclick=e=>travel(true,e.shiftKey);
  $("dfFront").title="备战时按住 Shift 传送到虚空之门";
  $("dfHome").onclick=()=>travel(false);
  $("dfPlay").onclick=()=>send(state.phase==="lost"?"df_reset":"df_start");
  function draw(s){
    const previous=state?.phase,stateBeforeWave=state?.intel?.wave;
    const count=s.phase==="countdown"?s.wait:0;
    if(lastCount!==count){
      lastCount=count;
      const el=$("dfCount");
      el.hidden=!count;
      el.classList.toggle("urgent",count<=3);
      el.lastElementChild.textContent=count;
      if(count)el.lastElementChild.animate?.([{transform:"scale(1.24)"},{transform:"scale(1)"}],{duration:240});
      window.__dfBrief?.count(count);
    }
    if(s.towers){
      if(s.towers!==state?.towers)window.__defensePlatforms.update(s.towers,config);
      art?.update(s.towers);
    }
    else s.towers=state?.towers||[];
    if(s.phase==="lost"||s.phase==="ready"){
      if(reward)setSupply(null);
      supplyReady=0;
    }
    if(state&&s.crates?.some(([id])=>!state.crates?.some(([old])=>old===id))){
      notice("金色宝箱空投 · 三拱内院");sound(7);
    }
    art?.syncCrates(s.crates||[]);
    state=s;
    if(s.intel?.wave!==undefined&&s.intel.wave!==stateBeforeWave)nextRift=0;
    window.defenseIntel.update(s,config);
    window.defenseRifts.update(s,config);
    if(moving){
      const current=tower(moving[0]);
      if(!current||current[2]!==moving[2]||moving[3].some((v,i)=>v!==current[3][i])){
        stopPlacing();notice("队友已调整这座塔");return;
      }
    }
    const fight=s.phase==="fight",end=!playing();
    $("dfLife").textContent="◆  水晶 "+s.hp+"%";
    $("dfScore").lastElementChild.style.width=s.hp+"%";
    $("dfCash").textContent="⬡  "+(s.unlimited?"∞":s.cash)+" 补给";
    $("dfWave").textContent=`第 ${["break","countdown"].includes(s.phase)?s.wave+1:s.wave||1} 波 · 无尽`;
    $("dfDanger").textContent=fight?`剩余 ${s.remaining}${s.lane==null?"":"　·　"+(s.riftLead?"虚空先锋":gates[s.lane])+"距水晶 "+s.distance+" m"}`:"";
    prompt.hidden=fight||placing!=null;
    aim.hidden=end||guns[self]===3&&placing==null;
    aim.style.top=placing!=null&&!first?"51.5%":"";
    $("dfBuild").disabled=end;
    if(!fight){
      prompt.firstChild.textContent=({ready:"三拱内院 · 备战",countdown:"入侵信号锁定",break:s.wave%config.bossInterval===0?"击退巢母 · 修复水晶":s.unlimited?"防守成功 · 准备下一波":"防守成功 · 补给 +50",lost:"防线失守"})[s.phase];
      prompt.children[1].textContent=end?`守住 ${s.wave-1} 波 · 全队击败 ${s.kills} 只`:s.phase==="ready"?
        "自由布防或试射 · 每五波迎战巢母":s.phase==="countdown"?s.rifts?.length?"三门夹击 · 虚空之门即将开启":"南门、东门、西门 · 准备迎击":`${s.wait} 秒后下一波 · 可继续建造或升级`;
      $("dfPlay").querySelector("kbd").hidden=end;
      $("dfPlay").querySelector("b").textContent=end?"再来一局":s.phase==="ready"?"开始倒计时":"立即开波";
      if(end){
        if(placing!=null)stopPlacing();
        release(true);shop.close();
        if(previous!==s.phase)window.__campusDesktop?.release();
      }
    }else if(previous!==s.phase)notice(s.wave%config.bossInterval===0?"巢母来袭 · 守住三拱":s.rifts?.length?"虚空之门已开启 · 留意紫色标记":"三路来袭 · 前线直达最紧急一路");
    renderShop();
  }
  hud.addEventListener("click",e=>e.target.closest("button")?.blur());
  function choose(slot){
    if(!playing()||blocked()||slot<0||slot>=loadout.length)return;
    const k=loadout[slot];
    if(placing!=null)stopPlacing();
    window.__defenseDial?.show(slot,loadout);
    if(selected===k)return;
    release(true);selected=k;
    send("df_gun",k);
  }
  function paintGun(){
    const k=guns[self],isGun=config.capacity[k]>0,now=performance.now();
    const bar=$("dfBar"),button=$("dfReload"),count=ammo[k],capacity=config.capacity[k];
    const low=isGun&&count<=Math.ceil(capacity*.2),cooling=k===4&&grenadeAt>now;
    const tier=level(self,k);
    if(bar.dataset.level!==String(tier)){
      bar.dataset.level=tier;
      $("dfTier").textContent="LV "+tier;
    }
    if(bar.dataset.item!==String(k)){
      bar.dataset.item=k;
      window.__defenseADS.equip(k);
      bar.style.setProperty("--tint",window.__defenseTint(k));
      $("dfProfile").innerHTML=window.__defenseIcon(k);
      $("dfSwitch").querySelector("b").textContent=names[k];
      $("dfSwitch").title=k===6?"单击右键 · 2× / 5× / 收镜":isGun?"切换装备 · 按住右键精瞄":"切换装备";
    }
    bar.classList.toggle("loading",!!loading);
    bar.classList.toggle("low",low&&!loading);
    button.querySelector("strong").textContent=isGun?count:k===3?"近战":cooling?Math.ceil((grenadeAt-now)/1000)+"s":"就绪";
    button.querySelector("span").textContent=isGun?capacity:"";
    button.querySelector("em").textContent=isGun?
      (loading?"换弹中":low?"立即换弹":"换弹　∞"):k===3?"长按重击 · 右键剑气":cooling?"冷却中":"左键投掷";
    button.querySelector("kbd").hidden=!isGun||!!loading;
    button.disabled=!isGun;
    button.title=isGun?(loading?"装填中":"换弹"):"";
    if(!loading){
      const fill=isGun?count/capacity:cooling?1-(grenadeAt-now)/(config.guns[k][0]*1000):1;
      $("dfProgress").style.width=Math.max(0,Math.min(1,fill))*100+"%";
    }
    aim.hidden=!playing()||k===3&&placing==null;
  }
  function reload(){
    const k=guns[self];
    if(playing()&&config.capacity[k]&&!loading&&ammo[k]<config.capacity[k]&&placing==null)send("df_reload");
  }
  $("dfReload").onclick=reload;
  $("dfSwitch").onclick=()=>window.__defense.cycle(1);
  function fire(now,pos){
    const w=world(),k=guns[self];
    if(socket?.readyState!==1||k===3||k!==selected||k===4&&now<grenadeAt)return;
    if(loading&&(k!==1||!ammo[1]))return;
    if(k===0&&ammo[k]&&!spin(now)){
      // Pay the first collision query during spin-up, then aim again at discharge.
      if(!preparedSight&&motor(self).speed(now)>.16){
        const ray=w.aimRay(innerWidth*.5,innerHeight*sight());
        if(ray){w.sightDistance(ray,config.guns[k][1]*config.unit);preparedSight=true}
      }
      return;
    }
    if(now<nextFire)return;
    if(config.capacity[k]&&!ammo[k]){sound(9);reload();nextFire=now+300;return}
    if(k===0){
      while(inFlight.length&&now-inFlight[0]>240)inFlight.shift();
      if(inFlight.length>=ammo[0])return;
    }
    const ray=w.aimRay(innerWidth*.5,innerHeight*sight());
    if(!ray)return;
    const [delay,reach]=config.guns[k];
    const distance=w.sightDistance(ray,reach*config.unit+Math.hypot(...ray.origin.map((v,i)=>v-pos[i])));
    if(!Number.isFinite(distance))return;
    w.syncMovement();send("df_fire",...ray.origin,...ray.direction,distance);
    // The first campus raycast can be expensive. Start the cooldown at send,
    // not at pointerdown, or the server rejects round two as too early.
    const at=performance.now();
    if(k===0)inFlight.push(at);
    sound(k===4?8:k>=5?k+10:k);
    // Fire through the last rendered reticle, then move the camera for the
    // next round. Local kick must not depend on the round-trip to df_shot.
    if(config.capacity[k]){
      window.__defenseRecoil.shot(k,window.__defenseADS.amount,at);
      art?.kick(w.getActorRoot(),k,at);
    }
    aimUntil=at+800;
    // Carry a small amount of frame jitter at 20 rounds/s, never a stalled frame.
    const drift=k===0&&at-nextFire<32?Math.min(14,at-nextFire):0;
    nextFire=at-drift+(k===4?460:delay*1000);
    if(k===4){grenadeAt=at+delay*1000;holding=false;paintGun()}
  }
  function press(){
    if(!playing()||blocked())return;
    if(placing!=null){
      const w=world(), pos=w?.getPlayer()?.position;
      if(!pos)return;
      preview(w,pos);
      if(site){
        if(moving)send("df_relocate",moving[0],moving[2],moving[3],site);
        else send("df_build",site,placing,0);
      }
      return;
    }
    if(guns[self]===3)return window.__campusHands?.press("defense");
    holding=true;
    const pos=world()?.getPlayer()?.position;
    if(pos)fire(performance.now(),pos);
  }
  function release(cancel=false){
    holding=false;
    stopMotor();
    if(cancel){window.__defenseADS?.release();window.__campusHands?.cancel("defense")}
    else window.__campusHands?.release("defense");
  }
  window.addEventListener("pointerup",e=>{if(active&&e.button===0)release()},true);
  window.addEventListener("mouseup",e=>{if(active&&e.button===0&&(e.buttons&2))release()},true);
  for(const event of ["blur","pointercancel"])window.addEventListener(event,()=>release(true));
  document.addEventListener("visibilitychange",()=>release(true));
  window.addEventListener("keydown",e=>{
    if(!active||!document.body.classList.contains("walking")||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||
      e.target?.closest?.("input,textarea,select,[contenteditable=true]"))return;
    if((e.code==="Escape"||e.code==="KeyB")&&(shop.open||placing!=null)){
      e.preventDefault();e.stopImmediatePropagation();
      if(!e.repeat)toggleShop();
      return;
    }
    if(e.code==="KeyG"){
      if(e.repeat||blocked()||placing!=null||prompt.hidden||!["ready","break","countdown"].includes(state?.phase)||
          document.querySelector("dialog[open],#teamPanel:not([hidden]),#touchMenu:not([hidden]),#modeSelectModal:not([hidden])"))return;
      e.preventDefault();e.stopImmediatePropagation();
      $("dfPlay").click();
      return;
    }
    if(blocked()||!["Digit1","Digit2","Digit3","Digit4","Digit5","KeyB","KeyF","KeyH","KeyJ","KeyR","KeyT","KeyZ"].includes(e.code))return;
    e.stopImmediatePropagation();e.preventDefault();
    if(e.repeat)return;
    if(e.code==="KeyT"||e.code==="KeyZ")return supplyAction(e.code==="KeyZ");
    if(e.code==="KeyB")return toggleShop();
    if(e.code==="KeyR")return reload();
    if(e.code==="KeyJ")press();
    else if(e.code.startsWith("Digit"))choose(Number(e.code.slice(5))-1);
    else travel(e.code==="KeyF",e.code==="KeyF"&&e.shiftKey);
  },true);
  window.addEventListener("keyup",e=>{if(active&&e.code==="KeyJ")release()});
  function attacks(events){
    const w=world(),pos=w?.getPlayer()?.position,now=performance.now();
    if(!pos||!config||$("cover"))return;
    for(const [kind,id,target,value,name,point] of events){
      const warning=kind==="warn";
      if(warning){
        const group=w.getRemoteGroup(id);
        if(group)group.userData.strike={at:now+value*1000,delay:value*1000};
      }
      if(target!==self||window.__campusDead)continue;
      let damage=0;
      if(!warning){
        // Check the actual mesh at chest height for pillars and raised walkways
        // missing from the outdoor navigation grid. Only the victim casts a ray.
        const origin=[pos[0],pos[1]+1,pos[2]];
        const delta=[point[0]-origin[0],point[1]+.9-origin[1],point[2]-origin[2]];
        const length=Math.hypot(...delta);
        if(length>.1 && w.sightDistance({origin,direction:delta.map(x=>x/length)},length)<length-.08)continue;
        damage=window.__campusHealth?.damage(value,"defense",name);
        if(!damage)continue;
      }
      threatUntil=now+(warning?value*1000:650);
      threat.textContent=name.split("·")[0]+(warning?" 近袭 · 快闪避":"  −"+damage+" 生命");
      threat.classList.toggle("hurt",!warning);
      threat.hidden=false;
    }
  }
  function frame(now){
    if(!active)return;
    raf=requestAnimationFrame(frame);
    const w=world(),kit=window.__campusMobKit;
    if(!config||!kit||!w?.isWalking()||document.hidden){if(holding)release(true);return}
    const pos=w.getPlayer()?.position;
    if(!pos)return;
    const hp=Math.round(window.__campusHealth?.get()??100);
    if(lastHealth!==hp){
      lastHealth=hp;health.textContent=hp;health.classList.toggle("low",hp<=35);
    }
    if(!threat.hidden&&now>=threatUntil)threat.hidden=true;
    if(!art){art=window.createDefenseArt(kit,config);art.update(state.towers);art.syncCrates(state.crates||[])}
    updateSupply(now,pos);
    if(pending&&!$("cover")){
      if(w.teleportPlayer(pending[0][0],pending[0][2],pending[0][1]+.12,pending[1])){
        window.__defenseRecoil.reset();
        pending=null;window.__campusRequestRender?.();
        if(!$("dfLink")?.hidden)requestAnimationFrame(()=>requestAnimationFrame(()=>window.__dfBrief?.ready()));
      }
    }
    if(now>=lastArea){
      $("dfArea").textContent=window.__campusAreaName(pos[0],pos[2]);
      lastArea=now+450;
    }
    if(placing!=null&&now>=previewAt){preview(w,pos);previewAt=now+50}
    if(!playing()||blocked()||placing!=null){
      window.__defenseInteract?.clear();
      if(holding||window.__defenseADS.active)release(true);
    }else if(state.towers.length)window.__defenseInteract?.frame(now,w,pos,state,config,actions);
    else window.__defenseInteract?.clear();
    decals?.frame(now);
    if(holding)fire(performance.now(),pos);
    if(loading){
      const t=Math.max(0,Math.min(1,(now-loading.start)/loading.duration));
      $("dfProgress").style.width=t*100+"%";
      if(!loading.inserted&&t>.55&&guns[self]!==1){sound(6);loading.inserted=true}
    }
    if(guns[self]===4){
      const remaining=Math.max(0,Math.ceil((grenadeAt-now)/1000));
      if(remaining!==lastTimer){lastTimer=remaining;paintGun()}
    }
    window.defenseIntel.frame(kit,now);
    window.defenseRifts.frame(kit,now,pos);
    art.frame(now,pos,state.hp);
  }
  function report(hits){
    if(!hits.length)return;
    for(const [id] of hits){
      const g=world().getRemoteGroup(id);
      if(g)g.userData.hit=performance.now();
    }
    $("dfHit").textContent="✧ "+hits.reduce((sum,h)=>sum+h[1],0)+(hits.length>1?" · "+hits.length+" 命中":"");
    aim.classList.add("hit");
    window.__campusActionAudio?.gun(4);
    clearTimeout(hitTimer);hitTimer=setTimeout(()=>{$("dfHit").textContent="";aim.classList.remove("hit")},220);
  }
  function leave(){
    stopMotor(true);motors.clear();inFlight.length=0;release(true);active=false;cancelAnimationFrame(raf);
    window.__defenseRecoil.reset();
    first=false;hud.classList.remove("first");
    window.__defenseInteract?.clear();
    window.__dfBrief?.stop();
    decals?.dispose();decals=null;
    lastCount=0;$("dfCount").hidden=true;
    threat.hidden=true;
    setSupply(null);supplyReady=0;
    moving=placing=site=loading=selected=null;grenadeAt=0;levels={};
    $("dfPlace").hidden=true;window.__defenseDial?.hide();
    document.body.classList.remove("mode-defense");
    const fog=window.__campusMobKit?.scene.fog;
    if(fog)fog.color.setHex(0xdde9ef);
    window.defenseIntel.clear();
    window.defenseRifts.clear();
    window.__defensePlatforms.update([]);
    art?.dispose();art=state=config=pending=null;aimUntil=nextFire=travelAt=0;shop.close();
  }
  function message(e){
    if(typeof e.data!=="string")return;
    const [cmd,a,b,c,d,f,wall,points,origin]=JSON.parse(e.data);
    if(cmd==="self")self=a;
    if(cmd==="room_info"){
      if(active){
        leave();
        if(b!=="defense")window.__campusHands?.select("sword");
      }
      if(b!=="defense"){
        const legend=document.querySelector("#mapLegend .mob-key");
        if(legend)legend.lastChild.textContent="僵尸";
        return;
      }
      active=true;window.__campusActionAudio?.loadGuns();keys();
      $("dfRoom").textContent="#"+a;
      document.body.classList.add("mode-defense");
      window.__campusHands?.select("empty");
      window.__campusDesktop?.refresh();
      raf=requestAnimationFrame(frame);
    }
    if(!active)return;
    if(cmd==="df_restart")window.__defenseRestart.show(a);
    if(cmd==="restart")window.__defenseRestart.show(0);
    if(cmd==="df_attacks")attacks(a);
    if(cmd==="df_supply"){
      const used=!!reward;
      setSupply(a);
      supplyReady=used?performance.now()+810:0;
      if(a&&!used)notice("获得 "+specials[a[1]][0]+" ×"+a[2]+" · 按 "+supplyKey.textContent+" 使用");
    }
    if(cmd==="df_special"){
      art?.special(b,c);
      if(b==="open"){if(a===self)sound(7);return}
      if(b==="frost"){
        for(const [id,seconds] of d){
          const group=world()?.getRemoteGroup(id);
          if(group)group.userData.frozenUntil=performance.now()+seconds*1000;
        }
        window.__campusActionAudio?.tower?.(1,0,0);
      }else if(b==="orbital"){
        sound(19,.8);
        if(a===self)report(d);
      }else sound(7);
      notice((a===self?"":"队友发动 · ")+specials[b][0]+(a===self&&!reward?" · 已耗尽":""));
    }
    if(cmd==="df_init"){
      const legend=document.querySelector("#mapLegend .mob-key");
      if(legend)legend.lastChild.textContent="敌人";
      config=a;guns=c;levels=d||{};loadout=[0,1,2,3,4];owned=[0,1,2];selected=guns[self];ammo=a.capacity.slice();
      draw(b);paintGun();
      const home=config.roads[0].at(-1),entry=config.roads[0].at(-2);
      const yaw=Math.atan2(entry[0]-home[0],entry[2]-home[2]);
      pending=b.phase==="ready"?[[home[0]-3.22,home[1],home[2]-5.65],yaw+(innerWidth < innerHeight ? .19 : .04)]:
          [[home[0]+2.5,home[1],home[2]+7.6],yaw];
    }
    if(cmd==="df_state"){
      if(a.phase==="ready" && state?.phase!=="ready"){
        window.__campusHealth?.reset();
        stopMotor(true);motors.clear();
        const home=config.roads[0].at(-1);
        pending=[[home[0]-3.22,home[1],home[2]-5.65],.38];
      }
      draw(a);
    }
    if(cmd==="df_move"){pending=[a,b];aimUntil=0;travelAt=performance.now()+3000}
    if(cmd==="df_loadout"){
      loadout=a;owned=b;
      notice("装备完成 · "+names[selected]);renderShop();
    }
    if(cmd==="df_levels"){
      const upgraded=a===self?b.findIndex((tier,k)=>tier>level(a,k)):-1;
      levels[a]=b;
      if(a===self){
        if(upgraded>=0){
          sound(7);
          notice(names[upgraded]+" · 已升至 "+b[upgraded]+" 级");
        }
        paintGun();renderShop();
      }
      window.__campusRequestRender?.();
    }
    if(cmd==="df_gun"){
      if(a===self)stopMotor(true);
      else motors.delete(a);
      guns[a]=b;
      if(a===self){
        aimUntil=0;loading=null;
        window.__campusHands?.select(b===3?"sword":"empty");
        sound(10);paintGun();
      }
      window.__campusRequestRender?.();
    }
    if(cmd==="df_spin"&&a!==self&&config){
      motor(a).set(b,performance.now(),c);
      window.__campusRequestRender?.();
    }
    if(cmd==="df_reload"){
      if(c&&a===self)stopMotor(true);
      const root=a===self?world()?.getActorRoot():world()?.getRemoteGroup(a)?.children[0];
      if(root)art?.reload(root,b,c);
      if(a===self){
        loading=c?{start:performance.now(),duration:c}:null;
        if(c){window.__defenseADS?.release();sound(5)}
        paintGun();
      }
    }
    if(cmd==="df_ammo"){
      const k=guns[self];
      if(a[0]<ammo[0])inFlight.shift();
      if(a[0]>ammo[0])inFlight.length=0;
      if(loading&&k===1&&a[k]>ammo[k])sound(6);
      ammo=a;
      if(loading&&ammo[k]===config.capacity[k]){loading=null;sound(7)}
      paintGun();
    }
    if(cmd==="df_removed"){notice("已拆除工事");sound(5)}
    if(cmd==="df_relocated"){
      if(moving?.[0]===a)stopPlacing();
      notice("工事已移动");sound(7);
    }
    if(cmd==="df_built"){
      if(placing!=null){
        stopPlacing();notice("防御塔已部署");
        if(state.phase==="ready")window.__campusDesktop?.release();
      }
      else notice("升级完成");
      sound(7);
    }
    if(cmd==="df_hits")report(a);
    if(cmd==="df_error"){selected=guns[self];notice(a||"补给或防位已变化")}
    if(cmd==="df_leak"){
      notice("水晶受损 −"+a);
      $("dfScore").animate([{background:"#cc362c"},{background:"#101c24"}],{duration:520});
      art?.burst(config.roads[0].at(-1),2);
    }
    if(cmd==="list"){
      for(const id of Object.keys(guns))if(!a.some(v=>v[0]===+id)){delete guns[id];delete levels[id];motors.delete(+id)}
    }
    if(cmd==="df_shot"&&art){
      const local=world().getPlayer()?.position;
      const distance=local?Math.hypot(local[0]-c[0],local[2]-c[2])/config.unit:Infinity;
      if(distance*config.unit>95&&a!==self)return;
      if(a<0){
        // Project onto the camera's right axis so panning follows free look and ADS.
        const right=window.__campusMobKit.camera.matrixWorld.elements;
        const pan=local?((c[0]-local[0])*right[0]+(c[2]-local[2])*right[2])/Math.max(2,distance*config.unit):0;
        window.__campusActionAudio?.tower?.(b-3,distance,pan);
        art.shot(a,b,c,d,null,points);
        if(b===4)art.freeze(c,a);
        return;
      }
      if(a!==self&&local)sound(b===6?8:b,Math.max(0,1-distance/42)*.46);
      const root=a===self?world().getActorRoot():world().getRemoteGroup(a)?.children[0];
      const tier=level(a,b>=15?b-10:b===6?4:b);
      art.shot(a,b,c,d,root);
      if(a===self)report(f);
      if(origin&&wall){
        const marks=decals||=window.__createDefenseDecals(window.__campusMobKit);
        if(b===2)setTimeout(()=>{if(decals===marks)marks.mark(2,d,origin)},400);
        else marks.mark(b>=15?b-10:b,d,origin);
      }
      if(wall&&!f.length&&(b<2||b>=15))art.burst(d,b,tier);
      if(b===1){
        for(const [id] of f.slice(0,3)){
          const group=world().getRemoteGroup(id);
          if(group)art.burst([group.position.x,group.position.y+1,group.position.z],b,tier);
        }
      }else if(b!==2&&f.length)art.burst(d,b,tier);
    }
    if(cmd==="df_burst"){
      const here=world()?.getPlayer()?.position;
      if(here&&Math.hypot(here[0]-b[0],here[2]-b[2])<95)art?.burst(b,2,d??1,f);
      if(here)window.__campusActionAudio?.gun(3,Math.max(a===self?.48:0,1-Math.hypot(here[0]-b[0],here[2]-b[2])/75));
      if(a===self)report(c);
    }
  }
  const drawMobs=window.__campusDrawMobs;
  window.__campusDrawMobs=(ctx,players,x,y)=>{
    if(active&&config)window.drawDefenseMap?.(ctx,players,x,y,config,state);
    drawMobs?.(ctx,players,x,y);
  };
  window.__defense={
    level,
    get sight(){return sight()},
    view(renderer,camera,fp){
      if(fp!==first){
        first=fp;
        hud.classList.toggle("first",fp);
        aim.style.top=placing!=null&&!fp?"51.5%":"";
        window.__defenseInteract?.clear();
        previewAt=0;
        notice(fp?"第一人称":"第三人称");
      }
      if(fp&&art&&playing()&&placing==null&&!window.__campusDead&&!window.__defenseADS.scoped)
        art.view(renderer,camera,world().getActorRoot());
    },
    cancel(){release(true);window.__defenseInteract?.clear()},
    get self(){return self},
    get active(){return active}, get unit(){return config?.unit||1}, get aiming(){return active && (window.__defenseADS?.active||holding||performance.now()<aimUntil)},press,
    mini(ctx,x,y,outline,native,player,yaw){
      if(!state||!config)return false;
      return window.drawDefenseMini(ctx,x,y,outline,native,player,yaw,config,state);
    },
    monster(type,id){
      if(!active||!config||!window.__campusMobKit)return;
      if(!art){art=window.createDefenseArt(window.__campusMobKit,config);art.update(state.towers);art.syncCrates(state.crates||[])}
      return art.monster(type,id);
    },
    get gun(){return guns[self]??0}, get names(){return names},
    get sword(){return active&&guns[self]===3},
    get placing(){return placing!=null},
    get reloading(){return !!loading},
    cycle:step=>choose((loadout.indexOf(selected)+step+loadout.length)%loadout.length),
    pose(root,group,distance){
      if(!art)return;
      const id=group?Object.keys(guns).find(i=>world().getRemoteGroup(+i)===group):self;
      const k=guns[id]??0;
      art.pose(root,k,!group||distance<45,level(id,k),k===0?motors.get(+id):null);
    }
  };
  function connect(){
    if(!window.__campusNet)return setTimeout(connect,100);
    socket=window.__campusNet.connect("fun");
    socket.onmessage=message;
    socket.onclose=()=>{stopMotor(true);holding=false;setTimeout(connect,150)};
  }
  connect();
})();
