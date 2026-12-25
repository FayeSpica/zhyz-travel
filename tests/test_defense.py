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

    async def spin_up(self):
        await self.cmd("df_spin", True)
        self.now += df.SPIN_UP

    async def start_fight(self):
        if self.s["phase"] == "ready":
            await self.cmd("df_start")
        await self.cmd("df_start")  # Skip preparation in tests focused on combat.

    async def test_countdown_every_wave(self):
        self.h.broadcast_fun = AsyncMock()
        await self.cmd("df_start")
        self.assertEqual((self.s["phase"], self.s["wave"], self.s["wait"]), ("countdown", 0, 10))
        self.p.joined = False
        await self.advance(12)
        self.assertEqual(self.s["wait"], 10)
        self.p.joined = True
        for wave, duration in ((1, 10), (2, 15)):
            for second in range(duration, 0, -1):
                packet = df.status(self.r)
                self.assertEqual(packet["wave"], wave - 1)
                self.assertEqual(packet["phase"], "countdown" if second <= 10 else "break")
                self.assertEqual(packet["wait"], second)
                self.assertEqual(packet["routes"], df.active_routes(wave))
                self.assertEqual(packet["nextRoutes"], df.active_routes(wave + 1))
                for _ in range(10):
                    self.assertFalse(self.r.zombies)
                    await self.advance(0.1)
            self.assertEqual((self.s["phase"], self.s["wave"], self.s["wait"]), ("fight", wave, 0))
            self.assertEqual(len(self.r.zombies), 1)
            self.assertAlmostEqual(self.r.zombies[0]["d"], 0)
            states = [c.args[0][1] for c in self.h.broadcast_fun.call_args_list if c.args[0][0] == "df_state"]
            self.assertEqual([p["wait"] for p in states], list(range(duration, -1, -1)))
            self.h.broadcast_fun.reset_mock()
            self.s["left"] = 0
            self.r.zombies.clear()
            await self.advance(0.1)

    async def test_countdown_training_and_skip(self):
        await self.cmd("df_start")
        put(self.p, df.ROAD[-2])
        await self.spin_up()
        await self.cmd("df_fire", *sight(self.p, df.ROAD[-1]))
        self.assertEqual(self.p.mode_stats["ammo"][0], df.CAPACITY[0] - 1)
        await self.cmd("df_build", [-108.7, 2.18, -206.1], 1, 0)
        self.assertEqual(len(self.s["towers"]), 1)
        await self.cmd("df_start")
        await self.cmd("df_start")  # Duplicate start during combat cannot advance the wave.
        self.assertEqual((self.s["phase"], self.s["wave"], self.s["wait"]), ("fight", 1, 0))
        self.s["left"] = 0
        await self.advance(0.1)
        self.assertEqual(self.s["phase"], "break")
        await self.cmd("df_start")
        self.assertEqual((self.s["phase"], self.s["wave"], self.s["wait"]), ("fight", 2, 0))

    async def test_road(self):
        self.assertEqual(df.sample(0)[0], [-77.2, 0.08, 291.96])
        for lane, points in enumerate(df.DISTANCES):
            self.assertEqual(df.sample(points[-1], lane)[0], list(df.ROAD[-1]))
            for i in range(int(points[-3] * 4)):
                x, _y, z = df.sample(i / 4, lane)[0]
                self.assertTrue(app._nav_walkable(x, z), (lane, i, x, z))

    async def test_lanes(self):
        await self.start_fight()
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
        await self.start_fight()
        df.spawn(self.r)
        z = self.r.zombies[0]
        put(self.p, df.sample(25)[0])
        await self.spin_up()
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

    async def test_start_immediately_after_build(self):
        await self.cmd("df_build", [-106.4, 0.08, -183.6], 0, 0)
        self.assertGreater(self.p.mode_stats["action"], self.now)
        await self.m.handle_command(self.h, self.r, self.p, ["df_start"])
        self.assertEqual(self.s["phase"], "countdown")
        await self.m.handle_command(self.h, self.r, self.p, ["df_start"])
        self.assertEqual(self.s["phase"], "fight")

    async def test_move_refund_and_stable_ids(self):
        self.s["cash"] = 500
        pos, other = [-106.4, 0.08, -183.6], [-108.7, 2.18, -206.1]
        await self.cmd("df_build", pos, 0, 0)
        await self.cmd("df_build", other, 1, 0)
        await self.cmd("df_build", 0, 0, 1)
        await self.cmd("df_build", 0, 0, 2)
        self.assertEqual(self.s["cash"], 500 - 65 - 55 - 85 - 105)
        self.s["towers"][0].update(ready=18.25, streak=3, lock=64001)
        moved = [-106.2, 0.08, -183.6]
        self.h._send_text = AsyncMock()
        self.h.broadcast_fun = AsyncMock()
        await self.cmd("df_relocate", 0, 3, pos, moved)
        self.assertEqual(json.loads(self.h._send_text.call_args.args[1]), ["df_relocated", 0])
        self.assertEqual(
            self.s["towers"][0],
            {"kind": 0, "level": 3, "pos": moved, "ready": 18.25, "streak": 3, "lock": 64001},
        )
        self.assertEqual(self.h.broadcast_fun.call_args.args[0][1]["towers"], [[0, 0, 3, moved], [1, 1, 1, other]])
        await self.cmd("df_remove", 0, 3, moved)
        self.assertEqual(json.loads(self.h._send_text.call_args.args[1]), ["df_removed", 0])
        self.assertEqual(self.h.broadcast_fun.call_args.args[0][1]["towers"], [[1, 1, 1, other]])
        await self.cmd("df_remove", 0, 3, moved)
        self.assertEqual(self.s["cash"], 500 - 55)
        await self.cmd("df_build", pos, 0, 0)
        await self.cmd("df_build", 1, 1, 1)
        self.assertEqual(df.status(self.r)["towers"], [[1, 1, 2, other], [2, 0, 1, pos]])
        self.s["phase"] = "lost"
        await self.cmd("df_reset")
        self.s = self.r.mode_state
        await self.cmd("df_build", pos, 0, 0)
        await self.cmd("df_remove", 2, 1, pos)
        self.assertEqual(df.status(self.r)["towers"], [[3, 0, 1, pos]])

    async def test_edit_rejects_stale_or_invalid_requests(self):
        pos, other = [-106.4, 0.08, -183.6], [-108.7, 2.18, -206.1]
        await self.cmd("df_build", pos, 0, 0)
        await self.cmd("df_build", other, 1, 0)
        self.h._send_text = AsyncMock()
        self.h.broadcast_fun = AsyncMock()
        before = df.status(self.r)
        for args in [
            ("df_remove",),
            ("df_remove", 0, 1),
            ("df_remove", 0, 1, pos, other),
            ("df_remove", False, 1, pos),
            ("df_remove", 0, True, pos),
            ("df_remove", 0, 2, pos),
            ("df_remove", 1, 1, pos),
            ("df_relocate", 0, 1, pos),
            ("df_relocate", 0, 1, other, pos),
            ("df_relocate", 0, 2, pos, pos),
            ("df_relocate", 0, 1, pos, other),
            ("df_relocate", 0, 1, pos, list(df.ROAD[-1])),
            ("df_relocate", 0, 1, pos, [math.nan, 0, 15]),
            ("df_relocate", 0, 1, pos, [False, 0, 15]),
            ("df_relocate", 0, 1, pos, [-103, 9, -143]),
            ("df_relocate", 0, 1, pos, [-130, 0, -222]),
        ]:
            with self.subTest(args=args):
                self.h._send_text.reset_mock()
                await self.cmd(*args)
                self.assertEqual(json.loads(self.h._send_text.call_args.args[1])[0], "df_error")
                self.assertEqual(before, df.status(self.r))
        self.h.broadcast_fun.assert_not_awaited()

    async def test_multi_storey_sites(self):
        # Library, measured from the actual campus mesh at the same horizontal position.
        indoor = [-145, 6.32, -225]
        roof = [-145, 15.31, -225]
        landing = [-109, 14.03, -196]
        await self.cmd("df_build", indoor, 0, 0)
        await self.cmd("df_build", roof, 0, 0)
        self.assertEqual(df.status(self.r)["towers"], [[0, 0, 1, indoor], [1, 0, 1, roof]])
        self.assertTrue(self.s["towers"][0]["structural"])
        self.assertFalse(df.geometry.visible(roof, indoor, 1.78))
        self.assertTrue(df.geometry.visible(roof, [-140, 15.31, -225], 1.78))
        self.assertFalse(df.geometry.supports(indoor, df.TOWER_HEIGHTS[6] * df.UNIT))
        await self.cmd("df_relocate", 1, 1, roof, [-145, 14, -225])
        self.assertEqual(self.s["towers"][1]["pos"], roof)
        await self.cmd("df_relocate", 1, 1, roof, landing)
        self.assertEqual(self.s["towers"][1]["pos"], landing)
        await self.cmd("df_remove", 0, 1, indoor)
        self.assertNotIn(0, self.s["towers"])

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
        await self.start_fight()
        self.assertGreater(self.s["scale"], 1)
        await self.m.tick(self.h, self.r, 1, 0.1)
        z = self.r.zombies[0]
        hp = z["hp"]
        put(self.p, df.ROAD[-1])
        await self.spin_up()
        await df.shoot(self.h, self.r, self.p, sight(self.p, z), self.now)
        self.assertEqual(z["hp"], hp)
        put(self.p, df.sample(18)[0])
        reverse = sight(self.p, z)
        reverse[3:6] = [-v for v in reverse[3:6]]
        await df.shoot(self.h, self.r, self.p, reverse, self.now + 1)
        self.assertEqual(z["hp"], hp)

        for _ in range(5):
            await df.shoot(self.h, self.r, self.p, sight(self.p, z), self.now + 2)
        self.assertEqual(z["hp"], hp - df.GUNS[0][2])
        for command in ("wave", "sword", "equip", "car"):
            self.assertTrue(await self.m.handle_command(self.h, self.r, self.p, [command]))

    async def test_shotgun_and_delayed_grenade(self):
        await self.start_fight()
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

    async def test_gatling_trigger_edges_and_coast(self):
        put(self.p, df.ROAD[-2])
        ray = sight(self.p, df.ROAD[-1])
        stats = self.p.mode_stats
        self.h.broadcast_fun = AsyncMock()
        self.assertEqual((df.CONFIG["spinUp"], df.CONFIG["spinDown"]), (0.48, 0.72))
        for args in ((), (1,), ("true",), (True, 1), (False,)):
            await self.cmd("df_spin", *args)
        await self.cmd("df_fire", *ray)
        self.h.broadcast_fun.assert_not_awaited()
        await self.cmd("df_spin", True)
        self.h.broadcast_fun.assert_awaited_once_with(["df_spin", self.p.id, True, 0], room_id=self.r.id)
        self.now += 0.24
        await self.cmd("df_spin", True)  # Duplicate input cannot restart or accelerate the motor.
        self.assertEqual(self.h.broadcast_fun.await_count, 1)
        await self.cmd("df_spin", False)
        self.assertAlmostEqual(self.h.broadcast_fun.call_args.args[0][3], 0.5)
        self.now += 0.18
        await self.cmd("df_spin", True)
        self.assertAlmostEqual(self.h.broadcast_fun.call_args.args[0][3], 0.25)
        self.now += 0.33  # 30 ms short of full speed.
        await self.cmd("df_fire", *ray)
        self.assertEqual(stats["ammo"][0], 200)
        self.now += 0.01  # 20 ms early is within grace.
        await self.cmd("df_fire", *ray)
        self.assertEqual(stats["ammo"][0], 199)
        self.now += 0.03  # Grace cannot stack with the next round's cooldown.
        await self.cmd("df_fire", *ray)
        self.assertEqual(stats["ammo"][0], 199)
        await self.cmd("df_spin", False)
        self.h.broadcast_fun.assert_awaited_with(["df_spin", self.p.id, False, 1], room_id=self.r.id)
        self.now += 0.1
        await self.cmd("df_fire", *ray)
        self.assertEqual(stats["ammo"][0], 199)
        self.now += 0.63
        await self.cmd("df_spin", True)
        self.assertEqual(self.h.broadcast_fun.call_args.args[0][3], 0)

    async def test_gatling_full_belt_and_reload(self):
        put(self.p, df.ROAD[-2])
        ray = sight(self.p, df.ROAD[-1])
        stats = self.p.mode_stats
        self.assertEqual(df.GUNS[0], (0.05, 68, 14))
        await self.spin_up()
        start = self.now
        for n in range(200):
            self.now = start + n * 0.05
            if n == 199:
                self.h.broadcast_fun = AsyncMock()
            await self.cmd("df_fire", *ray)
            self.assertEqual(stats["ammo"][0], 199 - n)
        self.assertAlmostEqual(stats["ready"] - start, 10)
        self.assertNotIn("spin", stats)
        self.assertAlmostEqual(stats["loading"] - self.now, 3.4)
        events = [c.args[0] for c in self.h.broadcast_fun.call_args_list]
        self.assertEqual(events[-2:], [["df_spin", self.p.id, False, 0], ["df_reload", self.p.id, 0, 3400]])
        await self.advance(3.39)
        await self.cmd("df_spin", True)
        self.assertNotIn("spin", stats)
        self.assertEqual(stats["ammo"][0], 0)
        await self.advance(0.02)
        await self.cmd("df_fire", *ray)
        self.assertEqual(stats["ammo"][0], 200)
        await self.spin_up()
        await self.cmd("df_fire", *ray)
        self.assertEqual(stats["ammo"][0], 199)

    async def test_gatling_late_join_and_switch_reset(self):
        put(self.p, df.ROAD[-2])
        self.h._send_text = AsyncMock()
        await self.cmd("df_spin", True)
        self.now += 0.24
        q = app.Player(object(), 2, name="joiner", room_id=self.r.id, joined=True)
        self.h.clients[q.ws] = q
        await self.m.on_join(self.h, self.r, q)
        init, spin = [json.loads(c.args[1]) for c in self.h._send_text.call_args_list]
        self.assertEqual(init[0], "df_init")
        self.assertEqual(spin[:3], ["df_spin", self.p.id, True])
        self.assertAlmostEqual(spin[3], 0.5)
        self.now += 0.24
        await self.cmd("df_gun", 1)
        await self.cmd("df_spin", True)
        self.assertNotIn("spin", self.p.mode_stats)
        await self.cmd("df_gun", 0)
        await self.cmd("df_spin", True)
        await self.cmd("df_fire", *sight(self.p, df.ROAD[-1]))
        self.assertEqual(self.p.mode_stats["ammo"][0], 200)

    async def test_training_and_reload(self):
        put(self.p, df.ROAD[-2])
        ray = sight(self.p, df.ROAD[-1])
        stats = self.p.mode_stats
        self.h.broadcast_fun = AsyncMock()
        self.assertEqual(stats["ammo"], list(df.CAPACITY))
        await self.spin_up()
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
        await self.spin_up()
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
        await self.start_fight()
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
        await self.start_fight()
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
        await self.start_fight()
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

    async def test_airdrop_window_rolling_and_expiry(self):
        with patch.object(df.random, "random", return_value=.99):
            await self.start_fight()
            self.assertTrue(2 <= self.s["drop_at"] <= 6)
            await self.advance(1)
            self.assertFalse(self.s["crates"])
            await self.advance(5.1)
            crates = df.status(self.r, False)["crates"]
            self.assertEqual(len(crates), 1)
            self.assertIsNone(self.s["drop_at"])
            df.start_wave(self.s, 1)
            self.assertIsNone(self.s["drop_at"])
            self.assertEqual(df.status(self.r)["crates"], crates)
            df.start_wave(self.s, 1)
            self.assertFalse(self.s["crates"])
            self.assertIsNone(self.s["drop_at"])
            df.start_wave(self.s, 1)
            self.assertIsNotNone(self.s["drop_at"])  # two dry waves
            df.drop_crates(self.s, 6)
            df.start_wave(self.s, 6)
            self.assertIsNotNone(self.s["drop_at"])  # boss wave
            df.drop_crates(self.s, 6)
            self.assertEqual(len(self.s["crates"]), 6)

    async def test_crate_shared_once_with_distance_and_late_join(self):
        await self.start_fight()
        self.s["towers"][0] = {"pos": [-114.64, 2.18, -211.4], "level": 1, "kind": 0}
        df.drop_crates(self.s, 3)
        crates = df.status(self.r)["crates"]
        self.assertEqual(len(crates), 2)
        for _, pos in crates:
            self.assertGreaterEqual(math.dist(pos, self.s["towers"][0]["pos"]), 2.7)
            self.assertTrue(self.m.site_error(self.s, pos))
        key, pos = crates[0]
        q = app.Player(object(), 2, name="joiner", room_id=self.r.id, joined=True)
        self.h.clients[q.ws] = q
        self.h._send_text = AsyncMock()
        await self.m.on_join(self.h, self.r, q)
        self.assertEqual(json.loads(self.h._send_text.call_args.args[1])[2]["crates"][0], [key, list(pos)])
        put(self.p, (pos[0], pos[1]+5, pos[2]))
        await self.cmd("df_open_crate", key)
        self.assertIn(key, self.s["crates"])
        put(self.p, pos)
        put(q, pos)
        self.p.hp = 0
        await self.cmd("df_open_crate", key)
        self.assertIn(key, self.s["crates"])
        self.p.hp = 100
        await asyncio.gather(*(self.m.handle_command(self.h, self.r, p, ["df_open_crate", key]) for p in (q, self.p)))
        winners = [p for p in (q, self.p) if "supply" in p.mode_stats]
        self.assertEqual(len(winners), 1)
        self.assertNotIn(key, self.s["crates"])
        put(winners[0], crates[1][1])
        await self.m.handle_command(self.h, self.r, winners[0], ["df_open_crate", crates[1][0]])
        self.assertIn(crates[1][0], self.s["crates"])

    async def test_orbital_two_charges_no_reload_or_duplicate(self):
        await self.start_fight()
        df.drop_crates(self.s, 1)
        key, crate = next(iter(self.s["crates"].items()))
        put(self.p, crate["pos"])
        with patch.object(df.random, "choice", return_value="orbital"):
            await self.cmd("df_open_crate", key)
        stats = self.p.mode_stats
        await self.cmd("df_use_supply", key, 2)  # no targets
        self.assertEqual(stats["supply"], [key, "orbital", 2])
        df.spawn(self.r)
        mob = self.r.zombies[0]
        mob["hp"] = 2000
        await self.cmd("df_use_supply", key, 2)
        self.assertEqual(mob["hp"], 1520)
        await self.cmd("df_use_supply", key, 1)
        self.now += 1
        await self.cmd("df_use_supply", key, 2)
        self.assertEqual(mob["hp"], 1520)
        await self.cmd("df_use_supply", key, 1)
        self.assertNotIn("supply", stats)
        self.now += 1
        await self.cmd("df_reload")
        await self.cmd("df_use_supply", key, 1)
        self.assertEqual(mob["hp"], 1040)
        self.assertEqual(stats["ammo"], list(df.CAPACITY))

    async def test_frost_resumes_and_repair_never_overfills(self):
        await self.start_fight()
        df.spawn(self.r)
        normal = self.r.zombies[0]
        boss = dict(normal, boss=True, id=65001, type="brood")
        self.r.zombies.append(boss)
        put(self.p, df.ROAD[-1])
        stats = self.p.mode_stats
        stats["supply"] = [1, "frost", 1]
        await self.cmd("df_use_supply", 1, 1)
        self.assertNotIn("supply", stats)
        await self.advance(1)
        self.assertEqual((normal["d"], boss["d"]), (0, 0))
        await self.advance(1)
        self.assertGreater(boss["d"], 0)
        self.assertEqual(normal["d"], 0)
        await self.advance(2.1)
        self.assertGreater(normal["d"], 0)
        stats["supply"] = [2, "repair", 1]
        await self.cmd("df_use_supply", 2, 1)
        self.assertIn("supply", stats)
        self.s.update(hp=87, phase="break")
        await self.cmd("df_use_supply", 2, 1)
        self.assertEqual(self.s["hp"], 100)
        self.assertNotIn("supply", stats)

    async def test_crates_do_not_survive_loss_or_reset(self):
        await self.start_fight()
        df.drop_crates(self.s, 3)
        key, crate = next(iter(self.s["crates"].items()))
        put(self.p, crate["pos"])
        await self.cmd("df_open_crate", key)
        self.s["hp"] = 0
        await self.advance(.1)
        self.assertNotIn("supply", self.p.mode_stats)
        self.assertFalse(self.s["crates"])
        await self.cmd("df_reset")
        await self.start_fight()
        df.drop_crates(self.r.mode_state, 1)
        self.assertNotIn(key, self.r.mode_state["crates"])

    def test_late_wave_speed_caps(self):
        for left, cap in [(155, 14), (75, 7), (20, 4.4)]:
            self.assertLess(df.march_speed(15, left, 1, False), df.march_speed(5, left, 1, False))
            self.assertAlmostEqual(df.march_speed(999, left, 2.5, False), cap * df.UNIT)
        self.assertAlmostEqual(df.march_speed(15, 155, 2.5, True), 5.4 * df.UNIT)

    async def test_passing_attack_telegraphs_hits_once_and_moves_on(self):
        await self.start_fight()
        df.spawn(self.r)
        z = self.r.zombies[0]
        z["d"] = df.ENDS[0] - 22 * df.UNIT
        z["lane"] = 0
        z["x"], z["y"], z["z"] = df.sample(z["d"])[0]
        put(self.p, (z["x"] + 1, z["y"], z["z"]))
        self.h.broadcast_fun = AsyncMock()
        self.s["spawn"] = 5
        await self.advance(0.1)
        self.assertEqual(z["velocity"], 0)
        await self.advance(0.4)
        self.assertIn("strike", z)
        await self.advance(0.11)
        self.assertGreater(z["velocity"], 0)
        await self.advance(0.1)
        events = [a.args[0][1][0] for a in self.h.broadcast_fun.call_args_list if a.args[0][0] == "df_attacks"]
        self.assertEqual([e[:3] for e in events], [["warn", z["id"], self.p.id], ["hit", z["id"], self.p.id]])
        self.assertEqual(events[1][3], 11)

    async def test_attack_dodge_stun_cover_and_crowd_cooldown(self):
        await self.start_fight()
        df.spawn(self.r)
        z = self.r.zombies[0]
        pos = list(df.position(z))
        pos[0] += 1
        targets = {self.p.id: (self.p, pos)}
        events = []
        def check(t, clear=True, mob=z):
            return df.passing_attack(mob, targets, t, lambda x, depth: clear, events)[0]
        self.assertFalse(check(1, False))
        pos[1] += 4
        self.assertFalse(check(2))
        pos[1] -= 4
        other = dict(z, id=z["id"] + 1)
        self.assertTrue(check(3))
        self.assertFalse(check(3, mob=other))
        pos[0] += 4
        self.assertFalse(check(3.6))
        pos[0] -= 4
        self.assertTrue(check(7))
        z["jam"] = 8
        self.assertFalse(check(7.2))
        self.assertFalse(check(8.1))
        self.assertTrue(check(12))
        self.assertFalse(check(12.6, False))
        self.assertEqual([event[0] for event in events], ["warn"] * 3)

    async def test_enemy_roles(self):
        await self.start_fight()
        for _ in range(9):
            df.spawn(self.r)
        mob = {m["type"]: m for m in self.r.zombies}
        self.assertEqual(set(mob), {"stalker", "scout", "infected", "sprinter", "herald", "brute", "leaper", "mantis", "manta"})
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

    async def test_mixed_formation_and_charge(self):
        await self.start_fight()
        self.s.update(wave=2, left=df.wave_size(2), serial=df.wave_size(1))
        while self.s["left"]:
            df.spawn(self.r)
        mob = {z["type"]: z for z in self.r.zombies}
        self.assertEqual(set(mob), set(df.SPECIES) - {"brood"})
        self.assertEqual(len(mob), 12)
        for kind, z in mob.items():
            x, y, depth = df.position(z)
            self.assertIsNotNone(df.ray_hit(z, [x, y + df.UNIT * .8, depth - 8], [0, 0, 1], 20, False), kind)
            self.assertIsNone(df.ray_hit(z, [x + 5, y, depth - 8], [0, 0, 1], 20, False), kind)
        self.r.zombies[:] = [mob[k] for k in ("oracle", "mantis", "hound", "manta")]
        mantis = mob["mantis"]
        mantis["d"] = df.ENDS[mantis["lane"]] - 31 * df.UNIT
        await self.advance(0.1)
        normal = mantis["velocity"], mob["oracle"]["velocity"]
        mantis["d"] += 3 * df.UNIT
        mob["oracle"]["hp"] = 1
        mob["hound"]["jam"] = self.s["clock"] + 1
        await self.advance(0.1)
        self.assertGreater(mantis["velocity"], normal[0])
        self.assertGreater(mob["oracle"]["velocity"], normal[1])
        self.assertEqual(mob["hound"]["velocity"], 0)
        for k in ("oracle", "manta"):
            z = mob[k]
            self.assertGreater(z["y"] - df.sample(z["d"], z["lane"])[0][1], .5)

    # Keep supply drops away from the six fixed emplacement sites in this simulation.
    @patch.object(df.random, "shuffle", lambda spots: None)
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
            await self.start_fight()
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
                            if "spin" not in stats:
                                await self.cmd("df_spin", True)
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

    async def test_preview_travel_uses_announced_road(self):
        self.s.update(phase="break", wave=1, wait=15)
        self.h._send_text = AsyncMock()
        await self.cmd("df_travel", 1)
        move = json.loads(self.h._send_text.call_args.args[1])
        self.assertEqual(move[0], "df_move")
        self.assertEqual(move[1], df.sample(32 * df.UNIT, df.active_routes(2)[0])[0])

    async def test_rift_scout_is_only_available_before_combat(self):
        self.s.update(phase="break", wave=4, wait=15)
        self.h._send_text = AsyncMock()
        for n, lane in enumerate(df.rift_lanes(5)):
            self.p.mode_stats.pop("travel", None)
            await self.cmd("df_travel", 2 + n)
            move = json.loads(self.h._send_text.call_args.args[1])
            pos = df.sample(df.RIFT_START[lane] + 14, lane)[0]
            self.assertEqual(move[:2], ["df_move", pos])
        self.p.mode_stats.pop("travel", None)
        await self.cmd("df_travel", 5)
        self.s.update(phase="fight", wave=5)
        await self.cmd("df_travel", 2)
        self.assertEqual(self.h._send_text.await_count, 3)

    async def test_preview_matches_every_spawn(self):
        from collections import Counter
        for w in range(1, 102):
            before = df.status(self.r, False)
            intel = before["intel"]
            self.assertEqual(intel["wave"], w)
            self.assertEqual(set(before["routes"]), {i for i, n in enumerate(intel["lanes"]) if n})
            self.s.update(phase="countdown", wait=5)
            self.assertEqual(df.status(self.r)["intel"], intel)
            df.start_wave(self.s, 1)
            self.assertNotIn("intel", df.status(self.r))
            while self.s["left"]:
                df.spawn(self.r)
            portals = dict(before["rifts"])
            self.assertEqual(len(portals), 3 if w % 5 == 0 else 1 if w < 3 else 2)
            self.assertEqual(Counter(m["lane"] for m in self.r.zombies if m["rift"]), portals)
            self.assertEqual(df.status(self.r)["rifts"], [])
            for m in self.r.zombies:
                if m["rift"]:
                    self.assertFalse(m["boss"])
                    self.assertEqual(list(df.position(m)), df.CONFIG["rifts"][m["lane"]][0])
                    self.assertGreaterEqual(df.remaining(m), 64)
                else:
                    self.assertEqual(m["d"], 0)
            self.assertEqual(Counter(m["type"] for m in self.r.zombies), intel["counts"])
            self.assertEqual(Counter(m["lane"] for m in self.r.zombies),
                             {i: n for i, n in enumerate(intel["lanes"]) if n})
            self.r.zombies.clear()
            self.s.update(phase="break", wait=15)
        self.s["phase"] = "lost"
        self.assertNotIn("intel", df.status(self.r))

    async def test_endless_waves(self):
        # Clear each formation immediately to exercise hundreds of rounds, including
        # monster ID wrap-around, without relying on a particular weapon balance.
        for wave in range(1, 202):
            await self.start_fight()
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

    async def test_buy_and_swap_preserves_magazines(self):
        stats = self.p.mode_stats
        self.assertFalse(df.status(self.r)["unlimited"])
        self.h._send_text = AsyncMock()
        await self.cmd("df_buy", 0, 6)
        self.assertEqual(self.s["cash"], 0)
        self.assertEqual(
            json.loads(self.h._send_text.call_args.args[1]), ["df_loadout", [6, 1, 2, 3, 4], [0, 1, 2, 6]]
        )
        await self.cmd("df_buy", 1, 5)
        self.assertEqual(json.loads(self.h._send_text.call_args.args[1]), ["df_error", "补给不足"])
        self.assertEqual(stats["gun"], 6)
        self.assertNotIn(5, stats["owned"])
        put(self.p, df.ROAD[-2])
        ray = sight(self.p, df.ROAD[-1])
        await self.cmd("df_fire", *ray)
        await self.cmd("df_reload")
        await self.cmd("df_buy", 0, 0)
        self.assertNotIn("loading", stats)
        await self.advance(df.RELOAD[6] + 0.1)
        await self.cmd("df_gun", 6)  # Owned but no longer equipped.
        self.assertEqual(stats["gun"], 0)
        await self.cmd("df_buy", 1, 6)
        await self.cmd("df_buy", 2, 6)
        self.assertEqual(stats["loadout"], [0, 2, 6, 3, 4])
        self.assertEqual(stats["owned"], [0, 1, 2, 6])
        self.assertEqual(stats["ammo"][6], df.CAPACITY[6] - 1)
        self.assertEqual(stats["gun"], 6)
        self.assertEqual(self.s["cash"], 0)

    async def test_buy_validation(self):
        stats = self.p.mode_stats
        for args in (
            (),
            (1,),
            (0, 5, 0),
            (-1, 5),
            (3, 5),
            (False, 5),
            ("1", 5),
            (1, -1),
            (1, 10),
            (1, True),
            (1, "5"),
            (1, 5.0),
            (1, df.SWORD),
            (1, df.GRENADE),
        ):
            with self.subTest(args=args):
                await self.cmd("df_buy", *args)
                self.assertEqual(stats["loadout"], [0, 1, 2, 3, 4])
                self.assertEqual(stats["owned"], [0, 1, 2])
                self.assertEqual(self.s["cash"], 150)
        await self.cmd("df_gun", 5)
        self.s["phase"] = "lost"
        await self.cmd("df_buy", 0, 5)
        self.assertEqual(stats["gun"], 0)
        self.assertEqual(self.s["cash"], 150)

    async def test_upgrade_validation_and_shared_cash(self):
        self.h._send_text = AsyncMock()
        self.h.broadcast_fun = AsyncMock()
        stats = self.p.mode_stats
        for args in ((), (0,), (-1, 1), (10, 1), (5, 1), (False, 1), (0, True), (0, 1.0), (0, 2), (0, 1, 3)):
            with self.subTest(args=args):
                await self.cmd("df_upgrade", *args)
                self.assertEqual(json.loads(self.h._send_text.call_args.args[1])[0], "df_error")
                self.assertEqual(stats["levels"], [1] * 10)
                self.assertEqual(self.s["cash"], 150)
        self.h.broadcast_fun.assert_not_awaited()
        stats.update(ready=25, loading=16)
        stats["ammo"][0] -= 3
        await self.cmd("df_upgrade", 0, 1)
        messages = self.h.broadcast_fun.call_args_list
        self.assertEqual(messages[0].args[0], ["df_levels", self.p.id, [2] + [1] * 9])
        self.assertEqual(messages[0].kwargs["room_id"], self.r.id)
        self.assertEqual(messages[1].args[0][1]["cash"], 50)
        self.assertEqual((stats["ready"], stats["loading"], stats["ammo"][0]), (25, 16, df.CAPACITY[0] - 3))
        await self.cmd("df_upgrade", 0, 2)
        self.assertEqual(json.loads(self.h._send_text.call_args.args[1]), ["df_error", "补给不足"])
        self.s["cash"] = 450
        for expected in (1, 2, 2, 3):  # Stale/double clicks and at-cap requests cannot spend twice.
            await self.cmd("df_upgrade", 0, expected)
        self.assertEqual((stats["levels"][0], self.s["cash"]), (3, 250))
        self.s["phase"] = "lost"
        await self.cmd("df_upgrade", 1, 1)
        self.assertEqual((stats["levels"][1], self.s["cash"]), (1, 250))

    async def test_upgrade_visibility_and_reset(self):
        self.s.update(unlimited=True, cash=0)
        await self.cmd("df_buy", 0, 5)
        await self.cmd("df_buy", 0, 0)
        await self.cmd("df_upgrade", 5, 1)  # Still owned outside the active slots.
        await self.cmd("df_buy", 2, 5)
        await self.cmd("df_upgrade", df.GRENADE, 1)
        self.assertEqual(self.s["cash"], 0)
        self.h._send_text = AsyncMock()
        q = app.Player(object(), 2, name="joiner", room_id=self.r.id, joined=True)
        self.h.clients[q.ws] = q
        await self.m.on_join(self.h, self.r, q)
        init = json.loads(self.h._send_text.call_args.args[1])
        self.assertEqual(init[1]["upgradeCosts"], [100, 200])
        self.assertEqual(init[4], {"1": [1, 1, 1, 1, 2, 2, 1, 1, 1, 1], "2": [1] * 10})
        await self.m.handle_command(self.h, self.r, q, ["df_upgrade", 0, 1])
        self.assertEqual(self.p.mode_stats["levels"][0], 1)
        self.h.broadcast_fun = AsyncMock()
        self.s["phase"] = "lost"
        await self.cmd("df_reset")
        reset = [c.args[0] for c in self.h.broadcast_fun.call_args_list if c.args[0][0] == "df_levels"]
        self.assertCountEqual(reset, [["df_levels", i, [1] * 10] for i in (1, 2)])
        self.assertEqual(self.p.mode_stats["levels"], [1] * 10)
        self.assertEqual(q.mode_stats["levels"], [1] * 10)

    async def test_unlimited_supply_keeps_placement_and_upgrade_limits(self):
        self.r.unlimited = True
        self.s["phase"] = "lost"
        await self.cmd("df_reset")
        self.s = self.r.mode_state
        self.assertTrue(df.status(self.r)["unlimited"])
        self.s["cash"] = 0
        point = [-106.4, 0.08, -183.6]
        await self.cmd("df_build", point, 4, 0)
        await self.cmd("df_build", point, 5, 0)
        await self.cmd("df_build", 0, 4, 1)
        await self.cmd("df_build", 0, 4, 1)
        self.assertEqual(df.status(self.r)["towers"], [[0, 4, 2, point]])
        await self.cmd("df_build", 0, 4, 2)
        await self.cmd("df_build", 0, 4, 3)
        self.assertEqual(df.status(self.r)["towers"], [[0, 4, 3, point]])
        for x in range(-121, -90, 4):
            for z in range(-225, -197, 4):
                await self.cmd("df_build", [x, 2.18, z], 14, 0)
        self.assertEqual(len(self.s["towers"]), df.MAX_TOWERS)
        moved = [-106.2, 0.08, -183.6]
        await self.cmd("df_relocate", 0, 3, point, moved)
        self.assertEqual(self.s["towers"][0]["pos"], moved)
        await self.cmd("df_remove", 0, 3, moved)
        await self.cmd("df_build", point, 0, 0)
        self.assertIn(df.MAX_TOWERS, self.s["towers"])
        self.assertNotIn(0, self.s["towers"])
        self.assertEqual(self.s["cash"], 0)

    def targets(self, *positions):
        # Fixed (x, z) in combat metres. First target leads on the route.
        self.r.zombies.clear()
        self.s.update(phase="fight", wave=1, scale=1, left=len(positions))
        for i, (x, z) in enumerate(positions):
            df.spawn(self.r)
            self.r.zombies[-1].update(
                type="infected", lane=0, d=100 - i, x=x * df.UNIT, y=0, z=z * df.UNIT, hp=1000, max_hp=1000
            )
        return self.r.zombies

    async def test_specialist_guns(self):
        put(self.p, [0, 0, 0])
        self.s.update(unlimited=True, cash=0)
        stats = self.p.mode_stats
        # Each case gives gun, ray length, positions and expected damage in spawn order.
        cases = [
            (5, 180, [(0, 12), (0, 10)], [0, 26]),
            (5, 180, [(0, 100)], [0]),
            (6, 180, [(0, 100), (0, 105)], [285, 0]),
            (7, 180, [(0, 17)], [21]),
            (7, 180, [(0, 19)], [12]),
            (7, 180, [(0, 42)], [0]),
            (8, 180, [(0, 8), (2, 8), (6, 8)], [52, 31, 0]),
            (8, 180, [(2, 57)], [0]),  # No explosion at the end of a miss.
            (8, 56 * df.UNIT, [(2, 57)], [31]),  # Wall impact.
            (9, 180, [(0, 18), (0, 10), (0, 14), (0, 16), (0, 12)], [0, 230, 230, 230, 230]),
            (9, 11 * df.UNIT, [(0, 10), (0, 14)], [230, 0]),
        ]
        for gun, limit, positions, expected in cases:
            with self.subTest(gun=gun, positions=positions, limit=limit):
                self.now += 2
                mobs = self.targets(*positions)
                await self.cmd("df_buy", 0, gun)
                self.h.broadcast_fun = AsyncMock()
                before = stats["ammo"][gun]
                for _ in range(2):  # A second click within cooldown is ignored.
                    await self.cmd("df_fire", 0, 1.2, 0, 0, 0, 1, limit)
                self.assertEqual(stats["ammo"][gun], before - 1)
                self.assertEqual([1000 - z["hp"] for z in mobs], expected)
                shot = self.h.broadcast_fun.call_args.args[0]
                self.assertEqual(shot[:3], ["df_shot", self.p.id, gun + 10])
                if gun == 9 and len(positions) == 5:
                    self.assertAlmostEqual(shot[4][2] / df.UNIT, 16, delta=0.5)
        self.assertEqual(self.s["cash"], 0)

    async def test_upgraded_firearms(self):
        put(self.p, [0, 0, 0])
        self.s["unlimited"] = True
        line = [(0, i) for i in range(14, 23)]
        for gun, positions, expected in (
            (0, [(0, 8)], [33]),
            (5, [(0, 8)], [61]),
            (6, [(0, 8)], [667]),
            (7, [(0, 20)], [28]),  # Long-range damage drop and armour bonus.
            (1, line, [117] * 8 + [0]),
            (9, line, [414] * 6 + [0] * 3),
            (8, [(0, 8), (4.2, 8), (5, 8)], [94, 56, 0]),
        ):
            with self.subTest(gun=gun):
                mobs = self.targets(*positions)
                if len(mobs) == 1:
                    mobs[0]["type"] = "brute"
                await self.cmd("df_buy", 0, gun)
                await self.cmd("df_upgrade", gun, 1)
                await self.cmd("df_upgrade", gun, 2)
                if gun == df.GATLING:
                    await self.spin_up()
                self.now += 2
                await self.cmd("df_fire", 0, 1.2, 0, 0, 0, 1, 180)
                self.assertEqual([1000 - z["hp"] for z in mobs], expected)

    async def test_upgraded_sword(self):
        put(self.p, [0, 0, 0])
        self.s["unlimited"] = True
        z = self.targets((0, 2))[0]
        await self.cmd("df_gun", df.SWORD)
        for level in (1, 2):
            await self.cmd("df_upgrade", df.SWORD, level)
        await self.cmd("sword", 1, 0)
        self.now += 1
        await self.cmd("sword_charge", True)
        self.now += 1
        await self.cmd("sword", 2, 3)
        self.now += 1
        await self.cmd("wave")
        self.assertEqual(z["hp"], 1000 - 171 - 369 - 212)
        self.assertAlmostEqual(z["d"], 100 - 3.5 * 1.2 * df.UNIT)

    async def test_explosives_keep_launch_tier(self):
        put(self.p, [0, 0, 0])
        self.s["unlimited"] = True
        for gun, damage in ((2, 219), (df.GRENADE, 284)):
            with self.subTest(gun=gun):
                self.now += 2
                self.h.broadcast_fun = AsyncMock()
                await self.cmd("df_gun", gun)
                await self.cmd("df_upgrade", gun, 1)
                await self.cmd("df_fire", 0, 1.2, 0, 0, 0, 1, 15)
                point = self.s["shots"][0][1]
                await self.cmd("df_upgrade", gun, 2)
                radius = df.BLAST_RADIUS[gun]
                mobs = self.targets((radius * 1.05, 0), (radius * 1.15, 0))
                for z in mobs:
                    z.update(y=point[1], z=point[2])
                await self.advance(0.9)
                self.assertEqual([1000 - z["hp"] for z in mobs], [damage, 0])
                burst = next(c.args[0] for c in self.h.broadcast_fun.call_args_list if c.args[0][0] == "df_burst")
                self.assertEqual(burst[4:], [2, gun])
                mobs.clear()

    async def test_tower_upgrade_preserves_cooldown_and_extends_range(self):
        self.s["unlimited"] = True
        for k, (_, reach, _, damage) in enumerate(df.TOWERS):
            with self.subTest(kind=k):
                self.arm_tower(k)
                z = self.targets((0, reach * 1.12))[0]
                if k == 3:
                    z["type"] = "scout"
                await self.cmd("df_build", 0, k, 1)
                await df.fire_towers(self.h, self.r, self.s)
                self.assertEqual(z["hp"], 1000)
                ready = self.s["towers"][0]["ready"]
                self.assertGreater(ready, self.s["clock"])
                await self.cmd("df_build", 0, k, 2)
                await df.fire_towers(self.h, self.r, self.s)
                self.assertEqual(z["hp"], 1000)
                self.s["clock"] = ready
                await df.fire_towers(self.h, self.r, self.s)
                self.assertEqual(z["hp"], 1000 - int(damage * 2.16 + 0.5))

    def arm_tower(self, kind, pos=(0, 0, 0)):
        self.s["towers"] = {0: {"kind": kind, "pos": pos, "level": 1, "ready": 0}}

    async def test_tower_targeting(self):
        # Route leader is first. Targets are deliberately not sorted by proximity to the tower.
        for kind, positions, roles, affected in [
            (0, [(0, 18), (0, 4)], {}, [0]),
            (1, [(0, 4), (0, 7), (0, 20)], {1: "scout"}, [0, 1]),
            (2, [(0, 8), (0, 13), (0, 15)], {}, [0, 1]),
            (3, [(0, 5), (0, 35)], {1: "scout"}, [1]),
            (3, [(0, 5), (0, 35)], {1: "manta"}, [1]),
            (3, [(0, 5), (0, 35)], {1: "oracle"}, [1]),
            (14, [(0, 1), (0, 2), (0, 3)], {0: "manta", 1: "oracle"}, [2]),
            (12, [(0, 4), (0, 9)], {1: "bastion"}, [1]),
            (4, [(0, 5), (0, 45), (0, 25)], {}, [1]),
            (5, [(0, 6), (2, 8), (7, 1), (0, -8), (0, 16)], {}, [0, 1]),
            (6, [(0, 2), (0, 16), (0, 9), (0, 20)], {}, [0, 1, 2]),
            (6, [(0, 2), (0, 18)], {}, [0]),
            (7, [(0, 8), (0, 9), (0, 17), (0, 19)], {}, [1, 2]),
            (12, [(0, 4), (0, 9)], {1: "brute"}, [1]),
            (12, [(0, 4), (0, 9)], {1: "brood"}, [1]),
            (12, [(0, 4)], {}, [0]),
            (13, [(0, 20), (0, 8), (0, 24), (0, 2)], {}, [0, 1, 2]),
            (14, [(0, 2), (0, 3), (0, 5)], {0: "scout"}, [1]),
        ]:
            with self.subTest(tower=kind, roles=roles, positions=positions):
                mobs = self.targets(*positions)
                for i, role in roles.items():
                    mobs[i]["type"] = role
                if kind == 4:
                    mobs[1].update(hp=1500, max_hp=1500)
                self.arm_tower(kind)
                self.h.broadcast_fun = AsyncMock()
                await df.fire_towers(self.h, self.r, self.s)
                await df.fire_towers(self.h, self.r, self.s)  # Cooldown.
                power = df.TOWERS[kind][3]
                if kind == 12 and roles:
                    power *= 2.5
                self.assertEqual(
                    [m["max_hp"] - m["hp"] for m in mobs],
                    [power if i in affected else 0 for i in range(len(mobs))],
                )
                if kind == 1:
                    self.assertEqual([m["slow"] > 0 for m in mobs], [True, False, False])
                shots = [c.args[0] for c in self.h.broadcast_fun.call_args_list if c.args[0][0] == "df_shot"]
                self.assertEqual(len(shots), 1)
                self.assertEqual(shots[0][1], -1)
                self.assertEqual(shots[0][4], df.position(mobs[affected[0]]))
                if kind in (6, 13) and len(affected) == 3:
                    order = (2, 1) if kind == 6 else (1, 2)
                    self.assertEqual(shots[0][7], [df.position(mobs[i]) for i in order])

    async def test_tower_heat_and_target_lock(self):
        for kind in (8, 9):
            with self.subTest(tower=kind):
                first, second = self.targets((0, 6), (0, 7))
                self.arm_tower(kind)
                _, _, delay, power = df.TOWERS[kind]
                await df.fire_towers(self.h, self.r, self.s)
                self.assertEqual(first["hp"], 1000 - power)
                self.s["clock"] += delay
                await df.fire_towers(self.h, self.r, self.s)
                self.assertLess(first["hp"], 1000 - 2 * power)
                first["z"] = 100
                self.s["clock"] += delay
                await df.fire_towers(self.h, self.r, self.s)
                if kind == 8:  # Heat carries over, but a target lock must be rebuilt.
                    self.assertLess(second["hp"], 1000 - power)
                else:
                    self.assertEqual(second["hp"], 1000 - power)
                second["z"] = 100
                self.s["clock"] += delay
                await df.fire_towers(self.h, self.r, self.s)
                before = second["hp"]
                second["z"] = 7
                self.s["clock"] += 1
                await df.fire_towers(self.h, self.r, self.s)
                self.assertEqual(before - second["hp"], power)

    async def test_jam_freezes_movement_temporarily(self):
        mob, boss = self.targets((0, 3), (0, 4))
        boss.update(type="brood", boss=True)
        self.arm_tower(10)
        await df.fire_towers(self.h, self.r, self.s)
        await self.advance(0.4)
        self.assertEqual(mob["d"], 100)
        self.assertGreater(boss["d"], 99)
        await self.advance(0.2)
        self.assertGreater(mob["d"], 100)

    async def test_poison_interval_expiry_and_kill_credit(self):
        main, weak, far = self.targets((0, 4), (0, 6), (0, 14))
        power = df.TOWERS[11][3]
        weak["hp"] = power * 2
        self.arm_tower(11)
        await df.fire_towers(self.h, self.r, self.s)
        main["z"] = far["z"] = 100  # Leave range before the next volley.
        for clock, hits in [(0.49, 1), (0.5, 2), (0.99, 2), (1, 3), (1.5, 4), (2, 5), (2.51, 5)]:
            self.s["clock"] = clock
            await df.fire_towers(self.h, self.r, self.s)
            self.assertEqual(main["hp"], 1000 - power * hits)
        self.assertTrue(weak["dead"])
        self.assertEqual(self.s["kills"], 1)
        self.assertEqual(far["hp"], 1000)
