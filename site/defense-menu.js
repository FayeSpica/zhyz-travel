// Defense-only room management extends the common in-game menu.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const menu = $("dfMenu");
  menu.insertAdjacentHTML("beforeend", `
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
    </section>`);
  const style = document.createElement("style");
  style.textContent = `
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
  `;
  document.head.append(style);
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
    else window.__gameMenu.resume();
  }
  function resetRoom(id) {
    window.__gameMenu.reset();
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
  window.__defenseMenu = {
    closeOrCancel,
    prepare() {
      confirmId = null;
      if (!pending) notice.textContent = "";
      renderRoster();
    },
    resetConfirm() { confirmId = null; confirmBox.hidden = true; }
  };
})();
