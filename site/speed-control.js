/*
 * 移动速度滑动条：玩家可在「我的奶娃」菜单里手动调节人物/汽车移动速度倍率。
 * 倍率保存到 localStorage，通过 window.__campusMoveSpeed 生效。
 */
(() => {
  "use strict";
  if (window.__speedControlUi) return;
  window.__speedControlUi = true;

  const STORAGE_KEY = "zhyz.moveSpeed.v1";
  const MIN_SCALE = 0.1;
  const MAX_SCALE = 2.0;
  const DEFAULT_SCALE = 1.0;

  const style = document.createElement("style");
  style.id = "speed-control-style";
  style.textContent = `
    #speed-control-section { margin-bottom: 4px; }
    #speed-control-section > label {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin: 12px 0 7px;
      font-weight: 600;
    }
    #speed-control-section .speed-value {
      color: #006c60;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    #speed-row { display: flex; align-items: center; gap: 8px; }
    #campusLive #speed-range {
      flex: 1;
      width: auto;
      min-width: 0;
      height: 28px;
      padding: 0;
      margin: 0;
      border: 0;
      background: transparent;
      accent-color: #006c60;
      cursor: pointer;
    }
    #campusLive #speed-reset {
      min-height: 32px;
      padding: 4px 10px;
      border: 1px solid #dae8e6;
      border-radius: 9px;
      background: #f1f7f6;
      color: #07574d;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }
    #campusLive #speed-reset:hover { background: #dff3ee; color: #00645a; }
  `;
  document.head.appendChild(style);

  function clamp(v) {
    return Math.max(MIN_SCALE, Math.min(MAX_SCALE, v));
  }

  function formatScale(v) {
    return `${Number(v.toFixed(2))}×`;
  }

  function loadScale() {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= MIN_SCALE && saved <= MAX_SCALE) return clamp(saved);
    } catch {
      // ignore
    }
    const current = Number(window.__campusMoveSpeed);
    if (Number.isFinite(current) && current >= MIN_SCALE && current <= MAX_SCALE) return current;
    return DEFAULT_SCALE;
  }

  function applyScale(scale, save = true) {
    const value = clamp(Number.isFinite(scale) ? scale : DEFAULT_SCALE);
    window.__campusMoveSpeed = value;
    const range = document.getElementById("speed-range");
    const label = document.getElementById("speed-value");
    if (range && Number(range.value) !== value) range.value = String(value);
    if (label) label.textContent = formatScale(value);
    if (save) {
      try { localStorage.setItem(STORAGE_KEY, String(value)); } catch { /* ignore */ }
    }
    return value;
  }

  function ensureSection() {
    const look = document.getElementById("look");
    if (!look) return;
    let section = document.getElementById("speed-control-section");
    if (!section) {
      section = document.createElement("div");
      section.id = "speed-control-section";
      section.innerHTML =
        '<label for="speed-range">移动速度 <span class="speed-value" id="speed-value">1×</span></label>' +
        '<div id="speed-row">' +
        '<input id="speed-range" type="range" min="0.1" max="2" step="0.05" value="1" aria-label="移动速度倍率">' +
        '<button type="button" id="speed-reset">重置</button>' +
        '</div>';
      const carSection = document.getElementById("car-look-section");
      if (carSection && carSection.parentElement === look) {
        look.insertBefore(section, carSection.nextSibling);
      } else {
        look.insertBefore(section, look.firstChild);
      }
      const range = section.querySelector("#speed-range");
      const reset = section.querySelector("#speed-reset");
      range.addEventListener("input", () => applyScale(Number(range.value)));
      range.addEventListener("change", () => applyScale(Number(range.value)));
      reset.addEventListener("click", () => applyScale(DEFAULT_SCALE));
    }
    applyScale(loadScale(), false);
  }

  window.addEventListener("DOMContentLoaded", ensureSection);
  window.setInterval(ensureSection, 500);
  ensureSection();

  window.__speedControl = {
    get: () => Number(window.__campusMoveSpeed) || DEFAULT_SCALE,
    set: (v) => applyScale(Number(v), true),
  };
})();
