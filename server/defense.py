"""Cooperative campus defense. Positions and combat are simulated at room tick rate."""

from __future__ import annotations

import json
import math
import time
from bisect import bisect_right

# Ground-grid bends followed by the actual steps through the middle arch.
ROAD = [
    (-77.2, 0.08, 291.96),
    (-89.87, 0.08, 217.95),
    (-92.87, 0.08, 178.95),
    (-90.87, 0.08, 176.95),
    (-100.87, 0.08, 120.95),
    (-105.87, 0.08, -10.05),
    (-106.87, 0.08, -168.05),
    (-102.87, 0.06, -174.05),
    (-101.87, 0.06, -189.05),
    (-100.3, 0.06, -193.3),
    (-102.2, 2.15, -197.7),
    (-106.64, 2.18, -211.4),
]
EAST = [
    (-34.96, 0.08, -205.64),
    (-78.87, 0.08, -191.05),
    (-81.87, 0.08, -191.05),
    (-99.87, 0.06, -193.05),
    *ROAD[-3:],
]
WEST = [
    (-180.88, 0.08, 160.12),
    (-178.87, 0.08, 151.95),
    (-178.87, 0.08, 149.95),
    (-182.87, 0.08, 136.95),
    (-181.87, 0.08, -100.05),
    (-178.87, 0.08, -109.05),
    (-120.87, 0.08, -174.05),
    (-107.87, 0.06, -178.05),
    (-104.87, 0.06, -184.05),
    (-104.87, 0.06, -190.05),
    *ROAD[-3:],
]
ROADS = (ROAD, EAST, WEST)
# One combat metre in campus coordinates. Keep geometry and navigation in their native space.
UNIT = 1.3


def lengths(road):
    result = [0.0]
    for a, b in zip(road, road[1:]):
        result.append(result[-1] + math.dist(a, b))
    return result


DISTANCES = tuple(map(lengths, ROADS))
ENDS = tuple(d[-1] for d in DISTANCES)
# South, shared approach, east and west. Construction is available from anywhere.
PADS = [
    (-97, 0.08, 177),
    (-101, 0.08, 79),
    (-110, 0.08, -42),
    (-103, 0.08, -143),
    (-106, 0.06, -183),
    (-99.4, 2.15, -201.5),
    (-108.7, 2.18, -206),
    (-67, 0.08, -192),
    (-81, 0.08, -194),
    (-178, 0.08, 40),
    (-151, 0.08, -135),
    (-116, 0.08, -172),
]
# cooldown, reach, damage
GUNS = ((0.13, 68, 17), (0.68, 24, 105), (1.24, 76, 146))
TOWERS = ((65, 24, 0.52, 14), (55, 16, 1.2, 4), (90, 21, 1.85, 35))
WAVES = (9, 13, 17, 21, 26)
MAX_LIVE = 28
CONFIG = {"roads": ROADS, "unit": UNIT, "pads": PADS, "guns": GUNS, "towers": TOWERS, "waves": len(WAVES)}


def remaining(z):
    return ENDS[z["lane"]] - z["d"]


def sample(distance, lane=0):
    road, points = ROADS[lane], DISTANCES[lane]
    i = min(len(road) - 2, bisect_right(points, distance) - 1)
    a, b = road[i : i + 2]
    t = (distance - points[i]) / (points[i + 1] - points[i])
    return [round(v + (w - v) * t, 2) for v, w in zip(a, b)], math.atan2(b[0] - a[0], b[2] - a[2])


def position(z):
    return z["x"], z["y"], z["z"]


def fresh(room):
    room.zombies.clear()
    room.mode_state = {
        "phase": "ready",
        "wave": 0,
        "hp": 100,
        "cash": 150,
        "kills": 0,
        "left": 0,
        "wait": 0.0,
        "spawn": 0.0,
        "serial": 0,
        "towers": {},
        "shots": [],
        "sync": 0.0,
        "clock": 0.0,
    }


def status(room):
    s = room.mode_state
    alive = [z for z in room.zombies if not z.get("dead")]
    lead = min(alive, key=remaining, default=None)
    return {
        "phase": s["phase"],
        "wave": s["wave"],
        "hp": s["hp"],
        "cash": s["cash"],
        "kills": s["kills"],
        "remaining": len(alive) + s["left"],
        "wait": math.ceil(s["wait"]),
        "distance": round(remaining(lead) / UNIT) if lead else None,
        "lane": lead["lane"] if lead else None,
        "towers": [[i, t["kind"], t["level"]] for i, t in s["towers"].items()],
    }


