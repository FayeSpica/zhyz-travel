#!/usr/bin/env python3
"""Local server for the campus tour: static files + multiplayer + weapons.

It implements the small protocol already used by the V2.3 frontend on
/campus/live (JSON control messages + 11-byte binary position records), plus
new firecracker fan-out channels:

    GET  /campus/live     existing avatar / chat / emote websocket
    GET  /campus/fun      lightweight event listener websocket
    POST /api/firecracker {"name": "<online player name>"}  (legacy screen burst)
    POST /api/throw       {"name", "start", "target", "duration"}  (parabolic throw)
    POST /api/spray       {"name", "active", "start", "target"}    (water gun stream)

Usage:
    python3 server/app.py --host 0.0.0.0 --port 4173
"""

from __future__ import annotations

import argparse
import asyncio
import ipaddress
import json
import logging
import math
import re
import secrets
import signal
import struct
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web

ROOT = Path(__file__).resolve().parents[1]
SITE_DIR = ROOT / "site"
OSS_URLS_FILE = Path(__file__).resolve().with_name("oss_urls.json")
TOUR_ASSET_PATTERN = re.compile(r"^/tour-[0-9A-Za-z]+\.js$")


def load_public_asset_urls() -> dict[str, str]:
    """本地大资源路径 -> OSS 签名 URL；互联网访问时重定向过去，局域网/本地仍直出。"""
    urls: dict[str, str] = {}
    try:
        raw = json.loads(OSS_URLS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return urls
    if isinstance(raw, dict):
        for key, value in raw.items():
            if isinstance(key, str) and isinstance(value, str) and key.startswith("/"):
                urls[key] = value
    return urls


PUBLIC_ASSET_URLS = load_public_asset_urls()
TOUR_ASSET_URL = next((url for path, url in PUBLIC_ASSET_URLS.items() if TOUR_ASSET_PATTERN.match(path)), None)


def is_local_or_lan_client(request: web.Request) -> bool:
    forwarded = request.headers.get("X-Forwarded-For", "")
    raw_ip = forwarded.split(",")[0].strip() if forwarded else (request.remote or "")
    if raw_ip.startswith("[") and "]" in raw_ip:
        raw_ip = raw_ip[1:raw_ip.index("]")]
    if "%" in raw_ip:
        raw_ip = raw_ip.split("%", 1)[0]
    try:
        ip = ipaddress.ip_address(raw_ip)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return bool(ip.is_private or ip.is_loopback or ip.is_link_local)
MAX_PLAYERS = 40
# 8 种普通颜色 + 蓝精灵(polo) + 红蓝校服(track)
COLOR_COUNT = 10
NEAR_DISTANCE_M = 30.0
# 鞭炮限流：客户端按 0.5 秒一个节流，服务端留一点网络抖动余量。
THROW_COOLDOWN_S = 0.45
# 水枪广播优化：限频到 5Hz，并且喷水起点/落点相对上次广播变化不超过 0.1 米时不广播。
SPRAY_BROADCAST_INTERVAL_S = 0.2
SPRAY_MOVE_EPS_M = 0.1
# 鞭炮爆炸击退：爆炸点附近小范围玩家被弹开
BLAST_RADIUS_M = 4.0
BLAST_MAX_PUSH_M = 3.0
BLAST_PUSH_DURATION_S = 0.45
BLAST_KNOCKBACK_COOLDOWN_S = 1.0
NAME_PATTERN = re.compile(r"^[A-Za-z0-9_\u4e00-\u9fff]{1,14}$")
MOVE_STRUCT = struct.Struct("<HhhhhB")  # id, x*50, y*50, z*50, yaw*1000, air
LOG = logging.getLogger("campus")


def log(message: str, *args: Any) -> None:
    LOG.info(message, *args)


def compact_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def finite_point(value: Any) -> list[float] | None:
    """Return a small finite [x, y, z] point, or None for malformed input."""
    if not isinstance(value, (list, tuple)) or len(value) != 3:
        return None
    try:
        point = [float(component) for component in value]
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(component) and abs(component) <= 2000 for component in point):
        return None
    return [round(component, 3) for component in point]


