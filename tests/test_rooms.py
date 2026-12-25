"""Exercise the public room list and actual multiplayer socket without loading user data."""

import asyncio
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

from aiohttp import ClientSession, CookieJar, WSMsgType, web
from aiohttp.test_utils import TestClient, TestServer

from server import app


class RoomTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        hub = self.hub = object.__new__(app.CampusHub)
        hub.clients = {}
        hub.fun_listeners = set()
        hub.teams = {}
        hub.rooms = {}
        hub.admin_config = {"sessions": {}, "username": "test", "salt": "test", "passwordHash": "test"}
        hub.admin_cookie = "admin_test"
        hub.next_id = 1
        hub.lock = asyncio.Lock()
        hub.modes = {m.id: m for m in (app.FreeMode(), app.JiangshiMode(), app.DefenseMode())}
        hub._load_room_state = lambda: None
        hub._init_rooms()
        server = web.Application()
        server.router.add_get("/", app.index)
        server.router.add_get("/campus/ws", hub.handle_ws)
        server.router.add_get("/api/rooms", hub.api_rooms)
        server.router.add_get("/api/admin/status", hub.api_admin_status)
        server.router.add_get("/api/admin/online-history", hub.api_admin_online_history)
        server.router.add_post("/api/admin/defense-max-rooms", hub.api_admin_defense_max_rooms)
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

    async def connect(self, *, same_browser=False):
        if same_browser:
            ws = await self.client.ws_connect("/campus/ws")
        else:
            client = ClientSession(cookie_jar=CookieJar(unsafe=True))
            self.addAsyncCleanup(client.close)
            ws = await client.ws_connect(self.client.make_url("/campus/ws"))
            self.addAsyncCleanup(ws.close)
        await self.read_until(ws, "self")
        return ws

    async def create(self, ws, name="", *, public=None):
        command = ["room_create", name, "defense"]
        if public is not None:
            command.append(public)
        await ws.send_json(command)
        _, rid, title = await ws.receive_json(timeout=2)
        self.assertTrue(title)
        self.assertTrue(100000 <= rid <= 999999)
        return rid

    async def join(self, ws, rid):
        await ws.send_json(["join", "测试", 1, rid])
        replies = await self.read_until(ws, "gas_state")
        events = [reply[0] for reply in replies]
        self.assertLess(events.index("df_init"), events.index("list"))
        info = replies[events.index("room_info")]
        self.assertEqual(info[1:5], [rid, "defense", "守护高三楼", 6])
        self.assertEqual(info[6:], replies[events.index("room_members")][2:4])
        return replies[events.index("df_init")][2]

    async def test_appearance_reaches_teammates(self):
        actor, peer = await self.connect(), await self.connect()
        rid = await self.create(actor, public=True)
        await actor.send_json(["join", "换装", 5, rid, "polo"])
        await self.read_until(actor, "gas_state")
        await peer.send_json(["room_join", rid])
        await self.read_until(peer, "room_hint")
        await peer.send_json(["join", "队友", 1, rid])

        async def expect(color, uniform):
            entries = (await self.read_until(peer, "list"))[-1][1]
            entry = next(row for row in entries if row[1] == "换装")
            self.assertEqual((entry[2], *entry[5:]), (color, "player", "empty", uniform))

        await expect(5, "polo")
        for args, expected in (
            ([5, "track"], (5, "track")),
            ([2, "track"], (2, "track")),
            ([2, ""], (2, "")),
            ([8], (0, "polo")),
            ([9], (0, "track")),
            ([7], (7, "")),
            ([99, ["bad"]], (0, "")),
            ([True, "polo"], (0, "polo")),
        ):
            await actor.send_json(["look", "换装", *args])
            await expect(*expected)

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
        self.assertEqual((await self.rooms())[rid]["visibility"], "public")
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
        a, b = await self.create(first, public=True), await self.create(second)
        self.assertNotEqual(a, b)
        await self.join(first, a)
        await self.join(second, b)
        await first.send_json(["df_start"])
        state = (await self.read_until(first, "df_state"))[-1][1]
        self.assertEqual((state["phase"], state["wait"], state["wave"]), ("countdown", 10, 0))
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

    async def test_join_during_countdown_and_skip(self):
        host, guest = await self.connect(), await self.connect()
        rid = await self.create(host, public=True)
        await self.join(host, rid)
        await host.send_json(["df_start"])
        await self.read_until(host, "df_state")
        room = self.hub.rooms[rid]
        async with self.hub.lock:
            await self.hub.modes["defense"].tick(self.hub, room, time.monotonic(), 3.5)
        state = (await self.read_until(host, "df_state"))[-1][1]
        self.assertEqual((state["phase"], state["wait"], state["wave"]), ("countdown", 7, 0))
        joined = await self.join(guest, rid)
        self.assertEqual(joined, dict(state, towers=[]))
        self.assertFalse(room.zombies)
        await guest.send_json(["df_start"])
        for ws in (host, guest):
            fight = (await self.read_until(ws, "df_state"))[-1][1]
            self.assertEqual((fight["phase"], fight["wait"], fight["wave"]), ("fight", 0, 1))
            self.assertEqual(fight["routes"], state["routes"])
        self.assertGreater(room.mode_state["scale"], 1)

    async def test_team_can_move_and_remove_tower(self):
        host, guest = await self.connect(), await self.connect()
        rid = await self.create(host, public=True)
        state = await self.join(host, rid)
        await self.join(guest, rid)
        pos, moved = [-106.4, 0.08, -183.6], [-108.7, 2.18, -206.1]
        await host.send_json(["df_build", pos, 0, 0])
        await self.read_until(host, "df_state")
        await self.read_until(guest, "df_state")
        await guest.send_json(["df_relocate", 0, 1, pos, moved])
        self.assertEqual((await self.read_until(guest, "df_relocated"))[-1], ["df_relocated", 0])
        for ws in (host, guest):
            update = (await self.read_until(ws, "df_state"))[-1][1]
            self.assertEqual(update["towers"], [[0, 0, 1, moved]])
        await asyncio.sleep(0.18)  # Per-player construction cooldown.
        await host.send_json(["df_remove", 0, 1, pos])
        self.assertEqual((await self.read_until(host, "df_error"))[-1][0], "df_error")
        await guest.send_json(["df_remove", 0, 1, moved])
        self.assertEqual((await self.read_until(guest, "df_removed"))[-1], ["df_removed", 0])
        for ws in (host, guest):
            update = (await self.read_until(ws, "df_state"))[-1][1]
            self.assertEqual(update["towers"], [])
            self.assertEqual(update["cash"], state["cash"])

    async def test_default_supply_and_personal_loadouts(self):
        host, guest = await self.connect(), await self.connect()
        rid = await self.create(host, public=True)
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

    async def test_private_gate_reservation_and_refresh(self):
        async with self.client.get("/") as response:
            self.assertTrue(any(cookie["httponly"] for cookie in response.cookies.values()))
        host, guest = await self.connect(same_browser=True), await self.connect()
        await host.send_json(["room_create", "", "defense", "false"])
        self.assertEqual(await host.receive_json(), ["room_error", "invalid_visibility"])
        rid = await self.create(host, public=False)
        listing = (await self.rooms())[rid]
        self.assertEqual(listing["visibility"], "private")
        self.assertTrue(listing["isOwner"])
        await guest.send_json(["room_list"])
        lobby = (await guest.receive_json())[1]
        self.assertFalse(next(r for r in lobby if r["id"] == rid)["isOwner"])
        await self.join(host, rid)
        room = self.hub.rooms[rid]
        old_id = room.owner_id
        await guest.send_json(["room_join", rid])
        self.assertEqual(await guest.receive_json(), ["room_error", "private"])
        await guest.send_json(["join", "测试", 1, rid])
        self.assertEqual(await guest.receive_json(), ["error", "private"])
        await host.send_json(["room_visibility", True])
        self.assertEqual((await self.read_until(host, "room_members"))[-1][2:4], ["public", old_id])
        await guest.send_json(["room_join", rid])
        self.assertEqual(await guest.receive_json(), ["room_hint", rid])
        await host.send_json(["room_visibility", False])
        self.assertEqual((await self.read_until(host, "room_members"))[-1][2], "private")
        self.assertFalse(room.reservations)
        await guest.send_json(["join", "测试", 1, rid])
        self.assertEqual(await guest.receive_json(), ["error", "private"])
        await host.close()
        host = await self.connect(same_browser=True)
        await host.send_json(["room_join", rid])
        self.assertEqual(await host.receive_json(), ["room_hint", rid])
        await self.join(host, rid)
        self.assertNotEqual(old_id, room.owner_id)
        self.assertEqual(room.owner_id, self.hub._room_players(rid)[0].id)
        await host.send_json(["room_visibility", True])
        self.assertEqual((await self.read_until(host, "room_members"))[-1][2], "public")

    async def test_host_permissions_kick_and_room_isolation(self):
        host, guest, outsider = [await self.connect() for _ in range(3)]
        rid = await self.create(host, public=True)
        other = await self.create(outsider, public=True)
        await self.join(host, rid)
        await self.join(outsider, other)
        await self.join(guest, rid)
        members = (await self.read_until(host, "room_members"))[-1]
        owner, peer = (item[0] for item in members[4])
        self.assertEqual(members[1:4], [rid, "public", owner])
        for command in (["room_kick", owner], ["room_visibility", False]):
            await guest.send_json(command)
            self.assertEqual(await guest.receive_json(), ["room_error", "not_owner"])
        for target in (owner, True, self.hub.rooms[other].owner_id):
            await host.send_json(["room_kick", target])
            self.assertEqual(await host.receive_json(), ["room_error", "invalid_target"])
        await host.send_json(["room_visibility", 1])
        self.assertEqual(await host.receive_json(), ["room_error", "invalid_visibility"])
        await host.send_json(["room_visibility", False])
        for ws in (host, guest):
            update = (await self.read_until(ws, "room_members"))[-1]
            self.assertEqual((update[2], len(update[4])), ("private", 2))
        await host.send_json(["room_visibility", True])
        await self.read_until(host, "room_members")
        await host.send_json(["room_kick", peer])
        self.assertEqual((await self.read_until(guest, "room_kicked"))[-1], ["room_kicked", rid])
        self.assertEqual((await self.read_until(host, "room_members"))[-1][4], [[owner, "测试"]])
        await guest.send_json(["join", "测试", 1, rid])
        self.assertEqual(await guest.receive_json(), ["error", "kicked"])
        await host.send_json(["df_start"])
        await self.read_until(host, "df_state")
        for ws in (guest, outsider):
            await ws.send_json(["ping", 9])
            self.assertEqual(await ws.receive_json(), ["pong", 9])
        await self.join(guest, other)
        self.assertEqual(len(self.hub._room_players(other)), 2)

    async def test_reconnect_and_owner_handoff(self):
        host = await self.connect(same_browser=True)
        guest = await self.connect()
        rid = await self.create(host, public=True)
        await self.join(host, rid)
        await self.join(guest, rid)
        room = self.hub.rooms[rid]
        owner = room.owner_id
        await host.close()
        update = (await self.read_until(guest, "room_members"))[-1]
        self.assertIsNone(update[3])
        host = await self.connect(same_browser=True)
        await self.join(host, rid)
        self.assertIsNotNone(room.owner_id)
        self.assertNotEqual(room.owner_id, owner)
        await self.read_until(guest, "room_members")
        await host.close()
        await self.read_until(guest, "room_members")
        # Advance just the handoff timer, while keeping the room running.
        room.owner_deadline = time.monotonic() - 1
        loop = asyncio.create_task(self.hub.mode_loop())
        try:
            update = (await self.read_until(guest, "room_members"))[-1]
        finally:
            loop.cancel()
            await asyncio.gather(loop, return_exceptions=True)
        self.assertEqual(update[3], update[4][0][0])
        self.assertFalse((await self.rooms())[rid]["isOwner"])
        await guest.send_json(["room_visibility", False])
        await self.read_until(guest, "room_members")
        host = await self.connect(same_browser=True)
        await host.send_json(["join", "测试", 1, rid])
        self.assertEqual(await host.receive_json(), ["error", "private"])

    async def test_owner_loading_and_full_room_refresh(self):
        host = await self.connect(same_browser=True)
        rid = await self.create(host, public=True)
        room = self.hub.rooms[rid]
        guests = [await self.connect() for _ in range(6)]
        await self.join(guests[0], rid)
        await host.close()
        # Let the server consume the close before checking the reclaimed slot.
        for _ in range(50):
            if room.owner_id is None:
                break
            await asyncio.sleep(.01)
        self.assertIsNone(room.owner_id)
        for guest in guests[1:5]:
            await self.join(guest, rid)
        await guests[5].send_json(["room_join", rid])
        self.assertEqual(await guests[5].receive_json(), ["room_error", "full"])
        host = await self.connect(same_browser=True)
        await host.send_json(["room_join", rid])
        self.assertEqual(await host.receive_json(), ["room_hint", rid])
        self.assertGreater(room.owner_deadline - time.monotonic(), app.DEFENSE_OWNER_GRACE_S)
        await self.join(host, rid)
        self.assertIsNone(room.owner_deadline)
        self.assertEqual(len(self.hub._room_players(rid)), 6)
        await host.send_json(["room_visibility", False])
        self.assertEqual((await self.read_until(host, "room_members"))[-1][2], "private")

    async def test_restart_warns_defense_outside_chat(self):
        defense, free = await self.connect(), await self.connect()
        await self.join(defense, await self.create(defense))
        await free.send_json(["join", "漫游", 1, 0])
        await self.read_until(free, "gas_state")
        with patch.object(self.hub, "_record_chat"):
            task = asyncio.create_task(self.hub.announce_restart(grace_ms=10, announce_lead_ms=100))
            messages = await self.read_until(defense, "restart")
            others = await self.read_until(free, "restart")
            await asyncio.gather(defense.close(), free.close())
            await task
        self.assertFalse(any(event[0] == "system_say" for event in messages))
        lead = [event[1] for event in messages if event[0] == "df_restart"]
        self.assertEqual(len(lead), 1)
        self.assertTrue(0 < lead[0] <= 101)
        self.assertTrue(any(event[0] == "system_say" for event in others))
        self.assertFalse(any(event[0] == "df_restart" for event in others))

    async def test_online_history_player_counts_across_rooms(self):
        url = "/api/admin/online-history"
        async with self.client.get(url) as response:
            self.assertEqual(response.status, 401)
        for rid in [0, 1]:
            ws = await self.connect()
            await ws.send_json(["join", "同学", 1, rid])
            payload = (await self.read_until(ws, "room_info"))[-1]
            if rid:
                self.assertEqual(payload[3], "僵尸模式")
        for name in ["东", "西"]:
            ws = await self.connect()
            await self.join(ws, await self.create(ws, name))
        await self.connect()  # An open lobby socket is not a player.
        self.assertEqual(self.hub._online_counts(), (1, 1, 2))
        history = app.online_history
        with tempfile.TemporaryDirectory() as tmp, patch.object(history, "FILE", Path(tmp) / "stats.sqlite3"), \
                patch.object(self.hub, "_admin_session", return_value={"username": "test"}):
            now = int(time.time())
            t = (now // 7200 - 2) * 7200
            history.record(now - history.RETENTION - 10, (9, 9, 9))
            history.record(t, (3, 1, 0))
            history.record(t + 30, (0, 2, 7))
            history.record(t + 60, (1, 0, 1))
            history.record(now, (1, 1, 2))
            expired = now - history.RETENTION - 10
            self.assertEqual(history.query(expired, expired + 10)["points"], [])
            async with self.client.get(url + "?range=30d") as response:
                self.assertEqual(response.status, 200)
                body = await response.json()
                self.assertEqual(body["points"][0], [t + 30, 0, 2, 7])
                self.assertEqual(body["points"][-1][1:], [1, 1, 2])
            async with self.client.get(f"{url}?range=custom&start={t}&end={t+40}") as response:
                self.assertEqual(len((await response.json())["points"]), 2)
            for query in ("?range=custom&start=0&end=1", "?range=bad", "?range=custom"):
                async with self.client.get(url+query) as response:
                    self.assertEqual(response.status, 400)

    async def test_admin_room_cap_persists_without_evicting(self):
        endpoint = "/api/admin/defense-max-rooms"
        async with self.client.get("/api/admin/status") as response:
            self.assertEqual((await response.json())["defenseMaxRooms"], 5)
        async with self.client.post(endpoint, json={"defenseMaxRooms": 3}) as response:
            self.assertEqual(response.status, 401)
        clients = [await self.connect() for _ in range(6)]
        ids = [await self.create(ws) for ws in clients[:5]]
        await self.join(clients[0], ids[0])
        await clients[5].send_json(["room_create", "", "defense"])
        self.assertEqual(await clients[5].receive_json(), ["room_error", "limit"])
        with tempfile.TemporaryDirectory() as d, patch.object(app, "ADMIN_FILE", Path(d) / "admin.json"):
            # Isolate authentication, keep real validation, persistence and routes.
            with patch.object(self.hub, "_admin_session", return_value={"username": "test"}):
                for bad in (0, 65, "7", 1.5, True, None):
                    async with self.client.post(endpoint, json={"defenseMaxRooms": bad}) as response:
                        self.assertEqual(response.status, 400)
                for limit in (1, 6):
                    async with self.client.post(endpoint, json={"defenseMaxRooms": limit}) as response:
                        self.assertEqual(await response.json(), {"ok": True, "defenseMaxRooms": limit})
                    self.assertEqual(self.hub._load_admin_config()["defenseMaxRooms"], limit)
                    async with self.client.get("/api/rooms") as response:
                        self.assertEqual((await response.json())["defenseMaxRooms"], limit)
                    self.assertEqual(len(self.hub._room_players(ids[0])), 1)
                    self.assertTrue(all(rid in self.hub.rooms for rid in ids))
                await self.create(clients[5])
