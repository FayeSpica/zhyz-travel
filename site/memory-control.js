/*
 * 「清除本地记忆」按钮：二次确认后清除所有 zhyz.* 本地配置并刷新页面。
 */
(() => {
  "use strict";
  if (window.__memoryControlUi) return;
  window.__memoryControlUi = true;

  const style = document.createElement("style");
  style.id = "memory-control-style";
  style.textContent = `
    #memory-control-section { margin: 2px 0 4px; }
    #campusLive #clear-memory-btn {
      width: 100%;
      min-height: 34px;
      padding: 6px 10px;
      border: 1px solid #e7c3bd;
      border-radius: 9px;
      background: #fff5f3;
      color: #a33a2a;
      font-size: 12px;
      font-weight: 600;
      text-align: center;
    }
    #campusLive #clear-memory-btn:hover { background: #ffe7e2; color: #8c281b; }
    #memory-control-section .memory-hint {
      margin: 5px 0 0;
      font-size: 11px;
      color: #6e8589;
      line-height: 1.5;
    }
    #clear-memory-modal {
      position: fixed;
      inset: 0;
      z-index: 350;
      display: grid;
      place-items: center;
      padding: 16px;
      background: #061b26a6;
      backdrop-filter: blur(3px);
      -webkit-backdrop-filter: blur(3px);
      font: 14px/1.6 "Microsoft YaHei UI", "PingFang SC", sans-serif;
      color: #173e42;
    }
    #clear-memory-modal[hidden] { display: none; }
    #clear-memory-modal .cm-card {
      width: min(92vw, 360px);
      padding: 18px 18px 14px;
      border: 1px solid #e3cdc8;
      border-radius: 16px;
      background: #fffdfc;
      box-shadow: 0 18px 50px #02141f66;
    }
    #clear-memory-modal h3 { margin: 0 0 8px; font-size: 17px; color: #7c2318; }
    #clear-memory-modal p { margin: 0 0 12px; font-size: 13px; color: #5b6d70; line-height: 1.65; }
    #clear-memory-modal .cm-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
    #clear-memory-modal button {
      min-height: 36px;
      padding: 7px 14px;
      border-radius: 9px;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
      touch-action: manipulation;
    }
    #clear-memory-modal .cm-cancel { background: #eef5f3; color: #365b60; }
    #clear-memory-modal .cm-cancel:hover { background: #dfeeea; }
    #clear-memory-modal .cm-next,
    #clear-memory-modal .cm-confirm { background: #b23a2a; color: #fff; }
    #clear-memory-modal .cm-next:hover,
    #clear-memory-modal .cm-confirm:hover { background: #962b1e; }
  `;
  document.head.appendChild(style);

  let modal = null;
  let step = 1;
  let onCancel = null;
  let onNext = null;
  let onConfirm = null;

  function clearAllMemories() {
    const keys = [];
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith("zhyz.")) keys.push(key);
      }
      for (const key of keys) localStorage.removeItem(key);
    } catch {
      // ignore storage errors
    }
    return keys.length;
  }

  function closeModal() {
    if (!modal) return;
    modal.hidden = true;
  }

  function renderStep() {
    if (!modal) return;
    const title = modal.querySelector(".cm-title");
    const text = modal.querySelector(".cm-text");
    const nextBtn = modal.querySelector(".cm-next");
    const confirmBtn = modal.querySelector(".cm-confirm");
    if (step === 1) {
      title.textContent = "清除本地记忆？";
      text.textContent = "将会清除浏览器里记住的昵称、形象、移动速度、当前道具等本地配置。";
      nextBtn.hidden = false;
      confirmBtn.hidden = true;
    } else {
      title.textContent = "再次确认";
      text.textContent = "清除后将恢复默认配置并刷新页面，操作无法撤销。确定继续吗？";
      nextBtn.hidden = true;
      confirmBtn.hidden = false;
    }
  }

  function ensureModal() {
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "clear-memory-modal";
    modal.hidden = true;
    modal.innerHTML =
      '<div class="cm-card" role="dialog" aria-modal="true" aria-labelledby="cm-title">' +
      '<h3 class="cm-title" id="cm-title">清除本地记忆？</h3>' +
      '<p class="cm-text"></p>' +
      '<div class="cm-actions">' +
      '<button type="button" class="cm-cancel">取消</button>' +
      '<button type="button" class="cm-next">下一步</button>' +
      '<button type="button" class="cm-confirm" hidden>确认清除</button>' +
      '</div></div>';
    modal.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      if (event.target === modal) closeModal();
    });
    modal.addEventListener("click", (event) => event.stopPropagation());
    modal.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") closeModal();
    });
    modal.querySelector(".cm-cancel").addEventListener("click", () => {
      closeModal();
      if (onCancel) onCancel();
    });
    modal.querySelector(".cm-next").addEventListener("click", () => {
      step = 2;
      renderStep();
      if (onNext) onNext();
    });
    modal.querySelector(".cm-confirm").addEventListener("click", () => {
      const removed = clearAllMemories();
      closeModal();
      if (onConfirm) onConfirm(removed);
      window.location.reload();
    });
    document.body.appendChild(modal);
    return modal;
  }

  function openModal() {
    const el = ensureModal();
    step = 1;
    onCancel = null;
    onNext = null;
    onConfirm = null;
    renderStep();
    el.hidden = false;
  }

  function ensureSection() {
    const look = document.getElementById("look");
    if (!look) return;
    let section = document.getElementById("memory-control-section");
    if (!section) {
      section = document.createElement("div");
      section.id = "memory-control-section";
      section.innerHTML =
        '<button type="button" id="clear-memory-btn">清除本地记忆</button>' +
        '<p class="memory-hint">清除浏览器记住的昵称、形象、速度等配置（需二次确认）</p>';
      const speedSection = document.getElementById("speed-control-section");
      if (speedSection && speedSection.parentElement === look) {
        look.insertBefore(section, speedSection.nextSibling);
      } else {
        const rename = document.getElementById("rename");
        if (rename && rename.parentElement === look) look.insertBefore(section, rename);
        else look.insertBefore(section, look.firstChild);
      }
      section.querySelector("#clear-memory-btn").addEventListener("click", openModal);
    }
  }

  window.addEventListener("DOMContentLoaded", ensureSection);
  window.setInterval(ensureSection, 500);
  ensureSection();

  window.__memoryControl = { open: openModal, clearAll: clearAllMemories };
})();