def spawn(room):
    s = room.mode_state
    w = s["wave"]
    s["serial"] += 1
    n = s["serial"]
    boss = w == len(WAVES) and s["left"] == 1
    formation = ("stalker", "scout", "infected", "sprinter", "herald", "brute", "stalker", "leaper", "scout")
    kind = "brood" if boss else formation[(n - 1) % len(formation)]
    name, scale, speed, damage = {
        "stalker": ("伏行异种", 0.84, 1.12, 8),
        "scout": ("浮空哨兵", 0.74, 1.18, 9),
        "herald": ("唤群者", 1.15, 0.92, 12),
        "brood": ("巢母", 7, 0.8, 50),
        "infected": ("感染者", 1, 1, 10),
        "sprinter": ("疾行尸", 0.72, 1.38, 8),
        "leaper": ("跃行异种", 0.93, 1.15, 10),
        "brute": ("重装感染者", 2.35, 0.8, 22),
    }[kind]
    hp = round((66 + w * 35) * scale * s["scale"])
    # Release the short eastern flank in the second half. No extra enemies per wave.
    index = WAVES[w - 1] - s["left"]
    if boss or index < 3:
        lane = 0
    elif index >= WAVES[w - 1] // 2 and index % 3 == 0:
        lane = 1
    else:
        lane = 2 if index % 2 else 0
    (x, y, z), yaw = sample(0, lane)
    room.zombies.append(
        {
            "id": 64000 + n,
            "name": f"{name}·{n}",
            "type": kind,
            "hp": hp,
            "max_hp": hp,
            "x": x,
            "y": y,
            "z": z,
            "d": 0,
            "lane": lane,
            "yaw": yaw,
            "jump_start": 0,
            "speed": speed,
            "damage": damage,
            "slow": 0,
            "boss": boss,
        }
    )
    s["left"] -= 1
    s["spawn"] = 1.55 - w * 0.14


async def hit(hub, room, z, damage):
    if z.get("dead"):
        return 0
    s = room.mode_state
    actual = min(damage, z["hp"])
    z["hp"] -= actual
    if not z["hp"]:
        z["dead"] = True
        s["kills"] += 1
        s["cash"] += 8 if z["type"] == "brute" else 4
    await hub.broadcast_fun(["hp", z["id"], z["name"], z["hp"]], room_id=room.id)
    return actual


def ray_hit(z, origin, direction, limit, scatter):
    """Intersect the fixed sight line with the monster silhouette, expanded only for buckshot."""
    kind = z["type"]
    low = kind in ("stalker", "leaper", "brood", "scout", "herald")
    scale = UNIT * {"brood": 2.32, "brute": 1.44, "sprinter": 0.89}.get(kind, 1)
    x, y, depth_z = position(z)
    delta = (x - origin[0], y + (0.64 if low else 0.89) * scale - origin[1], depth_z - origin[2])
    depth = sum(a * b for a, b in zip(delta, direction))
    if depth <= 0 or depth > limit + scale:
        return None
    spread = 0.115 * depth if scatter else 0
    width = (0.53 if low else 0.42) * scale + spread
    height = (0.59 if low else 0.93) * scale + spread
    radii = (width, height, width)
    a = b = 0
    c = -1
    for offset, axis, radius in zip(delta, direction, radii):
        a += (axis / radius) ** 2
        b += offset * axis / radius**2
        c += (offset / radius) ** 2
    disc = b * b - a * c
    if disc < 0:
        return None
    entry = max(0, (b - math.sqrt(disc)) / a)
    return entry if entry <= limit else None


