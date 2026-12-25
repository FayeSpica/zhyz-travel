// Measure the three parallel GLB streams in published bytes. Browsers expose
// decoded bytes to readers, even for the gzip-compressed campus model.
(() => {
  "use strict";
  const sizes = window.__DEPLOY_CONFIG__?.assets?.models;
  const cover = document.getElementById("cover");
  const decoded = Number(cover.dataset.bytes);
  if (!cover.dataset.model || !(decoded > 0) || !["campus","car","ice"].every(k => sizes?.[k] > 0)) return;
  const eta = document.getElementById("loadEta");
  const state = document.getElementById("loadState");
  const progress = document.getElementById("progress");
  const loaded = {campus:0, car:0, ice:0};
  const pending = new Set(Object.keys(loaded));
  const total = sizes.campus + sizes.car + sizes.ice;
  const samples = [];
  let lastChange, timer, building = false;
  function duration(seconds) {
    const s = Math.max(1, Math.ceil(seconds));
    if (s < 60) return s + " 秒";
    return Math.floor(s / 60) + " 分" + (s % 60 ? " " + s % 60 + " 秒" : "");
  }
  function paint() {
    if (!pending.size) return stop();
    const now = performance.now();
    const bytes = loaded.campus + loaded.car + loaded.ice;
    if (!samples.length || bytes !== samples.at(-1).bytes) lastChange = now;
    samples.push({now, bytes});
    while (samples.length > 1 && now - samples[1].now >= 4500) samples.shift();
    const elapsed = now - samples[0].now;
    const rate = elapsed > 0 ? (bytes - samples[0].bytes) * 1000 / elapsed : 0;
    const percent = Math.min(99, Math.floor(100 * bytes / total));
    if (!building) {
      progress.value = percent * .85;
      state.textContent = "正在下载模型　" + percent + "%　" +
        (bytes / 1e6).toFixed(1) + " / " + (total / 1e6).toFixed(1) + " MB";
    }
    eta.hidden = false;
    if (now - lastChange >= 4000) eta.textContent = "正在等待网络响应…";
    else if (elapsed < 800 || !rate) eta.textContent = "正在估算剩余时间…";
    else {
      const speed = rate >= 1e6 ? (rate / 1e6).toFixed(1) + " MB/s" : Math.ceil(rate / 1000) + " KB/s";
      eta.textContent = "下载预计还需 " + duration((total - bytes) / rate) + "　·　" + speed;
    }
  }
  function stop() {
    clearInterval(timer);
    eta.hidden = true;
    eta.textContent = "";
  }
  function finish(key) {
    loaded[key] = sizes[key];
    pending.delete(key);
    if (!pending.size) stop();
  }
  async function read(response, key) {
    const expected = key === "campus" ? decoded : sizes[key];
    if (!response.body?.getReader) {
      const data = await response.arrayBuffer();
      if (data.byteLength !== expected) throw Error("Incomplete " + key + " model");
      finish(key);
      return data;
    }
    const reader = response.body.getReader();
    const data = new Uint8Array(expected);
    let offset = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      data.set(value, offset);
      offset += value.byteLength;
      loaded[key] = sizes[key] * offset / expected;
    }
    if (offset !== expected) throw Error("Incomplete " + key + " model");
    finish(key);
    return data.buffer;
  }
  window.__campusLoad = {
    read, stop, skip:finish,
    start() { paint(); timer = setInterval(paint, 400); },
    building() { building = true; }
  };
})();
