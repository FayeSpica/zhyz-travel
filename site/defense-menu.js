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
      继续战斗 <kbd>Esc</kbd>
    </button>
    <button type="button" id="dfPerspective">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8V3h5m10 0h5v5m0 8v5h-5M7 21H2v-5"/><circle cx="12" cy="12" r="4"/></svg>
      <span></span><kbd></kbd>
    </button>
    <button type="button" id="dfReturn">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 11 9-8 9 8M5 10v11h5v-7h4v7h5V10"/></svg>
      返回主页
    </button>
    </div>
    <section id="dfRoster" aria-label="房间成员" hidden>
      <div class="dfAccess"><strong id="dfRoomState"></strong><button id="dfVisibility" type="button" hidden></button></div>
      <div id="dfRoomAccess"></div>
      <div id="dfMemberCount"></div>
      <ul id="dfMembers"></ul>
      <div id="dfKickConfirm" role="group" aria-label="确认踢出玩家" hidden>
        确定将「<b id="dfKickName"></b>」踢出房间？
        <div><button id="dfKickNo" type="button">取消</button>
          <button id="dfKickYes" type="button">确认踢出</button></div>
      </div>
      <div id="dfRoomNotice" role="status"></div>
    </section>`;
  const hint = document.createElement("div");
  hint.id = "dfMenuHint";
  hint.hidden = true;
  hint.setAttribute("role","status");
  hint.innerHTML = "再按一次 <kbd>Esc</kbd> 打开战斗菜单";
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
    #dfMenuHint[hidden],body:not(.mode-defense) #dfMenuHint{display:none}
    #dfMenu [hidden]{display:none!important}
    #dfMenu #dfRoster{padding:15px 0 0;margin-top:18px;border-top:1px solid #b7e1fd30;min-width:0}
    #dfRoster .dfAccess,#dfRoster li,#dfKickConfirm div{display:flex;align-items:center;gap:8px}
    #dfRoomState{color:#84f7e1;font-size:16px}
    #dfRoomAccess,#dfMemberCount{font-size:12px;font-weight:500;color:#adc5d3}
    #dfMemberCount{margin:13px 0 5px;letter-spacing:.08em}
    #dfRoster #dfMembers{list-style:none;padding:0;margin:0}
    #dfRoster li{border-bottom:1px solid #b7e1fd1a;min-height:34px;padding:3px 0}
    #dfRoster li span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #dfRoster li b{color:#ffca72;white-space:nowrap;font-size:12px}
    #dfMenu #dfRoster button{width:auto;padding:5px 10px;margin:0 0 0 auto;font-size:12px;
      line-height:1.2;letter-spacing:0;color:#d3f4ff;white-space:nowrap}
    #dfMenu #dfRoster button:disabled{opacity:.55;cursor:default}
    #dfMenu #dfRoster li button{color:#ffb7a5;border-color:#f99b8545}
    #dfMenu #dfKickConfirm{padding:10px;margin-top:10px;border-radius:5px;background:#6e332c63;
      overflow-wrap:anywhere;color:#ffe3d8;font-size:13px}
    #dfKickConfirm div{margin-top:9px;justify-content:flex-end}
    #dfMenu #dfKickConfirm #dfKickYes{margin-left:0;background:#a64236;color:white}
    #dfRoomNotice:not(:empty){margin-top:10px;font-size:12px;color:#ffda97}
    @media(min-width:740px){
      #dfMenu.has-roster[open]{display:grid;grid-template-columns:1fr 1fr;gap:24px;width:min(736px,95vw)}
      #dfMenu #dfRoster{margin:0;padding:0 0 0 24px;border:0;border-left:1px solid #b7e1fd30}
    }
    @media(max-height:390px){#dfMenu{padding:14px 20px}#dfMenu p{margin:10px 0;padding-top:9px}}
  `;
  document.head.append(style);
  document.body.append(menu,hint);

  const interval = 750;
  let until = 0, timer, resumeLook = false;
  const movement = new Set();
  const eligible = () => window.__defense?.active && document.body.classList.contains("walking") &&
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
    window.__defense.cancel();
    window.__campusDesktop?.release();
    window.__defenseDial?.hide();
    // Release only held directions. The simulation, including jumps, keeps ticking.
    for (const code of movement) window.dispatchEvent(new KeyboardEvent("keyup",{code}));
    movement.clear();
    menu.querySelector("header b").textContent = $("dfRoom").textContent;
    $("dfPerspective").querySelector("span").textContent = window.__campusWorld.firstPerson ? "切换至第三人称" : "切换至第一人称";
    $("dfPerspective").querySelector("kbd").textContent = window.__keyLabel?.("KeyC") || "C";
    confirmId = null;
    if (!pending) notice.textContent = "";
    renderRoster();
    menu.showModal();
  }
  function resume() {
    menu.close();
    confirmId = null;
    confirmBox.hidden = true;
    if (resumeLook && eligible()) window.__campusDesktop?.capture();
  }
  $("dfContinue").onclick = resume;
  $("dfPerspective").onclick = () => { resume(); $("perspective").click(); };
  $("dfReturn").onclick = () => {
    const url = new URL(location.href);
    url.searchParams.delete("room");
    history.replaceState(history.state, "", url);
    location.reload();
  };
  menu.addEventListener("cancel", e => { e.preventDefault(); closeOrCancel(); });

  function keydown(e) {
    const esc = e.code === "Escape" || e.key === "Escape";
    if (menu.open) {
      e.stopImmediatePropagation();
      if(e.code==="KeyC"&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey)$("dfPerspective").click();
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
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || window.__defense.placing || !eligible()) {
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
    if (window.__defense.placing) return $("dfBuild").click();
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
  let roomId, roster, confirmId, pending;
  const rosterPanel = $("dfRoster"), list = $("dfMembers"), visibility = $("dfVisibility");
  const notice = $("dfRoomNotice"), confirmBox = $("dfKickConfirm");
  const owner = () => roster?.owner != null && roster.owner === window.__defense.self;
  function renderRoster() {
    const visible = roster && roster.id === roomId;
    menu.classList.toggle("has-roster", !!visible);
    rosterPanel.hidden = !visible;
    if (!visible) return;
    const host = owner(), shared = roster.visibility === "public";
    $("dfRoomState").textContent = shared ? "公开房间" : "私有房间";
    $("dfRoomAccess").textContent = shared ? "允许新玩家加入" : "已关闭新玩家加入，现有队员不受影响";
    visibility.textContent = shared ? "设为私有" : "设为公开";
    visibility.hidden = !host;
    visibility.disabled = !!pending;
    $("dfMemberCount").textContent = "在线成员 · " + roster.members.length + " 人" +
      (roster.owner == null ? " · 房主暂时离线" : "");
    list.replaceChildren();
    for (const [id, name] of roster.members) {
      const li = document.createElement("li"), label = document.createElement("span");
      const self = id === window.__defense.self;
      label.textContent = name;
      label.title = name;
      li.append(label);
      if (self || id === roster.owner) {
        const mark = document.createElement("b");
        mark.textContent = id === roster.owner ? (self ? "我 · 房主" : "房主") : "我";
        li.append(mark);
      }
      if (host && !self) {
        const kick = document.createElement("button");
        kick.type = "button";
        kick.textContent = "踢出";
        kick.setAttribute("aria-label", "踢出 " + name);
        kick.disabled = !!pending;
        kick.onclick = () => {
          confirmId = id;
          $("dfKickName").textContent = name;
          notice.textContent = "";
          confirmBox.hidden = false;
          $("dfKickNo").focus();
        };
        li.append(kick);
      }
      list.append(li);
    }
    if (!host || !roster.members.some(([id, name]) => id === confirmId && name === $("dfKickName").textContent))
      confirmId = null;
    confirmBox.hidden = confirmId == null;
  }
  function finishRequest(text) {
    clearTimeout(pending?.timer);
    pending = null;
    notice.textContent = text;
    if (menu.open) renderRoster();
  }
  function sendOwnerCommand(cmd, value) {
    if (pending || !owner() || roster.id !== roomId) return;
    confirmId = null;
    const channel = window.__campusNet.connect("rooms");
    const sent = channel.send(JSON.stringify([cmd, value]));
    channel.close();
    if (!sent) return finishRequest("未能发送操作，请检查连接后重试。");
    pending = {cmd, value, timer:setTimeout(() => finishRequest("未收到房间更新，请稍后重试。"), 5000)};
    notice.textContent = "正在更新房间…";
    renderRoster();
  }
  visibility.onclick = () => sendOwnerCommand("room_visibility", roster.visibility !== "public");
  $("dfKickNo").onclick = () => {
    confirmId = null;
    confirmBox.hidden = true;
  };
  $("dfKickYes").onclick = () => {
    if (confirmId == null || confirmId === window.__defense.self ||
        !roster?.members.some(([id]) => id === confirmId)) return;
    sendOwnerCommand("room_kick", confirmId);
  };
  function closeOrCancel() {
    if (!confirmBox.hidden) $("dfKickNo").click();
    else resume();
  }
  function resetRoom(id) {
    clear();
    movement.clear();
    if (menu.open) menu.close();
    roomId = id;
    roster = null;
    confirmId = null;
    confirmBox.hidden = true;
    finishRequest("");
  }
  window.addEventListener("campus-room-reply", event => {
    const [cmd, id, access, ownerId, members] = event.detail;
    if (cmd === "room_info") {
      if (access !== "defense" || roomId !== id) resetRoom(access === "defense" ? id : null);
      return;
    }
    if (cmd === "room_kicked" && id === roomId) return resetRoom(null);
    if (cmd === "room_error") {
      if (id === "kicked") return resetRoom(null);
      if (!pending) return;
      const errors = {
        not_owner:"房主已更换，你无法继续管理房间。",
        invalid_target:"该玩家已离开房间。",
        invalid_visibility:"无法切换房间状态，请重试。",
        private:"房间已设为私有。"
      };
      if (id === "not_owner" && roster) roster.owner = null;
      return finishRequest(errors[id] || "操作失败，请稍后重试。");
    }
    if (cmd !== "room_members" || id !== roomId || !Array.isArray(members)) return;
    roster = {id, visibility:access, owner:ownerId, members};
    if (pending) {
      if (!owner()) return finishRequest("房主已更换。");
      if (pending.cmd === "room_visibility" && (access === "public") === pending.value)
        return finishRequest(access === "public" ? "房间已公开。" : "房间已设为私有。");
      if (pending.cmd === "room_kick" && !members.some(([id]) => id === pending.value))
        return finishRequest("玩家已移出房间。");
    }
    if (menu.open) renderRoster();
  });
  window.__defenseMenu = {keydown, unlocked};
})();