@dataclass
class Player:
    ws: web.WebSocketResponse
    id: int
    name: str = ""
    color: int = 0
    joined: bool = False
    # Positions are stored in the compact wire units used by the page.
    x: int | None = None
    y: int | None = None
    z: int | None = None
    yaw: int = 0
    air: bool = False
    last_say: float = 0.0
    last_fire: float = 0.0
    last_rocket: float = 0.0
    last_knockback: float = 0.0
    spray_start: list[float] | None = None
    spray_target: list[float] | None = None
    spray_seen: float = 0.0
    spray_ws: bool = False
    spray_anchor_start: list[float] | None = None
    spray_anchor_target: list[float] | None = None
    spray_last_broadcast: float = 0.0
    spray_pending: tuple[list[float], list[float]] | None = None
    spray_broadcast_task: asyncio.Task | None = None

    def position(self) -> list[float] | None:
        if self.x is None or self.y is None or self.z is None:
            return None
        return [round(self.x / 50.0, 2), round(self.y / 50.0, 2), round(self.z / 50.0, 2)]

    def movement_bytes(self) -> bytes:
        return MOVE_STRUCT.pack(
            self.id,
            self.x or 0,
            self.y or 0,
            self.z or 0,
            self.yaw,
            1 if self.air else 0,
        )


