"""Run from repository root with python -m unittest discover -s tests."""

import asyncio
import json
import math
import unittest
from unittest.mock import AsyncMock

from server import app, stairs
from server import defense as df


async def noop(*args, **kwargs):
    pass


def setup(rid):
    hub = object.__new__(app.CampusHub)
    hub.lock = asyncio.Lock()
    hub.admin_config = {}
    hub.modes = {"defense": app.DefenseMode(), "jiangshi": app.JiangshiMode()}
    room = app.Room(rid, "test", "defense" if rid == 2 else "jiangshi")
    hub.rooms = {rid: room, 0: app.Room(0, "free", "free")}
    player = app.Player(object(), 1, name="test", room_id=rid, joined=True)
    hub.clients = {player.ws: player}
    hub.broadcast_fun = hub.broadcast_roster = hub._send_text = noop
    hub._save_room_state_locked = lambda: None
    hub._broadcast_jiangshi_state_locked = noop
    return hub, room, player


def put(player, pos):
    player.x, player.y, player.z = (round(v * 50) for v in pos)


class ClimbTests(unittest.IsolatedAsyncioTestCase):
    async def test_bridge(self):
        hub, r, p = setup(1)
        hub._zombie_target_count = lambda online, cfg: 1
        hub._send_text = AsyncMock()
        hub._pick_zombie_spawn_point = lambda *args: (-106, 0.12, 183)
        z = hub._spawn_zombie_locked(r, 1)
        z.update(type="normal")
        put(p, (-106, 4.07, 183))
        for i in range(220):
            previous = df.position(z)
            await hub._jiangshi_tick_locked(r, 10 + i * 0.1, 0.1)
            self.assertLess(math.dist(previous, df.position(z)), 0.38)
            if hub._send_text.await_count:
                self.assertEqual(json.loads(hub._send_text.call_args.args[1])[0], "zombie_attack")
                self.assertGreater(z["y"], 2.85)
                break
        else:
            self.fail("did not climb to the bridge")
        put(p, (-106, 0.12, 183))
        for i in range(160):
            await hub._jiangshi_tick_locked(r, 40 + i * 0.1, 0.1)
        self.assertNotIn("_stairs", z)
        self.assertLess(z["y"], 1)

    async def test_slam_and_limit(self):
        hub, r, p = setup(1)
        q = app.Player(object(), 2, name="upper", room_id=1, joined=True)
        hub._send_text = AsyncMock()
        z = {"id": 64001, "name": "tank", "type": "tank", "x": -106, "y": 0.1, "z": 183}
        await hub._zombie_slam_locked(
            r, z, hub._zombie_config(), [p, q], {1: [-106, 0.1, 183], 2: [-106, 4.07, 183]}, 1.8
        )
        self.assertEqual(hub._send_text.await_count, 2)
        self.assertEqual({json.loads(a.args[1])[3] for a in hub._send_text.call_args_list}, {1})
        mobs = [dict(z, id=i) for i in range(10)]
        goal = stairs.nearest([-106, 4.07, 200])
        for t in range(5):
            assignments = stairs.assign(mobs, {1: goal}, app._NAV_GRID, t, 28)
            self.assertEqual(len(assignments), min(t + 1, 2))
        for gate in stairs.GATES:
            self.assertTrue(app._nav_walkable(gate[0], gate[2]))


class DefenseTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.h, self.r, self.p = setup(2)
        self.m = self.h.modes["defense"]
        await self.m.on_join(self.h, self.r, self.p)
        self.s = self.r.mode_state

    async def cmd(self, *args):
        self.p.mode_stats["action"] = 0
        await self.m.handle_command(self.h, self.r, self.p, list(args))

    async def test_road(self):
        self.assertEqual(df.sample(0)[0], [-77.2, 0.08, 291.96])
        self.assertEqual(df.sample(df.END)[0], [-106.64, 2.18, -211.4])
        for i in range(int(df.LENGTHS[-3] * 4)):
            x, _y, z = df.sample(i / 4)[0]
            self.assertTrue(app._nav_walkable(x, z), (i, x, z))

    async def test_cooperation_and_bounds(self):
        await self.cmd("df_build", 4, 0, 0)
        await self.cmd("df_build", 4, 0, 0)  # stale purchase
        await self.cmd("df_build", -1, 0, 0)
        await self.cmd("df_build", 6, 2, 0)  # insufficient
        self.assertEqual(self.s["cash"], 85)
        await self.cmd("df_build", 4, 0, 1)
        self.assertEqual(self.s["cash"], 0)
        self.h._send_text = AsyncMock()
        q = app.Player(object(), 2, name="joiner", room_id=2, joined=True)
        self.h.clients[q.ws] = q
        await self.m.on_join(self.h, self.r, q)
        init = json.loads(self.h._send_text.call_args.args[1])
        self.assertEqual(init[2]["towers"], [[4, 0, 2]])
        self.assertEqual(init[3], {"1": 0, "2": 0})
        await self.cmd("df_start")
        self.assertGreater(self.s["scale"], 1)
        await self.m.tick(self.h, self.r, 1, 0.1)
        z = self.r.zombies[0]
        hp = z["hp"]
        put(self.p, df.ROAD[-1])
        await df.shoot(self.h, self.r, self.p, z["id"], 1)
        self.assertEqual(z["hp"], hp)
        put(self.p, df.sample(18)[0])
        self.p.yaw = 3141
        await df.shoot(self.h, self.r, self.p, z["id"], 2)
        self.assertEqual(z["hp"], hp)
        self.p.yaw = 0
        for _ in range(5):
            await df.shoot(self.h, self.r, self.p, z["id"], 3)
        self.assertEqual(z["hp"], hp - 17)
        for command in ("wave", "sword", "equip", "car"):
            self.assertTrue(await self.m.handle_command(self.h, self.r, self.p, [command]))

    async def test_shotgun_and_delayed_grenade(self):
        await self.cmd("df_start")
        for _ in range(3):
            df.spawn(self.r)
        put(self.p, df.sample(12)[0])
        self.p.mode_stats["gun"] = 1
        for z in self.r.zombies:
            z["hp"] = 200
        await df.shoot(self.h, self.r, self.p, 64001, 1)
        self.assertEqual([z["hp"] for z in self.r.zombies], [95] * 3)
        self.p.mode_stats["gun"] = 2
        await self.m.tick(self.h, self.r, 1, 0.1)
        await df.shoot(self.h, self.r, self.p, 64001, 2)
        self.assertEqual(self.s["kills"], 0)
        for _ in range(5):
            await self.m.tick(self.h, self.r, 2, 0.1)
        self.assertEqual(self.s["kills"], 3)

    async def test_loss_empty_pause_and_reset(self):
        await self.cmd("df_start")
        self.p.joined = False
        await self.m.tick(self.h, self.r, 1, 0.1)
        self.assertEqual(self.s["clock"], 0)
        self.p.joined = True
        for i in range(1600):
            await self.m.tick(self.h, self.r, i * 0.1, 0.1)
        self.assertEqual((self.s["hp"], self.s["phase"]), (0, "lost"))
        await self.cmd("df_reset")
        self.assertEqual(self.r.mode_state["phase"], "ready")
        self.assertFalse(self.r.zombies)

    async def test_enemy_roles(self):
        await self.cmd("df_start")
        for _ in range(9):
            df.spawn(self.r)
        mob = {m["type"]: m for m in self.r.zombies}
        self.assertEqual(len(mob), 7)
        await self.m.tick(self.h, self.r, 1, 0.1)
        self.assertGreater(mob["scout"]["y"], 0.75)
        self.assertGreater(mob["infected"]["velocity"], 16)
        mob["herald"]["dead"] = True
        await self.m.tick(self.h, self.r, 1.1, 0.1)
        self.assertEqual(mob["infected"]["velocity"], 16)
        self.s["towers"][6] = {"kind": 1, "level": 1, "ready": 0}
        for z in self.r.zombies:
            z["x"], z["y"], z["z"] = df.PADS[6]
        await df.fire_towers(self.h, self.r, self.s)
        self.assertEqual(mob["scout"]["slow"], 0)
        self.assertGreater(mob["stalker"]["slow"], 0)
        self.s.update(wave=5, left=1)
        df.spawn(self.r)
        boss = self.r.zombies[-1]
        self.assertEqual(boss["type"], "brood")
        self.assertGreater(boss["hp"], 1000)

    async def test_full_game(self):
        placements = [(5, 1), (4, 2), (6, 0), (3, 0), (2, 0), (1, 0)]
        t = 0
        pos = df.sample(df.END - 4)[0]
        put(self.p, pos)
        for wave in range(1, 6):
            while placements and self.s["cash"] >= df.TOWERS[placements[0][1]][0]:
                await self.cmd("df_build", *placements.pop(0), 0)
            await self.cmd("df_start")
            self.assertEqual(self.s["wave"], wave)
            while self.s["phase"] == "fight":
                t += 0.1
                self.assertLess(t, 500)
                await self.m.tick(self.h, self.r, t, 0.1)
                self.assertLessEqual(len(self.r.zombies), df.MAX_LIVE)
                if self.r.zombies:
                    z = max(self.r.zombies, key=lambda m: m["d"])
                    self.p.yaw = round(math.atan2(z["x"] - pos[0], z["z"] - pos[2]) * 1000)
                    if math.dist(df.position(z), pos) < 60:
                        await df.shoot(self.h, self.r, self.p, z["id"], t)
        self.assertEqual(self.s["phase"], "won")
        self.assertEqual(self.s["kills"], sum(df.WAVES))
