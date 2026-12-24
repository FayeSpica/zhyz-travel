(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const names = ["水瓶重机枪","墨水霰弹枪","汽水榴弹炮"];
  const towers = ["双联机炮","低温力场","爆破炮台"];
  const detail = ["优先点射前排敌人","地面减速 45%","高爆弹，溅射 6 米"];
  const places = ["胜券广场","教学区","主干道","北路","转盘","三拱","内院"];
  const world = () => window.__campusWorld;
  let active=false, socket, self, config, state, art, guns={}, selected=4, holding=false;
  let aimYaw=0, nextFire=0, nextScan=0, target, travelAt=0, pending, raf, noticeTimer, hitTimer, lastShop;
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
    #dfAim.on{border-color:#ffdf57;width:23px;height:23px}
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
    @media(orientation:portrait) and (max-width:370px){body.touchMode #dfScore{font-size:9px;gap:4px;padding-inline:5px}}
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
    $("dfWave").textContent=`第 ${s.wave||1}/${config.waves} 波`+(fight?` · 余 ${s.remaining} · ${s.distance}m`:"");
    prompt.hidden=fight;
    aim.hidden=!fight;
    $("dfBuild").disabled=end;
    if(!fight){
      holding=false;
      prompt.firstChild.textContent=({ready:"校园守晶 · 三拱内院",break:"防守成功 · 奖励 50 补给",won:"防线守住了",lost:"防线失守"})[s.phase];
      prompt.children[1].textContent=end?`全队击败 ${s.kills} 只 · 水晶剩余 ${s.hp}%`:s.phase==="ready"?
        "先布防再开波 · 前线迎击，长按开火，回防守晶":`${s.wait} 秒后下一波 · 可继续建造或升级`;
      $("dfPlay").textContent=end?"再来一局":s.phase==="ready"?"开始第一波":"提前开波";
      if(end){holding=false;shop.close();window.__campusDesktop?.release()}
    }else if(previous!==s.phase)notice(s.wave===5?"最后一波 · 巢母逼近":"南门来袭 · 点前线迎击");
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
  function scan(player){
    const w=world(),K=window.__campusMobKit;
    const range=config.guns[guns[self]][1], candidates=[];
    const a=new K.Vector3(...player);
    for(const mob of w.getRemotePlayers()){
      if(mob[6]!=="zombie")continue;
      const b=new K.Vector3(mob[0],mob[1],mob[2]);
      if(b.distanceTo(a)>range)continue;
      const p=w.project(b.x,b.y+.7,b.z);
      if(!p?.visible)continue;
      const score=Math.hypot((p.x/innerWidth-.5)*1.3,p.y/innerHeight-.43);
      if(score<.4)candidates.push({b,p,id:mob[4],score});
    }
    target=candidates.sort((a,b)=>a.score-b.score).slice(0,4).find(v=>w.clearStrikePath(a,v.b));
    aim.classList.toggle("on",!!target);
    aim.style.left=target?target.p.x+"px":"50%";
    aim.style.top=target?target.p.y+"px":"43%";
  }
  function fire(now,pos){
    const w=world(),ray=w.aimRay(innerWidth*.5,innerHeight*.43);
    if(!ray)return;
    const yaw=target?Math.atan2(target.b.x-pos[0],target.b.z-pos[2]):Math.atan2(ray.direction[0],ray.direction[2]);
    aimYaw=yaw;
    w.getActorRoot().rotation.y=yaw;
    w.syncMovement(yaw);
    send("df_fire",target?.id||0);
    nextFire=now+config.guns[guns[self]][0]*1000;
  }
  function press(){
    if(!active||shop.open||state?.phase!=="fight"||window.__campusDead)return;
    holding=true;
    const pos=world()?.getPlayer()?.position,now=performance.now();
    if(pos&&now>=nextFire){scan(pos);fire(now,pos)}
  }
  $("dfShoot").onpointerdown=e=>{
    e.preventDefault();e.stopPropagation();
    $("dfShoot").setPointerCapture(e.pointerId);
    press();
  };
  for(const event of ["pointerup","pointercancel","blur"])window.addEventListener(event,e=>{
    if(e.type==="blur"||e.target===$("dfShoot")||e.pointerType==="mouse")holding=false;
  },true);
  document.addEventListener("visibilitychange",()=>holding=false);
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
      if(now>=nextScan){scan(pos);nextScan=now+85}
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
    clearTimeout(hitTimer);hitTimer=setTimeout(()=>$("dfHit").textContent="",310);
  }
  function leave(){
    active=holding=false;cancelAnimationFrame(raf);
    document.body.classList.remove("mode-defense");
    const fog=window.__campusMobKit?.scene.fog;
    if(fog)fog.color.setHex(0xdde9ef);
    art?.dispose();art=state=config=pending=target=null;shop.close();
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
      active=true;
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
      const home=config.road.at(-1),entry=config.road.at(-2);
      const yaw=Math.atan2(entry[0]-home[0],entry[2]-home[2]);
      pending=b.phase==="ready"?[[home[0]-3.22,home[1],home[2]-5.65],yaw+(innerWidth < innerHeight ? .19 : .04)]:
          [[home[0]+2.5,home[1],home[2]+7.6],yaw];
    }
    if(cmd==="df_state"){
      if(a.phase==="ready" && state?.phase!=="ready"){
        const home=config.road.at(-1);
        pending=[[home[0]-3.22,home[1],home[2]-5.65],.38];
      }
      draw(a);
    }
    if(cmd==="df_move"){pending=[a,b];target=null;travelAt=performance.now()+3000}
    if(cmd==="df_gun"){guns[a]=b;paintGun();window.__campusRequestRender?.()}
    if(cmd==="df_error")notice("补给或防位已变化");
    if(cmd==="df_leak"){
      notice("水晶受损 −"+a);
      $("dfScore").animate([{background:"#cc362c"},{background:"#101c24"}],{duration:520});
      art?.burst(config.road.at(-1),2);
    }
    if(cmd==="list"){
      for(const id of Object.keys(guns))if(!a.some(v=>v[0]===+id))delete guns[id];
    }
    if(cmd==="df_shot"&&art){
      const local=world().getPlayer()?.position;
      if(local && Math.hypot(local[0]-c[0],local[2]-c[2])>95)return;
      const root=a===self?world().getActorRoot():world().getRemoteGroup(a)?.children[0];
      art.shot(a,b,c,d,root);
      if(a===self)report(f);
      if(b!==2&&f.length)art.burst(d,b);
      if(b===4)art.freeze(c);
    }
    if(cmd==="df_burst"){
      const here=world()?.getPlayer()?.position;
      if(here&&Math.hypot(here[0]-b[0],here[2]-b[2])<95)art?.burst(b,2);
      if(a===self)report(c);
    }
  }
  const drawMobs=window.__campusDrawMobs;
  window.__campusDrawMobs=(ctx,players,x,y)=>{
    if(active&&config){
      ctx.save();ctx.lineWidth=4;ctx.strokeStyle="#6745d6";ctx.beginPath();
      for(const p of config.road)ctx.lineTo(x(p[0]),y(-p[2]));
      ctx.stroke();
      const home=config.road.at(-1);
      ctx.translate(x(home[0]),y(-home[2]));ctx.rotate(Math.PI/4);
      ctx.fillStyle="#61ffff";ctx.fillRect(-8,-8,16,16);ctx.strokeRect(-8,-8,16,16);ctx.restore();
    }
    drawMobs?.(ctx,players,x,y);
  };
  window.__defense={
    get active(){return active}, get aimYaw(){return active && holding ? aimYaw : null},press,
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
