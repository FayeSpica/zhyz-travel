// The room number is assigned by the server. "2" only selects the defense mode card.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const modal = $("modeSelectModal"), modes = modal.querySelector(".mode-card");
  const promo = $("dfPromo"), promoGo = $("promoGo"), promoLink = $("promoLink"), promoResult = $("promoResult");
  const lobby = $("defenseLobby"), list = $("roomList"), message = $("roomMessage");
  const enter = $("modeEnter"), name = $("roomName"), create = $("roomCreate");
  const defense = modes.querySelector('[data-room="2"]'), description = defense.querySelector(".mode-desc");
  const summary = description.textContent;
  const deploy = window.__DEPLOY_CONFIG__ || {};
  $("modeVersion").textContent = (deploy.env === "test" ? "测试服 · " : "") + "版本 " + (deploy.version || "开发版");
  const assets = deploy.assets;
  const mb = bytes => (bytes / 1e6).toFixed(1) + " MB";
  if (assets) {
    const sizes = $("packSizes");
    sizes.querySelector('[data-size="base"]').textContent = mb(assets.base);
    sizes.querySelector('[data-size="extra"]').textContent = "+" + mb(assets.extra);
    sizes.querySelector('[data-size="total"]').textContent = mb(assets.base + assets.extra);
    sizes.hidden = false;
    for (const label of modal.querySelectorAll("[data-pack-info]")) {
      label.textContent = "完整包约 " + mb(assets.base + assets.extra) + " · 含守楼专属 " + mb(assets.extra);
      label.hidden = false;
    }
  }
  const roomParam = new URLSearchParams(location.search).get("room");
  const query = Number(roomParam);
  const invite = Number.isInteger(query) && query >= 100000 && query <= 999999 ? query : null;
  const coarse = matchMedia("(pointer:coarse)");
  const supported = () => innerWidth > innerHeight && !coarse.matches &&
    !document.body.classList.contains("touchMode") &&
    !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) &&
    !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const restricted = "守护高三楼仅支持电脑横屏，请在电脑横屏下进入。";
  const access=$("roomPublic");
  access.checked=true;
  let limit=5;
  const errors = {
    private:"这是私有房间，房主公开后才可加入。",kicked:"房主已将你移出房间，请选择其他房间。",
    full:"房间已满，请换一个房间。", bad_room:"原房间已关闭，请重新选择。",
    not_found:"房间已关闭，请重新选择。", invalid_name:"名称限 14 个汉字、字母、数字或下划线。",
    slow:"创建过于频繁，请稍后再试。", limit:"房间已达上限，请加入现有房间。",
    disabled:"当前服务器未开放行动房间。", timeout:"暂时连不上服务器，请重试。"
  };
  const phases = {countdown:"即将来袭", ready:"准备中", fight:"战斗中", break:"布防中", lost:"已结束"};
  let selected = invite || query === 2 ? 2 : query === 1 ? 1 : 0;
  let rooms = [], pending, connection, started = false, current = null, reload, sequence = 0;
  const say = (text, error = false) => {
    message.classList.toggle("error", error);
    message.textContent = text;
  };
  function paint() {
    const allowed = supported();
    if (!promo.hidden) {
      promoGo.textContent = allowed ? "选择行动房间" : "复制电脑端链接";
      if (allowed) {
        promoLink.hidden = true;
        promoResult.textContent = "";
      }
    }
    defense.disabled = !allowed;
    description.textContent = allowed ? summary : restricted;
    modes.querySelectorAll(".mode-opt").forEach(b => b.classList.toggle("selected", +b.dataset.room === selected));
    enter.textContent = selected === 2 ? allowed ? "选择行动房间" : "仅支持电脑横屏" : "进入游戏";
    enter.disabled = selected === 2 && !allowed;
    $("roomBack").disabled = !!pending;
    create.querySelector("button").disabled = name.disabled = access.disabled =
      !!pending || !allowed || rooms.length >= limit;
    $("roomRefresh").disabled = !!pending;
    for (const button of list.querySelectorAll("button")) {
      button.disabled = !!pending || !allowed || button.dataset.full === "yes";
    }
    const blocked = current?.[2] === "defense" && !allowed;
    $("roomOrientation").hidden = !blocked;
    if (blocked) window.__campusDesktop?.release();
    if (!lobby.hidden && !allowed) say(restricted, true);
  }
  function renderRooms() {
    const fragment = document.createDocumentFragment();
    for (const r of rooms) {
      const row = document.createElement("div"), detail = document.createElement("div");
      row.className = "roomRow" + (r.id === invite ? " invite" : "");
      const title = document.createElement("b"), meta = document.createElement("small");
      title.textContent = r.name;
      const me = current?.[1] === r.id, full = r.online + r.loading >= r.max && !me;
      const locked = r.visibility === "private" && !r.isOwner && !me;
      const phase = phases[r.info.phase] || "准备中";
      meta.textContent = (r.isOwner?"我的 · ":"") + (r.visibility==="private"?"私有":"公开") + " · #" + r.id + " · " + r.online + "/" + r.max + " 人" +
        (r.loading ? " · " + r.loading + " 人加载中" : "") +
        (r.info.wave ? " · 第 " + r.info.wave + " 波" : "") + " · " + phase;
      const join = document.createElement("button");
      join.type = "button";
      join.textContent = me ? "返回" : locked ? "私有" : full ? "已满" : "加入";
      join.dataset.full = full || locked ? "yes" : "no";
      join.onclick = () => me ? close() : request(["room_join", r.id]);
      detail.append(title, meta); row.append(detail, join); fragment.append(row);
    }
    list.replaceChildren(fragment);
    if (!pending && !message.classList.contains("error")) {
      say("房间 " + rooms.length + "/" + limit + (rooms.length>=limit ? " · 已达上限，可加入开放的房间" : " · 创建时可选择是否允许其他玩家加入"));
    }
    paint();
  }
  async function refresh() {
    const ticket = ++sequence;
    try {
      const res = await fetch("/api/rooms", {cache:"no-store"});
      if (!res.ok) throw Error();
      const data = await res.json();
      if (ticket !== sequence || modal.hidden) return;
      limit = data.defenseMaxRooms || 5;
      rooms = data.rooms.filter(r => r.modeId === "defense").sort((a,b) =>
        Number(b.id === invite) - Number(a.id === invite) || b.online - a.online);
      for (const el of modes.querySelectorAll("[data-online]")) {
        const id = +el.dataset.online;
        const count = id === 2 ? rooms.reduce((n, r) => n + r.online, 0) :
          data.rooms.find(r => r.id === id)?.online || 0;
        el.textContent = count + " 人在线";
      }
      if (!lobby.hidden) {
        if (invite && !started && !rooms.some(r => r.id === invite)) say(errors.not_found, true);
        renderRooms();
      }
    } catch {
      if (ticket === sequence && !lobby.hidden && !pending) say("列表加载失败，请点刷新。", true);
    }
  }
  function open(showRooms = false, error = "") {
    promo.hidden = true;
    modal.hidden = false;
    window.__campusModeOpen = true;
    modes.hidden = showRooms;
    lobby.hidden = !showRooms;
    modal.setAttribute("aria-labelledby", showRooms ? "lobbyTitle" : "modeTitle");
    say(error || "正在查找房间…", !!error);
    clearInterval(reload);
    if (showRooms) reload = setInterval(() => { if (!document.hidden && !pending) refresh(); }, 6000);
    paint();
    refresh();
  }
  function close() {
    modal.hidden = true;
    window.__campusModeOpen = false;
    clearInterval(reload);
  }
  function setOnline() {
    // A saved solo preference must not strand a player in an offline defense session.
    const toggle = $("mode");
    if (window.__campusRoomId >= 100000 && toggle?.textContent === "加入联机") toggle.click();
  }
  function start(id) {
    if (id >= 100000 && !supported()) return paint();
    if ($("loadSize") && assets) $("loadSize").textContent = "本模式资源约 " +
      mb(assets.base + (id >= 100000 ? assets.extra : 0)) + " · 已缓存的资源会复用";
    window.__campusRoomId = id;
    close();
    if (id >= 100000) window.__dfBrief.link(() => open(true));
    if (!started) {
      started = true;
      const observer = new MutationObserver(() => {
        if (!$("mode")?.onclick) return;
        observer.disconnect();
        setOnline();
      });
      observer.observe(document.body, {childList:true, subtree:true});
      window.dispatchEvent(new Event("campus-enter"));
      return;
    }
    if (current?.[1] === id) return;
    const look = window.__campusAppearance.profile();
    const {color, uniform} = window.__campusAppearance.normalize(look);
    const nick = $("liveName")?.textContent.trim() || look.name || "";
    if (!window.__campusNet.switchRoom(id, nick, color, uniform)) setOnline();
  }
  function done() {
    clearTimeout(pending);
    pending = null;
    paint();
  }
  let briefed = false, packageReady;
  function loadDefense() {
    if (!assets?.digest) return Promise.reject();
    return packageReady ||= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/defense-pack.js?v=" + assets.digest;
      script.onload = () => window.__defenseMenu && window.__dfBrief ? resolve() : reject();
      script.onerror = () => {
        script.remove();
        packageReady = null;
        reject();
      };
      document.head.append(script);
    });
  }
  async function request(data) {
    if (pending || !supported()) return;
    // Browsing rooms (including invite links) never fetches the combat pack.
    // Install socket listeners before reserving a seat, even on a slow connection.
    const ticket = pending = setTimeout(() => {
      done();
      say("下载超时，请重试。", true);
    }, 20000);
    paint();
    say("正在加载守楼资源…");
    try {
      await loadDefense();
    } catch {
      if (pending !== ticket) return;
      done();
      say("守楼资源加载失败，请重试或刷新页面。", true);
      return;
    }
    if (pending !== ticket) return;
    done();
    if (!supported() || lobby.hidden) return;
    if (!started && !briefed) {
      lobby.hidden = true;
      clearInterval(reload);
      window.__dfBrief.open(() => {
        briefed = true;
        open(true);
        reserve(data);
      }, () => open(true));
      return;
    }
    reserve(data);
  }
  function reserve(data) {
    if (pending || !supported()) return;
    pending = setTimeout(() => { done(); say(errors.timeout, true); }, 8000);
    paint();
    say("正在预留席位…");
    function send() {
      if (!pending) return;
      if (!connection?.send(JSON.stringify(data))) { done(); say(errors.timeout, true); }
    }
    if (!connection || connection.readyState === 3) {
      connection = window.__campusNet.connect("rooms");
      connection.onclose = () => {
        connection = null;
        if (pending) { done(); say(errors.timeout, true); }
      };
    }
    if (connection.readyState === 1) send();
    else connection.onopen = send;
  }
  function roomControls(info) {
    const panel = $("look");
    if (!panel) return;
    let actions = $("roomActions");
    if (!actions) {
      actions = document.createElement("div");
      actions.id = "roomActions";
      const label = document.createElement("span"), button = document.createElement("button");
      button.type = "button"; button.textContent = "更换房间";
      button.onclick = () => {
        $("closeLive")?.click();
        window.__campusDesktop?.release();
        selected = 2;
        open(true);
      };
      actions.append(label, button);panel.append(actions);
    }
    actions.hidden = info[2] !== "defense";
    actions.firstChild.textContent = info[5] ? info[5] + " · #" + info[1] : "";
  }
  window.addEventListener("campus-room-reply", e => {
    const data = e.detail, [kind, value] = data;
    if (kind === "room_kicked") {
      // Tear down live, roster and deferred reconnects before re-entering the lobby.
      const next = new URL(location.href);
      next.searchParams.set("room","2");
      try { sessionStorage.setItem("dfRemoved","1"); } catch {}
      location.replace(next.href);
      return;
    }
    if (kind === "room_info") {
      window.__defenseRestart?.clear();
      current = data;
      connection?.close();connection = null;
      roomControls(data);
      paint();
    } else if (kind === "error" && window.__campusRoomId >= 100000 && ["bad_room","full","private","kicked"].includes(value)) {
      current = null;
      window.__dfBrief.ready();
      selected = 2;
      const restart = window.__defenseRestart?.visible;
      if (restart) {
        window.__defenseRestart.clear();
        window.__gameMenu.reset();
        $("dfShop")?.close();
        window.__campusDesktop?.release();
      }
      open(true, restart && value === "bad_room" ? "服务器已重启，本局已结束。请重新创建或加入房间。" : errors[value]);
    } else if (pending && kind === "room_error") {
      done();say(errors[value] || "暂时无法进入，请重试。", true);refresh();
    } else if (pending && (kind === "room_created" || kind === "room_hint")) {
      done();start(value);
    }
  });
  function showPromo() {
    window.__campusModeOpen = true;
    modal.hidden = promo.hidden = false;
    lobby.hidden = modes.hidden = true;
    modal.setAttribute("aria-labelledby", "dfPromoTitle");
    paint();
    promoGo.focus({preventScroll:true});
  }
  function dismissPromo() {
    if (!supported()) selected = 0;
    open();
    modes.querySelector(".selected").focus({preventScroll:true});
  }
  $("promoClose").onclick = $("promoSkip").onclick = dismissPromo;
  promoGo.onclick = async () => {
    if (supported()) {
      selected = 2;
      open(true);
      $("roomBack").focus({preventScroll:true});
      return;
    }
    // Share only the mode, never an invitation or other page parameters.
    const url = new URL("?room=2", location.href).href;
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      if (promo.hidden || supported()) return;
      promoLink.value = url;
      promoLink.hidden = false;
      promoLink.focus();
      promoLink.select();
      try { copied = document.execCommand("copy"); } catch {}
      if (copied) {
        promoLink.hidden = true;
        promoGo.focus({preventScroll:true});
      }
    }
    if (promo.hidden || supported()) return;
    promoResult.textContent = copied ? "链接已复制，发到电脑上打开即可。" : "请长按下方链接复制，发到电脑上打开。";
    (copied ? promoResult : promoLink).scrollIntoView({block:"nearest"});
  };
  let firstVisit = true;
  window.__campusModeShow = () => {
    let kicked=false;
    try { kicked=sessionStorage.getItem("dfRemoved")==="1";sessionStorage.removeItem("dfRemoved"); } catch {}
    const promote = firstVisit && !kicked && !invite &&
      (roomParam === null || (query === 2 && !supported()));
    firstVisit = false;
    if (promote) return showPromo();
    open((kicked || !!invite) && supported(), kicked ? errors.kicked : "");
  };
  window.__campusModeRefresh = refresh;
  modes.querySelectorAll(".mode-opt").forEach(button => {
    button.onclick = () => {
      selected = +button.dataset.room;
      if (selected === 2 && supported()) open(true);
      else paint();
    };
  });
  enter.onclick = () => selected === 2 ? open(true) : start(selected);
  $("roomBack").onclick = () => open();
  $("roomRefresh").onclick = () => { say("正在刷新…");refresh(); };
  create.onsubmit = e => { e.preventDefault(); request(["room_create", name.value.trim(), "defense", access.checked]); };
  function blockGame(e) {
    if (modal.hidden && $("roomOrientation").hidden) return;
    // Let already-pressed movement keys release when a window is resized or the lobby opens.
    if (e.type === "keyup" && started) return;
    e.stopImmediatePropagation();
    if (e.type === "keydown" && e.key === "Escape" && !pending && !modal.hidden && !e.repeat) {
      if (!promo.hidden) dismissPromo();
      else if ($("dfBrief")?.hidden === false) window.__dfBrief.back();
      else if (!lobby.hidden) open();
    }
  }
  for (const type of ["keydown","keypress","keyup"]) window.addEventListener(type, blockGame, true);
  function resize() {
    if (!lobby.hidden && supported() && message.textContent === restricted) say("选择或创建房间");
    paint();
  }
  window.addEventListener("resize", resize);
  coarse.addEventListener?.("change", resize);
  paint();
  if (!modal.hidden) window.__campusModeShow();
})();
