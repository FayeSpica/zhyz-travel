// Five slots share one static SVG. Switching only moves the highlight and changes the centre label.
(() => {
  "use strict";
  const slots = [0,1,2,3,4];
  const dial = document.createElement("div");
  dial.id = "defenseDial";
  dial.setAttribute("role", "status");
  dial.setAttribute("aria-atomic", "true");
  const css = document.createElement("style");
  css.textContent = `
    #defenseDial{position:fixed;z-index:53;top:47%;left:71%;pointer-events:none;user-select:none;
      width:min(29vw,48dvh,284px);aspect-ratio:1;container-type:inline-size;isolation:isolate;
      color:#ebf4ff;visibility:hidden;opacity:0;transform:translate(-50%,-50%) scale(.94);
      transition:opacity .12s ease,transform .14s ease-out,visibility .14s;font-family:system-ui,sans-serif}
    #defenseDial.show{opacity:1;visibility:visible;transform:translate(-50%,-50%)}
    #defenseDial>svg{width:100%;height:100%;filter:drop-shadow(0 3px 7px #08141f55)}
    #defenseDial .dd-sector{fill:#091722e6;stroke:#bed5df48;stroke-width:1}
    #defenseDial .dd-mark{fill:none;stroke:var(--mark);stroke-width:3;opacity:.48}
    #defenseDial .dd-icon{color:#c3d0dc}
    #defenseDial .dd-icon svg{width:204px;height:64px}
    #defenseDial .active .dd-sector{fill:#2f4b59;stroke:var(--mark);stroke-width:1.6}
    #defenseDial .active .dd-icon{color:white}
    #defenseDial .active .dd-mark{stroke-width:5;opacity:1}
    #defenseDial .dd-center{position:absolute;inset:27%;display:flex;flex-direction:column;align-items:center;
      justify-content:center;border-radius:50%;box-sizing:border-box;white-space:nowrap;font:600 6.7cqw/1.4 system-ui;
      box-shadow:inset 0 0 0 1px #c7effa50,inset 0 0 0 4px #182932;background:radial-gradient(#162c37,#08131bed)}
    #defenseDial .dd-center small{font-size:5cqw;color:var(--tint);letter-spacing:.08em}
    #defenseDial .dd-center span{font-size:4.7cqw;color:#b3c6d2;font-weight:500}
    @media(orientation:portrait){#defenseDial{top:52%;left:74%;width:min(42vw,35vh,256px)}}
    @media(prefers-reduced-motion:reduce){#defenseDial{transition:none}}
    body:not(.mode-defense) #defenseDial, body:has(dialog[open],#liveCard:not([hidden]),#tourBox.map-expanded) #defenseDial{display:none}
  `;
  document.head.append(css);
  const point = (r, degrees) => {
    const a = degrees * Math.PI / 180;
    return [120 + r * Math.sin(a), 120 - r * Math.cos(a)];
  };
  dial.innerHTML = `<svg viewBox="0 0 240 240" aria-hidden="true">${slots.map(index => {
    const angle = index * 72, a = angle - 35, b = angle + 35;
    const [x,y] = point(83, angle);
    return `<g data-index="${index}">
      <path class="dd-sector" d="M${point(112,a)}A112 112 0 0 1 ${point(112,b)}L${point(57,b)}A57 57 0 0 0 ${point(57,a)}Z"/>
      <path class="dd-mark" d="M${point(116,a)}A116 116 0 0 1 ${point(116,b)}"/>
      <g class="dd-icon" transform="translate(${x} ${y})"><g></g></g></g>`;
  }).join("")}</svg><div class="dd-center"><small></small><b></b><span></span></div>`;
  document.body.append(dial);
  const sectors = dial.querySelectorAll("[data-index]");
  let timer;
  function hide() {
    clearTimeout(timer);
    dial.classList.remove("show");
  }
  function show(index, loadout = slots) {
    if (loadout[index] == null) return;
    clearTimeout(timer);
    sectors.forEach((el, i) => {
      const k = loadout[i];
      el.classList.toggle("active", i === index);
      if (el.dataset.item === String(k)) return;
      el.dataset.item = k;
      el.style.setProperty("--mark", window.__defenseTint(k));
      const icon = el.querySelector(".dd-icon g");
      icon.setAttribute("transform", `scale(${k === 4 ? .51 : i === 0 ? .31 : .23}) translate(-102 -32)`);
      icon.innerHTML = window.__defenseIcon(k);
      // Nested SVG viewports otherwise default to the full 240×240 dial.
      icon.firstElementChild.setAttribute("width",204);
      icon.firstElementChild.setAttribute("height",64);
    });
    const item = loadout[index];
    dial.style.setProperty("--tint", window.__defenseTint(item));
    const touch = document.body.classList.contains("touchMode");
    const slot = touch ? "0" + (index + 1) : window.__keyLabel("Digit" + (index + 1));
    dial.querySelector("small").textContent = slot + " · LV " + window.__defense.level(window.__defense.self,item);
    dial.querySelector("b").textContent = window.__defense.names[item];
    dial.querySelector("span").textContent = touch ? "轻触切换" : window.__keyLabel("KeyQ") + " / 滚轮";
    dial.classList.add("show");
    timer = setTimeout(hide, 920);
  }
  window.addEventListener("blur", hide);
  window.__defenseDial = {show, hide};
})();
