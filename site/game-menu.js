// Multiplayer keeps running while the local controls are in the menu.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const menu = document.createElement("dialog");
  menu.id = "dfMenu";
  menu.setAttribute("aria-labelledby", "dfMenuTitle");
  menu.setAttribute("aria-describedby", "dfMenuNote");
  menu.innerHTML = `
    <div>
    <header>
      <svg viewBox="0 0 48 54" aria-hidden="true">
        <path d="M24 2 45 10v18Q44 41 24 52 4 41 3 28V10Z" fill="#80ffe616" stroke="currentColor" stroke-width="2"/>
        <path d="M24 10 35 22 24 41 13 22Z" fill="currentColor"/>
        <path d="m24 10 4 12-4 19 11-19Z" fill="#327f85"/><path d="M13 22h22L24 41Z" fill="#09273855"/>
      </svg>
      <div><small>守护高三楼</small><h2 id="dfMenuTitle">战斗菜单</h2></div>
      <span>房间 <b></b></span>
    </header>
    <p id="dfMenuNote">联机战斗仍在继续，返回主页将退出当前房间。</p>
    <button type="button" id="dfContinue" autofocus>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 12 8-12 8z"/></svg>
      <span>继续战斗</span> <kbd>Esc</kbd>
    </button>
    <button type="button" id="dfPerspective">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8V3h5m10 0h5v5m0 8v5h-5M7 21H2v-5"/><circle cx="12" cy="12" r="4"/></svg>
      <span></span><kbd></kbd>
    </button>
    <button type="button" id="dfReturn">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 11 9-8 9 8M5 10v11h5v-7h4v7h5V10"/></svg>
      返回主页
    </button>
    </div>`;
  const hint = document.createElement("div");
  hint.id = "dfMenuHint";
  hint.hidden = true;
  hint.setAttribute("role","status");
  hint.innerHTML = "再按一次 <kbd>Esc</kbd> 打开菜单";
  const style = document.createElement("style");
  style.textContent = `
    #dfMenu,#dfMenuHint{box-sizing:border-box;color:#f0f8fd;font:600 14px/1.5 system-ui,sans-serif;
      background:linear-gradient(115deg,#18384b,#0b1b2a 65%,#102435);border:1px solid #a4dcf641;
      box-shadow:0 24px 74px #0009;border-radius:8px}
    #dfMenu{position:fixed;inset:0;margin:auto;width:min(408px,94vw);max-height:94dvh;overflow:auto;
      padding:24px;border-top:3px solid #84f7e1;overscroll-behavior:contain}
    #dfMenu::backdrop{background:radial-gradient(ellipse,#05152680,#020712cb)}
    #dfMenu header,#dfMenu button{display:flex;align-items:center;gap:12px}
    #dfMenu header svg{width:42px;color:#84f7e1}
    #dfMenu small{color:#84f7e1;font-size:12px;letter-spacing:.2em}
    #dfMenu h2{margin:0;color:inherit;font:750 23px/1.3 system-ui;letter-spacing:.06em}
    #dfMenu header span{margin-left:auto;color:#a5c1d2;font-size:12px}
    #dfMenu header b{display:block;color:white;font:600 16px/1.5 monospace;letter-spacing:.05em}
    #dfMenu p{color:#bed0df;font-size:13px;font-weight:500;margin:18px 0 22px;
      padding-top:15px;border-top:1px solid #e4f2ff29}
    #dfMenu button{width:100%;padding:13px 16px;border:1px solid #b7e1fd44;border-radius:5px;
      color:#ecf7ff;background:#ffffff09;cursor:pointer;font:700 16px/1.35 system-ui;letter-spacing:.08em}
    #dfMenu button+button{margin-top:10px}
    #dfMenu button svg{width:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linejoin:round}
    #dfMenu #dfContinue{color:#12202a;background:#ffca72;border-color:#ffdc98}
    #dfContinue svg path{fill:currentColor}
    #dfMenu button:hover{filter:brightness(1.1);background-color:#254255}
    #dfMenu button:focus-visible{outline:2px solid #84f7e1;outline-offset:3px}
    #dfMenu kbd,#dfMenuHint kbd{border:1px solid currentColor;border-bottom-width:2px;border-radius:4px;
      padding:1px 5px;letter-spacing:0;font:600 12px/1.3 system-ui;margin-left:auto}
    #dfMenuHint{pointer-events:none;position:fixed;top:24%;left:50%;transform:translateX(-50%);
      white-space:nowrap;z-index:54;padding:10px 17px;border-left:3px solid #84f7e1;box-shadow:0 4px 18px #0011214d}
    #dfMenuHint kbd{color:#ffca72;margin:0 3px}
    #dfMenuHint[hidden],body:has(#modeSelectModal:not([hidden])) #dfMenuHint{display:none}
    #dfMenu [hidden]{display:none!important}
    @media(max-height:390px){#dfMenu{padding:14px 20px}#dfMenu p{margin:10px 0;padding-top:9px}}
  `;
  document.head.append(style);
  document.body.append(menu,hint);

  const interval = 750;
  let until = 0, timer, resumeLook = false;
  const movement = new Set();
  const eligible = () => window.__campusWorld &&
    !document.body.matches(".fc-aiming,.bb-aiming") && !window.__rocket?.isPlacing?.() &&
    !document.querySelector("#extras[open],#assetPopup[open]") &&
    !document.hidden && !window.__campusModeOpen && !window.__campusDead &&
    !document.querySelector("dialog[open],#dfLink:not([hidden]),#cover,#name-prompt,#tourBox.map-expanded,#liveCard:not([hidden]),#touchMenu:not([hidden]),#teamPanel:not([hidden]),#clear-memory-modal:not([hidden]),#roomOrientation:not([hidden])") &&
    !document.activeElement?.matches("input,textarea,select,[contenteditable=true]");
  function clear() {
    if (!until) return;
    clearTimeout(timer);
    until = 0;
    hint.hidden = true;
  }
  function arm(locked) {
    clear();
    resumeLook = locked;
    until = performance.now() + interval;
    hint.hidden = false;
    timer = setTimeout(clear, interval);
  }
  function open() {
    clear();
    const battle = !!window.__defense?.active;
    if (battle) window.__defense.cancel();
    else window.__gas?.stop?.();
    window.__campusDesktop?.release();
    window.__defenseDial?.hide();
    // Release only held directions. The simulation, including jumps, keeps ticking.
    for (const code of movement) window.dispatchEvent(new KeyboardEvent("keyup",{code}));
    movement.clear();
    menu.querySelector("header small").textContent = battle ? "守护高三楼" :
      (window.__campusRoom?.modeId === "jiangshi" || window.__campusRoomId === 1 ? "僵尸模式" : "自由漫游");
    menu.querySelector("header > span").hidden = !battle;
    menu.querySelector("header b").textContent = battle ? $("dfRoom").textContent : "";
    $("dfMenuTitle").textContent = battle ? "战斗菜单" : "游戏菜单";
    $("dfMenuNote").textContent = battle ? "联机战斗仍在继续，返回主页将退出当前房间。" : "返回主页将退出当前游戏，重新选择模式。";
    $("dfContinue").querySelector("span").textContent = battle ? "继续战斗" : "继续游戏";
    $("dfPerspective").hidden = !document.body.classList.contains("walking");
    $("dfPerspective").querySelector("span").textContent = window.__campusWorld.firstPerson ? "切换至第三人称" : "切换至第一人称";
    $("dfPerspective").querySelector("kbd").textContent = window.__keyLabel?.("KeyC") || "C";
    if (battle) window.__defenseMenu.prepare();
    menu.showModal();
  }
  function resume() {
    menu.close();
    window.__defenseMenu?.resetConfirm();
    if (resumeLook && eligible()) window.__campusDesktop?.capture();
  }
  function closeOrCancel() {
    if (window.__defense?.active) window.__defenseMenu.closeOrCancel();
    else resume();
  }
  $("dfContinue").onclick = resume;
  $("dfPerspective").onclick = () => { resume(); $("perspective").click(); };
  $("dfReturn").onclick = () => {
    const url = new URL(location.href);
    url.searchParams.delete("room");
    url.hash = "";
    history.replaceState(history.state, "", url);
    location.reload();
  };
  menu.addEventListener("cancel", e => { e.preventDefault(); closeOrCancel(); });

  function keydown(e) {
    const esc = e.code === "Escape" || e.key === "Escape";
    if (menu.open) {
      e.stopImmediatePropagation();
      if(e.code==="KeyC"&&!$("dfPerspective").hidden&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey)$("dfPerspective").click();
      if (e.repeat && (e.code === "Space" || e.code === "Enter")) e.preventDefault();
      if (esc) {
        e.preventDefault();
        if (!e.repeat) closeOrCancel();
      }
      return;
    }
    if (!esc) {
      if (!e.repeat) clear();
      if (/^(Key[WASDE]|Arrow(Up|Down|Left|Right)|Shift(Left|Right))$/.test(e.code)) movement.add(e.code);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || window.__defense?.placing || !eligible()) {
      clear();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (until && performance.now() <= until) return open();
    arm(!!window.__campusDesktop?.locked());
    window.__campusDesktop?.release();
  }

  function unlocked() {
    // Chrome can swallow the press that breaks a native pointer lock.
    if (!eligible()) return;
    if (window.__defense?.placing) return $("dfBuild").click();
    arm(true);
  }
  window.addEventListener("keyup", e => {
    if (movement.size) movement.delete(e.code);
    if (menu.open) e.stopImmediatePropagation();
  }, true);
  window.addEventListener("keypress", e => { if (menu.open) e.stopImmediatePropagation(); }, true);
  window.addEventListener("pointerdown", clear, true);
  window.addEventListener("blur", () => { clear(); movement.clear(); });
  document.addEventListener("visibilitychange", clear);
  function reset() {
    clear();
    movement.clear();
    if (menu.open) menu.close();
  }
  window.__gameMenu = {keydown, unlocked, resume, reset};
})();
