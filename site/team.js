/*
 * 组队系统 UI：
 *   - 工具条/手机 dock 上的「组队」按钮，打开组队面板（我的队伍 / 创建 / 加入 / 排行）
 *   - 通过统一 WebSocket 发送 team_create / team_join / team_leave
 *   - 接收 team_state 维护 window.__campusTeam（供 health.js 判断同队免伤）
 */
(() => {
  "use strict";
  if (window.__campusTeamUi) return;
  window.__campusTeamUi = true;

  const ERROR_TEXT = {
    already_in_team: "你已经在队伍中了，请先离开当前队伍",
    invalid_name: "队名仅支持中英文、数字、下划线，1~10 个字",
    name_taken: "这个队名已经被占用了",
    not_found: "队伍已不存在",
    full: "队伍已满员",
    not_leader: "只有队长可以执行该操作",
    no_position: "无法获取当前位置，请稍后再试",
    member_not_found: "成员已不存在或申请已失效",
    kicked: "你已被队长移出队伍",
    rejected: "队长拒绝了你的入队申请",
    base_cooldown: "基地移动冷却中（1 分钟冷却），请稍后再试",
  };
  const NAME_RE = /^[A-Za-z0-9_一-鿿]{1,10}$/;

  let selfId = null;
  let team = window.__campusTeam || null;
  let teamsData = { teamMax: 4, teams: [] };
  let panelOpen = false;
  let activeTab = "mine";
  let renderSigs = {};
  let net = null;
  let msgTimer = 0;
  let pollTimer = 0;

  let panel = null;
  let bodyEl = null;
  let msgEl = null;
  let badgeEl = null;

  // ── 样式 ──
  const style = document.createElement("style");
  style.id = "team-panel-style";
  style.textContent = `
    #team-fab{position:fixed;left:22px;bottom:48px;z-index:8;display:flex;align-items:center;gap:8px;border:0;border-radius:14px;
      padding:13px 22px;background:linear-gradient(180deg,#ffd84d,#ffb300);color:#4a3200;
      font:800 18px/1 "Microsoft YaHei UI","PingFang SC",sans-serif;letter-spacing:1px;
      box-shadow:0 6px 18px rgba(0,0,0,.32);cursor:pointer;white-space:nowrap}
    #team-fab span[aria-hidden="true"]{font-size:20px;line-height:1}
    #team-fab:hover{filter:brightness(1.05);transform:translateY(-1px)}
    #team-fab:active{transform:translateY(0)}
    body.touchMode #team-fab{display:none!important}
    body.touchMode #touchNav[data-team-hijacked="1"]{background:#ffc531!important;color:#4a3200!important;font-weight:700!important}
    #teamPanel{position:fixed;inset:0;z-index:330;display:flex;align-items:center;justify-content:center;padding:16px;
      background:rgba(3,22,29,.42);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);
      font:14px/1.5 "Microsoft YaHei UI","PingFang SC",sans-serif;box-sizing:border-box}
    #teamPanel[hidden]{display:none!important}
    #teamPanel *{box-sizing:border-box}
    #teamPanel .team-card{width:min(94vw,470px);max-height:min(84vh,640px);display:flex;flex-direction:column;
      background:#fbfdfc;color:#14343c;border-radius:16px;box-shadow:0 18px 60px #00131c66;padding:14px 16px 16px}
    #teamPanel .team-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
    #teamPanel .team-head strong{font-size:17px;letter-spacing:1px}
    #teamPanel #teamMaxBadge{margin-left:8px;font-size:12px;color:#54746f}
    #teamPanel #teamClose{font-size:20px;line-height:1;padding:3px 9px;border:0;border-radius:8px;background:#e6f1ef;color:#28545b;cursor:pointer}
    #teamPanel .team-tabs{display:flex;gap:6px;margin:10px 0 6px;border-bottom:1px solid #dcebe8;padding-bottom:6px;flex-wrap:wrap}
    #teamPanel .team-tabs button{border:0;background:#edf5f3;color:#356069;border-radius:8px;padding:6px 10px;font-size:13px;cursor:pointer}
    #teamPanel .team-tabs button.active{background:#00685e;color:#fff;font-weight:600}
    #teamPanel .team-msg{min-height:18px;font-size:12px;color:#0b7a62;margin-bottom:4px}
    #teamPanel .team-msg.err{color:#c0392b}
    #teamPanel .team-body{overflow:auto;flex:1;min-height:120px;padding:2px 2px 4px}
    #teamPanel .team-hint{color:#5d7c7c;font-size:12px;line-height:1.7}
    #teamPanel .team-row{display:flex;align-items:center;gap:8px;padding:7px 8px;background:#f1f8f6;border-radius:9px;margin-bottom:6px}
    #teamPanel .team-row .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #teamPanel .team-row.wrap .grow{white-space:normal;overflow:visible;text-overflow:clip;line-height:1.5}
    #teamPanel .team-row .meta{color:#54746f;font-size:12px}
    #teamPanel .member-loc{font-size:11px;color:#5a7d78;margin-top:2px;white-space:normal;overflow:visible;text-overflow:clip;line-height:1.5}
    #teamPanel .team-tag{display:inline-block;font-size:11px;padding:1px 6px;border-radius:10px;background:#d8ece8;color:#0b6a5e;margin-left:5px}
    #teamPanel .team-tag.me{background:#ffe9c2;color:#8a5a00}
    #teamPanel .team-tag.leader{background:#d8f0ff;color:#0b5a8a}
    #teamPanel .team-tag.offline{background:#e3e3e3;color:#777}
    #teamPanel button.primary{border:0;border-radius:8px;background:#00685e;color:#fff;font-weight:600;padding:7px 12px;cursor:pointer;font-size:13px}
    #teamPanel button.primary:hover{background:#0a7f72}
    #teamPanel button.primary:disabled{opacity:.5;cursor:default}
    #teamPanel button.ghost{border:0;border-radius:8px;background:#e6f1ef;color:#2c585e;padding:7px 12px;cursor:pointer;font-size:13px}
    #teamPanel button.danger{border:0;border-radius:8px;background:#c24a3e;color:#fff;padding:7px 12px;cursor:pointer;font-size:13px;font-weight:600}
    #teamPanel button.mini{padding:3px 9px;font-size:12px;border-radius:7px;flex:none}
    #teamPanel .team-mine-name{font-size:18px;font-weight:800;color:#0b4f5e;letter-spacing:.5px}
    #teamPanel .team-mine-score{color:#0b7a62;font-weight:700}
    #teamPanel .team-create-row{display:flex;gap:8px;margin-top:8px}
    #teamPanel .team-create-row input{flex:1;min-width:0;padding:8px 10px;border:1px solid #c7dcda;border-radius:8px;font:inherit;background:#fff;color:#14343c}
    #teamPanel .team-rank-head{display:flex;font-size:12px;color:#54746f;padding:0 8px 4px}
    #teamPanel .team-rank-head span:first-child{width:40px}
    #teamPanel .team-rank-head span:nth-child(2){flex:1}
    #teamPanel .team-rank-head span:nth-child(3){width:52px;text-align:right}
    #teamPanel .team-rank-head span:nth-child(4){width:64px;text-align:right}
    #teamPanel .team-rank-row{display:flex;align-items:center;padding:7px 8px;background:#f1f8f6;border-radius:9px;margin-bottom:6px;font-size:13px}
    #teamPanel .team-rank-row span:first-child{width:40px;font-weight:700;color:#0b6a5e}
    #teamPanel .team-rank-row span:nth-child(2){flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #teamPanel .team-rank-row span:nth-child(3){width:52px;text-align:right;color:#54746f}
    #teamPanel .team-rank-row span:nth-child(4){width:64px;text-align:right;font-weight:700;color:#0b7a62}
    @media (max-width:520px){
      #teamPanel .team-card{padding:12px}
      #teamPanel .team-tabs button{padding:5px 8px;font-size:12px}
    }
  `;
  document.head.appendChild(style);

  // ── 提示消息 ──
  function showMsg(text, isErr) {
    if (!msgEl) return;
    msgEl.textContent = text || "";
    msgEl.className = "team-msg" + (isErr ? " err" : "");
    window.clearTimeout(msgTimer);
    if (text) msgTimer = window.setTimeout(() => { if (msgEl) msgEl.textContent = ""; }, 3500);
  }

  // ── 网络 ──
  function getNet() {
    if (!net && window.__campusNet) {
      try {
        net = window.__campusNet.connect("fun");
        net.onmessage = (ev) => {
          if (typeof ev.data !== "string") return;
          let d;
          try { d = JSON.parse(ev.data); } catch { return; }
          if (!Array.isArray(d)) return;
          if (d[0] === "self") {
            const id = Number(d[1]);
            if (selfId != null && selfId !== id) applyTeamState(null);
            selfId = id;
          } else if (d[0] === "team_state") {
            applyTeamState(d[1] && typeof d[1] === "object" ? d[1] : null);
          } else if (d[0] === "team_error") {
            const code = String(d[1] || "");
            if (code === "base_cooldown" && Number(d[2]) > 0) {
              showMsg("基地移动冷却中，还需 " + Math.ceil(Number(d[2])) + " 秒", true);
            } else {
              showMsg(ERROR_TEXT[code] || ("操作失败：" + code), true);
            }
          } else if (d[0] === "team_notice" && d[1] === "pending") {
            showMsg("已提交加入「" + (d[2] || "队伍") + "」的申请，等待队长通过", false);
          }
        };
        net.onclose = () => { net = null; };
      } catch (e) {
        net = null;
      }
    }
    return net;
  }

  function sendTeam(msg) {
    const n = getNet();
    if (!n || n.readyState !== 1) {
      showMsg("尚未连接联机服务器，请稍后再试", true);
      return false;
    }
    try {
      n.send(JSON.stringify(msg));
      return true;
    } catch (e) {
      showMsg("发送失败，请重试", true);
      return false;
    }
  }

  // ── 队伍状态 ──
  function applyTeamState(st) {
    const prevId = team && team.id;
    const prevName = team && team.name;
    if (st && st.id) {
      const names = Array.isArray(st.members)
        ? st.members.map((m) => (m && typeof m.name === "string" ? m.name : "")).filter(Boolean)
        : [];
      st.memberNames = names;
      window.__campusTeam = st;
    } else {
      window.__campusTeam = null;
    }
    team = window.__campusTeam;
    if (team && team.id !== prevId) {
      activeTab = "mine";
      renderSigs = {};
      showMsg("已加入队伍：" + team.name, false);
    } else if (team && prevName && team.name !== prevName) {
      showMsg("队名已修改为「" + team.name + "」", false);
    } else if (!team && prevId) {
      showMsg("已离开队伍", false);
    }
    syncBaseRings();
    render();
  }

  function findTeamInfo(id) {
    return (teamsData.teams || []).find((t) => t.id === id) || null;
  }

  // ── 队友所在区域与直线距离 ──
  function locateMember(m) {
    const ownName = (document.getElementById("liveName")?.textContent || "").trim();
    const isSelf = (selfId != null && m.id === selfId) || (ownName && m.name === ownName);
    const areaOf = (x, z) => {
      try {
        if (typeof window.__campusAreaName === "function") return window.__campusAreaName(x, z);
      } catch (e) {}
      return "未知区域";
    };
    let me = null;
    try {
      me = window.__campusWorld && window.__campusWorld.getPlayer ? window.__campusWorld.getPlayer() : null;
    } catch (e) {}
    if (isSelf) {
      if (me && me.position) return "所在区域：" + areaOf(me.position[0], me.position[2]) + "（你在这里）";
      return "所在区域：未知";
    }
    if (m.online === false) return "离线";
    let pos = null;
    try {
      const list = window.__campusWorld && window.__campusWorld.getRemotePlayers ? window.__campusWorld.getRemotePlayers() : [];
      for (const p of list) {
        if (p && p[5] === m.name) { pos = p; break; }
      }
    } catch (e) {}
    if (!pos) return "位置获取中…";
    let text = "所在区域：" + areaOf(pos[0], pos[2]);
    if (me && me.position) {
      const d = Math.hypot(pos[0] - me.position[0], pos[2] - me.position[2]);
      text += " · 距你 " + (d < 10 ? d.toFixed(1) : Math.round(d)) + " m";
    }
    return text;
  }

  function updateMemberLocations() {
    if (!panelOpen || activeTab !== "mine" || !team || !bodyEl) return;
    for (const line of bodyEl.querySelectorAll(".member-loc")) {
      const name = line.dataset.member;
      const m = (team.members || []).find((x) => x.name === name);
      if (!m) continue;
      const txt = locateMember(m);
      if (line.textContent !== txt) line.textContent = txt;
    }
  }
  window.setInterval(updateMemberLocations, 400);

  // ── 面板 DOM ──
  function ensurePanel() {
    if (panel && panel.isConnected) return;
    panel = document.createElement("div");
    panel.id = "teamPanel";
    panel.hidden = true;
    panel.innerHTML = `
      <div class="team-card" role="dialog" aria-modal="true" aria-label="组队">
        <div class="team-head">
          <div><strong>组队</strong><span id="teamMaxBadge"></span></div>
          <button id="teamClose" type="button" aria-label="关闭组队">×</button>
        </div>
        <div class="team-tabs">
          <button type="button" data-tab="mine">我的队伍</button>
          <button type="button" data-tab="create">创建队伍</button>
          <button type="button" data-tab="join">加入队伍</button>
          <button type="button" data-tab="rank">队伍排行</button>
        </div>
        <div id="teamMsg" class="team-msg"></div>
        <div id="teamBody" class="team-body"></div>
      </div>`;
    document.body.appendChild(panel);
    bodyEl = panel.querySelector("#teamBody");
    msgEl = panel.querySelector("#teamMsg");
    badgeEl = panel.querySelector("#teamMaxBadge");
    panel.addEventListener("pointerdown", (e) => { if (e.target === panel) closePanel(); });
    panel.querySelector("#teamClose").addEventListener("click", closePanel);
    panel.querySelector(".team-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-tab]");
      if (!btn) return;
      activeTab = btn.dataset.tab;
      renderSigs = {};
      showMsg("", false);
      render();
    });
  }

  function openPanel() {
    ensurePanel();
    panelOpen = true;
    panel.hidden = false;
    activeTab = "mine";
    renderSigs = {};
    showMsg("", false);
    render();
    refreshTeams();
    window.clearInterval(pollTimer);
    pollTimer = window.setInterval(() => { if (panelOpen) refreshTeams(); }, 1000);
  }

  function closePanel() {
    panelOpen = false;
    if (panel) panel.hidden = true;
    window.clearInterval(pollTimer);
  }

  function escUpdateTabs() {
    for (const b of panel.querySelectorAll(".team-tabs button")) {
      b.classList.toggle("active", b.dataset.tab === activeTab);
    }
  }

  async function refreshTeams() {
    try {
      const _rid = (window.__campusRoom && window.__campusRoom.id) || 0;
      const res = await fetch("/api/teams" + (_rid ? "?room=" + encodeURIComponent(_rid) : ""), { cache: "no-store" });
      const data = await res.json();
      if (data && data.ok) {
        teamsData = { teamMax: Number(data.teamMax) || 4, teams: Array.isArray(data.teams) ? data.teams : [] };
        syncBaseRings();
        render();
      }
    } catch (e) {}
  }

  // ── 渲染 ──
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function switchTab(tab) {
    activeTab = tab;
    renderSigs = {};
    showMsg("", false);
    render();
  }

  function renderMine() {
    bodyEl.replaceChildren();
    if (!team) {
      bodyEl.appendChild(el("div", "team-hint", "你还没有加入队伍。可以创建一个新队伍，或者加入别人的队伍，和队友一起拿金币冲榜。"));
      const row = el("div", "team-create-row");
      const createBtn = el("button", "primary", "去创建队伍");
      createBtn.type = "button";
      createBtn.addEventListener("click", () => switchTab("create"));
      const joinBtn = el("button", "ghost", "查看可加入队伍");
      joinBtn.type = "button";
      joinBtn.addEventListener("click", () => switchTab("join"));
      row.append(createBtn, joinBtn);
      bodyEl.appendChild(row);
      return;
    }
    const info = findTeamInfo(team.id);
    const maxN = Number(teamsData.teamMax) || team.max || 4;
    const score = info ? info.score : (team.score || 0);
    const head = el("div", "team-row");
    const nameBox = el("div", "grow");
    nameBox.appendChild(el("div", "team-mine-name", team.name));
    nameBox.appendChild(el("div", "meta", `队伍人数 ${(team.members || []).length}/${maxN} · 队伍积分 `));
    nameBox.lastChild.appendChild(el("span", "team-mine-score", String(score)));
    head.appendChild(nameBox);
    bodyEl.appendChild(head);
    bodyEl.appendChild(el("div", "team-hint", "成员："));
    const ownName = (document.getElementById("liveName")?.textContent || "").trim();
    const isLeader = (team.leaderName && team.leaderName === ownName) || (team.leaderId && team.leaderId === selfId);
    for (const m of team.members || []) {
      const row = el("div", "team-row");
      const left = el("div", "grow");
      const nameLine = el("div", "", m.name || "?");
      if (m.online === false) nameLine.appendChild(el("span", "team-tag offline", "离线"));
      if (m.leader === true || (team.leaderName && m.name === team.leaderName) || (team.leaderId && m.id === team.leaderId)) {
        nameLine.appendChild(el("span", "team-tag leader", "队长"));
      }
      const isSelf = (selfId != null && m.id === selfId) || (ownName && m.name === ownName);
      if (isSelf) nameLine.appendChild(el("span", "team-tag me", "我"));
      const locLine = el("div", "member-loc", locateMember(m));
      locLine.dataset.member = m.name || "";
      left.append(nameLine, locLine);
      row.appendChild(left);
      if (isLeader && !isSelf) {
        const kickBtn = el("button", "danger mini", "踢出");
        kickBtn.type = "button";
        kickBtn.addEventListener("click", () => {
          if (!window.confirm("确定把「" + m.name + "」踢出队伍吗？")) return;
          if (sendTeam(["team_kick", m.name])) showMsg("正在踢出 " + m.name + "…", false);
        });
        row.appendChild(kickBtn);
      }
      bodyEl.appendChild(row);
    }
    // 队伍基地（每队最多 1 处，圈内每秒回复 20 点生命）
    const base = team.base;
    const baseRow = el("div", "team-row wrap");
    baseRow.appendChild(el("span", "grow", base
      ? "队伍基地已设置：站在圈内每秒回复 20 点生命（队友看是绿色，其他人看是黄色）"
      : "队伍基地未设置：每队可设置 1 处基地圈，圈内每秒回复 20 点生命"));
    if (isLeader) {
      const cdRemain = team.baseCooldownUntil ? Math.max(0, Number(team.baseCooldownUntil) - Date.now() / 1000) : 0;
      const setBtn = el("button", "primary mini", cdRemain > 0 ? "冷却 " + Math.ceil(cdRemain) + "s" : (base ? "移到当前位置" : "设置基地"));
      setBtn.type = "button";
      if (cdRemain > 0) setBtn.disabled = true;
      setBtn.addEventListener("click", () => {
        if (cdRemain > 0) return;
        if (sendTeam(["team_base_set"])) showMsg("正在把基地设置到当前位置…", false);
      });
      baseRow.appendChild(setBtn);
      if (base) {
        const clearBtn = el("button", "ghost mini", "移除");
        clearBtn.type = "button";
        clearBtn.addEventListener("click", () => {
          if (sendTeam(["team_base_clear"])) showMsg("正在移除基地…", false);
        });
        baseRow.appendChild(clearBtn);
      }
    }
    bodyEl.appendChild(baseRow);
    // 入队审核开关（队长可切换）
    if (isLeader) {
      const renameRow = el("div", "team-create-row");
      const renameInput = document.createElement("input");
      renameInput.id = "teamRenameInput";
      renameInput.maxLength = 10;
      renameInput.placeholder = "新队名（1~10 字）";
      renameInput.value = team.name || "";
      renameInput.autocomplete = "off";
      const renameBtn = el("button", "ghost", "修改队名");
      renameBtn.type = "button";
      const submitRename = () => {
        const nm = renameInput.value.trim();
        if (!NAME_RE.test(nm)) {
          showMsg("队名仅支持中英文、数字、下划线，1~10 个字", true);
          return;
        }
        if (sendTeam(["team_rename", nm])) showMsg("正在修改队名…", false);
      };
      renameBtn.addEventListener("click", submitRename);
      renameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submitRename(); } });
      renameRow.append(renameInput, renameBtn);
      bodyEl.appendChild(renameRow);
      const toggleRow = el("div", "team-row");
      toggleRow.appendChild(el("span", "grow", "加入队伍需要队长审核：" + (team.joinApproval ? "已开启" : "已关闭")));
      const toggleBtn = el("button", "ghost mini", team.joinApproval ? "关闭审核" : "开启审核");
      toggleBtn.type = "button";
      toggleBtn.addEventListener("click", () => {
        sendTeam(["team_join_approval", !team.joinApproval]);
      });
      toggleRow.appendChild(toggleBtn);
      bodyEl.appendChild(toggleRow);
    } else if (team.joinApproval) {
      bodyEl.appendChild(el("div", "team-hint", "加入本队需要队长审核。"));
    }
    // 待审核申请
    const pending = Array.isArray(team.pending) ? team.pending : [];
    if (pending.length) {
      bodyEl.appendChild(el("div", "team-hint", "待审核申请（" + pending.length + "）："));
      for (const name of pending) {
        const row = el("div", "team-row");
        row.appendChild(el("span", "grow", String(name || "?")));
        if (isLeader) {
          const okBtn = el("button", "primary mini", "通过");
          okBtn.type = "button";
          okBtn.addEventListener("click", () => sendTeam(["team_approve", name]));
          const noBtn = el("button", "ghost mini", "拒绝");
          noBtn.type = "button";
          noBtn.addEventListener("click", () => sendTeam(["team_reject", name]));
          row.append(okBtn, noBtn);
        }
        bodyEl.appendChild(row);
      }
    }
    const row = el("div", "team-create-row");
    const leaveBtn = el("button", "danger", "离开队伍");
    leaveBtn.type = "button";
    leaveBtn.addEventListener("click", () => {
      if (!window.confirm("确定离开队伍「" + team.name + "」吗？")) return;
      if (sendTeam(["team_leave"])) showMsg("正在离开队伍…", false);
    });
    row.appendChild(leaveBtn);
    bodyEl.appendChild(row);
    bodyEl.appendChild(el("div", "team-hint", "队伍积分 = 所有队员金币数之和，实时统计。同队成员之间不会互相造成伤害。队长下线后队长顺位给下一位成员；下线成员 3 分钟内重连会恢复队伍，全员离线 3 分钟后队伍解散。"));
  }

  function renderCreate() {
    bodyEl.replaceChildren();
    if (team) {
      bodyEl.appendChild(el("div", "team-hint", `你已经在队伍「${team.name}」中，需要先离开当前队伍才能创建新队伍。`));
      const row = el("div", "team-create-row");
      const btn = el("button", "ghost", "去我的队伍");
      btn.type = "button";
      btn.addEventListener("click", () => switchTab("mine"));
      row.appendChild(btn);
      bodyEl.appendChild(row);
      return;
    }
    const maxN = Number(teamsData.teamMax) || 4;
    bodyEl.appendChild(el("div", "team-hint", `输入队名创建新队伍（1~10 个字，支持中英文、数字、下划线），队伍最多 ${maxN} 人。创建后你成为队长。`));
    const row = el("div", "team-create-row");
    const input = document.createElement("input");
    input.id = "teamCreateName";
    input.maxLength = 10;
    input.placeholder = "输入队名";
    input.autocomplete = "off";
    const btn = el("button", "primary", "创建队伍");
    btn.type = "button";
    const submit = () => {
      const name = input.value.trim();
      if (!NAME_RE.test(name)) {
        showMsg("队名仅支持中英文、数字、下划线，1~10 个字", true);
        return;
      }
      btn.disabled = true;
      window.setTimeout(() => { if (btn.isConnected) btn.disabled = false; }, 1100);
      if (sendTeam(["team_create", name])) showMsg("正在创建队伍…", false);
    };
    btn.addEventListener("click", submit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    row.append(input, btn);
    bodyEl.appendChild(row);
  }

  function renderJoin() {
    bodyEl.replaceChildren();
    const teams = teamsData.teams || [];
    const maxN = Number(teamsData.teamMax) || 4;
    if (!teams.length) {
      bodyEl.appendChild(el("div", "team-hint", "当前还没有任何队伍，去「创建队伍」开一个吧。"));
      return;
    }
    bodyEl.appendChild(el("div", "team-hint", `共 ${teams.length} 支队伍，每队最多 ${maxN} 人，点击「加入」即可加入。`));
    for (const t of teams) {
      const row = el("div", "team-row");
      const left = el("div", "grow");
      left.appendChild(el("div", "", t.name));
      const mem = Array.isArray(t.members) ? t.members.join("、") : "";
      left.appendChild(el("div", "meta", `${t.memberCount}/${maxN} 人 · ${t.score} 分${t.joinApproval ? " · 需队长审核" : ""}${mem ? " · " + mem : ""}`));
      row.appendChild(left);
      const joinLabel = t.joinApproval ? "申请加入" : "加入";
      const btn = el("button", "primary", joinLabel);
      btn.type = "button";
      if (team && team.id === t.id) {
        btn.textContent = "我的队伍";
        btn.disabled = true;
        btn.className = "ghost";
      } else if (t.memberCount >= maxN) {
        btn.textContent = "已满";
        btn.disabled = true;
        btn.className = "ghost";
      } else if (team) {
        btn.textContent = "已在队伍中";
        btn.disabled = true;
        btn.className = "ghost";
      } else {
        btn.addEventListener("click", () => {
          btn.disabled = true;
          window.setTimeout(() => { if (btn.isConnected) btn.disabled = false; }, 1100);
          if (sendTeam(["team_join", t.id])) showMsg(t.joinApproval ? "正在申请加入「" + t.name + "」…" : "正在加入「" + t.name + "」…", false);
        });
      }
      row.appendChild(btn);
      bodyEl.appendChild(row);
    }
  }

  function renderRank() {
    bodyEl.replaceChildren();
    const teams = teamsData.teams || [];
    if (!teams.length) {
      bodyEl.appendChild(el("div", "team-hint", "暂无队伍排行。"));
      return;
    }
    const head = el("div", "team-rank-head");
    head.append(el("span", "", "名次"), el("span", "", "队伍"), el("span", "", "人数"), el("span", "", "积分"));
    bodyEl.appendChild(head);
    teams.forEach((t, i) => {
      const row = el("div", "team-rank-row");
      row.append(
        el("span", "", "#" + (i + 1)),
        el("span", "", t.name),
        el("span", "", `${t.memberCount} 人`),
        el("span", "", String(t.score)),
      );
      bodyEl.appendChild(row);
    });
    bodyEl.appendChild(el("div", "team-hint", "队伍积分 = 所有队员金币数之和，实时更新。"));
  }

  function render() {
    if (!panelOpen || !panel) return;
    ensurePanel();
    const maxN = Number(teamsData.teamMax) || (team && team.max) || 4;
    if (badgeEl) badgeEl.textContent = `· 每队最多 ${maxN} 人`;
    escUpdateTabs();
    const sigData = activeTab === "mine"
      ? JSON.stringify([team, findTeamInfo(team && team.id), teamsData.teamMax, selfId])
      : activeTab === "create"
        ? JSON.stringify([team ? team.id : null, teamsData.teamMax])
        : activeTab === "join"
          ? JSON.stringify([teamsData.teams, team && team.id, teamsData.teamMax])
          : JSON.stringify([teamsData.teams]);
    if (renderSigs[activeTab] === sigData) return;
    renderSigs[activeTab] = sigData;
    if (activeTab === "mine") renderMine();
    else if (activeTab === "create") renderCreate();
    else if (activeTab === "join") renderJoin();
    else renderRank();
  }

  // ── 入口按钮 ──
  // 桌面横屏大屏：左下角明显的黄色「组队」菜单按钮；手机触屏：替换顶栏的「导航」按钮为黄色「组队」
  let fab = null;
  function ensureDesktopFab() {
    if (fab && fab.isConnected) return;
    fab = document.createElement("button");
    fab.id = "team-fab";
    fab.type = "button";
    fab.title = "组队：创建/加入队伍、队伍排行";
    fab.setAttribute("aria-label", "组队");
    fab.innerHTML = '<span aria-hidden="true">👥</span><span>组队</span>';
    fab.addEventListener("click", () => {
      fab.blur();
      if (panelOpen) closePanel();
      else openPanel();
    });
    document.body.appendChild(fab);
  }

  function hijackTouchNav() {
    const nav = document.getElementById("touchNav");
    if (!nav || nav.dataset.teamHijacked === "1") return;
    nav.dataset.teamHijacked = "1";
    nav.innerHTML = '<span aria-hidden="true">👥</span>组队';
    nav.setAttribute("aria-label", "组队");
    nav.title = "组队：创建/加入队伍、队伍排行";
    nav.style.setProperty("background", "#ffc531", "important");
    nav.style.setProperty("color", "#4a3200", "important");
    nav.style.setProperty("font-weight", "700", "important");
    nav.onclick = (e) => {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      if (panelOpen) closePanel();
      else openPanel();
    };
  }

  function ensureEntry() {
    if (!document.body) return;
    ensureDesktopFab();
    hijackTouchNav();
  }

  window.addEventListener("DOMContentLoaded", ensureEntry);
  window.setInterval(ensureEntry, 500);
  window.setInterval(getNet, 1000);
  window.setInterval(refreshTeams, 2000);
  ensureEntry();
  getNet();

  // ── 队伍基地圈：同步所有队伍的基地到 3D 场景（自己队伍绿色，其他队伍黄色） ──
  let lastBaseSig = "";
  function syncBaseRings() {
    const items = [];
    if (team && team.base) {
      items.push({ id: team.id, name: team.name, x: team.base.x, y: team.base.y, z: team.base.z, r: team.base.r, mine: true });
    }
    for (const t of teamsData.teams || []) {
      if (!t.base) continue;
      if (team && t.id === team.id) continue;
      items.push({ id: t.id, name: t.name, x: t.base.x, y: t.base.y, z: t.base.z, r: t.base.r, mine: false });
    }
    const sig = JSON.stringify(items);
    if (sig === lastBaseSig) return;
    if (!window.__campusTeamBaseRings) return; // 场景引擎尚未就绪时等待下次同步
    lastBaseSig = sig;
    window.__campusTeamBaseRings.set(items);
  }
  window.setInterval(syncBaseRings, 200);
  // 基地冷却倒计时：面板打开时每秒刷新一次按钮文字
  window.setInterval(() => {
    if (panelOpen && team && team.baseCooldownUntil && Date.now() / 1000 < Number(team.baseCooldownUntil)) {
      renderSigs.mine = null;
      render();
    }
  }, 1000);

  window.__campusTeamPanel = { open: openPanel, close: closePanel, refresh: refreshTeams };
})();
