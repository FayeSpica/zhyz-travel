"""Exercise the public room list and actual multiplayer socket without loading user data."""

import asyncio
import json
import time
import unittest

from aiohttp import WSMsgType, web
from aiohttp.test_utils import TestClient, TestServer

from server import app


class RoomTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        hub = self.hub = object.__new__(app.CampusHub)
        hub.clients = {}
        hub.fun_listeners = set()
        hub.teams = {}
        hub.rooms = {}
        hub.next_id = 1
        hub.lock = asyncio.Lock()
        hub.modes = {m.id: m for m in (app.FreeMode(), app.JiangshiMode(), app.DefenseMode())}
        hub._load_room_state = lambda: None
        hub._init_rooms()
        server = web.Application()
        server.router.add_get("/campus/ws", hub.handle_ws)
        server.router.add_get("/api/rooms", hub.api_rooms)
        self.client = TestClient(TestServer(server))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)

    async def rooms(self):
        async with self.client.get("/api/rooms") as response:
            body = await response.json()
            self.assertTrue(body["defenseRoomsEnabled"])
            self.assertFalse(body["roomsEnabled"])
            return {r["id"]: r for r in body["rooms"]}

    async def read_until(self, ws, event):
        replies = []
        while True:
            packet = await ws.receive(timeout=2)
            if packet.type == WSMsgType.BINARY:
                continue
            self.assertEqual(packet.type, WSMsgType.TEXT)
            replies.append(json.loads(packet.data))
            if replies[-1][0] == event:
                return replies

    async def connect(self):
        ws = await self.client.ws_connect("/campus/ws")
        await self.read_until(ws, "self")
        return ws

    async def create(self, ws, name=""):
        await ws.send_json(["room_create", name, "defense"])
        _, rid, title = await ws.receive_json(timeout=2)
        self.assertTrue(title)
        self.assertTrue(100000 <= rid <= 999999)
        return rid

    async def join(self, ws, rid):
        await ws.send_json(["join", "测试", 1, rid])
        replies = await self.read_until(ws, "gas_state")
        events = [reply[0] for reply in replies]
        self.assertLess(events.index("df_init"), events.index("list"))
        self.assertEqual(replies[events.index("room_info")][1:5], [rid, "defense", "校园守晶", 6])
        return replies[events.index("df_init")][2]

    async def test_defense_only(self):
        self.assertEqual(set(await self.rooms()), {0, 1})
        ws = await self.connect()
        for command, reply in (
            (["join", "测试", 1, 2], ["error", "bad_room"]),
            (["room_create", "自由房间"], ["room_error", "disabled"]),
            (["room_create", "a<>", "defense"], ["room_error", "invalid_name"]),
            (["room_join", 183731], ["room_error", "not_found"]),
        ):
            await ws.send_json(command)
            self.assertEqual(await ws.receive_json(timeout=2), reply)
        rid = await self.create(ws, "南门小队")
        room = (await self.rooms())[rid]
        self.assertEqual((room["name"], room["online"], room["loading"]), ("南门小队", 0, 1))
        self.assertFalse(self.hub.rooms[rid].mode_state)
        await self.join(ws, rid)
        self.assertEqual((await self.rooms())[rid]["loading"], 0)

    async def test_loading_reserves_seats(self):
        sockets = [await self.connect() for _ in range(7)]
        rid = await self.create(sockets[0])
        for ws in sockets[1:6]:
            await ws.send_json(["room_join", rid])
            self.assertEqual(await ws.receive_json(timeout=2), ["room_hint", rid])
        self.assertEqual((await self.rooms())[rid]["loading"], 6)
        await sockets[6].send_json(["room_join", rid])
        self.assertEqual(await sockets[6].receive_json(timeout=2), ["room_error", "full"])
        await sockets[6].send_json(["join", "测试", 1, rid])
        self.assertEqual(await sockets[6].receive_json(timeout=2), ["error", "full"])
        await self.join(sockets[0], rid)
        self.hub._expire_defense_rooms_locked(time.monotonic() + app.DEFENSE_SEAT_S + 1)
        await self.join(sockets[6], rid)
        self.assertEqual((await self.rooms())[rid]["online"], 2)

    async def test_independent_worlds_resume_and_expire(self):
        first, second, friend = await self.connect(), await self.connect(), await self.connect()
        a, b = await self.create(first), await self.create(second)
        self.assertNotEqual(a, b)
        await self.join(first, a)
        await self.join(second, b)
        await first.send_json(["df_start"])
        await self.read_until(first, "df_state")
        room = self.hub.rooms[a]
        async with self.hub.lock:
            await self.hub.modes["defense"].tick(self.hub, room, time.monotonic(), 0.1)
        self.assertTrue(room.zombies)
        self.assertFalse(self.hub.rooms[b].zombies)
        self.assertEqual(self.hub.rooms[b].mode_state["phase"], "ready")
        # Other room gets neither a defense event nor a foreign roster.
        await second.send_json(["ping", 42])
        self.assertEqual(await second.receive_json(timeout=2), ["pong", 42])
        self.assertEqual((await self.join(friend, a))["wave"], 1)
        for ws in (first, friend):
            await ws.send_json(["leave"])
            await ws.send_json(["ping", 42])
            await self.read_until(ws, "pong")
        self.assertIsNotNone(room.empty_since)
        self.assertEqual((await self.join(first, a))["phase"], "fight")
        self.assertIsNone(room.empty_since)
        await first.send_json(["leave"])
        await first.send_json(["ping", 42])
        await self.read_until(first, "pong")
        self.hub._expire_defense_rooms_locked(time.monotonic() + app.ROOM_IDLE_DESTROY_S + 1)
        self.assertEqual(set(await self.rooms()), {0, 1, b})

    async def test_default_supply_and_personal_loadouts(self):
        host, guest = await self.connect(), await self.connect()
        rid = await self.create(host)
        state = await self.join(host, rid)
        self.assertTrue(state["unlimited"])
        await host.send_json(["df_buy", 0, 9])
        self.assertEqual(
            (await self.read_until(host, "df_loadout"))[-1], ["df_loadout", [9, 1, 2, 3, 4], [0, 1, 2, 9]]
        )
        joined = await self.join(guest, rid)
        self.assertTrue(joined["unlimited"])
        self.assertEqual(joined["cash"], state["cash"])
        await guest.send_json(["df_buy", 2, 5])
        self.assertEqual(
            (await self.read_until(guest, "df_loadout"))[-1], ["df_loadout", [0, 1, 5, 3, 4], [0, 1, 2, 5]]
        )