class CampusHub:
    def __init__(self) -> None:
        self.clients: dict[web.WebSocketResponse, Player] = {}
        self.fun_listeners: set[web.WebSocketResponse] = set()
        self.lock = asyncio.Lock()
        self.next_id = 1
        self.last_event: dict[str, Any] | None = None
        self.blast_tasks: set[asyncio.Task] = set()

    def _new_id(self) -> int:
        used = {player.id for player in self.clients.values()}
        for _ in range(65535):
            candidate = self.next_id
            self.next_id = 1 if candidate >= 65535 else candidate + 1
            if candidate not in used:
                return candidate
        raise RuntimeError("No player ids available")

    @staticmethod
    def _valid_name(value: Any) -> bool:
        return isinstance(value, str) and bool(NAME_PATTERN.fullmatch(value))

    def _unique_name(self, requested: Any, current: Player) -> str:
        if self._valid_name(requested):
            base = requested
        else:
            base = f"玩家{current.id}"
        used = {
            player.name.casefold()
            for player in self.clients.values()
            if player.joined and player is not current and player.name
        }
        if base.casefold() not in used:
            return base
        number = 2
        while True:
            suffix = f"_{number}"
            candidate = base[: 14 - len(suffix)] + suffix
            if candidate.casefold() not in used:
                return candidate
            number += 1

    @staticmethod
    def _valid_color(value: Any) -> int:
        if isinstance(value, int) and 0 <= value < COLOR_COUNT:
            return value
        return 0

    @staticmethod
    def _joined_players(hub: "CampusHub") -> list[Player]:
        return [player for player in hub.clients.values() if player.joined]

    async def _send_text(self, ws: web.WebSocketResponse, payload: str) -> bool:
        if ws.closed:
            return False
        try:
            await ws.send_str(payload)
            return True
        except (ConnectionError, RuntimeError):
            return False

    async def _send_bytes(self, ws: web.WebSocketResponse, payload: bytes) -> bool:
        if ws.closed:
            return False
        try:
            await ws.send_bytes(payload)
            return True
        except (ConnectionError, RuntimeError):
            return False

    async def broadcast_roster(self) -> None:
        payload = compact_json(
            [
                "list",
                [[player.id, player.name, player.color] for player in self._joined_players(self)],
                MAX_PLAYERS,
            ]
        )
        for player in self._joined_players(self):
            await self._send_text(player.ws, payload)

    async def send_snapshots(self, target: Player) -> None:
        """Give a newly joined client the most recent position of everyone else."""
        for player in self._joined_players(self):
            if player is target or player.x is None:
                continue
            await self._send_bytes(target.ws, player.movement_bytes())

    async def broadcast_movement(self, sender: Player) -> None:
        payload = sender.movement_bytes()
        for player in self._joined_players(self):
            if player is not sender:
                await self._send_bytes(player.ws, payload)

    def find_by_name(self, name: str) -> Player | None:
        folded = name.casefold()
        for player in self._joined_players(self):
            if player.name.casefold() == folded:
                return player
        return None

    def is_near(self, sender: Player, recipient: Player) -> bool:
        if recipient is sender:
            return True
        if None in (sender.x, sender.z, recipient.x, recipient.z):
            return False
        return (
            math.hypot(
                (sender.x - recipient.x) / 50.0,
                (sender.z - recipient.z) / 50.0,
            )
            <= NEAR_DISTANCE_M
        )

    async def broadcast_fun(self, event: list[Any]) -> int:
        payload = compact_json(event)
        listeners = [ws for ws in list(self.fun_listeners) if not ws.closed]
        for ws in list(self.fun_listeners):
            if ws.closed:
                self.fun_listeners.discard(ws)
        if not listeners:
            return 0
        results = await asyncio.gather(*(self._send_text(ws, payload) for ws in listeners))
        delivered = 0
        for ws, ok in zip(listeners, results):
            if ok:
                delivered += 1
            else:
                self.fun_listeners.discard(ws)
        return delivered

    @staticmethod
    def _spray_moved(start: list[float], target: list[float], a_start: list[float] | None, a_target: list[float] | None) -> bool:
        if a_start is None or a_target is None:
            return True
        return (
            math.dist(start, a_start) > SPRAY_MOVE_EPS_M
            or math.dist(target, a_target) > SPRAY_MOVE_EPS_M
        )

    @staticmethod
    def _cancel_spray_task(player: Player) -> None:
        task = player.spray_broadcast_task
        player.spray_broadcast_task = None
        if task is not None and not task.done():
            task.cancel()

    def _reset_spray(self, player: Player) -> bool:
        had_spray = player.spray_start is not None
        self._cancel_spray_task(player)
        player.spray_start = None
        player.spray_target = None
        player.spray_seen = 0.0
        player.spray_ws = False
        player.spray_anchor_start = None
        player.spray_anchor_target = None
        player.spray_last_broadcast = 0.0
        player.spray_pending = None
        return had_spray

    async def _apply_spray_locked(
        self,
        player: Player,
        active: bool,
        start: list[float] | None,
        target: list[float] | None,
        via_ws: bool,
    ) -> dict[str, Any]:
        """Apply a spray start/update/stop. Must be called while holding self.lock."""
        if not active:
            had_spray = self._reset_spray(player)
            if not had_spray:
                return {"delivered": 0, "broadcast": False}
            delivered = await self.broadcast_fun(["spray", player.id, player.name, False])
            log("spray stop %s (%s)", player.name, player.id)
            return {"delivered": delivered, "broadcast": True}

        assert start is not None and target is not None
        now = time.monotonic()
        was_idle = player.spray_start is None
        player.spray_start = start
        player.spray_target = target
        player.spray_seen = now
        player.spray_ws = via_ws

        if was_idle:
            self._cancel_spray_task(player)
            player.spray_anchor_start = start
            player.spray_anchor_target = target
            player.spray_last_broadcast = now
            player.spray_pending = None
            delivered = await self.broadcast_fun(
                ["spray", player.id, player.name, True, start, target]
            )
            log("spray start %s (%s)", player.name, player.id)
            return {"delivered": delivered, "broadcast": True}

        # 与上次广播的起点/落点比较：变化不超过 0.1 米就不广播。
        if not self._spray_moved(start, target, player.spray_anchor_start, player.spray_anchor_target):
            player.spray_pending = None
            return {"delivered": 0, "broadcast": False}

        elapsed = now - player.spray_last_broadcast
        if elapsed >= SPRAY_BROADCAST_INTERVAL_S:
            player.spray_anchor_start = start
            player.spray_anchor_target = target
            player.spray_last_broadcast = now
            player.spray_pending = None
            delivered = await self.broadcast_fun(
                ["spray", player.id, player.name, True, start, target]
            )
            return {"delivered": delivered, "broadcast": True}

        # 限频：先记下最新状态，等间隔到了再补发一次最新状态。
        player.spray_pending = (start, target)
        task = player.spray_broadcast_task
        if task is None or task.done():
            delay = max(0.01, SPRAY_BROADCAST_INTERVAL_S - elapsed)
            player.spray_broadcast_task = asyncio.create_task(
                self._flush_spray_later(player, delay)
            )
        return {"delivered": 0, "broadcast": False, "queued": True}

    async def _flush_spray_later(self, player: Player, delay: float) -> None:
        try:
            await asyncio.sleep(delay)
        except asyncio.CancelledError:
            return
        async with self.lock:
            player.spray_broadcast_task = None
            if player.spray_start is None or player.spray_pending is None:
                return
            start, target = player.spray_pending
            player.spray_pending = None
            if not self._spray_moved(
                start, target, player.spray_anchor_start, player.spray_anchor_target
            ):
                return
            now = time.monotonic()
            elapsed = now - player.spray_last_broadcast
            if elapsed < SPRAY_BROADCAST_INTERVAL_S - 0.005:
                player.spray_pending = (start, target)
                player.spray_broadcast_task = asyncio.create_task(
                    self._flush_spray_later(player, max(0.01, SPRAY_BROADCAST_INTERVAL_S - elapsed))
                )
                return
            player.spray_anchor_start = start
            player.spray_anchor_target = target
            player.spray_last_broadcast = now
            await self.broadcast_fun(
                ["spray", player.id, player.name, True, start, target]
            )

    async def _leave_live_locked(self, player: Player) -> None:
        removed = self.clients.pop(player.ws, None)
        if not player.joined and removed is None:
            return
        if player.joined:
            log("live leave id=%s name=%s", player.id, player.name)
            player.joined = False
            had_spray = self._reset_spray(player)
            player.x = None
            player.y = None
            player.z = None
            player.yaw = 0
            player.air = False
            if had_spray:
                await self.broadcast_fun(["spray", player.id, player.name, False])
            await self.broadcast_roster()

    async def handle_ws(self, request: web.Request) -> web.WebSocketResponse:
        """Unified single WebSocket: live player state + weapon/fun events."""
        return await self.handle_live(request, unified=True)

    async def handle_live(self, request: web.Request, unified: bool = False) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=20, max_msg_size=8192)
        await ws.prepare(request)

        async with self.lock:
            joined_count = len(self._joined_players(self))
            if joined_count >= MAX_PLAYERS:
                await ws.close(code=4013, message=b"full")
                return ws
            if unified:
                self.fun_listeners.add(ws)
            player = Player(ws=ws, id=self._new_id())
            self.clients[ws] = player
            await self._send_text(ws, compact_json(["self", player.id]))
        log("live connected (pending) id=%s from=%s", player.id, request.remote)

        try:
            async for message in ws:
                if message.type == WSMsgType.TEXT:
                    await self.handle_live_message(player, message.data)
                elif message.type in (WSMsgType.ERROR, WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED):
                    break
        finally:
            async with self.lock:
                self.fun_listeners.discard(ws)
                removed = self.clients.pop(ws, None)
                if removed and removed.joined:
                    log("live disconnected id=%s name=%s", removed.id, removed.name)
                    had_spray = self._reset_spray(removed)
                    removed.joined = False
                    if had_spray:
                        await self.broadcast_fun(["spray", removed.id, removed.name, False])
                    await self.broadcast_roster()
            if not ws.closed:
                await ws.close()
        return ws

    async def handle_live_message(self, player: Player, raw: str) -> None:
        try:
            data = json.loads(raw)
        except (TypeError, ValueError):
            return
        if not isinstance(data, list) or not data or not isinstance(data[0], str):
            return
        command = data[0]

        if command == "leave":
            async with self.lock:
                await self._leave_live_locked(player)
            return

        if command == "join":
            requested = data[1] if len(data) > 1 else ""
            color = self._valid_color(data[2] if len(data) > 2 else 0)
            async with self.lock:
                if player.ws.closed or player.joined:
                    return
                if self.clients.get(player.ws) is not player:
                    if len(self._joined_players(self)) >= MAX_PLAYERS:
                        await self._send_text(player.ws, compact_json(["error", "full"]))
                        return
                    self.clients[player.ws] = player
                player.name = self._unique_name(requested, player)
                player.color = color
                player.joined = True
                log("live join id=%s name=%s", player.id, player.name)
                # 统一 WS 下同一条连接可能多次 join/leave，每次 join 都回传 self。
                await self._send_text(player.ws, compact_json(["self", player.id]))
                await self.broadcast_roster()
                await self.send_snapshots(player)
            return

        if command == "spray":
            if not player.joined:
                return
            if len(data) < 2 or not isinstance(data[1], bool):
                return
            active = data[1]
            if active:
                if len(data) < 4:
                    return
                start = finite_point(data[2])
                target = finite_point(data[3])
                if start is None or target is None:
                    return
            else:
                start = None
                target = None
            async with self.lock:
                await self._apply_spray_locked(player, active, start, target, via_ws=True)
            return

        if command == "throw":
            if not player.joined:
                await self._send_text(player.ws, compact_json(["throw_error", "not_joined"]))
                return
            if len(data) < 4:
                return
            start = finite_point(data[1])
            target = finite_point(data[2])
            try:
                duration = float(data[3])
            except (TypeError, ValueError):
                return
            if start is None or target is None or not math.isfinite(duration):
                await self._send_text(player.ws, compact_json(["throw_error", "bad_trajectory"]))
                return
            duration = max(0.35, min(3.0, duration))
            async with self.lock:
                now = time.monotonic()
                if now - player.last_fire < THROW_COOLDOWN_S:
                    retry = round(THROW_COOLDOWN_S - (now - player.last_fire), 2)
                    await self._send_text(
                        player.ws, compact_json(["throw_error", "cooldown", retry])
                    )
                    return
                player.last_fire = now
                variant = secrets.randbelow(4)
                event = ["throw", player.id, player.name, start, target, duration, variant]
                delivered = await self.broadcast_fun(event)
                self.last_event = {
                    "kind": "throw",
                    "at": time.time(),
                    "id": player.id,
                    "name": player.name,
                    "start": start,
                    "target": target,
                    "duration": duration,
                    "variant": variant,
                    "delivered": delivered,
                }
                log("throw %s (%s) -> %s listener(s), %.2fs", player.name, player.id, delivered, duration)
                self.schedule_blast(player.id, target, duration)
            return

        if command == "rocket":
            if not player.joined:
                await self._send_text(player.ws, compact_json(["rocket_error", "not_joined"]))
                return
            if len(data) < 4:
                return
            point = finite_point(data[1:4])
            if point is None:
                return
            async with self.lock:
                now = time.monotonic()
                if now - player.last_rocket < 0.15:
                    await self._send_text(player.ws, compact_json(["rocket_error", "cooldown"]))
                    return
                player.last_rocket = now
                variant = secrets.randbelow(4)
                event = ["rocket", player.id, player.name, point[0], point[1], point[2], variant]
                delivered = await self.broadcast_fun(event)
                self.last_event = {
                    "kind": "rocket",
                    "at": time.time(),
                    "id": player.id,
                    "name": player.name,
                    "position": point,
                    "variant": variant,
                    "delivered": delivered,
                }
                log("rocket %s (%s) at (%.1f, %.1f, %.1f) -> %s listener(s)", player.name, player.id, point[0], point[1], point[2], delivered)
            return

        if not player.joined:
            return

        if command == "move":
            if len(data) < 6:
                return
            try:
                x, y, z, yaw, air = (int(value) for value in data[1:6])
            except (TypeError, ValueError):
                return
            if not all(-32768 <= value <= 32767 for value in (x, y, z, yaw)):
                return
            async with self.lock:
                changed = (player.x, player.y, player.z, player.yaw, player.air) != (
                    x, y, z, yaw, bool(air)
                )
                player.x, player.y, player.z = x, y, z
                player.yaw = yaw
                player.air = bool(air)
                if changed:
                    await self.broadcast_movement(player)
            return

        if command == "look":
            async with self.lock:
                if len(data) > 1 and self._valid_name(data[1]):
                    player.name = self._unique_name(data[1], player)
                if len(data) > 2:
                    player.color = self._valid_color(data[2])
                await self.broadcast_roster()
            return

        if command == "say":
            if len(data) < 3:
                return
            scope = "all" if data[1] in ("near", "all") else None
            text = data[2] if isinstance(data[2], str) else ""
            text = text.strip()[:80]
            if scope is None or not text:
                return
            now = time.monotonic()
            async with self.lock:
                if now - player.last_say < 2.0:
                    await self._send_text(player.ws, compact_json(["slow"]))
                    return
                player.last_say = now
                payload = compact_json(["say", player.id, scope, text])
                for recipient in self._joined_players(self):
                    if scope == "all" or self.is_near(player, recipient):
                        await self._send_text(recipient.ws, payload)
            return

        if command == "emote":
            if len(data) < 2:
                return
            try:
                emoji = int(data[1])
            except (TypeError, ValueError):
                return
            if emoji < 0 or emoji >= 4:
                return
            payload = compact_json(["emote", player.id, emoji])
            async with self.lock:
                for recipient in self._joined_players(self):
                    await self._send_text(recipient.ws, payload)
            return

    async def _explode_later(self, thrower_id: int, target: list[float], duration: float) -> None:
        """鞭炮飞行结束后在爆炸点触发范围击退，向受影响玩家发送 knockback（不影响投掷者自己）。"""
        await asyncio.sleep(max(0.05, duration))
        async with self.lock:
            affected: list[str] = []
            now = time.monotonic()
            for player in self._joined_players(self):
                if player.id == thrower_id:
                    continue
                pos = player.position()
                if pos is None or player.ws.closed:
                    continue
                # 同一玩家 1 秒内只会被爆炸击退影响一次
                if now - player.last_knockback < BLAST_KNOCKBACK_COOLDOWN_S:
                    continue
                distance = math.dist(pos, target)
                if distance >= BLAST_RADIUS_M:
                    continue
                dx = pos[0] - target[0]
                dz = pos[2] - target[2]
                horizontal = math.hypot(dx, dz)
                if horizontal < 1e-3:
                    angle = secrets.randbelow(360) * math.pi / 180.0
                    dx, dz = math.cos(angle), math.sin(angle)
                else:
                    dx /= horizontal
                    dz /= horizontal
                push = BLAST_MAX_PUSH_M * (1.0 - distance / BLAST_RADIUS_M)
                if push < 0.05:
                    continue
                player.last_knockback = now
                await self._send_text(
                    player.ws,
                    compact_json(["knockback", round(dx, 4), round(dz, 4), round(push, 3), BLAST_PUSH_DURATION_S]),
                )
                affected.append(player.name)
            if affected:
                log("blast at (%.1f, %.1f, %.1f) knocked: %s", target[0], target[1], target[2], ", ".join(affected))

    def schedule_blast(self, thrower_id: int, target: list[float], duration: float) -> None:
        task = asyncio.create_task(self._explode_later(thrower_id, target, duration))
        self.blast_tasks.add(task)
        task.add_done_callback(self.blast_tasks.discard)

    async def announce_restart(self, grace_ms: int = 120) -> None:
        """优雅重启：通知所有在线客户端并短暂等待后以 1012 关闭 WebSocket。"""
        payload = compact_json(["restart", grace_ms])
        targets = set(self.clients.keys()) | set(self.fun_listeners)
        for ws in list(targets):
            if not ws.closed:
                await self._send_text(ws, payload)
        if grace_ms > 0:
            await asyncio.sleep(grace_ms / 1000.0)
        for ws in list(targets):
            if not ws.closed:
                try:
                    await ws.close(code=1012, message=b"restart")
                except (ConnectionError, RuntimeError):
                    pass

    async def handle_fun(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=20)
        await ws.prepare(request)
        async with self.lock:
            self.fun_listeners.add(ws)
            await self._send_text(ws, compact_json(["hello", len(self._joined_players(self))]))
            log("fun listener connected from=%s total=%s", request.remote, len(self.fun_listeners))
        try:
            async for message in ws:
                if message.type in (WSMsgType.ERROR, WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED):
                    break
                # Listeners do not need to send anything.
        finally:
            async with self.lock:
                self.fun_listeners.discard(ws)
            if not ws.closed:
                await ws.close()
        return ws

    async def api_firecracker(self, request: web.Request) -> web.Response:
        try:
            body = await request.json()
            name = str(body.get("name", "")).strip()
        except (ValueError, AttributeError, TypeError):
            return web.json_response({"ok": False, "error": "bad_json"}, status=400)

        async with self.lock:
            player = self.find_by_name(name)
            if player is None:
                return web.json_response({"ok": False, "error": "not_joined"}, status=404)
            now = time.monotonic()
            if now - player.last_fire < 1.2:
                return web.json_response(
                    {"ok": False, "error": "cooldown", "retry_after": round(1.2 - (now - player.last_fire), 2)},
                    status=429,
                )
            player.last_fire = now
            variant = secrets.randbelow(4)
            position = player.position() or [None, None, None]
            event = ["firecracker", player.id, player.name, *position, variant]
            delivered = await self.broadcast_fun(event)
            self.last_event = {
                "at": time.time(),
                "id": player.id,
                "name": player.name,
                "variant": variant,
                "delivered": delivered,
            }
            log("firecracker %s (%s) -> %s listener(s)", player.name, player.id, delivered)
            return web.json_response({"ok": True, "delivered": delivered, "variant": variant, "id": player.id})

    async def api_throw(self, request: web.Request) -> web.Response:
        """Broadcast a thrown firecracker with its start/landing points and flight time."""
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise AttributeError
            name = str(body.get("name", "")).strip()
            start = finite_point(body.get("start"))
            target = finite_point(body.get("target"))
            duration = float(body.get("duration", 1.2))
        except (ValueError, TypeError, AttributeError):
            return web.json_response({"ok": False, "error": "bad_json"}, status=400)

        if start is None or target is None or not math.isfinite(duration):
            return web.json_response({"ok": False, "error": "bad_trajectory"}, status=400)
        duration = max(0.35, min(3.0, duration))

        async with self.lock:
            player = self.find_by_name(name)
            if player is None:
                return web.json_response({"ok": False, "error": "not_joined"}, status=404)
            # 鞭炮限流：0.5 秒一个，避免瞬间大量事件导致卡顿。
            now = time.monotonic()
            if now - player.last_fire < THROW_COOLDOWN_S:
                return web.json_response(
                    {
                        "ok": False,
                        "error": "cooldown",
                        "retry_after": round(THROW_COOLDOWN_S - (now - player.last_fire), 2),
                    },
                    status=429,
                )
            player.last_fire = now
            variant = secrets.randbelow(4)
            event = ["throw", player.id, player.name, start, target, duration, variant]
            delivered = await self.broadcast_fun(event)
            self.last_event = {
                "kind": "throw",
                "at": time.time(),
                "id": player.id,
                "name": player.name,
                "start": start,
                "target": target,
                "duration": duration,
                "variant": variant,
                "delivered": delivered,
            }
            log("throw %s (%s) -> %s listener(s), %.2fs", player.name, player.id, delivered, duration)
            self.schedule_blast(player.id, target, duration)
            return web.json_response(
                {"ok": True, "delivered": delivered, "variant": variant, "id": player.id, "duration": duration}
            )

    async def api_spray(self, request: web.Request) -> web.Response:
        """Start, update or stop a player's continuous water-gun stream."""
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise AttributeError
            name = str(body.get("name", "")).strip()
            active = body.get("active")
            if not isinstance(active, bool):
                raise ValueError
            start = finite_point(body.get("start")) if active else None
            target = finite_point(body.get("target")) if active else None
        except (ValueError, TypeError, AttributeError):
            return web.json_response({"ok": False, "error": "bad_json"}, status=400)

        if active and (start is None or target is None):
            return web.json_response({"ok": False, "error": "bad_spray"}, status=400)

        async with self.lock:
            player = self.find_by_name(name)
            if player is None:
                return web.json_response({"ok": False, "error": "not_joined"}, status=404)
            result = await self._apply_spray_locked(player, active, start, target, via_ws=False)
            return web.json_response(
                {
                    "ok": True,
                    "delivered": result.get("delivered", 0),
                    "broadcast": result.get("broadcast", False),
                    "id": player.id,
                }
            )

    async def spray_watchdog(self) -> None:
        """Stop legacy HTTP streams whose client stopped heartbeating; WS streams
        are cleaned up when the player stops, leaves or disconnects."""
        while True:
            await asyncio.sleep(0.5)
            async with self.lock:
                now = time.monotonic()
                for player in self._joined_players(self):
                    if (
                        player.spray_start is not None
                        and not player.spray_ws
                        and now - player.spray_seen > 1.8
                    ):
                        self._reset_spray(player)
                        await self.broadcast_fun(["spray", player.id, player.name, False])
                        log("spray timeout %s (%s)", player.name, player.id)

    async def api_status(self, request: web.Request) -> web.Response:
        async with self.lock:
            return web.json_response(
                {
                    "ok": True,
                    "players": [
                        {
                            "id": player.id,
                            "name": player.name,
                            "color": player.color,
                            "position": player.position(),
                        }
                        for player in self._joined_players(self)
                    ],
                    "sprays": [
                        player.name for player in self._joined_players(self) if player.spray_start is not None
                    ],
                    "fun_listeners": len(self.fun_listeners),
                    "last_event": self.last_event,
                }
            )