async def shoot(hub, room, player, ray, now):
    s, stats = room.mode_state, player.mode_stats
    pos = player.position()
    if (
        s["phase"] != "fight"
        or not pos
        or player.hp <= 0
        or player.car_mode
        or now < stats.get("ready", 0) - 0.025
        or not isinstance(ray, list)
        or len(ray) != 7
        or not all(type(v) in (float, int) and -5000 < v < 5000 for v in ray)
    ):
        return
    origin, direction, limit = ray[:3], ray[3:6], ray[6]
    offset = math.dist(origin, pos)
    if offset > 8 * UNIT or abs(math.hypot(*direction) - 1) > 0.001 or limit < 0:
        return
    k = stats["gun"]
    delay, reach, damage = GUNS[k]
    limit = min(limit, reach * UNIT + offset)
    stats["ready"] = max(now, stats.get("ready", 0)) + delay
    impacts = []
    for m in room.zombies:
        if m.get("dead") or math.dist(pos, position(m)) > reach * UNIT + 1:
            continue
        contact = ray_hit(m, origin, direction, limit, k == 1)
        if contact is not None:
            impacts.append((contact, m))
    impacts.sort(key=lambda pair: pair[0])
    depth = impacts[0][0] if impacts and k != 1 else limit
    end = [v + d * depth for v, d in zip(origin, direction)]
    hits = []
    if k == 2:
        # Ballistic delay, fixed point of impact. Leading a moving target is up to the player.
        s["shots"].append((s["clock"] + 0.4, end, damage, player.id))
    else:
        for _, m in impacts[: 6 if k == 1 else 1]:
            amount = damage if k == 0 or math.dist(position(m), pos) < 13 * UNIT else 65
            hits.append([m["id"], await hit(hub, room, m, amount)])
    await hub.broadcast_fun(["df_shot", player.id, k, pos, end, hits], room_id=room.id)


async def fire_towers(hub, room, s):
    now = s["clock"]
    for index, t in s["towers"].items():
        if now < t["ready"]:
            continue
        pos, k, level = PADS[index], t["kind"], t["level"]
        _, reach, delay, power = TOWERS[k]
        targets = [
            z for z in room.zombies if not z.get("dead") and math.dist(pos, position(z)) <= reach * UNIT
        ]
        if not targets:
            continue
        target = min(targets, key=remaining)
        end = position(target)
        t["ready"] = now + delay
        for m in targets:
            if k == 0 and m is not target:
                continue
            if k == 1 and m["type"] != "scout":
                m["slow"] = now + 1.3
            if k == 2 and math.dist(position(m), end) > 6 * UNIT:
                continue
            await hit(hub, room, m, round(power * (1 + 0.58 * (level - 1))))
        await hub.broadcast_fun(["df_shot", -index - 1, k + 3, pos, end, []], room_id=room.id)


