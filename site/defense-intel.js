// Wave manifests come from the same schedule as server spawns. Portrait order is
// the row order of the transparent atlas, rendered from defense-creatures.js.
(() => {
  "use strict";
  const traits={
    mantis:"最后 30 米冲刺",manta:"高空滑翔",bastion:"重甲 · 怕重炮",
    hound:"间歇扑进",oracle:"浮空 · 半血加速",brood:"首领 · 破防扣 50",
    stalker:"贴地潜行",leaper:"连续跳跃",scout:"低空飞行",herald:"群体加速 22%",
    infected:"步行压阵",sprinter:"高速突进",brute:"重甲 · 高耐久"
  };
  const order=Object.keys(traits), gates=["南门","东门","西门"];
  const roads=["中轴","东道","外环","田径场","转盘","教学区"];
  const tones=["#ffc369","#cc9cff","#52e7ee"];
  const panel=document.createElement("div");
  panel.id="dfIntel";panel.hidden=true;panel.setAttribute("aria-label","下一波敌情");
  const style=document.createElement("style");
  style.textContent=`
    /* Anchor chat below the live bar, and intelligence above the shop. */
    body.mode-defense{--dfFeedTop:108px;--dfFeedHeight:74px;--dfFeedReserve:0px}
    body.mode-defense:has(:is(#chatOverlay,#liveToast):not([hidden])){--dfFeedReserve:calc(var(--dfFeedHeight) + 10px)}
    body.mode-defense #campusLive :is(#chatOverlay,#liveToast){
      position:fixed;top:var(--dfFeedTop);left:20px;bottom:auto;margin:0;max-width:min(31vw,380px);
      padding:5px 10px;line-height:20px;border-radius:6px;background:linear-gradient(100deg,#081825df,#0a1d30ad);
      border-left:2px solid #84f7e1aa;pointer-events:none}
    body.mode-defense #chatOverlay{gap:2px}
    body.mode-defense #chatOverlay p,body.mode-defense #liveToast{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    body.mode-defense #chatOverlay p:not(:nth-last-child(-n+3)),
    body.mode-defense #chatOverlay:has(~ #liveToast:not([hidden])){display:none}
    #dfIntel{--intelBottom:86px;--intelScale:1;bottom:var(--intelBottom);left:20px;
      box-sizing:border-box;max-height:calc((100dvh - var(--dfFeedTop) - var(--dfFeedReserve) - var(--intelBottom)) / var(--intelScale));
      width:clamp(286px,23vw,342px);border-radius:9px;color:#e4f2fa;
      background:linear-gradient(125deg,#071823ee,#102739d6 82%,#142635b3);
      border:1px solid #b8e6fa38;box-shadow:0 8px 26px #06152134;overflow:hidden;
      font:500 12px/1.38 system-ui,sans-serif;pointer-events:none}
    #dfIntel header,#dfIntel footer{display:flex;align-items:center;gap:8px;padding:10px 12px}
    #dfIntel header{background:linear-gradient(90deg,#6bfff11d,transparent);font-weight:750;font-size:14px}
    #dfIntel header b{margin-left:auto;font:700 12px system-ui;color:var(--dfGold)}
    #dfIntel header i{display:block;width:6px;height:6px;border-radius:50%;background:var(--dfMint);box-shadow:0 0 9px #7ffadc}
    #dfIntel section{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:0 10px 8px}
    #dfIntel section div{padding:5px 0 4px 6px;border-top:2px solid currentColor;background:#a5cfee0b}
    #dfIntel section b{display:block;font-size:12px}
    #dfIntel section span{font-size:11px;color:#ccdae7;white-space:nowrap}
    #dfIntel .riftPlan{margin:0 10px 6px;border-left:2px solid #d59aff;background:linear-gradient(110deg,#933ede3b,#67479c18);
      padding:5px 7px;display:flex;align-items:center;gap:6px;color:#f4d9ff;font-size:11px}
    #dfIntel .riftPlan b{color:#e4b8ff;white-space:nowrap}
    #dfIntel .riftPlan b:before{content:"";display:inline-block;width:7px;height:10px;border-radius:50%;
      border:1.5px solid #e4b8ff;box-shadow:0 0 6px #bb77ff;vertical-align:-2px;margin-right:5px}
    #dfIntel .riftPlan span{flex:1;text-align:right}
    #dfIntel ul{list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:3px 7px;padding:0 10px;margin:0}
    #dfIntel li{min-width:0;display:grid;grid-template-columns:36px 1fr;column-gap:5px;align-items:center;
      border-top:1px solid #d2e8ff18;padding:5px 0}
    #dfIntel li i{grid-row:span 2;display:block;width:36px;height:26px;background:url(defense-portraits.webp) center var(--y)/100% 1300% no-repeat}
    #dfIntel li b{display:flex;justify-content:space-between;color:#f4fafc;white-space:nowrap;font-size:12px}
    #dfIntel li em{color:#90efec;font:600 12px monospace;align-self:center}
    #dfIntel li span{color:#acbfce;font-size:11px;white-space:nowrap}
    #dfIntel li.boss b,#dfIntel li.boss em{color:#ffad79}
    #dfIntel footer{color:#c8efed;background:#55e8ff0a;border-top:1px solid #9ec5e625;font-size:12px}
    #dfIntel footer i{flex:none;width:17px;height:16px;background:repeating-linear-gradient(90deg,#75edeb 0 2px,transparent 2px 4px);
      clip-path:polygon(0 40%,18% 40%,29% 19%,43% 41%,54% 0,72% 32%,100% 41%,100% 60%,72% 69%,54% 100%,43% 62%,29% 80%,18% 60%,0 60%)}
    #df:has(#dfPlace:not([hidden])) #dfIntel ul,#df.ads #dfIntel{display:none}
    @media(max-height:730px){
      body.mode-defense{--dfFeedHeight:52px}
      body.mode-defense #chatOverlay p:not(:nth-last-child(-n+2)){display:none}
    }
    @media(max-height:660px){
      #dfIntel li{padding:2px 0} #dfIntel ul{row-gap:0}
      #dfIntel header,#dfIntel footer{padding:5px 10px}
    }
    @media(max-height:600px),(max-width:860px){
      body.mode-defense{--dfFeedHeight:30px}
      body.mode-defense #chatOverlay p:not(:last-child){display:none}
      #dfIntel{--intelScale:.82;transform-origin:bottom left;transform:scale(var(--intelScale))}
    }
    @media(max-width:900px){
      #dfIntel{--intelBottom:178px}
    }
    @media(max-height:740px),(max-width:900px){
      #dfIntel{overflow-y:auto;pointer-events:auto;scrollbar-width:thin;overscroll-behavior:contain}
    }
    body.walking.mode-defense:not(.touchMode) #tourBox.map-only:not(.map-expanded){top:var(--dfMapTop,78px)!important;right:20px!important}
    body.walking.mode-defense:not(.touchMode) #tourBox.map-only:not(.map-expanded) #tourMap{
      width:min(222px,25vh,19vw)!important;opacity:.96;box-shadow:0 5px 22px #04141d5e!important;border-radius:12px}
  `;
  document.head.append(style);
  let wave=0,plan=null,ribbon=null,last=0,lastMap=0,fade=0;
  function clear(){
    panel.hidden=true;
    wave=0;plan=null;
    if(ribbon){
      ribbon.removeFromParent();ribbon.geometry.dispose();ribbon.material.dispose();
      ribbon=null;
    }
  }
  function update(s,config){
    if(!s.intel){
      if(plan){window.__dfBrief.silence();plan=null;panel.hidden=true;wave=0;fade=performance.now()}
      return;
    }
    const {counts,lanes,wave:n}=s.intel;
    if(wave===n){
      if(s.phase==="countdown")plan.announce=false;
      return;
    }
    clear();wave=n;
    const active=s.routes.filter(i=>lanes[i]);
    plan={active,roads:config.roads,announce:s.phase==="ready"||s.wait>=15};
    if(!panel.isConnected)document.getElementById("df").append(panel);
    const total=lanes.reduce((a,b)=>a+b,0);
    const rifts=s.rifts||[];
    const extra=new Map(rifts);
    const portals=rifts.length?`<div class="riftPlan"><b>虚空之门</b><span>${rifts.map(([id,n])=>roads[id]+" ×"+n).join("　")}</span></div>`:"";
    const summary=gates.map((name,i)=>{
      const ids=active.filter(id=>id%3===i),count=ids.reduce((a,id)=>a+lanes[id]-(extra.get(id)||0),0);
      return `<div style="color:${tones[i]}"><b>${name} · ${count}</b><span>${ids.map(id=>roads[id]).join(" / ")}</span></div>`;
    }).join("");
    const kinds=Object.keys(counts).filter(k=>Object.hasOwn(traits,k));
    const cards=kinds.sort((a,b)=>(b==="brood")-(a==="brood")).map(k=>
      `<li class="${k==="brood"?"boss":""}"><i style="--y:${order.indexOf(k)*100/(order.length-1)}%"></i>
      <b>${config.enemyNames[k]}<em>×${counts[k]}</em></b><span>${traits[k]}</span></li>`).join("");
    const air=(counts.manta||0)+(counts.oracle||0)+(counts.scout||0);
    const shortcut="Shift + "+(window.__keyLabel?.("KeyF")||"F");
    const tip=counts.brood?"巢母从南门来袭":n%3===2?"路口布地刺拦截猎犬":
      n%3===0?"优先击杀唤群者":("空中目标 "+air+" 只");
    const scout=rifts.length?shortcut+" 侦察虚空门 · ":"";
    panel.innerHTML=`<header><i></i>第 ${n} 波 · 敌情预报<b>${total} 只　/　${active.length} 路</b></header>
      <section>${summary}</section>${portals}<ul>${cards}</ul><footer role="status"><i></i>${scout}${tip}</footer>`;
    panel.hidden=false;
  }

  // One strip mesh for all approaches. Phase is distance to the objective so
  // the light pulses converge on the stairs without restarting at each bend.
  function makeRibbon(kit){
    const positions=[],uv=[],colors=[],indices=[],seen=new Set();
    const rgb=[[1,.36,.042],[.58,.23,1],[.035,.81,.98],[.31,1,.92]];
    function edge(path,i){
      const a=path[i-1],b=path[i],len=Math.hypot(b[0]-a[0],b[2]-a[2])||1;
      return [(b[2]-a[2])/len,(a[0]-b[0])/len];
    }
    for(const id of plan.active){
      const path=plan.roads[id],end=path.length-1;
      let distance=0;
      // Offset both neighbouring sections by the same miter at a road bend.
      const offsets=path.map((_,i)=>{
        const a=edge(path,Math.max(i,1)),b=edge(path,Math.min(i+1,end));
        const k=Math.max(.62,1+a[0]*b[0]+a[1]*b[1]);
        return [(a[0]+b[0])/k,(a[1]+b[1])/k];
      });
      for(let i=end;i>0;i--){
        const a=path[i-1],b=path[i],dx=b[0]-a[0],dz=b[2]-a[2],length=Math.hypot(dx,dz);
        if(length<.001)continue;
        const key=a.join(",")+";"+b.join(",");
        const near=distance;distance+=length;
        if(seen.has(key))continue;
        seen.add(key);
        const start=positions.length/3,core=i>end-2;
        const color=rgb[core?3:id%3],width=core?.86:1.02;
        for(const [pt,t,j] of [[a,distance,i-1],[b,near,i]])for(const side of [-1,1]){
          const [ox,oz]=offsets[j];
          positions.push(pt[0]+side*ox*width,pt[1]+(j>=end-2?.23:.14),pt[2]+side*oz*width);
          uv.push(side,t);colors.push(...color);
        }
        indices.push(start,start+1,start+2,start+1,start+3,start+2);
      }
    }
    const geo=new kit.BufferGeo();
    geo.setAttribute("position",new kit.F32(positions,3));geo.setAttribute("uv",new kit.F32(uv,2));
    geo.setAttribute("color",new kit.F32(colors,3));geo.setIndex(indices);
    const shader=new kit.Shader({
      transparent:true,depthWrite:false,side:kit.DoubleSide,vertexColors:true,
      uniforms:{time:{value:0},opacity:{value:0}},
      vertexShader:`
        varying vec2 path;
        varying vec3 dye;
        varying float depth;
        void main(){
          path=uv; dye=color;
          vec4 eye=modelViewMatrix*vec4(position,1.);
          depth=-eye.z;
          gl_Position=projectionMatrix*eye;
        }`,
      fragmentShader:`
        uniform float time,opacity;
        varying vec2 path;
        varying vec3 dye;
        varying float depth;
        void main(){
          float x=abs(path.x),s=path.y+time*3.8;
          float a=mod(s-.81*x+4.,8.)-4.;
          float f=clamp(fwidth(s)*.38,.018,.16);
          float pair=min(abs(a),abs(a-.52));
          float tip=(1.-smoothstep(.083,.14+f,pair))*(1.-smoothstep(.48,.67,x));
          float wake=exp(-abs(a)*1.26);
          float rim=1.-smoothstep(.008,.042+f*.27,abs(x-.73));
          float stream=(1.-smoothstep(.0,.85,x))*(.22+.36*wake);
          float shadow=.30*(1.-smoothstep(.76,.87,x));
          float dash=step(.78,fract(path.y*.61))*(1.-smoothstep(.02,.075,abs(x-.86)));
          float ink=stream+tip*.96+rim*(.62+.32*wake)+dash*.45;
          float alpha=(shadow+ink)*opacity;
          alpha*=smoothstep(1.5,3.5,path.y)*(1.-smoothstep(39.,82.,depth));
          if(alpha<.008)discard;
          vec3 hue=mix(vec3(.006,.027,.046),mix(dye,vec3(1.),tip*.52),smoothstep(.05,.88,ink));
          gl_FragColor=vec4(hue,min(alpha,.95));
          #include <colorspace_fragment>
        }`
    });
    shader.forceSinglePass=true;
    const mesh=new kit.Mesh(geo,shader);
    mesh.name="DefenseRoutePreview";kit.scene.add(mesh);return mesh;
  }
  function frame(kit,now){
    if(now-lastMap>115&&window.defenseMapStale(now)){
      lastMap=now;
      if(!document.getElementById("tourBox").classList.contains("map-expanded"))window.__campusMapRefresh?.();
    }
    if(plan?.announce&&!document.getElementById("cover")&&document.getElementById("dfLink")?.hidden){
      plan.announce=false;
      window.__dfBrief.warn(plan.active);
    }
    if(!plan&&!ribbon)return;
    if(!ribbon){ribbon=makeRibbon(kit);fade=now}
    const progress=Math.min(1,Math.max(0,(now-fade)/475));
    if(!plan&&progress===1)return clear();
    const u=ribbon.material.uniforms;
    u.time.value=now*.001;u.opacity.value=(plan?progress:1-progress)*.86;
    if(now-last>40){last=now;window.__campusRequestRender?.()}
  }
  window.defenseIntel={update,frame,clear};
})();
