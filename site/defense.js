(() => {
  "use strict";
  const $=id=>document.getElementById(id),world=()=>window.__campusWorld;
  const hud=$("df"),shop=$("dfShop"),prompt=$("dfPrompt"),aim=$("dfAim");
  const names=["水瓶重机枪","墨水霰弹枪","汽水榴弹炮","青霜剑","手雷"];
  const towers=["双联机炮","低温力场","爆破炮台"],gates=["南门","东门","西门"];
  const detail=["优先射击最接近水晶的敌人","地面减速 45% · 浮空单位免疫","高爆弹 · 溅射半径 6 米"];
  const sound=(n,v)=>window.__campusActionAudio?.gun(n,v);
  let active=false,socket,self,config,state,art,guns={},pending,raf,noticeTimer,hitTimer;
  let holding=false,aimUntil=0,nextFire=0,travelAt=0,lastShop,selected=null,lastArea=0;
  let placing=null,site,previewAt=0,ammo=[],loading,grenadeAt=0,lastTimer=-1;
  const send=(...data)=>{if(active&&socket?.readyState===1)socket.send(JSON.stringify(data))};
  const playing=()=>active&&config&&state&&state.phase!=="lost";
  const blocked=()=>window.__campusModeOpen||window.__campusDead||document.hidden||shop.open||
    document.querySelector("#name-prompt,#cover,#liveCard:not([hidden]),#tourBox.map-expanded,#roomOrientation:not([hidden]),#keyBindings[open]");
  function notice(msg){
    $("dfNotice").textContent=msg;clearTimeout(noticeTimer);
    noticeTimer=setTimeout(()=>$("dfNotice").textContent="",1600);
  }
  function keys(){
    for(const key of hud.querySelectorAll("kbd"))key.textContent=window.__keyLabel?.(key.dataset.code)||key.dataset.code.slice(3);
  }
  window.addEventListener("campus-keybindings-change",keys);keys();
  function renderShop(){
    if(!shop.open)return;
    const key=JSON.stringify([state.cash,state.towers]);
    if(lastShop===key)return;
    lastShop=key;
    shop.querySelector("header b").textContent=state.cash+" 补给";
    $("dfTypes").innerHTML=towers.map((name,k)=>{
      const [cost,range]=config.towers[k];
      return `<button data-type="${k}" ${state.cash<cost?"disabled":""}>${name}
        <small>${detail[k]} · 射程 ${range} 米</small><b>${cost} 补给</b></button>`;
    }).join("");
    $("dfSites").innerHTML=state.towers.length?"<strong>在役防御塔 · 点击升级</strong>"+state.towers.map(([id,k,l,p])=>{
      const cost=config.towers[k][0]+l*20;
      return `<button data-id="${id}" data-level="${l}" ${l===3||state.cash<cost?"disabled":""}>#${id+1}　${towers[k]} · ${l} 级
        <small>${window.__campusAreaName(p[0],p[2])}　${Math.round(p[0])}, ${Math.round(p[2])}</small><b>${l===3?"已满级":"升级　"+cost}</b></button>`;
    }).join(""):"";
  }
  function stopPlacing(){
    placing=site=null;art?.preview(null);$("dfPlace").hidden=true;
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
    shop.showModal();renderShop();
  }
  $("dfBuild").onclick=toggleShop;
  $("dfClose").onclick=()=>shop.close();
  $("dfTypes").onclick=e=>{
    const btn=e.target.closest("button");
    if(!btn||btn.disabled)return;
    shop.close();placing=+btn.dataset.type;previewAt=0;site=null;
    $("dfPlace").hidden=false;draw(state);
    if(!window.__campusDesktop?.locked())$("mouseLook")?.click();
  };
  $("dfSites").onclick=e=>{
    const btn=e.target.closest("button");
    if(!btn||btn.disabled)return;
    const id=+btn.dataset.id;
    send("df_build",id,state.towers[id][1],+btn.dataset.level);
  };
  function preview(w,pos){
    const ray=w.aimRay(innerWidth*.5,innerHeight*.515);
    if(!ray)return;
    const limit=28,dist=w.sightDistance(ray,limit);
    const p=ray.origin.map((v,i)=>v+ray.direction[i]*dist);
    const [x,y,z]=p,home=config.roads[0].at(-1);
    let error="";
    if(dist>=limit || Math.hypot(pos[0]-x,pos[2]-z)>24)error="请向下瞄准附近地面";
    else if(Math.abs(y)>.55&&!(x>=-122&&x<=-90&&z>=-226&&z<=-197&&Math.abs(y-2.18)<.35))error="请选择室外平地";
    else if(Math.hypot(x-home[0],z-home[2])<4.2||state.towers.some(t=>Math.hypot(x-t[3][0],z-t[3][2])<3.1))error="与水晶或其他塔太近";
    else if(state.cash<config.towers[placing][0])error="补给不足";
    else {
      for(const [a,b] of [[1,1],[-1,1],[1,-1],[-1,-1]]){
        const depth=w.sightDistance({origin:[x+a,y+2.6,z+b],direction:[0,-1,0]},3);
        if(Math.abs(depth-2.6)>.3){error="需要平坦且无遮挡的地面";break}
      }
    }
    site=error?null:p;
    art.preview(placing,dist<limit?p:null,!error);
    $("dfPlace").textContent=towers[placing]+"　·　"+(error||"左键建造")+"　/　右键取消";
    $("dfPlace").style.color=error?"#ff9b7e":"#84f7e1";
  }
  window.addEventListener("pointerdown",e=>{
    if(placing!=null&&e.button===2){e.stopImmediatePropagation();e.preventDefault();stopPlacing()}
  },true);
  function travel(front){
    if(placing!=null)stopPlacing();
    if(performance.now()<travelAt)return notice("传送冷却中");
    send("df_travel",front?1:0);
  }
  $("dfFront").onclick=()=>travel(true);
  $("dfHome").onclick=()=>travel(false);
  $("dfPlay").onclick=()=>send(state.phase==="lost"?"df_reset":"df_start");
  function draw(s){
    const previous=state?.phase;
    if(s.towers)art?.update(s.towers);
    else s.towers=state?.towers||[];
    state=s;
    const fight=s.phase==="fight",end=!playing();
    $("dfLife").textContent="◆  水晶 "+s.hp+"%";
    $("dfScore").lastElementChild.style.width=s.hp+"%";
    $("dfCash").textContent="⬡  "+s.cash+" 补给";
    $("dfWave").textContent=`第 ${s.wave||1} 波 · 无尽`;
    $("dfDanger").textContent=fight?`剩余 ${s.remaining}${s.lane==null?"":"　·　"+gates[s.lane]+"距水晶 "+s.distance+" m"}`:"";
    prompt.hidden=fight||placing!=null;
    aim.hidden=end||guns[self]===3&&placing==null;
    aim.style.top=placing==null?"43%":"51.5%";
    $("dfBuild").disabled=end;
    if(!fight){
      prompt.firstChild.textContent=({ready:"三拱内院 · 备战",break:s.wave%config.bossInterval===0?"击退巢母 · 修复水晶并补给":"防守成功 · 补给 +50",lost:"防线失守"})[s.phase];
      prompt.children[1].textContent=end?`守住 ${s.wave-1} 波 · 全队击败 ${s.kills} 只`:s.phase==="ready"?
        "自由布防或试射 · 每五波迎战巢母":`${s.wait} 秒后下一波 · 可继续建造或升级`;
      $("dfPlay").textContent=(end?"再来一局":s.phase==="ready"?"开始第一波":"提前开波")+"　↵";
      if(end){
        if(placing!=null)stopPlacing();
        release(true);shop.close();
        if(previous!==s.phase)window.__campusDesktop?.release();
      }
    }else if(previous!==s.phase)notice(s.wave%config.bossInterval===0?"巢母来袭 · 守住三拱":"三路来袭 · 前线直达最紧急一路");
    renderShop();
  }
  hud.addEventListener("click",e=>e.target.closest("button")?.blur());
  function choose(k){
    if(!playing()||blocked()||k<0||k>=names.length)return;
    if(placing!=null)stopPlacing();
    window.__defenseDial?.show(k);
    if(selected===k)return;
    release(true);selected=k;
    send("df_gun",k);
  }
  function paintGun(){
    const k=guns[self];
    $("dfSwitch").querySelector("b").textContent=names[k];
    const button=$("dfReload");
    button.querySelector("strong").textContent=k<3?ammo[k]:k===3?"剑":grenadeAt>performance.now()?Math.ceil((grenadeAt-performance.now())/1000)+"s":"就绪";
    button.querySelector("span").textContent=k<3?loading?"换弹中":" / "+config.capacity[k]+"　∞":k===3?"长按重击 · 右键剑气":"左键投掷";
    button.querySelector("kbd").hidden=k>=3;
    if(!loading)$("dfProgress").style.width=(k<3?ammo[k]/config.capacity[k]*100:0)+"%";
    aim.hidden=!playing()||k===3&&placing==null;
  }
  function reload(){
    const k=guns[self];
    if(playing()&&k<3&&!loading&&ammo[k]<config.capacity[k]&&placing==null)send("df_reload");
  }
  $("dfReload").onclick=reload;
  $("dfSwitch").onclick=()=>window.__defense.cycle(1);
  function fire(now,pos){
    const w=world(),k=guns[self];
    if(k===3||k!==selected||now<nextFire||k===4&&now<grenadeAt)return;
    if(loading&&(k!==1||!ammo[1]))return;
    if(k<3&&!ammo[k]){sound(9);reload();nextFire=now+300;return}
    const ray=w.aimRay(innerWidth*.5,innerHeight*.43);
    if(!ray)return;
    const [delay,reach]=config.guns[k];
    const distance=w.sightDistance(ray,reach*config.unit+Math.hypot(...ray.origin.map((v,i)=>v-pos[i])));
    if(!Number.isFinite(distance))return;
    w.syncMovement();send("df_fire",...ray.origin,...ray.direction,distance);
    sound(k===4?8:k);
    aimUntil=now+800;
    nextFire=now+(k===4?460:delay*1000);
    if(k===4){grenadeAt=now+delay*1000;holding=false;paintGun()}
  }
  function press(){
    if(!playing()||blocked())return;
    if(placing!=null){
      if(site)send("df_build",site,placing,0);
      return;
    }
    if(guns[self]===3)return window.__campusHands?.press("defense");
    holding=true;
    const pos=world()?.getPlayer()?.position;
    if(pos)fire(performance.now(),pos);
  }
  function release(cancel=false){
    holding=false;
    if(cancel)window.__campusHands?.cancel("defense");
    else window.__campusHands?.release("defense");
  }
  window.addEventListener("pointerup",e=>{if(active&&e.button===0)release()},true);
  for(const event of ["blur","pointercancel"])window.addEventListener(event,()=>release(true));
  document.addEventListener("visibilitychange",()=>release(true));
  window.addEventListener("keydown",e=>{
    if(!active||!document.body.classList.contains("walking")||e.ctrlKey||e.altKey||e.metaKey||e.target.matches("input,textarea,[contenteditable=true]"))return;
    if(e.code==="Escape"&&(shop.open||placing!=null)){
      e.preventDefault();e.stopImmediatePropagation();toggleShop();return;
    }
    if(e.code==="Enter"&&state&&!prompt.hidden&&!blocked()&&!e.target.matches("button")){
      e.preventDefault();e.stopImmediatePropagation();
      if(!e.repeat)$("dfPlay").click();
      return;
    }
    if(blocked()||!["Digit1","Digit2","Digit3","Digit4","Digit5","KeyB","KeyF","KeyH","KeyJ","KeyR"].includes(e.code))return;
    e.stopImmediatePropagation();e.preventDefault();
    if(e.repeat)return;
    if(e.code==="KeyB")return toggleShop();
    if(e.code==="KeyR")return reload();
    if(e.code==="KeyJ")press();
    else if(e.code.startsWith("Digit"))choose(Number(e.code.slice(5))-1);
    else travel(e.code==="KeyF");
  },true);
  window.addEventListener("keyup",e=>{if(active&&e.code==="KeyJ")release()});
  function frame(now){
    if(!active)return;
    raf=requestAnimationFrame(frame);
    const w=world(),kit=window.__campusMobKit;
    if(!config||!kit||!w?.isWalking()||document.hidden){holding=false;return}
    const pos=w.getPlayer()?.position;
    if(!pos)return;
    if(!art){art=window.createDefenseArt(kit,config);art.update(state.towers)}
    if(pending&&!$("cover")&&!$("name-prompt")){
      if(w.teleportPlayer(pending[0][0],pending[0][2],pending[0][1]+.12,pending[1])){
        pending=null;window.__campusRequestRender?.();
      }
    }
    if(now>=lastArea){
      $("dfArea").textContent=window.__campusAreaName(pos[0],pos[2]);
      lastArea=now+450;
    }
    if(placing!=null&&now>=previewAt){preview(w,pos);previewAt=now+50}
    if(holding&&blocked())release(true);
    if(holding&&now>=nextFire)fire(now,pos);
    if(loading){
      const t=Math.max(0,Math.min(1,(now-loading.start)/loading.duration));
      $("dfProgress").style.width=t*100+"%";
      if(!loading.inserted&&t>.55&&guns[self]!==1){sound(6);loading.inserted=true}
    }
    if(guns[self]===4){
      const remaining=Math.max(0,Math.ceil((grenadeAt-now)/1000));
      if(remaining!==lastTimer){lastTimer=remaining;paintGun()}
    }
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
    release(true);active=false;cancelAnimationFrame(raf);
    placing=site=loading=selected=null;grenadeAt=0;
    $("dfPlace").hidden=true;window.__defenseDial?.hide();
    document.body.classList.remove("mode-defense");
    const fog=window.__campusMobKit?.scene.fog;
    if(fog)fog.color.setHex(0xdde9ef);
    art?.dispose();art=state=config=pending=null;aimUntil=nextFire=travelAt=0;shop.close();
  }
  function message(e){
    if(typeof e.data!=="string")return;
    const [cmd,a,b,c,d,f,wall]=JSON.parse(e.data);
    if(cmd==="self")self=a;
    if(cmd==="room_info"){
      if(active){
        leave();
        if(b!=="defense")window.__campusHands?.select("sword");
      }
      if(b!=="defense"){
        const legend=document.querySelector("#mapLegend .mob-key");
        if(legend)legend.lastChild.textContent="姜诗";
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
    if(cmd==="df_init"){
      const legend=document.querySelector("#mapLegend .mob-key");
      if(legend)legend.lastChild.textContent="敌人";
      config=a;guns=c;selected=guns[self];ammo=a.capacity.slice();
      draw(b);paintGun();
      const home=config.roads[0].at(-1),entry=config.roads[0].at(-2);
      const yaw=Math.atan2(entry[0]-home[0],entry[2]-home[2]);
      pending=b.phase==="ready"?[[home[0]-3.22,home[1],home[2]-5.65],yaw+(innerWidth < innerHeight ? .19 : .04)]:
          [[home[0]+2.5,home[1],home[2]+7.6],yaw];
    }
    if(cmd==="df_state"){
      if(a.phase==="ready" && state?.phase!=="ready"){
        const home=config.roads[0].at(-1);
        pending=[[home[0]-3.22,home[1],home[2]-5.65],.38];
      }
      draw(a);
    }
    if(cmd==="df_move"){pending=[a,b];aimUntil=0;travelAt=performance.now()+3000}
    if(cmd==="df_gun"){
      guns[a]=b;
      if(a===self){
        aimUntil=0;loading=null;
        window.__campusHands?.select(b===3?"sword":"empty");
        sound(10);paintGun();
      }
      window.__campusRequestRender?.();
    }
    if(cmd==="df_reload"){
      const root=a===self?world()?.getActorRoot():world()?.getRemoteGroup(a)?.children[0];
      if(root)art?.reload(root,b,c);
      if(a===self){
        loading=c?{start:performance.now(),duration:c}:null;
        if(c)sound(5);
        paintGun();
      }
    }
    if(cmd==="df_ammo"){
      const k=guns[self];
      if(loading&&k===1&&a[k]>ammo[k])sound(6);
      ammo=a;
      if(loading&&ammo[k]===config.capacity[k]){loading=null;sound(7)}
      paintGun();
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
    if(cmd==="df_error")notice(a||"补给或防位已变化");
    if(cmd==="df_leak"){
      notice("水晶受损 −"+a);
      $("dfScore").animate([{background:"#cc362c"},{background:"#101c24"}],{duration:520});
      art?.burst(config.roads[0].at(-1),2);
    }
    if(cmd==="list"){
      for(const id of Object.keys(guns))if(!a.some(v=>v[0]===+id))delete guns[id];
    }
    if(cmd==="df_shot"&&art){
      const local=world().getPlayer()?.position;
      if(local && Math.hypot(local[0]-c[0],local[2]-c[2])>95)return;
      if(a!==self && local && b!==4){
        const level=Math.max(0,1-Math.hypot(local[0]-c[0],local[2]-c[2])/52);
        window.__campusActionAudio?.gun(b===6?8:b===5?3:b===3?0:b,level*(a<0?.23:.46));
      }
      const root=a===self?world().getActorRoot():world().getRemoteGroup(a)?.children[0];
      art.shot(a,b,c,d,root);
      if(a===self)report(f);
      if(wall&&!f.length&&b<2)art.burst(d,b);
      if(b===1){
        for(const [id] of f.slice(0,3)){
          const group=world().getRemoteGroup(id);
          if(group)art.burst([group.position.x,group.position.y+1,group.position.z],b);
        }
      }else if(b!==2&&f.length)art.burst(d,b);
      if(b===4)art.freeze(c);
    }
    if(cmd==="df_burst"){
      const here=world()?.getPlayer()?.position;
      if(here&&Math.hypot(here[0]-b[0],here[2]-b[2])<95)art?.burst(b,2);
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
    get active(){return active}, get unit(){return config?.unit||1}, get aiming(){return active && (holding||performance.now()<aimUntil)},press,
    monster(type,id){
      if(!active||!config||!window.__campusMobKit)return;
      if(!art){art=window.createDefenseArt(window.__campusMobKit,config);art.update(state.towers)}
      return art.monster(type,id);
    },
    get sword(){return active&&guns[self]===3},
    get placing(){return placing!=null},
    cycle:step=>choose((selected+step+names.length)%names.length),
    pose(root,group,distance){
      if(!art)return;
      const id=group?Object.keys(guns).find(i=>world().getRemoteGroup(+i)===group):self;
      art.pose(root,guns[id]||0,group?distance<45:!world().firstPerson);
    }
  };
  function connect(){
    if(!window.__campusNet)return setTimeout(connect,100);
    socket=window.__campusNet.connect("fun");
    socket.onmessage=message;
    socket.onclose=()=>{holding=false;setTimeout(connect,150)};
  }
  connect();
})();
