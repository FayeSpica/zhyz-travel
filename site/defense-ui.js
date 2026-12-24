// Compact desktop HUD. Keep the campus controls available when leaving defense.
(() => {
  const hud=document.createElement("div");
  hud.id="df";
  hud.innerHTML=`
    <div id="dfLocator"><svg viewBox="0 0 24 24"><path d="M12 22S4 14 4 9a8 8 0 1116 0c0 5-8 13-8 13Z"/><circle cx="12" cy="9" r="2.5"/></svg><b id="dfArea"></b><span id="dfRoom"></span></div>
    <div id="dfScore">
      <b id="dfLife"></b><b id="dfWave"></b><b id="dfCash"></b><i></i>
    </div>
    <div id="dfDanger"></div>
    <div id="dfTools">
      <button id="dfBuild"><svg viewBox="0 0 24 24"><path d="M3 4h4v4h3V4h4v4h3V4h4v8l-3 2 2 7H4l2-7-3-2Z M10 21v-5h4v5"/></svg>布防<kbd data-code="KeyB"></kbd></button>
      <button id="dfFront"><svg viewBox="0 0 24 24"><path d="M4 12l8-8 8 8M4 20l8-8 8 8"/></svg>前线<kbd data-code="KeyF"></kbd></button>
      <button id="dfHome"><svg viewBox="0 0 24 24"><path d="M12 2l9 4v5q0 7-9 11-9-4-9-11V6Z M12 6v12"/></svg>回防<kbd data-code="KeyH"></kbd></button>
    </div>
    <div id="dfBar">
      <button id="dfSwitch"><kbd data-code="KeyQ"></kbd><b></b><small>切换装备</small></button>
      <button id="dfReload"><strong></strong><span></span><kbd data-code="KeyR"></kbd></button>
      <i id="dfProgress"></i>
    </div>
    <div id="dfAim"><i></i></div><div id="dfHit"></div>
    <div id="dfNotice"></div><div id="dfPrompt"><strong></strong><span></span><button id="dfPlay"></button></div>
    <div id="dfPlace" hidden></div>
    <dialog id="dfShop">
      <header><strong>布置防线</strong><b></b><button id="dfClose" aria-label="关闭布防">×</button></header>
      <p>选择炮塔，移动视角在地面布置。绿色圆圈表示射程。</p>
      <div id="dfTypes"></div>
      <div id="dfSites"></div>
    </dialog>`;
  document.body.append(hud);
  const css=document.createElement("style");
  css.textContent=`
  body.mode-defense.walking:not(.night) #stage canvas{filter:saturate(.81) contrast(1.09) brightness(.88)}
  body.mode-defense.walking #stage:after{content:"";position:absolute;inset:0;pointer-events:none;
    background:radial-gradient(ellipse at 50% 45%,transparent 38%,#08132828 66%,#071123aa 105%)}
  body.mode-defense :is(#jsHud,#campus-hp,#touchNav,#touchLocation,#fc-touch-dock,#sword-touch-btn,#sword-live,#gas-live,#firecracker-live,#sword-tools,#gas-tools,#firecracker-tools,#team-fab,[data-car-mode="car"],#jsTabBtn,#lookDot,#weaponDial,#demoWalk,#walkHeader,#walkPanel,#walkExit>:not(#warp),#status-hud,#meter,#downloadAssets,#pad){display:none!important}
  body.mode-defense.walking #credit{right:50%!important;transform:translateX(50%);bottom:5px!important;white-space:nowrap}
  body.mode-defense.walking #walkExit{padding:0!important;right:20px!important;top:18px!important;background:none;box-shadow:none}
  body.mode-defense #walkExit #warp{background-color:#10202df2;color:white;border-radius:7px;min-height:38px;padding-left:12px;max-width:148px}
  body.mode-defense.walking #campusLive{left:20px!important;top:62px!important;z-index:18}
  body.mode-defense #campusLive .bar{background:#0e1a26ed;border-radius:7px;border:1px solid #e1edff22}
  body.mode-defense #campusLive .bar button{font-size:12px;min-height:27px;padding:4px 8px}
  body.mode-defense #tourBox.map-only:not(.map-expanded){top:70px!important;right:20px!important}
  #df{display:none;font:600 13px/1.45 system-ui,sans-serif;color:white;pointer-events:none;user-select:none;
      --dfPanel:linear-gradient(110deg,#0d1a28f7,#132634f0);--dfMint:#84f7e1;--dfGold:#ffca72}
  body.walking.mode-defense #df{display:block}
  body:has(#cover,#name-prompt,#liveCard:not([hidden]),#touchMenu:not([hidden]),#tourBox.map-expanded,#modeSelectModal:not([hidden])) #df{visibility:hidden}
  #df [hidden]{display:none!important}
  #df>div{position:fixed;z-index:12}
  #df :is(button,dialog){pointer-events:auto;color:inherit;font:inherit}
  #df button{cursor:pointer;border:none;background:transparent;padding:9px 13px;display:flex;align-items:center;justify-content:center;gap:8px}
  #df button:hover{background:#c2eaff1f}
  #df button:active{filter:brightness(1.18)}
  #df button:disabled{opacity:.55;cursor:default}
  #df svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round}
  #df kbd{border:1px solid #b3c6d966;border-bottom-width:2px;min-width:19px;padding:1px 3px;border-radius:4px;font:600 11px/1.4 system-ui;color:#d9e7ea;text-align:center}
  #df :is(#dfScore,#dfPrompt,#dfNotice,#dfDanger,#dfPlace,#dfShop,#dfTools,#dfLocator,#dfBar){
    background:var(--dfPanel);border:1px solid #e2f5ff30;border-radius:8px;box-shadow:0 4px 18px #00112132;overflow:hidden}
  #dfLocator,#dfScore,#dfTools,#dfBar{display:flex;align-items:center}
  #dfLocator{left:20px;top:18px;gap:8px;padding:8px 13px;min-height:20px}
  #dfLocator svg,#dfLife{color:var(--dfMint)}
  #dfRoom{padding-left:9px;margin-left:4px;border-left:1px solid #ffffff36;color:#b4ccdc;font:600 12px monospace}
  #dfScore,#dfPrompt,#dfNotice,#dfDanger,#dfPlace{left:50%;transform:translateX(-50%);white-space:nowrap}
  #dfScore{top:18px;gap:17px;padding:10px 21px 13px;font-variant-numeric:tabular-nums}
  #dfScore i,#dfProgress{height:3px;position:absolute;bottom:0;left:0;background:#68efdf;transition:width .2s}
  #dfWave{border-inline:1px solid #ceeaff33;padding-inline:18px}
  #dfCash,#dfShop header b{color:var(--dfGold)}
  #dfDanger{top:69px;font-size:12px;letter-spacing:.4px;padding:5px 14px}
  #dfTools{bottom:26px;left:20px;height:48px}
  #dfTools button{height:100%}
  #dfTools button+button,#dfReload{border-left:1px solid #ffffff23}
  #dfBuild,#dfPlay{color:#112332!important;background:var(--dfGold)!important;font-weight:800!important}
  #dfBuild kbd,#dfPlay kbd{color:inherit;border-color:#5337146b}
  #dfBar{right:20px;bottom:26px;height:58px}
  #dfBar button{height:100%}
  #dfBar #dfSwitch{display:grid;gap:0 10px;grid-template-columns:auto 1fr;text-align:left;min-width:134px}
  #dfSwitch kbd{grid-row:span 2}
  #dfSwitch small,#dfReload span{color:#b0c6d5;font-size:11px}
  #dfReload strong{color:var(--dfMint);font-size:23px;font-variant-numeric:tabular-nums}
  #dfBar #dfProgress{height:2px;transition:none}
  #dfPrompt{top:112px;padding:12px 16px;display:grid;grid-template-columns:1fr auto;gap:3px 22px}
  #dfPrompt strong{font-size:16px;color:var(--dfMint)}
  #dfPrompt span{color:#c4d9e7;grid-row:2;font-size:12px}
  #dfPlay{grid-column:2;grid-row:1/3;border-radius:5px}
  #dfAim,#dfHit{left:50%;top:43%;transform:translate(-50%,-50%)}
  #dfAim{width:22px;height:22px;filter:drop-shadow(0 1px 2px #101420)}
  #dfAim:before,#dfAim:after,#dfAim i{position:absolute;content:"";inset:0}
  #dfAim:before,#dfAim:after{background:linear-gradient(to right,white 28%,transparent 28% 72%,white 72%) center/100% 2px no-repeat}
  #dfAim:after{transform:rotate(90deg)}
  #dfAim i{inset:calc(50% - 1.5px);background:white;border-radius:100%}
  #dfAim.hit{transform:translate(-50%,-50%) rotate(45deg);filter:drop-shadow(0 0 4px #ff8f20)}
  #dfHit{color:#ffdf8d;text-shadow:0 1px 3px black;font-size:18px;margin-top:-34px}
  #dfNotice,#dfPlace{top:71%;padding:7px 14px}
  #dfNotice:empty,#dfDanger:empty{display:none}
  #dfPlace{top:auto;bottom:100px}
  #df #dfShop{box-sizing:border-box;width:min(520px,93vw);max-height:88vh;overflow:auto;padding:20px}
  #dfShop::backdrop{background:#04111cc2}
  #dfShop header{display:flex;align-items:center;font-size:18px}
  #dfShop header b{margin-left:auto;font-size:14px}
  #dfShop p{color:#b3c9d6;margin:6px 0 14px}
  #dfShop #dfClose{padding:2px 6px;margin-left:14px;font-size:20px}
  #dfTypes,#dfSites{display:grid;gap:7px}
  #dfSites:not(:empty){margin-top:16px}
  #dfShop :is(#dfTypes,#dfSites) button{display:grid;grid-template-columns:1fr auto;gap:3px;text-align:left;background:#98d7ff10;border:1px solid #ffffff1f;border-radius:6px}
  #dfShop :is(#dfTypes,#dfSites) button:hover{background:#78d5ff28;border-color:#83f6df}
  #dfShop small{color:#adcad9;grid-column:1}
  #dfShop button b{grid-column:2;grid-row:1/3;color:var(--dfGold)}
  @media(max-width:1000px){#dfScore{font-size:12px;gap:9px;padding-inline:11px}#dfWave{padding-inline:10px}
    #dfPrompt{top:102px}#dfTools button{padding-inline:8px}#dfTools svg{display:none}#dfBar #dfSwitch{min-width:110px}
    body.mode-defense #campusLive #liveName{max-width:70px}}
  @media(max-height:580px){#dfPrompt{top:auto;bottom:90px}#dfBar,#dfTools{bottom:14px}}
  `;
  document.head.append(css);
})();
