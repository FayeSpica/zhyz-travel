// A mission can be read and a loadout chosen before reserving a room or downloading the campus.
(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const screen=document.createElement("section");
  screen.id="dfBrief";screen.hidden=true;
  screen.innerHTML=`<header><span><i></i> 珠海一中　/　校园应急频道</span><b>21:26　·　2126</b></header>
    <div id="dfTransmission">
      <svg viewBox="0 0 760 164" aria-hidden="true">
        <defs>
          <linearGradient id="dfSky" x2="0" y2="1"><stop stop-color="#0e253a"/><stop offset="1" stop-color="#355366"/></linearGradient>
          <pattern id="dfWindows" width="40" height="25" patternUnits="userSpaceOnUse"><path fill="#204057" d="M0 0h40v25H0z"/><path fill="#081c2c" d="M6 5h27v14H6z"/><path stroke="#6094a4" d="M0 22h40M15 5v14M24 5v14"/></pattern>
          <g id="dfArch"><path fill="#071a2b" stroke="#8fc6cd" stroke-width="2" d="M0 164V119a36 36 0 0 1 72 0v45"/><path fill="none" stroke="#38627a" stroke-width="2" d="M5 164V119a31 31 0 0 1 62 0v45"/></g>
        </defs>
        <path fill="url(#dfSky)" d="M0 0H760V164H0Z"/>
        <circle cx="565" cy="57" r="41" fill="#cfeadd" opacity=".73"/>
        <path fill="#6dbbbf" opacity=".24" d="M487 20l37 142h-92zM673 59l45 102h-94z"/>
        <path fill="#0e1929" stroke="#96bfbf" d="M421 20l42-12h48l42 12-42 6h-48zM633 59l32-9h18l30 9-35 4h-15z"/>
        <path stroke="#ff8055" stroke-width="3" d="M466 24h42M665 61h18"/>
        <path fill="url(#dfWindows)" stroke="#6398ac" d="M0 88l320 15V44h271v45L760 73v91H0Z"/>
        <path fill="#2d4c62" stroke="#89a8b5" d="M314 44h282v5H314zM332 77h247v87H332z"/>
        <use href="#dfArch" x="339"/><use href="#dfArch" x="420"/><use href="#dfArch" x="501"/>
        <path fill="#88fff7" d="M456 101l10 15-10 27-10-27z"/><path fill="#28b4cf" d="M456 101l10 15-10 27 3-27z"/>
        <path stroke="#b8faff" opacity=".7" d="M408 155h96m-114 5h132"/>
        <path fill="#081827" opacity=".84" d="M0 0h311l-41 164H0z"/>
        <text x="22" y="76" fill="#effbff" font-size="46" font-weight="900">守护高三楼</text>
        <text x="25" y="114" fill="#83f8df" font-size="16" letter-spacing="4">高三楼　/　紧急增援</text>
      </svg>
      <div id="dfDispatch">
        <p>你好，一中学子。这里是校园指挥部，收到请回答。</p>
        <p>你的时光机实验成功了。你跨过了整整一百年，现在是 <b>2126 年</b>。</p>
        <p>外星舰队盯上了图书馆地下的神秘资源。南门、东门、西门同时告急！</p>
        <p>高三楼是图书馆前最后一道防线。去三拱内院，<b>守住水晶，保卫母校！</b></p>
      </div>
    </div>
    <div id="dfCastPage" hidden><h2 id="dfCastTitle">选择出战形象</h2><div id="dfCastHost"></div></div>
    <footer><button id="dfPrev">返回房间列表</button><small>01　/　02</small><button id="dfNext">选择出战形象　›</button></footer>`;
  $("modeSelectModal").append(screen);
  const curtain=document.createElement("div");
  curtain.id="dfLink";curtain.hidden=true;
  curtain.innerHTML='<b>三拱内院</b><span>正在接入小队频道…</span><button hidden>返回房间列表</button>';
  document.body.append(curtain);
  const css=document.createElement("style");
  css.textContent=`
    #dfBrief,#dfLink{color:#e6f4ff;background:linear-gradient(125deg,#162e40,#081421 72%);font:600 15px/1.65 system-ui,sans-serif}
    #dfBrief{max-height:94dvh;overflow:auto;width:min(94vw,820px);padding:20px 30px 24px;border-radius:12px;border:1px solid #7ba6b15c;box-shadow:0 16px 66px #00111dc9;box-sizing:border-box}
    #dfBrief :is(footer,header){display:flex;align-items:center;justify-content:space-between;gap:12px;color:#95b6ca;font-size:13px;letter-spacing:1px}
    #dfBrief header i {display:inline-block;width:8px;height:8px;background:#78f9df;border-radius:50%;box-shadow:0 0 10px #78f9df}
    #dfBrief header b {font:600 14px monospace;color:#88f6df}
    #dfTransmission>svg{width:100%;display:block;border-radius:5px;margin:16px 0 19px}
    #dfDispatch{border-left:2px solid #559496;padding-left:18px}
    #dfDispatch p{margin:7px 0;font-size:clamp(14px,1.25vw,17px);font-weight:500}
    #dfDispatch b{color:#ffcf79}#modeSelectModal #dfCastTitle{font-weight:800;color:white;margin:18px 0}
    #dfBrief footer{margin-top:22px;padding-top:16px;border-top:1px solid #86b3c63b}
    #dfBrief footer button,#dfLink button{font:700 14px system-ui;cursor:pointer;border-radius:5px;border:1px solid #6fa2b468;padding:11px 18px;background:#0c1e2e;color:#d2e4ef}
    #dfBrief footer #dfNext{background:#82f7df;color:#082736;min-width:150px}
    #dfBrief footer button:hover,#dfLink button:hover{filter:brightness(1.18)}
    #dfLink:not([hidden]){position:fixed;inset:0;z-index:19;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center}
    #dfLink b{font-size:26px;letter-spacing:.16em;color:#82f7df}
    @media(max-height:610px){#dfBrief{padding:12px 20px}#dfTransmission>svg{max-height:24vh;margin:8px 0}#dfBrief footer{margin-top:10px;padding-top:10px}#dfDispatch p{margin:3px 0}}
    body:has(#dfLink:not([hidden])) #df{visibility:hidden}
  `;
  document.head.append(css);
  // Pre-recorded dispatches share one decoded buffer. Route keys follow the
  // ordered server plan, including which approach carries the boss.
  const regions={
    "brief": [0.0, 24.05079],
    "012": [24.20079, 4.18375],
    "315": [28.53454, 4.28117],
    "0423": [32.96571, 4.01896],
    "3452": [37.13467, 3.89192],
    "012345": [41.17658, 3.87254],
    "342": [45.19913, 3.90704],
    "0154": [49.25617, 4.02025],
    "3450": [53.42642, 4.11104],
    "01245": [57.68746, 2.97342],
    "345012": [60.81088, 3.91662],
    "count1": [64.8775, 0.37354],
    "count2": [65.40104, 0.41875],
    "count3": [65.96979, 0.49112],
    "count4": [66.61092, 0.41925],
    "count5": [67.18017, 0.44283],
    "count6": [67.773, 0.38375],
    "count7": [68.30675, 0.56683],
    "count8": [69.02358, 0.39796],
    "count9": [69.57154, 0.48638],
    "count10": [70.20792, 0.69508]
  };
  const radioDuration=Math.max(...Object.values(regions).map(([start,length])=>start+length));
  let decoded,loading,source,ticket=0;
  function preload(){
    if(decoded)return Promise.resolve(decoded);
    if(loading)return loading;
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    loading=fetch("/audio/dispatch-c60579e60bd16928.m4a",{cache:"force-cache",signal:controller.signal})
      .then(res=>{if(!res.ok)throw Error("radio "+res.status);return res.arrayBuffer()})
      .then(bytes=>new (window.OfflineAudioContext||window.webkitOfflineAudioContext)(1,1,24000).decodeAudioData(bytes))
      .then(clip=>{if(clip.duration<radioDuration)throw Error("radio incomplete");return decoded=clip})
      .catch(error=>{loading=null;console.warn("校园广播加载失败",error.message)})
      .finally(()=>clearTimeout(timer));
    return loading;
  }
  function silence(){
    ticket++;
    if(source){source.stop();source=null}
  }
  async function dispatch(key,volume){
    silence();
    const cue=regions[key],token=ticket,ctx=window.__campusActionAudio?.getContext();
    if(!cue||!ctx||document.hidden)return;
    const audio=decoded||await preload();
    if(!audio||ticket!==token||document.hidden||ctx.state==="closed")return;
    const clip=ctx.createBufferSource(),gain=ctx.createGain();
    clip.buffer=audio;gain.gain.value=volume;
    clip.connect(gain).connect(ctx.destination);
    clip.onended=()=>{clip.disconnect();gain.disconnect();if(clip===source)source=null};
    source=clip;clip.start(ctx.currentTime,cue[0],cue[1]);
  }
  let ambience;
  function ambient(){
    const url=window.__DEPLOY_CONFIG__?.defenseAudio?.ambience;
    if(!url||document.hidden||!window.__defense?.active)return;
    ambience||=new Audio(url);ambience.volume=.12;ambience.loop=true;
    ambience.play().catch(()=>{});
  }
  function stop(){silence();ambience?.pause()}
  let cast=false,accept,cancel,focusTimer;
  function step(select){
    stop();
    cast=select;
    $("dfTransmission").hidden=select;
    $("dfCastPage").hidden=!select;
    $("dfPrev").textContent=select?"返回简报":"返回房间列表";
    $("dfNext").textContent=select?"确认出战":"选择出战形象　›";
    screen.querySelector("small").textContent=select?"02　/　02":"01　/　02";
    if(select)window.__defenseCast.mount($("dfCastHost"));
    else dispatch("brief",.78);
    screen.scrollTop=0;
  }
  function back(){
    if(cast)return step(false);
    stop();screen.hidden=true;cancel();
  }
  $("dfPrev").onclick=back;
  $("dfNext").onclick=()=>{
    if(!cast)return step(true);
    stop();window.__defenseCast.apply();screen.hidden=true;accept();
  };
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden)stop();
    else ambient();
  });
  window.__dfBrief={
    open(done,returnToRooms){
      accept=done;cancel=returnToRooms;screen.hidden=false;
      $("modeSelectModal").setAttribute("aria-labelledby","dfNext");step(false);
      $("dfNext").focus();
    },
    back,stop,
    link(fallback){
      curtain.hidden=false;
      const retry=curtain.querySelector("button");
      retry.hidden=true;retry.onclick=()=>{this.ready();fallback()};
      clearTimeout(focusTimer);
      focusTimer=setTimeout(()=>retry.hidden=false,14000);
    },
    ready(){
      clearTimeout(focusTimer);curtain.hidden=true;
      ambient();
    },
    preload, silence,
    warn(routes){dispatch(routes.join(""),.50)},
    count(n){if(n)dispatch("count"+n,.65);else silence()}
  };
})();