class Defense:
    id = "defense"
    name = "校园守晶"
    allow_coins = allow_npcs = allow_teams = allow_items = False

    def info(self, hub, room):
        return status(room) if room.mode_state else {"phase": "ready"}

    async def on_join(self, hub, room, player):
        if not room.mode_state:
            fresh(room)
        player.mode_stats = {"gun": 0}
        guns = {p.id: p.mode_stats.get("gun", 0) for p in hub._joined_players(hub, room.id)}
        await hub._send_text(player.ws, json.dumps(["df_init", CONFIG, status(room), guns]))
        await hub.broadcast_fun(["df_gun", player.id, 0], room_id=room.id)

    async def handle_command(self, hub, room, player, data):
        cmd = data[0]
        if cmd in ("sword", "wave", "sword_charge", "equip", "car"):
            return True
        if not cmd.startswith("df_"):
            return False
        async with hub.lock:
            if not player.joined or player.room_id != room.id:
                return True
            now = time.monotonic()
            s = room.mode_state
            stats = player.mode_stats
            value = data[1] if len(data) > 1 and type(data[1]) is int else -1
            if cmd == "df_fire":
                await shoot(hub, room, player, data[1:], now)
                return True
            if cmd == "df_gun" and 0 <= value < len(GUNS):
                if stats["gun"] != value and now >= stats.get("switch", 0):
                    stats.update(gun=value, switch=now + 0.08)
                    await hub.broadcast_fun([cmd, player.id, value], room_id=room.id)
                return True
            if cmd == "df_travel" and now >= stats.get("travel", 0):
                stats["travel"] = now + 3
                lead = min((z for z in room.zombies if not z.get("dead")), key=remaining, default=None)
                lane = lead["lane"] if lead and value else 0
                end = ENDS[lane]
                d = lead["d"] if lead and value else 0
                ahead = 32 if end - d > 90 * UNIT else 18
                pos, yaw = sample(min(end - 2.5, d + ahead * UNIT) if value else end - 2.5, lane)
                await hub._send_text(player.ws, json.dumps(["df_move", pos, yaw + math.pi]))
                return True
            if now < stats.get("action", 0):
                return True
            stats["action"] = now + 0.16
            if cmd == "df_start" and s["phase"] in ("ready", "break"):
                s["wave"] += 1
                s.update(
                    phase="fight",
                    left=WAVES[s["wave"] - 1],
                    spawn=0,
                    wait=0,
                    scale=1 + 0.52 * (len(hub._joined_players(hub, room.id)) - 1),
                )
            elif cmd == "df_reset" and s["phase"] in ("lost", "won"):
                fresh(room)
            elif (
                cmd == "df_build"
                and s["phase"] not in ("lost", "won")
                and 0 <= value < len(PADS)
                and len(data) == 4
                and type(data[2]) is int
                and 0 <= data[2] < len(TOWERS)
            ):
                k = data[2]
                tower = s["towers"].get(value)
                level = tower["level"] if tower else 0
                cost = TOWERS[k][0] + level * 20
                if data[3] != level or level >= 3 or (tower and tower["kind"] != k) or cost > s["cash"]:
                    await hub._send_text(player.ws, '["df_error"]')
                    return True
                s["cash"] -= cost
                s["towers"][value] = {"kind": k, "level": level + 1, "ready": 0}
            else:
                return True
            await hub.broadcast_fun(["df_state", status(room)], room_id=room.id)
        return True

    async def tick(self, hub, room, now, dt):
        if not hub._joined_players(hub, room.id):
            return b""
        s = room.mode_state
        if s["phase"] in ("ready", "won", "lost"):
            return b""
        s["clock"] += dt
        clock = s["clock"]
        dirty = False
        if s["phase"] == "break":
            s["wait"] = max(0, s["wait"] - dt)
            if not s["wait"]:
                s["wave"] += 1
                s.update(
                    phase="fight",
                    left=WAVES[s["wave"] - 1],
                    spawn=0,
                    scale=1 + 0.52 * (len(hub._joined_players(hub, room.id)) - 1),
                )
        if s["phase"] == "fight":
            s["spawn"] -= dt
            if s["left"] and s["spawn"] <= 0 and len(room.zombies) < MAX_LIVE:
                spawn(room)
                dirty = True
            heralds = [position(m) for m in room.zombies if m["type"] == "herald" and not m.get("dead")]
            for z in room.zombies:
                if z.get("dead"):
                    continue
                left = remaining(z) / UNIT
                base = 16 if left > 110 else 7 if left > 52 else 3.6
                slow = 0.55 if z["slow"] > clock else 1
                boost = z["type"] != "herald" and any(math.dist(d, position(z)) <= 13 * UNIT for d in heralds)
                slow = max(0.8, slow) if z["boss"] else slow
                z["velocity"] = base * UNIT * z["speed"] * slow * (1.22 if boost else 1)
                z["d"] += dt * z["velocity"]
                if remaining(z) <= UNIT:
                    s["hp"] = max(0, s["hp"] - z["damage"])
                    z["dead"] = True
                    await hub.broadcast_fun(["df_leak", z["damage"]], room_id=room.id)
                    continue
                (z["x"], z["y"], z["z"]), z["yaw"] = sample(z["d"], z["lane"])
                if z["type"] == "leaper":
                    z["y"] += 0.55 * abs(math.sin(clock * 4))
                elif z["type"] == "scout":
                    z["y"] += 1.03 + 0.22 * math.sin(clock * 3)
                elif z["type"] == "stalker":
                    z["y"] += 0.079 * abs(math.sin(clock * 6 + z["id"]))
            while s["shots"] and s["shots"][0][0] <= clock:
                _, point, power, owner = s["shots"].pop(0)
                hits = []
                for z in room.zombies:
                    if not z.get("dead") and math.dist(point, position(z)) <= 8 * UNIT:
                        hits.append([z["id"], await hit(hub, room, z, power)])
                await hub.broadcast_fun(["df_burst", owner, point, hits], room_id=room.id)
            await fire_towers(hub, room, s)
            if any(z.get("dead") for z in room.zombies):
                room.zombies[:] = [z for z in room.zombies if not z.get("dead")]
                dirty = True
            if not s["hp"] or (not room.zombies and not s["left"]):
                dirty = True
                s["shots"].clear()
                room.zombies.clear()
                if not s["hp"]:
                    s.update(phase="lost", left=0)
                elif s["wave"] == len(WAVES):
                    s["phase"] = "won"
                else:
                    s.update(phase="break", wait=15, cash=s["cash"] + 50)
        if dirty:
            await hub.broadcast_roster(room.id)
        if dirty or clock >= s["sync"]:
            s["sync"] = clock + 0.4
            await hub.broadcast_fun(["df_state", status(room)], room_id=room.id)
        return hub._npc_move_packet_locked(room.zombies)
