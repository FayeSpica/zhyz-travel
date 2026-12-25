// A restart takes precedence over wave notices, even inside the shop or menu.
(() => {
  "use strict";
  const bar = document.createElement("aside");
  bar.id = "dfRestart";
  bar.hidden = true;
  bar.setAttribute("role","alert");
  bar.setAttribute("aria-atomic","true");
  if (bar.showPopover) bar.popover = "manual";
  bar.innerHTML = `<svg width="27" height="27" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M10.3 3a2 2 0 0 1 3.4 0l9 15.4a2 2 0 0 1-1.7 3H3a2 2 0 0 1-1.7-3z"/>
    <path stroke="#281508" stroke-width="2.3" stroke-linecap="round" d="M12 9v5m0 3v.1"/></svg>
    <div><b>服务器即将重启</b><span>本局将结束，重启后请重新创建或加入房间</span></div>
    <strong aria-hidden="true"></strong><i></i>`;
  const style = document.createElement("style");
  style.textContent = `
    #dfRestart{position:fixed;inset:12px auto auto 50%;transform:translateX(-50%);margin:0;
      z-index:11000;pointer-events:none;box-sizing:border-box;width:max-content;max-width:94vw;
      padding:9px 17px 11px;overflow:hidden;border:1px solid #ffc56588;border-radius:8px;
      color:#ffca69;background:linear-gradient(110deg,#492512fa,#211914fb 65%,#352414fa);
      box-shadow:0 5px 22px #100a044f;font:600 13px/1.45 system-ui,sans-serif}
    #dfRestart:not([hidden]){display:flex;align-items:center;gap:14px}
    #dfRestart[hidden]{display:none}
    #dfRestart b{font-size:17px;letter-spacing:.06em}
    #dfRestart span{display:block;color:#fff3e3;font-weight:500}
    #dfRestart strong{font-size:26px;font-variant-numeric:tabular-nums;min-width:2em;text-align:center}
    #dfRestart i{position:absolute;left:0;right:0;bottom:0;height:3px;background:currentColor;transform-origin:left}
    #dfRestart.urgent{color:#ff917a;background:#391918fa;border-color:#ff775a}
    body:has(#dfRestart:not([hidden])) #dfScore{visibility:hidden}
    body:has(#dfRestart:not([hidden])) #dfDanger{top:87px}
    body:has(#dfRestart:not([hidden])) #dfCount{top:max(91px,16%)}
    @media(max-width:1000px){
      #dfRestart{padding:6px 10px 9px;font-size:11px}
      #dfRestart:not([hidden]){gap:7px}
      #dfRestart svg{display:none}
      #dfRestart b{font-size:15px}#dfRestart strong{font-size:21px}
    }
    @media(max-width:820px){#dfRestart{top:101px}body:has(#dfRestart:not([hidden])) #dfScore{visibility:visible}
      body:has(#dfRestart:not([hidden])) #dfCount{top:159px}}
  `;
  document.head.append(style);
  document.body.append(bar);
  const title = bar.querySelector("b"), seconds = bar.querySelector("strong"), line = bar.querySelector("i");
  let timer, deadline, duration, previous;
  function tick() {
    const left = Math.max(0, deadline - performance.now());
    const n = Math.ceil(left / 1000);
    if (n !== previous) {
      previous = n;
      bar.classList.toggle("urgent", n <= 3);
      seconds.textContent = n ? n + " 秒" : "…";
    }
    line.style.transform = "scaleX(" + left / duration + ")";
    if (!n) {
      clearInterval(timer);
      title.textContent = "服务器正在重启";
      bar.querySelector("span").textContent = "本局已结束，连接恢复后请重新选择房间";
      timer = setTimeout(() => {
        bar.querySelector("span").textContent = "连接尚未恢复，请稍后刷新页面";
      }, 12000);
    }
  }
  function show(ms) {
    if (!Number.isFinite(ms) || ms < 0) return;
    clearInterval(timer);
    previous = null;
    duration = Math.max(1, ms);
    deadline = performance.now() + ms;
    title.textContent = "服务器即将重启";
    bar.querySelector("span").textContent = "本局将结束，重启后请重新创建或加入房间";
    bar.hidden = false;
    if (bar.showPopover && !bar.matches(":popover-open")) bar.showPopover();
    timer = setInterval(tick, 100);
    tick();
  }
  function clear() {
    if (bar.hidden) return;
    clearInterval(timer);
    bar.hidePopover?.();
    bar.hidden = true;
  }
  window.__defenseRestart = {show, clear, get visible(){return !bar.hidden}};
})();
