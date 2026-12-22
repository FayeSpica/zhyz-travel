/*
 * 游戏内播放：每次进入游戏播放一次《检阅进行曲》前 15 秒片段。
 */
(() => {
  "use strict";
  if (window.__schoolBell) return;
  const AUDIO_URL = "/audio/jianyue-march-15s.m4a";
  const CEREMONY_TEXT = "升旗仪式到此结束，请各班有序同学返回教室";
  let ceremonyShown = false;
  let audio = null;
  let pollTimer = 0;
  let started = false;
  let entered = false;
  let pendingGesturePlay = false;
  let attempts = 0;
  let successes = 0;
  let lastError = "";
  let audioElementError = "";

  function ensureAudio() {
    if (audio) return audio;
    audio = new Audio(window.__schoolBellAudioBlob || AUDIO_URL);
    audio.preload = "auto";
    audio.volume = 0.75;
    audio.addEventListener("error", () => {
      try {
        const code = audio.error?.code;
        audioElementError = `media-error-${code ?? "unknown"}`;
      } catch {
        audioElementError = "media-error";
      }
    });
    try { audio.load(); } catch { /* ignore */ }
    return audio;
  }

  function playNow() {
    const a = ensureAudio();
    attempts += 1;
    try {
      a.pause();
      a.currentTime = 0;
    } catch {
      // ignore
    }
    let result = null;
    try {
      result = a.play();
    } catch (error) {
      lastError = String(error?.name || error);
      return null;
    }
    if (result && typeof result.then === "function") {
      result.then(() => {
        successes += 1;
        lastError = "";
        pendingGesturePlay = false;
      }).catch((error) => {
        lastError = String(error?.name || error);
        pendingGesturePlay = true;
      });
    } else {
      successes += 1;
      pendingGesturePlay = false;
    }
    return result;
  }

  function ensureNoticeStyle() {
    if (document.getElementById("ceremony-notice-style")) return;
    const style = document.createElement("style");
    style.id = "ceremony-notice-style";
    style.textContent = `
      #ceremony-notice {
        position: fixed;
        left: 50%;
        top: 20%;
        z-index: 320;
        max-width: min(92vw, 680px);
        padding: 12px 24px;
        border: 1px solid #ffd98a88;
        border-radius: 14px;
        background: rgba(10, 40, 48, .86);
        color: #fff8dd;
        box-shadow: 0 10px 35px #001a2480;
        font: 700 clamp(15px, 2.4vw, 20px)/1.5 "Microsoft YaHei UI", "PingFang SC", sans-serif;
        letter-spacing: 1px;
        text-align: center;
        pointer-events: none;
        transform: translate(-50%, -12px);
        opacity: 0;
        animation: ceremonyNotice 5s ease forwards;
        backdrop-filter: blur(3px);
        -webkit-backdrop-filter: blur(3px);
      }
      @keyframes ceremonyNotice {
        0% { opacity: 0; transform: translate(-50%, -12px) scale(.96); }
        10% { opacity: 1; transform: translate(-50%, 0) scale(1); }
        78% { opacity: 1; transform: translate(-50%, 0) scale(1); }
        100% { opacity: 0; transform: translate(-50%, -6px) scale(1); }
      }
    `;
    document.head.appendChild(style);
  }

  function showCeremonyNotice() {
    if (ceremonyShown) return;
    ceremonyShown = true;
    ensureNoticeStyle();
    const old = document.getElementById("ceremony-notice");
    if (old) old.remove();
    const notice = document.createElement("div");
    notice.id = "ceremony-notice";
    notice.setAttribute("role", "status");
    notice.textContent = CEREMONY_TEXT;
    document.body.appendChild(notice);
    window.setTimeout(() => notice.remove(), 5400);
  }

  function onFirstGesture() {
    if (!pendingGesturePlay) return;
    pendingGesturePlay = false;
    playNow();
  }
  for (const eventName of ["pointerdown", "touchstart", "keydown", "click"]) {
    window.addEventListener(eventName, onFirstGesture, { capture: true, passive: true });
  }

  function playOnEnter() {
    // 先标记为等待用户手势；如果浏览器允许自动播放，play() 成功后会自动清除
    pendingGesturePlay = true;
    playNow();
  }

  function gameReady() {
    const cover = document.getElementById("cover");
    const coverGone = !cover || !cover.isConnected || cover.hidden || getComputedStyle(cover).display === "none";
    return coverGone && Boolean(window.__campusWorld?.getPlayer?.());
  }

  function enterGame() {
    if (entered) return;
    entered = true;
    window.clearInterval(pollTimer);
    pollTimer = 0;
    showCeremonyNotice();
    playOnEnter();
    started = true;
  }

  function watchForGameStart() {
    if (entered) return;
    if (gameReady()) {
      enterGame();
      return;
    }
    pollTimer = window.setInterval(() => {
      if (entered) return;
      if (gameReady()) enterGame();
    }, 300);
  }

  function stop() {
    started = false;
    entered = false;
    pendingGesturePlay = false;
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = 0;
    }
    try { audio?.pause(); } catch { /* ignore */ }
  }

  window.addEventListener("DOMContentLoaded", watchForGameStart);
  window.setTimeout(watchForGameStart, 0);

  window.__schoolBell = {
    intervalMs: 0,
    audioUrl: AUDIO_URL,
    playNow,
    stop,
    start: watchForGameStart,
    nextIn: () => null,
    showNotice: showCeremonyNotice,
    stats: () => ({
      audioSrc: audio ? audio.src : null,
      entered,
      started,
      attempts,
      successes,
      pendingGesturePlay,
      lastError,
      audioElementError,
      paused: audio ? audio.paused : null,
      currentTime: audio ? Number(audio.currentTime.toFixed(2)) : null,
      readyState: audio ? audio.readyState : null,
    }),
  };
})();
