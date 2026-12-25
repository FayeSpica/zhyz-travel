/* Keep the motor, melee and room controls on the same logical keys. Capture before the game boots. */
(() => {
  "use strict";
  const groups = [
    ["移动与轻功", {
      KeyW:"前进", KeyS:"后退", KeyA:"左移", KeyD:"右移", Space:"跳跃", ShiftLeft:"加速 / 空中冲刺"
    }],
    ["战斗与守护高三楼", {
      KeyQ:"切换道具", KeyJ:"使用武器", KeyB:"商店 / 道具瞄准", KeyF:"前线 / 自由飞行", KeyH:"回防", KeyG:"立即开波",
      KeyE:"升级工事", KeyM:"移动工事", KeyX:"拆除工事", KeyT:"开启宝箱", KeyZ:"使用宝箱奖励",
      Digit1:"主武器 1", Digit2:"主武器 2", Digit3:"主武器 3", Digit4:"青霜剑", Digit5:"手雷"
    }],
    ["视角与工具", {
      KeyL:"鼠标视角", KeyC:"第一 / 三人称", KeyV:"镜头前后", KeyR:"换弹 / 重来", KeyN:"昼夜", KeyP:"性能监视"
    }]
  ];
  const actions = Object.assign({}, ...groups.map(([, items]) => items));
  const keys = Object.keys(actions);
  const storageKey = "zhyz.walkingKeys.v1";
  const allowed = code => /^(Key[A-Z]|Digit[0-9]|ShiftLeft|Space)$/.test(code);
  const label = code => code === "ShiftLeft" ? "Shift" : code === "Space" ? "空格" : code.replace(/^(Key|Digit)/, "");
  const normalized = code => code === "ShiftRight" ? "ShiftLeft" : code;
  const defaults = Object.fromEntries(keys.map(code => [code, code]));
  let bindings = {...defaults};
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    // Keep existing custom bindings when introducing additional actions.
    if (saved) {
      const used = new Set(Object.values(saved));
      for (const code of ["KeyG","KeyE","KeyM","KeyX","KeyT","KeyZ"]) if (!saved[code]) {
        saved[code] = [code, ...keys].find(k => !used.has(k));
        used.add(saved[code]);
      }
    }
    if (saved && keys.every(k => typeof saved[k] === "string" && allowed(saved[k])) &&
        new Set(keys.map(k => saved[k])).size === keys.length) {
      for (const k of keys) bindings[k] = saved[k];
    }
  } catch {}
  const codeByKey = new Map();
  const rebuild = () => {
    codeByKey.clear();
    for (const k of keys) codeByKey.set(bindings[k], k);
  };
  rebuild();
  window.__keyLabel = code => label(bindings[normalized(code)] || code);

  const style = document.createElement("style");
  style.textContent = `
    #campusLive #openBindings{width:100%;display:flex;align-items:center;gap:8px;background:#edf6f4;
      padding:9px 12px;color:#07574d;border:1px solid #d3e6e1;font-weight:600}
    #campusLive #openBindings:hover{background:#dff3ee}
    #openBindings span{margin-left:auto;font-size:18px;line-height:1}
    #keyBindings{margin:auto;position:fixed;inset:0;box-sizing:border-box;width:min(94vw,560px);max-height:92dvh;
      padding:0;border:none;border-radius:16px;background:#fbfefd;color:#123338;box-shadow:0 16px 55px #071d2e44;
      font:14px/1.45 system-ui,sans-serif;overflow:hidden}
    #keyBindings[open]{display:flex;flex-direction:column}
    #keyBindings::backdrop{background:#081d28a8}
    #keyBindings header,#keyBindings footer{display:flex;align-items:center;gap:12px;padding:14px 20px;justify-content:space-between}
    #keyBindings header{border-bottom:1px solid #dceae6}
    #keyBindings strong{font-size:18px}
    #keyBindings button{cursor:pointer;padding:8px 12px;border-radius:8px;font:inherit;line-height:1.2;
      background:#e7f3ef;border:1px solid #d5e8e4;color:#09584f;touch-action:manipulation}
    #keyBindings button:hover{background:#d9f1e9}
    #keyBindings button:focus-visible{outline:2px solid #0a8b79}
    #keyBindings button[data-close]{background:#006c60;color:white}
    #keyBindings section{padding:0 20px 12px;overflow:auto;overscroll-behavior:contain}
    #keyBindings h3{font:700 13px system-ui;color:#0b6d62;margin:14px 0 8px}
    #keyBindings .key-grid{display:grid;grid-template-columns:1fr 1fr;gap:5px 12px}
    #keyBindings button[data-action]{display:flex;align-items:center;justify-content:space-between;
      color:#133437;background:#f2f7f6;border-color:transparent;gap:6px;padding:5px 8px;text-align:left}
    #keyBindings button[data-action]:hover{border-color:#82b9af}
    #keyBindings kbd{font:600 13px system-ui;min-width:18px;padding:4px 7px;background:white;color:#27474c;
      box-shadow:0 2px 0 #c7d9d4;border:1px solid #c6dad6;border-radius:6px;text-align:center;white-space:nowrap}
    #keyBindings button[aria-pressed=true]{background:#dff6ee;border-color:#008875}
    #keyBindings button[aria-pressed=true] kbd{background:#006c60;color:white;box-shadow:none}
    #keyBindings footer{border-top:1px solid #dceae6;font-size:13px;min-height:38px}
    #keyBindings footer button{flex:none}
    #keyBindings output{color:#355d62}
    @media(max-width:460px){
      #keyBindings{font-size:12px}
      #keyBindings .key-grid{gap:5px}
      #keyBindings header,#keyBindings footer{padding:10px 12px}
      #keyBindings section{padding:0 10px 12px}
      #keyBindings button[data-action]{padding:5px;gap:3px}
    }
    @media(max-height:480px){
      #keyBindings header,#keyBindings footer{padding-block:8px}
      #keyBindings h3{margin:7px 0}
    }
  `;
  document.head.append(style);

  const dialog = document.createElement("dialog");
  dialog.id = "keyBindings";
  dialog.setAttribute("aria-labelledby", "keyBindingsTitle");
  dialog.innerHTML = `<header><strong id="keyBindingsTitle">键位设置</strong>
    <button type="button" data-close autofocus>完成</button></header><section>${groups.map(([name, items]) =>
      `<h3>${name}</h3><div class="key-grid">${Object.entries(items).map(([code, text]) =>
        `<button type="button" data-action="${code}">${text}<kbd></kbd></button>`).join("")}</div>`).join("")}</section>
    <footer><output aria-live="polite"></output><button type="button" data-reset>恢复默认</button></footer>`;
  document.body.append(dialog);
  const note = dialog.querySelector("output");
  const buttons = dialog.querySelectorAll("[data-action]");
  let editing, conflict;
  const hint = "选中操作后按新键。支持字母、数字、空格和 Shift。";
  function paint(message = hint) {
    for (const b of buttons) {
      const code = b.dataset.action;
      b.setAttribute("aria-pressed", String(editing === code));
      b.firstElementChild.textContent = editing === code ? "…" : label(bindings[code]);
    }
    note.textContent = message;
  }
  function save(message) {
    editing = conflict = null;
    rebuild();
    try { localStorage.setItem(storageKey, JSON.stringify(bindings)); }
    catch { message += " 浏览器禁止存储，本次有效。"; }
    paint(message);
    window.dispatchEvent(new Event("campus-keybindings-change"));
  }
  function assign(code) {
    if (!allowed(code)) {
      conflict = null;
      note.textContent = "请按字母、数字、空格或 Shift，按 Esc 取消。";
      return;
    }
    const other = codeByKey.get(code);
    if (other && other !== editing) {
      if (conflict !== code) {
        conflict = code;
        note.textContent = label(code) + " 已用于「" + actions[other] + "」，再按一次交换，Esc 取消。";
        return;
      }
      bindings[other] = bindings[editing];
    }
    bindings[editing] = code;
    save("「" + actions[editing] + "」已设为 " + label(code) + "。");
  }
  document.addEventListener("click", event => {
    if (!event.target.closest?.("#openBindings")) return;
    window.__campusDesktop?.release();
    paint();
    dialog.showModal();
  });
  dialog.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if ("close" in button.dataset) return dialog.close();
    if ("reset" in button.dataset) {
      bindings = {...defaults};
      return save("已恢复默认键位。");
    }
    conflict = null;
    editing = button.dataset.action === editing ? null : button.dataset.action;
    paint(editing ? "为「" + actions[editing] + "」按下新键，Esc 取消。" : hint);
  });
  dialog.addEventListener("close", () => { editing = conflict = null; });

  // Remember the binding until release even if focus, room or user preferences change mid-press.
  const held = new Map();
  const ignored = new Set();
  function mapKey(e) {
    const down = e.type === "keydown", physical = e.code;
    if (ignored.has(physical)) {
      if (!down) ignored.delete(physical);
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    let logical = held.get(physical);
    if (dialog.open && (down || !logical)) {
      e.stopImmediatePropagation();
      if (!down || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || physical === "Tab") return;
      if (physical === "Escape" || editing) {
        e.preventDefault();
        if (e.repeat) return;
        ignored.add(physical);
        if (physical === "Escape") {
          if (!editing) return dialog.close();
          editing = conflict = null;
          paint();
        } else assign(normalized(physical));
      }
      return;
    }
    if (down) {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
          e.target?.closest?.("input,textarea,select,[contenteditable=true],dialog:not(#dfShop)") ||
          window.__campusModeOpen || !document.body.classList.contains("walking")) return;
      const key = normalized(physical);
      if (!allowed(key)) return;
      logical ||= codeByKey.get(key) || (key in actions ? "Unidentified" : key);
      if (logical === "ShiftLeft" && physical === "ShiftRight") logical = physical;
      held.set(physical, logical);
    } else {
      if (!logical) return;
      held.delete(physical);
    }
    // Keep the original trusted event, target, preventDefault and repeat behavior for every game listener.
    if (logical !== physical) {
      const key = logical.startsWith("Key") ? logical.slice(3).toLowerCase() :
        logical === "Space" ? " " : label(logical);
      Object.defineProperties(e, {code:{value:logical}, key:{value:key}});
    }
    if (bindings.ShiftLeft !== "ShiftLeft") {
      Object.defineProperty(e, "shiftKey", {value:held.has(bindings.ShiftLeft)});
    }
  }
  window.addEventListener("keydown", mapKey, true);
  window.addEventListener("keyup", mapKey, true);
  window.addEventListener("blur", () => { held.clear(); ignored.clear(); });
})();
