(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const names = ["水瓶重机枪","墨水霰弹枪","汽水榴弹炮"];
  const towers = ["双联机炮","低温力场","爆破炮台"];
  const detail = ["优先点射前排敌人","地面减速 45%","高爆弹，溅射 6 米"];
  const gates=["南门","东门","西门"], colors=["#ff9952","#bf82ff","#53d7ed"];
  const places = ["南·广场","南·教学区","南·主干道","南·北路","转盘","三拱","内院","东·门岗","东·路口","西·直道","西·弯道","西·路口"];
  const world = () => window.__campusWorld;
  let active=false, socket, self, config, state, art, guns={}, selected=4, holding=false;
  let aimUntil=0, nextFire=0, travelAt=0, pending, raf, noticeTimer, hitTimer, lastShop;
  const hud=document.createElement("div");
  hud.id="df";
  hud.innerHTML=`
    <div id="dfScore"><b id="dfLife"></b><b id="dfWave"></b><b id="dfCash"></b><i></i></div>
    <div id="dfTools"><button id="dfBuild">布防 B</button><button id="dfFront">前线 F</button><button id="dfHome">回防 H</button></div>
    <div id="dfBar">${names.map((name,i)=>`<button data-gun="${i}"><small>${i+1}</small>${name}</button>`).join("")}</div>
    <button id="dfShoot">开火</button><div id="dfAim"></div><div id="dfHit"></div>
    <div id="dfNotice"></div><div id="dfPrompt"><strong></strong><span></span><button id="dfPlay"></button></div>
    <dialog id="dfShop"><header><strong>校园布防</strong><b></b><button id="dfClose" aria-label="关闭布防">×</button></header>
    <p>全队共享补给 · 浮空哨兵免减速，唤群者为同伴加速。</p><div id="dfSites"></div>
    <div id="dfTypes"></div></dialog>`;
  document.body.append(hud);
  const css=document.createElement("style");
  css.textContent=`
    body.mode-defense.walking:not(.night) #stage canvas{filter:saturate(.73) contrast(1.14) brightness(.81)}
    body.mode-defense.walking #stage:after{content:"";position:absolute;inset:0;pointer-events:none;
      background:radial-gradient(ellipse at 50% 45%,#0b26340a 25%,#09152845 65%,#050912bb 108%)}
    body.mode-defense :is(#jsHud,#campus-hp,#touchNav,#touchLocation,#fc-touch-dock,#sword-touch-btn,#sword-live,#gas-live,#firecracker-live,
      #sword-tools,#gas-tools,#firecracker-tools,#team-fab,[data-car-mode="car"],#jsTabBtn,#lookDot,#weaponDial,#demoWalk){display:none!important}
    #df{display:none;font:600 13px/1.4 system-ui,sans-serif;color:white;pointer-events:none;user-select:none}
    body.walking.mode-defense #df{display:block}
    body:has(#cover,#name-prompt,#liveCard:not([hidden]),#touchMenu:not([hidden]),#tourBox.map-expanded) #df{visibility:hidden}
    #df>[hidden]{display:none!important}
    #df>div,#dfShoot{position:fixed;z-index:12}
    #df button{border:none;cursor:pointer;pointer-events:auto;touch-action:manipulation;font:inherit;line-height:1.2;
      background:#15212bec;border-radius:5px;padding:10px 12px;color:#fff;box-shadow:inset 0 0 0 1px #d1eeff44,0 2px 7px #09273d30}
    #df button:active{scale:.95}
    #df button:disabled{opacity:.56;cursor:default}
    #df button.chosen,#dfPlay,#dfBuild{background:#ffbb52!important;color:#37294a!important}
    #dfScore,#dfPrompt,#dfBar,#dfNotice{left:50%;transform:translateX(-50%);white-space:nowrap}
    #dfScore{top:12px;background:#101c24f5;border-radius:6px;display:flex;gap:15px;padding:9px 16px 12px;overflow:hidden}
    #dfLife{color:#80f8ff} #dfCash{color:#ffbb52}
    #dfScore i{height:4px;position:absolute;bottom:0;left:0;background:#53e8e6;transition:width .25s}
    #dfTools,#dfBar{display:flex;gap:5px}
    #dfTools{top:138px;left:16px}
    #dfBar{bottom:105px}
    #dfBar small{margin-right:5px;opacity:.65}
    #dfPrompt{top:82px;background:#101c24ee;border-radius:6px;padding:13px 18px;text-align:center;box-shadow:0 6px 24px #08132c33}
    #dfPrompt strong{color:#92ffed;font-size:16px}
    #dfPrompt span{display:block;margin:4px 0 9px;color:#dfedff}
    #dfAim,#dfHit{left:50%;top:43%;transform:translate(-50%,-50%)}
    #dfAim{border-radius:100%;width:15px;height:15px;border:2px solid white;box-shadow:0 0 3px #173350,inset 0 0 3px #173350}
    #dfAim:after{content:"";position:absolute;inset:6px;border-radius:50%;background:white;box-shadow:0 0 2px #000}
    #dfAim{box-sizing:content-box}
    #dfAim.hit{border-color:#ffdf57}
    #dfHit{color:#fff490;text-shadow:1px 2px 2px #4c194f;font-size:21px;margin-top:-36px}
    #dfNotice{top:65%;background:#162345ed;padding:6px 13px;border-radius:14px}
    #dfNotice:empty,#dfShoot{display:none}
    #dfShop{pointer-events:auto;box-sizing:border-box;width:min(426px,95vw);max-height:92dvh;border:0;padding:16px;
      border-radius:8px;background:#14212b;color:#f1f7fd;box-shadow:0 12px 44px #0a153581}
    #dfShop::backdrop{background:#0919327d}
    #dfShop header{display:flex;align-items:center;justify-content:space-between;font-size:17px}
    #dfShop header b{color:#ffbc55}
    #dfShop p{margin:5px 0 12px;font-size:12px}
    #dfSites{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
    #dfSites button{padding:9px 1px;font-size:12px}
    #dfSites small{display:block;margin-top:5px;color:#83eade}
    #dfSites .chosen small{color:#614411}
    #dfTypes{margin-top:12px;display:grid;gap:6px}
    #dfTypes button{background:#d8e9f2;color:#183b5d;text-align:left}
    #dfTypes b{float:right;color:#075e57}
    #dfTypes small{display:block;font-weight:500;margin-top:4px}
    body.touchMode #dfShoot{display:block;touch-action:none;width:66px;height:66px;bottom:calc(var(--bottomEdge,15px) + 104px);
      right:24px;border-radius:50%;background:#ffce50e8;color:#33223d;box-shadow:0 0 0 3px #fff9;font-size:16px}
    body.touchMode #dfTools{top:86px;left:12px}
    body.touchMode #dfBar{bottom:calc(env(safe-area-inset-bottom) + 10px)}
    body.touchMode #df button{padding:9px}
    body.touchMode #dfTools button{font-size:0}
    body.touchMode #dfTools button:before{font-size:12px;content:attr(data-touch)}
    body.touchMode #dfBar small{display:none}
    @media(min-width:1151px){body:not(.touchMode) #dfPrompt{left:62%}}
    @media(max-width:1350px){body:not(.touchMode) #dfScore{top:68px}body:not(.touchMode) #dfPrompt{top:115px}}
    @media(orientation:portrait){
      body.touchMode #dfScore{left:var(--leftEdge,10px);transform:none;top:var(--panelTop,60px);font-size:clamp(10px,2.9vw,12px);gap:6px;padding:8px 9px 11px}
      body.touchMode #dfTools{top:calc(var(--panelTop,60px) + 40px)}
      body.touchMode #dfShoot{bottom:calc(var(--bottomEdge,15px) + 140px);right:var(--rightEdge,24px)}
      body.touchMode #dfPrompt{top:35%;font-size:11px;padding:10px}
      body.touchMode #dfBar button{font-size:11px}
      body.touchMode #touchStick{bottom:calc(var(--bottomEdge) + 42px)}
      body.touchMode.mode-defense #status-hud{top:calc(var(--panelTop,60px) + 80px)!important}
    }
    @media(orientation:portrait) and (max-width:420px){
      body.touchMode #dfScore{font-size:10px;gap:5px;padding-inline:6px}
    }
    @media(orientation:portrait) and (max-width:365px){
      body.touchMode #dfScore{font-size:9px;gap:3px;padding-inline:4px}
    }
    @media(max-width:990px){body:not(.touchMode) #dfScore{left:57%;font-size:11px;gap:7px;padding-inline:8px}}
    @media(orientation:landscape){
      body.touchMode #dfScore{left:57%}
      body.touchMode #df #dfShoot{width:var(--js-sword);height:var(--js-sword);right:var(--js-right);bottom:calc(var(--js-bottom) + 20px)}
      body.touchMode #dfTools{top:calc(var(--panelTop) + 15px)!important}
      body.touchMode #dfPrompt{top:auto;bottom:15%;padding:7px 12px}
      body.touchMode #dfPrompt span{margin:2px 0 5px}
      body.touchMode #dfPrompt strong{font-size:12px}
      body.touchMode #dfPrompt #dfPlay{padding:7px 11px}
    }
    @media(orientation:landscape) and (max-width:640px){
      body.touchMode #dfScore{left:62%}
      body.touchMode #dfBar button{font-size:10px;padding:7px 5px}
      body.touchMode #dfTools{flex-direction:column;gap:2px}
      body.touchMode #dfTools button{padding:7px}
      body.touchMode #dfPrompt{font-size:10px}
    }
    @media(max-height:540px){
      #df{font-size:11px} body.touchMode #dfScore{top:6px;padding:8px 10px 10px;gap:8px}
      body.touchMode #dfTools{top:67px;left:8px}
      body.touchMode #dfPrompt{padding:8px 12px}
      body.touchMode #dfPrompt strong{font-size:13px}

      #dfShop{padding:10px}#dfShop p{margin:3px 0}#dfTypes{gap:3px;margin-top:6px}
      #dfShop #dfTypes button{padding:6px 10px}
    }
  `;
  document.head.append(css);
  const shop=$("dfShop"), aim=$("dfAim"), prompt=$("dfPrompt");
  for(const b of $("dfTools").children)b.dataset.touch=b.textContent.split(" ")[0];
  const send=(...data)=>{if(active&&socket?.readyState===1)socket.send(JSON.stringify(data))};
  function notice(msg){
    $("dfNotice").textContent=msg;clearTimeout(noticeTimer);
    noticeTimer=setTimeout(()=>$("dfNotice").textContent="",1600);
  }
  function renderShop(){
    if(!shop.open)return;
    const key=JSON.stringify([state.cash,selected,state.towers]);
    if(lastShop===key)return;
    lastShop=key;
    shop.querySelector("header b").textContent=state.cash+" 补给";
    $("dfSites").innerHTML=places.map((name,i)=>{
      const t=state.towers.find(v=>v[0]===i);
      return `<button data-site="${i}" class="${i===selected?"chosen":""}">${i+1} ${name}<small>${t?towers[t[1]]+" "+t[2]+"级":"空位 ＋"}</small></button>`;
    }).join("");
    const built=state.towers.find(t=>t[0]===selected), level=built?.[2]||0;
    $("dfTypes").innerHTML=towers.map((name,k)=>{
      if(built && built[1]!==k)return "";
      const [price,range]=config.towers[k],cost=price+level*20;
      return `<button data-type="${k}" data-level="${level}" ${level===3||state.cash<cost?"disabled":""}>
        <b>${level===3?"已满级":cost+" 补给"}</b>${level===3?"":level?"升级 ":"建造 "}${name}
        <small>${detail[k]} · 射程 ${range} 米${level&&level<3?" · 提升伤害":""}</small></button>`;
    }).join("");
  }
  function toggleShop(){
    if(shop.open)return shop.close();
    if(!state||["lost","won"].includes(state.phase))return;
    holding=false;
    window.__campusDesktop?.release();
    shop.showModal();renderShop();
  }
  $("dfBuild").onclick=toggleShop;
  $("dfClose").onclick=()=>shop.close();
  $("dfSites").onclick=e=>{
    const btn=e.target.closest("button");
    if(btn){selected=+btn.dataset.site;renderShop()}
  };
  $("dfTypes").onclick=e=>{
    const btn=e.target.closest("button");
    if(btn&&!btn.disabled)send("df_build",selected,+btn.dataset.type,+btn.dataset.level);
  };
  function travel(front){
    if(performance.now()<travelAt)return notice("传送冷却中");
    send("df_travel",front?1:0);
  }
  $("dfFront").onclick=()=>travel(true);
  $("dfHome").onclick=()=>travel(false);
  $("dfPlay").onclick=()=>send(["won","lost"].includes(state.phase)?"df_reset":"df_start");
  function draw(s){
    const previous=state?.phase;
    state=s;
    art?.update(s.towers);
    const fight=s.phase==="fight", end=["lost","won"].includes(s.phase);
    $("dfLife").textContent="◆ 水晶 "+s.hp;
    $("dfScore").lastChild.style.width=s.hp+"%";
    $("dfCash").textContent="★ "+s.cash;
    $("dfWave").textContent=`第 ${s.wave||1}/${config.waves} 波`+(fight?` · 余 ${s.remaining}`+(s.lane==null?"":` · ${gates[s.lane]} ${s.distance}m`):"");
    prompt.hidden=fight;
    aim.hidden=!fight;
    $("dfBuild").disabled=end;
    if(!fight){
      holding=false;
      prompt.firstChild.textContent=({ready:"校园守晶 · 三拱内院",break:"防守成功 · 奖励 50 补给",won:"防线守住了",lost:"防线失守"})[s.phase];
      prompt.children[1].textContent=end?`全队击败 ${s.kills} 只 · 水晶剩余 ${s.hp}%`:s.phase==="ready"?
        (document.body.classList.contains("touchMode")?"三门来袭 · 按住开火键滑动瞄准":"三门来袭 · 鼠标瞄准，长按左键开火"):`${s.wait} 秒后下一波 · 可继续建造或升级`;
      $("dfPlay").textContent=end?"再来一局":s.phase==="ready"?"开始第一波":"提前开波";
      if(end){holding=false;shop.close();window.__campusDesktop?.release()}
    }else if(previous!==s.phase)notice(s.wave===5?"最后一波 · 巢母逼近":"三路进攻 · 前线直达最紧急一路");
    renderShop();
  }
  hud.addEventListener("click",e=>e.target.closest("button")?.blur());
  function choose(k){
    if(!active||k<0||k>2)return;
    send("df_gun",k);
  }
  function paintGun(){
    for(const btn of $("dfBar").children)btn.classList.toggle("chosen",+btn.dataset.gun===guns[self]);
  }
  $("dfBar").onclick=e=>{const b=e.target.closest("button");if(b)choose(+b.dataset.gun)};
  function fire(now,pos){
    const w=world(),ray=w.aimRay(innerWidth*.5,innerHeight*.43);
    if(!ray||!config.guns[guns[self]])return;
    const k=guns[self], [delay,reach]=config.guns[k];
    const distance=w.sightDistance(ray,reach*config.unit+Math.hypot(...ray.origin.map((v,i)=>v-pos[i])));
    if(!Number.isFinite(distance))return;
    w.syncMovement();
    send("df_fire",...ray.origin,...ray.direction,distance);
    window.__campusActionAudio?.gun(k);
    aimUntil=now+800;
    nextFire=now+delay*1000;
  }
  function press(){
    if(!active||shop.open||state?.phase!=="fight"||window.__campusDead)return;
    holding=true;
    const pos=world()?.getPlayer()?.position,now=performance.now();
    if(pos&&now>=nextFire)fire(now,pos);
  }
  let firingFinger=null;
  $("dfShoot").onpointerdown=e=>{
    if(firingFinger||state?.phase!=="fight")return;
    firingFinger={id:e.pointerId,x:e.clientX,y:e.clientY};
    e.preventDefault();e.stopPropagation();
    $("dfShoot").setPointerCapture(e.pointerId);
    press();
  };
  $("dfShoot").onpointermove=e=>{
    if(!holding||firingFinger?.id!==e.pointerId)return;
    window.__campusTouchCamera?.dragSight(e.clientX-firingFinger.x,e.clientY-firingFinger.y);
    firingFinger.x=e.clientX;firingFinger.y=e.clientY;
  };
  $("dfShoot").onlostpointercapture=e=>{
    if(firingFinger?.id===e.pointerId){holding=false;firingFinger=null}
  };
  for(const event of ["pointerup","pointercancel","blur"])window.addEventListener(event,e=>{
    if(e.type==="blur"||e.pointerId===firingFinger?.id)firingFinger=null;
    if(e.type==="blur"||e.target===$("dfShoot")||e.pointerType==="mouse")holding=false;
  },true);
  document.addEventListener("visibilitychange",()=>{holding=false;firingFinger=null});
  window.addEventListener("keydown",e=>{
    if(shop.open && e.code==="Escape"){e.preventDefault();e.stopImmediatePropagation();shop.close();return}
    if(!document.body.classList.contains("walking")||!active||e.ctrlKey||e.altKey||e.metaKey||e.target.matches("input,textarea,[contenteditable=true]")||$("name-prompt"))return;
    if(!["Digit1","Digit2","Digit3","KeyB","KeyF","KeyH","KeyJ"].includes(e.code))return;
    e.stopImmediatePropagation();e.preventDefault();
    if(e.repeat)return;
    if(e.code==="KeyB")return toggleShop();
    if(shop.open)return;
    if(e.code==="KeyJ")press();
    else if(e.code.startsWith("Digit"))choose(Number(e.key)-1);
    else travel(e.code==="KeyF");
  },true);
  window.addEventListener("keyup",e=>{if(e.code==="KeyJ")holding=false});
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
    if(state.phase==="fight"&&!shop.open&&!window.__campusDead){
      if(holding&&document.querySelector("#liveCard:not([hidden]), #touchMenu:not([hidden]), #name-prompt"))holding=false;
      if(holding&&now>=nextFire)fire(now,pos);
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
    active=holding=false;firingFinger=null;cancelAnimationFrame(raf);
    document.body.classList.remove("mode-defense");
    const fog=window.__campusMobKit?.scene.fog;
    if(fog)fog.color.setHex(0xdde9ef);
    art?.dispose();art=state=config=pending=null;aimUntil=nextFire=travelAt=0;shop.close();
  }
  function message(e){
    if(typeof e.data!=="string")return;
    const [cmd,a,b,c,d,f]=JSON.parse(e.data);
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
      active=true;window.__campusActionAudio?.loadGuns();
      document.body.classList.add("mode-defense");
      window.__campusHands?.select("empty");
      window.__campusDesktop?.refresh();
      raf=requestAnimationFrame(frame);
    }
    if(!active)return;
    if(cmd==="df_init"){
      const legend=document.querySelector("#mapLegend .mob-key");
      if(legend)legend.lastChild.textContent="敌人";
      config=a;guns=c;paintGun();draw(b);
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
    if(cmd==="df_gun"){guns[a]=b;paintGun();window.__campusRequestRender?.()}
    if(cmd==="df_error")notice("补给或防位已变化");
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
        window.__campusActionAudio?.gun(b===5?3:b===3?0:b,level*(a<0?.23:.46));
      }
      const root=a===self?world().getActorRoot():world().getRemoteGroup(a)?.children[0];
      art.shot(a,b,c,d,root);
      if(a===self)report(f);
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
    if(active&&config){
      const compact=!$("tourBox")?.classList.contains("map-expanded");
      const size=compact?42:22;
      ctx.save();ctx.lineWidth=compact?7:4;ctx.lineJoin="round";
      ctx.font="bold "+size+"px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
      config.roads.forEach((road,i)=>{
        ctx.strokeStyle=colors[i];ctx.beginPath();
        for(const p of road)ctx.lineTo(x(p[0]),y(-p[2]));
        ctx.stroke();
        const width=size*(compact?1.24:2.3),height=size*1.23;
        const px=Math.max(width/2,Math.min(ctx.canvas.width-width/2,x(road[0][0])));
        const py=Math.max(height/2,Math.min(ctx.canvas.height-height/2,y(-road[0][2])));
        ctx.fillStyle="#0a1527";ctx.fillRect(px-width/2,py-height/2,width,height);
        ctx.fillStyle=colors[i];ctx.fillText(compact?gates[i][0]:gates[i],px,py);
      });
      ctx.strokeStyle="#144358";
      const home=config.roads[0].at(-1);
      ctx.translate(x(home[0]),y(-home[2]));ctx.rotate(Math.PI/4);
      ctx.fillStyle="#61ffff";ctx.fillRect(-8,-8,16,16);ctx.strokeRect(-8,-8,16,16);ctx.restore();
    }
    drawMobs?.(ctx,players,x,y);
  };
  window.__defense={
    get active(){return active}, get unit(){return config?.unit||1}, get aiming(){return active && (holding||performance.now()<aimUntil)},press,
    monster(type,id){
      if(!active||!config||!window.__campusMobKit)return;
      if(!art){art=window.createDefenseArt(window.__campusMobKit,config);art.update(state.towers)}
      return art.monster(type,id);
    },
    cycle:step=>choose((guns[self]+step+3)%3),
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
