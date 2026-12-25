/*
 * 校园联机统一 WebSocket 连接管理。
 *
 * 页面只建立一条到 /campus/ws 的 WebSocket 连接：
 *   - 漫游主逻辑用 connect("live") 获取一个“虚拟 WebSocket”，负责 join/move/聊天/表情
 *   - 鞭炮/水枪用 connect("fun") 获取另一个虚拟 WebSocket，共用底层连接收发 spray/throw
 * 两个虚拟连接都兼容原生 WebSocket 的常用接口（readyState/binaryType/send/close/on*）。
 * live 连接关闭时会发送 ["leave"]，避免和 fun 监听共用连接时残留“在线玩家”。
 */
(() => {
  "use strict";
  if (window.__campusNet) return;

  const CONNECTING = 0;
  const OPEN = 1;
  const CLOSED = 3;
  let socket = null;
  const handles = new Set();

  function wsUrl() {
    return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/campus/ws`;
  }

  function nextTick(fn) {
    window.setTimeout(fn, 0);
  }

  function failHandle(handle, code = 1006, reason = "") {
    if (handle.__closed) return;
    handle.__closed = true;
    handle.readyState = CLOSED;
    handles.delete(handle);
    try {
      handle.onerror?.({});
    } catch {
      // ignore
    }
    try {
      handle.onclose?.({ code, reason, wasClean: false });
    } catch {
      // ignore
    }
  }

  function ensureSocket(handle) {
    if (!/^https?:$/.test(location.protocol)) {
      nextTick(() => failHandle(handle));
      return;
    }
    if (!socket || socket.readyState === WebSocket.CLOSING || socket.readyState === WebSocket.CLOSED) {
      try {
        socket = new WebSocket(wsUrl());
        socket.binaryType = "arraybuffer";
        socket.onopen = () => {
          for (const h of [...handles]) {
            if (h.__closed) continue;
            h.readyState = OPEN;
            nextTick(() => {
              if (!h.__closed && h.readyState === OPEN) {
                try {
                  h.onopen?.({});
                } catch (error) {
                  console.warn("campus net onopen error", error);
                }
              }
            });
          }
        };
        socket.onmessage = (event) => {
          if (typeof event.data === "string" && event.data.indexOf('["restart"') === 0) {
            try {
              const payload = JSON.parse(event.data);
              if (Array.isArray(payload) && payload[0] === "restart") {
                window.__campusRestartHintUntil = Date.now() + 6000;
              }
            } catch {
              // ignore malformed restart notice
            }
          }
          if (typeof event.data === "string" && /^\["(?:room_info|room_hint|room_created|room_members|room_kicked|room_error|error)"/.test(event.data)) {
            window.dispatchEvent(new CustomEvent("campus-room-reply", {detail:JSON.parse(event.data)}));
          }
          for (const h of [...handles]) {
            if (h.__closed) continue;
            try {
              h.onmessage?.({ data: event.data });
            } catch (error) {
              console.warn("campus net message handler error", error);
            }
          }
        };
        socket.onerror = (event) => {
          for (const h of [...handles]) {
            if (h.__closed) continue;
            try {
              h.onerror?.(event);
            } catch {
              // ignore
            }
          }
        };
        socket.onclose = (event) => {
          if (event.code === 1012) {
            window.__campusRestartHintUntil = Date.now() + 6000;
          }
          socket = null;
          const closedHandles = [...handles];
          handles.clear();
          for (const h of closedHandles) {
            if (h.__closed) continue;
            h.__closed = true;
            h.readyState = CLOSED;
            try {
              h.onclose?.({ code: event.code, reason: event.reason, wasClean: event.wasClean });
            } catch (error) {
              console.warn("campus net close handler error", error);
            }
          }
        };
      } catch {
        nextTick(() => failHandle(handle));
        return;
      }
    } else if (socket.readyState === WebSocket.OPEN) {
      handle.readyState = OPEN;
      nextTick(() => {
        if (!handle.__closed && handle.readyState === OPEN) {
          try {
            handle.onopen?.({});
          } catch {
            // ignore
          }
        }
      });
    }
    // CONNECTING 状态的 handle 会等到底层 socket.onopen 统一触发。
  }

  function connect(role = "fun") {
    const handle = {
      role,
      readyState: CONNECTING,
      binaryType: "arraybuffer",
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
      __closed: false,
      send(data) {
        if (handle.__closed || handle.readyState !== OPEN) return false;
        if (!socket || socket.readyState !== WebSocket.OPEN) return false;
        if (socket.bufferedAmount > 65536) return false;
        try {
          socket.send(data);
          return true;
        } catch {
          return false;
        }
      },
      close() {
        if (handle.__closed) return;
        handle.__closed = true;
        handle.readyState = CLOSED;
        handles.delete(handle);
        if (role === "live" && socket && socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify(["leave"]));
          } catch {
            // ignore
          }
        }
        if (handles.size === 0 && socket) {
          const current = socket;
          socket = null;
          try {
            current.close(1000);
          } catch {
            // ignore
          }
        }
      },
    };
    Object.defineProperty(handle, "bufferedAmount", {
      enumerable: true,
      get() {
        return socket ? socket.bufferedAmount : 0;
      },
    });
    handles.add(handle);
    ensureSocket(handle);
    return handle;
  }

  window.__campusNet = {
    connect,
    // 游戏已经启动时复用其 live 句柄，切房时不要额外建立会在关闭时发 leave 的句柄。
    switchRoom(id, name, color, uniform) {
      const live = [...handles].find(h => h.role === "live" && h.readyState === OPEN);
      return !!live && live.send('["leave"]') && live.send(JSON.stringify(["join", name, color, id, uniform]));
    },
    isOpen: () => Boolean(socket && socket.readyState === WebSocket.OPEN),
  };
})();
