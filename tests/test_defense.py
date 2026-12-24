"""Run from repository root with python -m unittest discover -s tests."""

import asyncio
import json
import math
import unittest
from unittest.mock import AsyncMock, patch

from server import app, stairs
from server import defense as df


async def noop(*args, **kwargs):
    pass


def setup(rid):
    hub = object.__new__(app.CampusHub)
    hub.lock = asyncio.Lock()
    hub.admin_config = {}
    hub.modes = {"defense": app.DefenseMode(), "jiangshi": app.JiangshiMode()}
    room = app.Room(rid, "test", "jiangshi" if rid == 1 else "defense", system=rid == 1)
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


def sight(player, z):
    x, y, b = player.position()
    origin = [x, y + 1.3, b]
    tx, ty, tz = df.position(z) if isinstance(z, dict) else z
    delta = [tx - x, ty + 1.0 - origin[1], tz - b]
    return [*origin, *(v / math.hypot(*delta) for v in delta), 110]


class DefenseTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.h, self.r, self.p = setup(365821)
        # Commands use monotonic time, while tick receives a timestamp from its caller.
        # Keep both in sync without changing the event loop's real clock.
        self.now = 10.0
        clock = patch.object(df, "time")
        clock.start().monotonic.side_effect = lambda: self.now
        self.addCleanup(clock.stop)
        self.m = self.h.modes["defense"]
        await self.m.on_join(self.h, self.r, self.p)
        self.s = self.r.mode_state

    async def cmd(self, *args):
        self.p.mode_stats["action"] = 0
        await self.m.handle_command(self.h, self.r, self.p, list(args))

    async def advance(self, seconds):
        self.now += seconds
        await self.m.tick(self.h, self.r, self.now, seconds)

    async def test_road(self):
        self.assertEqual(df.sample(0)[0], [-77.2, 0.08, 291.96])
        for lane, points in enumerate(df.DISTANCES):
            self.assertEqual(df.sample(points[-1], lane)[0], list(df.ROAD[-1]))
            for i in range(int(points[-3] * 4)):
                x, _y, z = df.sample(i / 4, lane)[0]
                self.assertTrue(app._nav_walkable(x, z), (lane, i, x, z))

    async def test_lanes(self):
        await self.cmd("df_start")
        for i in range(df.WAVES[0]):
            df.spawn(self.r)
        self.assertEqual({z["lane"] for z in self.r.zombies}, {0, 1, 2})
        self.assertEqual(df.status(self.r)["lane"], 1)
        self.h._send_text = AsyncMock()
        await self.cmd("df_travel", 1)
        dest = json.loads(self.h._send_text.call_args.args[1])[1]
        self.assertLess(math.dist(dest, df.EAST[0]), 25)
        for z in self.r.zombies:
            z["d"] = df.ENDS[z["lane"]] - 3
        self.assertLessEqual(df.status(self.r)["distance"], 3)

    async def test_manual_aim(self):
        await self.cmd("df_start")
        df.spawn(self.r)
        z = self.r.zombies[0]
        put(self.p, df.sample(25)[0])
        ray = sight(self.p, z)
        for bad in [
            [],
            [z["id"]],
            [*ray[:3], 0, 0, 0, 99],
            [999, *ray[1:]],
            [*ray[:-1], 5],
            [*ray[:3], 0, 0, 1, 80],
            [*ray[:3], 0, 1, 0, 80],
        ]:
            await self.cmd("df_fire", *bad)
            self.now += df.GUNS[0][0] + 0.01
            self.assertEqual(z["hp"], z["max_hp"])
        await self.cmd("df_fire", *ray)
        self.assertEqual(z["hp"], z["max_hp"] - df.GUNS[0][2])
        self.now += df.GUNS[0][0] + 0.01
        await self.cmd("df_gun", 2)
        await self.cmd("df_fire", *ray)
        point = self.s["shots"][0][1]
        self.assertLess(math.dist(point, df.position(z)), 2)
        z["d"] = 30
        for _ in range(4):
            await self.advance(0.1)
        self.assertFalse(self.s["shots"])
        self.assertEqual(z["hp"], z["max_hp"] - df.GUNS[0][2])

    async def test_free_placement(self):
        self.h._send_text = AsyncMock()
        outdoor = [-106.4, 0.08, -183.6]
        court = [-108.7, 2.18, -206.1]
        await self.cmd("df_build", outdoor, 0, 0)
        self.assertEqual(df.status(self.r)["towers"], [[0, 0, 1, outdoor]])
        for invalid in (
            outdoor,
            [-106.5, 0.08, -183.4],  # exact duplicate or overlapping footprints
            [-103, 9, -143],
            [-103, -2, -143],  # above terrain or underground
            [-130, 0, -222],  # blocked terrain outside the courtyard
            list(df.ROAD[-1]),  # crystal
            [math.nan, 0, 15],
            [False, 0, 15],
            ["-106", 0, -183],
            [0, 1],
            None,
            -1,
        ):
            with self.subTest(site=invalid):
                self.h._send_text.reset_mock()
                await self.cmd("df_build", invalid, 1, 0)
                self.assertEqual(json.loads(self.h._send_text.call_args.args[1])[0], "df_error")
                self.assertEqual(self.s["cash"], 85)
                self.assertEqual(len(self.s["towers"]), 1)
        await self.cmd("df_build", court, 1, 0)
        self.assertEqual(df.status(self.r)["towers"], [[0, 0, 1, outdoor], [1, 1, 1, court]])
        self.assertEqual(self.s["cash"], 30)

    async def test_cooperation_and_bounds(self):
        point = [-105.90, 0.08, -145.30]
        await self.cmd("df_build", point, 0, 0)
        await self.cmd("df_build", 0, 0, 0)  # stale purchase
        await self.cmd("df_build", 0, 1, 1)  # cannot change type via upgrade
        await self.cmd("df_build", [-108.7, 2.18, -206], 2, 0)  # insufficient
        self.assertEqual(self.s["cash"], 85)
        await self.cmd("df_build", 0, 0, 1)
        self.assertEqual(self.s["cash"], 0)
        self.h._send_text = AsyncMock()
        q = app.Player(object(), 2, name="joiner", room_id=self.r.id, joined=True)
        self.h.clients[q.ws] = q
        await self.m.on_join(self.h, self.r, q)
        init = json.loads(self.h._send_text.call_args.args[1])
        self.assertEqual(init[2]["towers"], [[0, 0, 2, point]])
        self.assertEqual(init[3], {"1": 0, "2": 0})
        await self.cmd("df_start")
        self.assertGreater(self.s["scale"], 1)
        await self.m.tick(self.h, self.r, 1, 0.1)
        z = self.r.zombies[0]
        hp = z["hp"]
        put(self.p, df.ROAD[-1])
        await df.shoot(self.h, self.r, self.p, sight(self.p, z), 1)
        self.assertEqual(z["hp"], hp)
        put(self.p, df.sample(18)[0])
        reverse = sight(self.p, z)
        reverse[3:6] = [-v for v in reverse[3:6]]
        await df.shoot(self.h, self.r, self.p, reverse, 2)
        self.assertEqual(z["hp"], hp)

        for _ in range(5):
            await df.shoot(self.h, self.r, self.p, sight(self.p, z), 3)
        self.assertEqual(z["hp"], hp - df.GUNS[0][2])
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
        await df.shoot(self.h, self.r, self.p, sight(self.p, self.r.zombies[0]), 1)
        self.assertEqual([z["hp"] for z in self.r.zombies], [200 - df.GUNS[1][2]] * 3)
        self.p.mode_stats["gun"] = 2
        await self.m.tick(self.h, self.r, 1, 0.1)
        await df.shoot(self.h, self.r, self.p, sight(self.p, self.r.zombies[0]), 2)
        self.assertEqual(self.s["kills"], 0)
        for _ in range(5):
            await self.m.tick(self.h, self.r, 2, 0.1)
        self.assertEqual(self.s["kills"], 3)

    async def test_training_and_reload(self):
        put(self.p, df.ROAD[-2])
        ray = sight(self.p, df.ROAD[-1])
        stats = self.p.mode_stats
        self.h.broadcast_fun = AsyncMock()
        self.assertEqual(stats["ammo"], list(df.CAPACITY))
        await self.cmd("df_fire", *ray)
        self.assertEqual(self.h.broadcast_fun.call_args.args[0][0], "df_shot")
        self.assertEqual(stats["ammo"][0], df.CAPACITY[0] - 1)
        await self.cmd("df_reload")
        deadline = stats["loading"]
        await self.advance(0.4)
        await self.cmd("df_reload")
        await self.cmd("df_fire", *ray)
        self.assertEqual(stats["loading"], deadline)
        self.assertEqual(stats["ammo"][0], df.CAPACITY[0] - 1)
        await self.advance(deadline - self.now + 0.01)
        self.assertEqual(stats["ammo"][0], df.CAPACITY[0])
        self.assertNotIn("loading", stats)
        self.s.update(phase="break", wait=12)
        await self.cmd("df_gun", 2)
        await self.cmd("df_fire", *ray)
        self.assertEqual(stats["ammo"][2], df.CAPACITY[2] - 1)
        await self.advance(0.42)
        self.assertFalse(self.s["shots"])
        self.assertIn("df_burst", [c.args[0][0] for c in self.h.broadcast_fun.call_args_list])
        self.assertEqual((self.s["hp"], self.s["cash"], self.s["kills"]), (100, 150, 0))

    async def test_switch_and_interrupt_reload(self):
        put(self.p, df.ROAD[-2])
        ray = sight(self.p, df.ROAD[-1])
        stats = self.p.mode_stats
        await self.cmd("df_fire", *ray)
        await self.cmd("df_reload")
        await self.cmd("df_gun", 1)
        self.assertNotIn("loading", stats)
        await self.advance(df.RELOAD[0] + 0.1)
        self.assertEqual(stats["ammo"][0], df.CAPACITY[0] - 1)
        for i in range(2):
            await self.cmd("df_fire", *ray)
            await self.advance(df.GUNS[1][0] + 0.01)
        await self.cmd("df_reload")
        await self.advance(df.RELOAD[1] + 0.01)
        self.assertIn("loading", stats)
        self.assertEqual(stats["ammo"][1], df.CAPACITY[1] - 1)
        await self.cmd("df_fire", *ray)
        self.assertNotIn("loading", stats)
        self.assertEqual(stats["ammo"][1], df.CAPACITY[1] - 2)
        await self.cmd("df_reload")
        await self.advance(2 * df.RELOAD[1] + 0.01)
        self.assertNotIn("loading", stats)
        self.assertEqual(stats["ammo"][1], df.CAPACITY[1])
        for invalid in (-1, len(df.GUNS), True, "2"):
            await self.cmd("df_gun", invalid)
            self.assertEqual(stats["gun"], 1)

    async def test_sword_combo_and_wave(self):
        await self.cmd("df_start")
        put(self.p, [-106, 0.08, -161])
        self.p.yaw = 0
        for i, dz in enumerate([2, -2, 2, 9]):
            df.spawn(self.r)
            self.r.zombies[-1].update(x=-106, y=(4 if i == 2 else 0.08), z=-161 + dz, hp=800, d=20)
        front, rear, upper, far = self.r.zombies
        self.h._send_text = AsyncMock()
        await self.cmd("sword", 1, 0)
        self.assertEqual(front["hp"], 800)
        await self.cmd("df_gun", df.SWORD)
        self.assertEqual(self.p.weapon, "sword")
        await self.cmd("sword", 12, 3)  # uncharged input cannot request heavy damage
        await self.cmd("sword", 13, 0)
        self.assertEqual(front["hp"], 800 - df.GUNS[df.SWORD][2])
        contact = json.loads(self.h._send_text.call_args.args[1])
        self.assertEqual((contact[:3], contact[-1]), (["sword_fx", "hit", 1], 12))
        self.now += 0.5
        await self.cmd("sword_charge", True)
        self.now += 0.65
        await self.cmd("sword", 14, 3)
        self.assertEqual(front["hp"], 800 - df.GUNS[df.SWORD][2] - 205)
        self.now += 0.75
        await self.cmd("wave")
        self.assertLess(far["d"], 20)
        self.now += 1
        await self.cmd("wave")
        self.assertEqual(far["hp"], 800 - 118)
        self.assertEqual((rear["hp"], upper["hp"]), (800, 800))
        await self.cmd("df_gun", df.GRENADE)
        self.assertEqual(self.p.weapon, "empty")

    async def test_hand_grenade(self):
        await self.cmd("df_start")
        df.spawn(self.r)
        target = self.r.zombies[0]
        target["d"] = df.ENDS[0] - 24
        target["x"], target["y"], target["z"] = df.sample(target["d"])[0]
        put(self.p, df.sample(df.ENDS[0] - 6)[0])
        self.h.broadcast_fun = AsyncMock()
        await self.cmd("df_gun", df.GRENADE)
        await self.cmd("df_fire", *sight(self.p, target))
        self.assertEqual(self.h.broadcast_fun.call_args.args[0][:3], ["df_shot", self.p.id, 6])
        await self.advance(0.65)
        self.assertEqual(self.s["kills"], 0)
        await self.cmd("df_gun", 0)
        await self.cmd("df_gun", df.GRENADE)
        await self.cmd("df_fire", *sight(self.p, target))
        self.assertEqual(len(self.s["shots"]), 1)
        await self.advance(0.21)
        self.assertEqual(self.s["kills"], 1)
        self.assertFalse(self.s["shots"])
        self.assertEqual(self.p.mode_stats["ammo"], list(df.CAPACITY))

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
        mob["infected"]["lane"] = mob["herald"]["lane"]
        await self.m.tick(self.h, self.r, 1, 0.1)
        self.assertGreater(mob["scout"]["y"], 0.75)
        self.assertGreater(mob["infected"]["velocity"], 16 * df.UNIT)
        mob["herald"]["dead"] = True
        await self.m.tick(self.h, self.r, 1.1, 0.1)
        self.assertEqual(mob["infected"]["velocity"], 16 * df.UNIT)
        point = [-108.7, 2.18, -206]
        await self.cmd("df_build", point, 1, 0)
        for z in self.r.zombies:
            z["x"], z["y"], z["z"] = point
        await df.fire_towers(self.h, self.r, self.s)
        self.assertEqual(mob["scout"]["slow"], 0)
        self.assertGreater(mob["stalker"]["slow"], 0)
        self.s.update(wave=5, left=1)
        df.spawn(self.r)
        boss = self.r.zombies[-1]
        self.assertEqual(boss["type"], "brood")
        self.assertGreater(boss["hp"], 1000)

    async def test_full_game(self):
        placements = [
            ([-99.4, 2.15, -201.5], 1),
            ([-106, 0.06, -183], 2),
            ([-108.7, 2.18, -206], 0),
            ([-103, 0.08, -143], 0),
            ([-110, 0.08, -42], 0),
            ([-101, 0.08, 79], 0),
        ]
        reloads = 0
        pos = df.sample(df.ENDS[0] - 4)[0]
        put(self.p, pos)
        for wave in range(1, 6):
            while placements and self.s["cash"] >= df.TOWERS[placements[0][1]][0]:
                await self.cmd("df_build", *placements.pop(0), 0)
            await self.cmd("df_start")
            self.assertEqual(self.s["wave"], wave)
            while self.s["phase"] == "fight":
                self.assertLess(self.now, 500)
                await self.advance(0.1)
                self.assertLessEqual(len(self.r.zombies), df.MAX_LIVE)
                if self.r.zombies:
                    z = min(self.r.zombies, key=df.remaining)
                    self.p.yaw = round(math.atan2(z["x"] - pos[0], z["z"] - pos[2]) * 1000)
                    if math.dist(df.position(z), pos) < 60:
                        stats = self.p.mode_stats
                        if "loading" not in stats:
                            await self.cmd("df_fire", *sight(self.p, z))
                            if "loading" in stats:
                                reloads += 1
                                self.assertEqual(stats["ammo"][0], 0)
        self.assertEqual(len(self.s["towers"]), 6)
        self.assertGreater(reloads, 0)
        self.assertEqual(self.s["phase"], "break")
        self.assertEqual(self.s["kills"], sum(df.WAVES))

        await self.advance(15)
        self.assertEqual((self.s["wave"], self.s["phase"]), (6, "fight"))

    async def test_endless_waves(self):
        # Clear each formation immediately to exercise hundreds of rounds, including
        # monster ID wrap-around, without relying on a particular weapon balance.
        for wave in range(1, 202):
            await self.cmd("df_start")
            self.assertEqual(self.s["wave"], wave)
            ids = set()
            bosses = 0
            while self.s["left"]:
                df.spawn(self.r)
                m = self.r.zombies[-1]
                bosses += int(m["boss"])
                ids.add(m["id"])
                self.assertTrue(64000 <= m["id"] < 65535)
                self.assertGreaterEqual(self.s["spawn"], 0.5)
                if len(self.r.zombies) >= df.MAX_LIVE:
                    self.h._npc_move_packet_locked(self.r.zombies)
                    self.r.zombies.clear()
            self.assertEqual(len(ids), df.wave_size(wave))
            self.assertEqual(bosses, int(wave % 5 == 0))
            self.s["hp"] = 80
            self.r.zombies.clear()
            await self.advance(0.1)
            self.assertEqual(self.s["phase"], "break")
            self.assertEqual(self.s["hp"], 95 if wave % 5 == 0 else 80)
        self.assertGreater(self.s["serial"], 8000)
