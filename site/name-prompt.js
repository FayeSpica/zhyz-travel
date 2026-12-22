/*
 * 进入游戏时弹出改名提示框：文本框默认填入当前随机昵称，可修改后保存或暂不改直接进入。
 * 每个浏览器只主动提示一次（localStorage 记录），之后可在「修改」菜单里再次改名。
 */
(() => {
  "use strict";
  const PROMPT_KEY = "zhyz.namePrompted.v1";
  const NAME_PATTERN = /^[A-Za-z0-9_\u4e00-\u9fff]{1,14}$/;
  let shown = false;
  let polling = 0;

  try {
    if (localStorage.getItem(PROMPT_KEY) === "1") return;
  } catch {
    // 无法访问 localStorage 时仍继续本次提示。
  }

  const style = document.createElement("style");
  style.id = "name-prompt-style";
  style.textContent = `
    #name-prompt {
      position: fixed;
      inset: 0;
      z-index: 300;
      display: grid;
      place-items: center;
      padding: 16px;
      background: #061b26a6;
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
      font: 14px/1.6 "Microsoft YaHei UI", "PingFang SC", sans-serif;
      color: #173e42;
    }
    #name-prompt[hidden] { display: none; }
    #name-prompt .np-card {
      width: min(92vw, 380px);
      max-height: 90dvh;
      overflow: auto;
      padding: 20px 20px 16px;
      border: 1px solid #cce2dc;
      border-radius: 18px;
      background: #fcfffe;
      box-shadow: 0 18px 50px #02141f66;
      animation: npIn .22s ease-out both;
    }
    @keyframes npIn { from { opacity: 0; transform: translateY(10px) scale(.98); } to { opacity: 1; transform: none; } }
    #name-prompt h2 { margin: 0 0 6px; font-size: 19px; color: #103b3d; }
    #name-prompt p { margin: 0 0 12px; font-size: 13px; color: #527077; }
    #name-prompt input {
      width: 100%;
      box-sizing: border-box;
      padding: 11px 12px;
      border: 1px solid #b9d7d1;
      border-radius: 10px;
      background: #f1f7f6;
      color: #15343e;
      font: inherit;
      font-size: 16px;
      outline: none;
    }
    #name-prompt input:focus { border-color: #008471; box-shadow: 0 0 0 3px #23ad9624; }
    #name-prompt-error { min-height: 20px; margin-top: 5px; font-size: 12px; color: #aa3818; }
    #name-prompt .np-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px; }
    #name-prompt button {
      min-height: 38px;
      padding: 8px 14px;
      border-radius: 10px;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
      touch-action: manipulation;
    }
    #name-prompt button:hover { background: #e2f1ed; }
    #name-prompt #name-prompt-skip { color: #47666d; background: transparent; }
    #name-prompt #name-prompt-save { color: #fff; background: #006c60; }
    #name-prompt #name-prompt-save:hover { background: #00574e; }
    @media (max-height: 420px) and (orientation: landscape) {
      #name-prompt .np-card { padding: 14px 16px 12px; }
      #name-prompt p { margin-bottom: 8px; }
    }
  `;
  document.head.appendChild(style);

  function setPrompted() {
    try {
      localStorage.setItem(PROMPT_KEY, "1");
    } catch {
      // ignore
    }
  }

  function currentName() {
    const nick = document.getElementById("nick");
    if (nick && nick.value.trim()) return nick.value.trim();
    const live = document.getElementById("liveName");
    if (live && live.textContent.trim()) return live.textContent.trim();
    return `zh1z_${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`;
  }

  function showPrompt() {
    if (shown || document.getElementById("name-prompt")) return;
    shown = true;
    window.clearInterval(polling);

    const overlay = document.createElement("div");
    overlay.id = "name-prompt";
    overlay.innerHTML =
      '<form class="np-card" id="name-prompt-form" role="dialog" aria-modal="true" aria-labelledby="name-prompt-title">' +
      '<h2 id="name-prompt-title">先为自己改个名字吧</h2>' +
      '<p>输入新昵称后保存即可进入校园；不修改也可以直接用默认随机名字进入。</p>' +
      '<input id="name-prompt-input" maxlength="14" autocomplete="off" spellcheck="false" enterkeyhint="done" aria-label="昵称" aria-describedby="name-prompt-error">' +
      '<div id="name-prompt-error" role="status"></div>' +
      '<div class="np-actions">' +
      '<button type="button" id="name-prompt-skip">暂不改，直接进入</button>' +
      '<button type="submit" id="name-prompt-save">保存并进入</button>' +
      '</div></form>';
    document.body.appendChild(overlay);

    const form = overlay.querySelector("#name-prompt-form");
    const input = overlay.querySelector("#name-prompt-input");
    const error = overlay.querySelector("#name-prompt-error");
    const skip = overlay.querySelector("#name-prompt-skip");
    input.value = currentName();

    const close = () => {
      setPrompted();
      overlay.remove();
    };

    const saveName = () => {
      const value = input.value.trim();
      if (!NAME_PATTERN.test(value)) {
        error.textContent = "请输入 1–14 个中文、字母、数字或下划线";
        input.focus();
        return;
      }
      error.textContent = "";
      const nick = document.getElementById("nick");
      const renameForm = document.getElementById("rename");
      if (nick && renameForm) {
        nick.value = value;
        nick.dispatchEvent(new Event("input", { bubbles: true }));
        if (typeof renameForm.requestSubmit === "function") renameForm.requestSubmit();
        else renameForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        // 等原有改名逻辑完成校验/保存；若提示重复昵称则留在弹窗里继续修改。
        window.setTimeout(() => {
          const help = document.getElementById("nickHelp");
          const exhausted = help && help.hasAttribute("data-error") &&
            help.textContent && help.textContent.includes("已有玩家");
          if (exhausted) {
            error.textContent = "这个昵称已有玩家使用，换一个试试";
            input.focus();
            input.select();
            return;
          }
          close();
        }, 80);
      } else {
        // 极端情况下菜单尚未创建：本地保存，后续菜单创建后会读取。
        try {
          const key = "zhyz.look.v2";
          const saved = JSON.parse(localStorage.getItem(key) || "{}") || {};
          saved.name = value;
          localStorage.setItem(key, JSON.stringify(saved));
        } catch {
          // ignore
        }
        const live = document.getElementById("liveName");
        if (live) live.textContent = value;
        close();
      }
    };

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      saveName();
    });
    skip.addEventListener("click", close);
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
      event.stopPropagation();
    });

    window.setTimeout(() => {
      input.focus({ preventScroll: true });
      input.select();
    }, 60);
  }

  function gameReady() {
    const cover = document.getElementById("cover");
    const coverGone = !cover || !cover.isConnected || cover.hidden || getComputedStyle(cover).display === "none";
    return coverGone && Boolean(document.getElementById("nick") || document.getElementById("liveName"));
  }

  function startWatching() {
    if (shown) return;
    if (gameReady()) {
      window.setTimeout(showPrompt, 450);
      return;
    }
    polling = window.setInterval(() => {
      if (shown) {
        window.clearInterval(polling);
        return;
      }
      if (gameReady()) {
        window.clearInterval(polling);
        window.setTimeout(showPrompt, 450);
      }
    }, 300);
  }

  window.addEventListener("DOMContentLoaded", startWatching);
  window.setTimeout(startWatching, 0);
})();