async def index(_: web.Request) -> web.StreamResponse:
    return web.FileResponse(SITE_DIR / "index.html", headers={"Cache-Control": "no-store"})


async def deploy_config(_: web.Request) -> web.Response:
    """运行期本地配置（OSS 签名地址等），不进 Git 仓库。"""
    payload = {"ossUrls": PUBLIC_ASSET_URLS}
    return web.Response(
        text="window.__DEPLOY_CONFIG__=" + json.dumps(payload, ensure_ascii=False) + ";",
        content_type="application/javascript",
        headers={"Cache-Control": "no-store"},
    )


async def campus_model(_: web.Request) -> web.StreamResponse:
    """site/campus-*.glb is stored gzip-compressed; tell the browser to decode it."""
    return web.FileResponse(
        SITE_DIR / "large" / "campus-29745ccb16c05480.glb",
        headers={
            "Content-Type": "application/octet-stream",
            "Content-Encoding": "gzip",
            "Vary": "Accept-Encoding",
        },
    )


async def car_model(_: web.Request) -> web.StreamResponse:
    return web.FileResponse(
        SITE_DIR / "large" / "car-benchi.glb",
        headers={
            "Content-Type": "model/gltf-binary",
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    )


def make_app() -> web.Application:
    hub = CampusHub()

    @web.middleware
    async def big_assets_via_oss(request: web.Request, handler: Any) -> web.StreamResponse:
        if request.method in ("GET", "HEAD"):
            target = PUBLIC_ASSET_URLS.get(request.path)
            if target is None and TOUR_ASSET_URL and TOUR_ASSET_PATTERN.match(request.path):
                target = TOUR_ASSET_URL
            if target and not is_local_or_lan_client(request):
                raise web.HTTPFound(target)
        return await handler(request)

    @web.middleware
    async def no_cache_for_code(request: web.Request, handler: Any) -> web.StreamResponse:
        response = await handler(request)
        if request.path == "/" or request.path.endswith((".html", ".js")):
            response.headers["Cache-Control"] = "no-cache"
        return response

    app = web.Application(middlewares=[big_assets_via_oss, no_cache_for_code])
    app["hub"] = hub
    app.router.add_get("/", index)
    app.router.add_get("/deploy-config.js", deploy_config)
    app.router.add_get("/campus/ws", hub.handle_ws)
    app.router.add_get("/campus/live", hub.handle_live)
    app.router.add_get("/campus/fun", hub.handle_fun)
    app.router.add_post("/api/firecracker", hub.api_firecracker)
    app.router.add_post("/api/throw", hub.api_throw)
    app.router.add_post("/api/spray", hub.api_spray)
    app.router.add_get("/api/fun/status", hub.api_status)
    app.router.add_get("/local-assets/campus-29745ccb16c05480.glb", campus_model)
    app.router.add_get("/local-assets/car-benchi.glb", car_model)

    async def start_spray_watchdog(application: web.Application) -> None:
        application["spray_watchdog"] = asyncio.create_task(hub.spray_watchdog())

    async def stop_spray_watchdog(application: web.Application) -> None:
        task = application.get("spray_watchdog")
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

    app.on_startup.append(start_spray_watchdog)
    app.on_cleanup.append(stop_spray_watchdog)
    app.router.add_static("/", SITE_DIR)
    return app


async def serve(host: str, port: int) -> None:
    app = make_app()
    hub: CampusHub = app["hub"]
    runner = web.AppRunner(app, access_log=None, shutdown_timeout=2.0)
    await runner.setup()
    site = web.TCPSite(runner, host, port)
    await site.start()
    log("Serving %s at http://%s:%s/", SITE_DIR, host, port)

    loop = asyncio.get_running_loop()
    stop_event = asyncio.Event()
    restarting = False

    async def graceful_restart() -> None:
        nonlocal restarting
        if restarting:
            return
        restarting = True
        log("graceful restart requested; notifying clients")
        try:
            await site.stop()
        except Exception:
            pass
        try:
            await hub.announce_restart(120)
        except Exception as exc:
            log("announce_restart error: %r", exc)
        stop_event.set()

    def request_restart(*_args: Any) -> None:
        if not stop_event.is_set():
            loop.create_task(graceful_restart())

    for sig in (getattr(signal, "SIGTERM", None), getattr(signal, "SIGINT", None)):
        if sig is None:
            continue
        try:
            loop.add_signal_handler(sig, request_restart)
        except (NotImplementedError, RuntimeError, ValueError):
            try:
                signal.signal(sig, lambda *_args: loop.call_soon_threadsafe(request_restart))
            except (ValueError, OSError):
                pass

    await stop_event.wait()
    try:
        await asyncio.wait_for(runner.cleanup(), timeout=3.0)
    except Exception:
        pass
    log("myschool stopped gracefully")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0", help="Listen address (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=4173, help="Listen port (default: 4173)")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(serve(args.host, args.port))


if __name__ == "__main__":
    main()
