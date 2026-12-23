/*
 * 课表铃声系统：
 * - 服务端广播 bell 事件 → 播铃 + 弹提示
 * - HUD 显示当前时段 + 倒计时
 * - 大课间播放检阅进行曲（原升旗音乐）
 * - 本地兜底：断网时仍按课表响铃
 */
(() => {
  "use strict";
  if (window.__schoolBell) return;

  const AUDIO_URL = "/audio/jianyue-march-15s.m4a";
  let schedule = null;
  let audio = null;
  let net = null;
  let localLastKey = "";
  let pendingGesture = false;

  // ── 音频 ──
  function ensureAudio() {
    if (audio) return audio;
    audio = new Audio(window.__schoolBellAudioBlob || AUDIO_URL);
    audio.preload = "auto";
    audio.volume = 0.75;
    try { audio.load(); } catch (e) {}
    return audio;
  }
  function playBell() {
    const a = ensureAudio();
    try { a.pause(); a.currentTime = 0; } catch (e) {}
    const p = a.play();
    if (p && p.catch) p.catch(() => { pendingGesture = true; });
    else pendingGesture = false;
  }
  function onGesture() {
    if (!pendingGesture) return;
    pendingGesture = false;
    playBell();
  }
  for (const ev of ["pointerdown", "touchstart", "keydown", "click"])
    window.addEventListener(ev, onGesture, { capture: true, passive: true });

  // ── 弹窗提示 ──
  function ensureStyle() {
    if (document.getElementById("bell-notice-style")) return;
    const s = document.createElement("style");
    s.id = "bell-notice-style";
    s.textContent = `
      #bell-notice {
        position:fixed; left:50%; top:12%; z-index:330;
        max-width:min(92vw,520px); padding:16px 28px;
        border-radius:16px; text-align:center; pointer-events:auto;
        font:700 clamp(15px,2.4vw,20px)/1.6 "Microsoft YaHei UI","PingFang SC",sans-serif;
        letter-spacing:1px; backdrop-filter:blur(6px); -webkit-backdrop-filter:blur(6px);
        box-shadow:0 12px 40px #001a2460; transform:translate(-50%,-10px);
        opacity:0; animation:bellPop 8s ease forwards; cursor:pointer;
      }
      #bell-notice.bell-class { background:rgba(8,50,80,.9); border:1px solid #4db8e888; color:#e8f7ff; }
      #bell-notice.bell-break { background:rgba(10,60,40,.9); border:1px solid #6dd89888; color:#e8fff2; }
      #bell-notice .bell-sub { font-size:13px; font-weight:400; opacity:.75; margin-top:4px; }
      @keyframes bellPop {
        0%{opacity:0;transform:translate(-50%,-10px) scale(.95)}
        6%{opacity:1;transform:translate(-50%,0) scale(1)}
        85%{opacity:1;transform:translate(-50%,0) scale(1)}
        100%{opacity:0;transform:translate(-50%,-6px) scale(1)}
      }
    `;
    document.head.appendChild(s);
  }

  function showNotice(type, name, nextName, music) {
    ensureStyle();
    const old = document.getElementById("bell-notice");
    if (old) old.remove();
    const el = document.createElement("div");
    el.id = "bell-notice";
    const isBreak = type === "class_end" || music === "ceremony";
    el.className = isBreak ? "bell-break" : "bell-class";
    let icon, title, sub;
    if (music === "ceremony") {
      icon = "🏃"; title = "大课间到了！";
      sub = "出去跑操吧 · " + name;
    } else if (type === "class_start") {
      icon = "🔔"; title = "上课了！";
      sub = name + (nextName ? " · 下一节：" + nextName : "");
    } else {
      icon = "🎉"; title = "下课了！";
      sub = name + " 结束" + (nextName ? " · 下一节：" + nextName : " · 休息一下吧");
    }
    el.innerHTML = `<div>${icon} ${title}</div><div class="bell-sub">${sub}</div>`;
    el.onclick = () => el.remove();
    document.body.appendChild(el);
    setTimeout(() => { if (el.isConnected) el.remove(); }, 8200);
  }


  // ── 本地兜底课表检查 ──
  function localCheck() {
    if (!schedule) return;
    const now = new Date();
    if (schedule.weekdays_only && now.getDay() >= 6) return;
    const hm = now.getHours() * 60 + now.getMinutes();
    const periods = schedule.periods || [];
    for (let i = 0; i < periods.length; i++) {
      const p = periods[i];
      if (p.type === "silent") continue;
      const [sh, sm] = p.start.split(":").map(Number);
      const s = sh * 60 + sm;
      if (hm === s && now.getSeconds() < 12) {
        const key = now.toDateString() + ":" + p.name + ":start";
        if (key !== localLastKey) {
          localLastKey = key;
          const next = periods[i + 1];
          playBell();
          showNotice("class_start", p.name, next ? next.name : "", p.music || "");
        }
      }
    }
  }

  // ── 网络 ──
  function getNet() {
    if (!net && window.__campusNet) {
      net = window.__campusNet.connect("fun");
      net.onmessage = (ev) => {
        try {
          const d = JSON.parse(ev.data);
          if (Array.isArray(d) && d[0] === "bell") {
            playBell();
            showNotice(d[1], d[2], d[3], d[4] || "");
          }
        } catch (e) {}
      };
    }
    return net;
  }

  // ── 初始化 ──
  async function init() {
    ensureStyle();
    try {
      const r = await fetch("/api/schedule");
      if (r.ok) schedule = await r.json();
    } catch (e) {}
    if (!schedule) schedule = { periods: [], weekdays_only: true };
    setInterval(localCheck, 5000);
    getNet();
    setInterval(getNet, 2000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.__schoolBell = {
    playNow: playBell,
    showNotice,
    schedule: () => schedule,
    stop() {},
  };
})();
