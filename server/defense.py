"""Cooperative campus defense. Positions and combat are simulated at room tick rate."""

from __future__ import annotations

import json
import math
import random
import time
from bisect import bisect_right
from functools import lru_cache

if __package__:
    from . import defense_geometry as geometry
    from .defense_routes import ROADS, active_routes, choose_lane
else:
    import defense_geometry as geometry
    from defense_routes import ROADS, active_routes, choose_lane

ROAD, EAST, WEST = ROADS[:3]
# One combat metre in campus coordinates. Keep geometry and navigation in their native space.
UNIT = 1.3


def lengths(road):
    result = [0.0]
    for a, b in zip(road, road[1:]):
        result.append(result[-1] + math.dist(a, b))
    return result


DISTANCES = tuple(map(lengths, ROADS))
ENDS = tuple(d[-1] for d in DISTANCES)
# Magazine capacity and reload time. The shotgun inserts one shell per interval.
CAPACITY = (200, 8, 6, 0, 0, 30, 5, 40, 24, 4)
RELOAD = (3.4, 0.46, 2.15, 0, 0, 1.86, 2.65, 1.42, 2.08, 2.95)
SPIN_UP, SPIN_DOWN = 0.48, 0.72
FIRE_GRACE = 0.025
PRICES = (0, 0, 0, 0, 0, 95, 150, 85, 165, 210)
UPGRADE_COSTS = (100, 200)
WEAPON_POWER = (1, 1.35, 1.8)
ARMOR_POWER = (1, 1.15, 1.3)
EFFECT_RANGE = (1, 1.1, 1.2)
TOWER_POWER = (1, 1.58, 2.16)
TOWER_RANGE = (1, 1.08, 1.16)
GATLING, SWORD, GRENADE = 0, 3, 4
BLAST_RADIUS = {2: 8, GRENADE: 10, 8: 3.8}
# cooldown, reach, damage
GUNS = (
    (0.05, 68, 14),
    (0.68, 24, 115),
    (1.24, 76, 162),
    (0.4, 3.45, 95),
    (3.8, 28, 210),
    (0.11, 78, 26),
    (1.05, 110, 285),
    (0.074, 39, 21),
    (0.28, 57, 52),
    (1.48, 105, 230),
)
# cost, reach, cooldown, damage
TOWERS = (
    (65, 24, 0.52, 14),
    (55, 16, 1.2, 4),
    (90, 21, 1.85, 35),
    (85, 48, 1, 108),
    (165, 65, 2.4, 135),
    (95, 13, 0.36, 14),
    (115, 23, 0.95, 32),
    (145, 50, 2.9, 85),
    (120, 26, 0.19, 10),
    (140, 34, 0.32, 13),
    (85, 19, 2.1, 7),
    (105, 22, 2.4, 11),
    (145, 37, 1.65, 64),
    (160, 39, 2.25, 54),
    (45, 4, 1.18, 70),
)
# Fixed collision envelopes in model metres, independent of the rotating barrel.
TOWER_HEIGHTS = (1.9, 2.5, 2, 2.1, 1.9, 2, 2.8, 2.7, 1.9, 2.1, 2.8, 2.4, 2, 2.1, .34)
MAX_TOWERS = 36
WAVES = (18, 24, 30, 36, 44)
MAX_LIVE = 36
BOSS_INTERVAL = 5
COUNTDOWN_SECONDS = 10
BREAK_SECONDS = 15
WAIT_PHASES = ("break", "countdown")
CRATE_REACH = 2.7 * UNIT
SUPPLIES = {"orbital": 2, "frost": 1, "repair": 1}
TOWER_REPLIES = {"df_build": "df_built", "df_remove": "df_removed", "df_relocate": "df_relocated"}


def wave_size(wave):
    # Grow the opening waves, then alternate lighter and heavier formations.
    if wave <= len(WAVES):
        return WAVES[wave - 1]
    cycle, stage = divmod(wave - 1, BOSS_INTERVAL)
    return min(84, 34 + 4 * cycle + stage * 3)


def start_wave(s, count):
    wave = s["wave"] + 1
    s.update(phase="fight", wave=wave, left=wave_size(wave), spawn=0, wait=0, scale=1 + 0.52 * (count - 1))
    # Keep unclaimed drops through the next wave. Roll once per room, never per tick.
    s["crates"] = {i: c for i, c in s["crates"].items() if c["wave"] >= wave - 1}
    if wave == 1 or wave % BOSS_INTERVAL == 0 or wave - s["last_drop"] >= 3 or random.random() < .55:
        s["drop_at"] = s["clock"] + random.uniform(2, 6)
    else:
        s["drop_at"] = None


def drop_crates(s, count):
    # Known flat courtyard around the objective. Never place a crate inside a tower.
    s["drop_at"] = None
    home = ROAD[-1]
    spots = [(round(home[0] + dx, 2), home[1], round(home[2] + dz, 2))
             for dx in (-8, -5, -2, 2, 5, 8) for dz in (-4, 0, 4, 8)
             if 5 <= math.hypot(dx, dz) <= 10]
    random.shuffle(spots)
    occupied = [t["pos"] for t in s["towers"].values()] + [c["pos"] for c in s["crates"].values()]
    needed = (count + 1) // 2
    for pos in spots:
        if not needed or len(s["crates"]) >= 6:
            break
        if any(math.dist(p, pos) < 2.7 for p in occupied):
            continue
        s["next_crate"] += 1
        s["last_drop"] = s["wave"]
        s["crates"][s["next_crate"]] = {"pos": pos, "wave": s["wave"]}
        occupied.append(pos)
        needed -= 1


CONFIG = {
    "crateReach": CRATE_REACH,
    "roads": ROADS,
    "unit": UNIT,
    "capacity": CAPACITY,
    "spinUp": SPIN_UP,
    "spinDown": SPIN_DOWN,
    "prices": PRICES,
    "upgradeCosts": UPGRADE_COSTS,
    "weaponPower": WEAPON_POWER,
    "armorPower": ARMOR_POWER,
    "blastRadius": BLAST_RADIUS,
    "effectRange": EFFECT_RANGE,
    "towerHeights": TOWER_HEIGHTS,
    "towerPower": TOWER_POWER,
    "towerRange": TOWER_RANGE,
    "maxTowers": MAX_TOWERS,
    "reload": RELOAD,
    "guns": GUNS,
    "towers": TOWERS,
    "bossInterval": BOSS_INTERVAL,
}


def remaining(z):
    return ENDS[z["lane"]] - z["d"]


def sample(distance, lane=0):
    road, points = ROADS[lane], DISTANCES[lane]
    i = min(len(road) - 2, bisect_right(points, distance) - 1)
    a, b = road[i : i + 2]
    t = (distance - points[i]) / (points[i + 1] - points[i])
    return [round(v + (w - v) * t, 2) for v, w in zip(a, b)], math.atan2(b[0] - a[0], b[2] - a[2])


# Measured from the crystal along each cleared path. A rift starts partway
# along its existing road, so navigation, turret priority and travel agree.
RIFT_START = tuple(end - left for end, left in zip(ENDS, (104, 66, 92, 116, 73, 64)))
CONFIG["rifts"] = [sample(d, lane) for lane, d in enumerate(RIFT_START)]


@lru_cache(maxsize=32)
def rift_lanes(wave):
    plan = active_routes(wave)
    count = 3 if wave % BOSS_INTERVAL == 0 else 1 if wave < 3 else 2
    return tuple(plan[(wave - 1 + i) % 3] for i in range(count))


@lru_cache(maxsize=32)
def rift_schedule(wave):
    # Every third reinforcement uses a portal. Keep the boss at the south gate.
    lanes = rift_lanes(wave)
    end = wave_size(wave) - int(wave % BOSS_INTERVAL == 0)
    return {i: lanes[n % len(lanes)] for n, i in enumerate(range(5, end, 3))}


def rifts_remaining(wave, spawned):
    counts = dict.fromkeys(rift_lanes(wave), 0)
    for i, lane in rift_schedule(wave).items():
        if i >= spawned:
            counts[lane] += 1
    return [(lane, count) for lane, count in counts.items() if count]


def position(z):
    return z["x"], z["y"], z["z"]


def fresh(room):
    room.zombies.clear()
    room.mode_state = {
        "phase": "ready",
        "wave": 0,
        "hp": 100,
        "cash": 150,
        "unlimited": getattr(room, "unlimited", False),
        "kills": 0,
        "left": 0,
        "wait": 0.0,
        "spawn": 0.0,
        "serial": 0,
        "towers": {},
        # Keep stale requests from a previous match from targeting a new tower.
        "next_tower": room.mode_state.get("next_tower", 0),
        "next_crate": room.mode_state.get("next_crate", 0),
        "crates": {}, "drop_at": None, "last_drop": 0,
        "shots": [],
        "sync": 0.0,
        "clock": 0.0,
    }


def status(room, include_towers=True):
    s = room.mode_state
    alive = [z for z in room.zombies if not z.get("dead")]
    lead = min(alive, key=remaining, default=None)
    route_wave = s["wave"] + (s["phase"] == "ready" or s["phase"] in WAIT_PHASES)
    payload = {
        "phase": s["phase"],
        "wave": s["wave"],
        "hp": s["hp"],
        "cash": s["cash"],
        "kills": s["kills"],
        "remaining": len(alive) + s["left"],
        "hasTargets": bool(alive),
        "wait": math.ceil(s["wait"]),
        "distance": round(remaining(lead) / UNIT) if lead else None,
        "lane": lead["lane"] % 3 if lead else None,
        "riftLead": bool(lead and lead.get("rift")),
        "rifts": [] if s["phase"] == "lost" else rifts_remaining(
            route_wave, wave_size(route_wave) - s["left"] if s["phase"] == "fight" else 0
        ),
        "routes": active_routes(route_wave),
        "nextRoutes": active_routes(route_wave + 1),
        "unlimited": s["unlimited"],
        "crates": [[i, c["pos"]] for i, c in s["crates"].items()],
    }
    if s["phase"] == "ready" or s["phase"] in WAIT_PHASES:
        payload["intel"] = forecast(route_wave, s["serial"])
    if include_towers:
        payload["towers"] = [[i, t["kind"], t["level"], t["pos"]] for i, t in s["towers"].items()]
    return payload


# HP multiplier, pace and damage at the crystal. Rotate the starting point with
# the room serial so that fast/heavy enemies don't always take the same turn.
SPECIES = {
    "stalker": ("伏行异种", 0.84, 1.12, 8),
    "scout": ("浮空哨兵", 0.74, 1.18, 9),
    "herald": ("唤群者", 1.15, 0.92, 12),
    "brood": ("巢母", 7, 0.8, 50),
    "infected": ("感染者", 1, 1, 10),
    "sprinter": ("疾行尸", 0.72, 1.38, 8),
    "leaper": ("跃行异种", 0.93, 1.15, 10),
    "brute": ("重装感染者", 2.35, 0.8, 22),
    "mantis": ("断刃螳", 1.07, 1.02, 11),
    "manta": ("雷翼鳐", 0.89, 1.24, 9),
    "bastion": ("盾角犀", 2.1, 0.76, 20),
    "hound": ("脊猎犬", 0.77, 1.21, 8),
    "oracle": ("垂星祭司", 1.34, 0.88, 13),
}
OPENING = ("stalker", "scout", "infected", "sprinter", "herald", "brute", "mantis", "leaper", "manta")
FORMATION = ("hound", "leaper", "herald", "scout", "brute", "infected", "mantis", "stalker",
             "sprinter", "bastion", "oracle", "manta", "hound")
AIR = frozenset(("scout", "manta", "oracle"))
ARMORED = frozenset(("brute", "brood", "bastion"))
# Shared with rendering so each silhouette scales with its hit volume.
SIZES = {"brood": 2.32, "brute": 1.44, "sprinter": 0.89, "bastion": 1.52, "mantis": 1.08, "hound": 1.06}
CONFIG["enemySizes"] = SIZES


CONFIG["enemyNames"] = {k: v[0] for k, v in SPECIES.items()}


def wave_entry(w, index, serial):
    """One schedule for both the planning display and live spawns."""
    size = wave_size(w)
    boss = w % BOSS_INTERVAL == 0 and index == size - 1
    formation = OPENING if w == 1 else FORMATION
    kind = "brood" if boss else formation[serial % len(formation)]
    rift = rift_schedule(w).get(index)
    if rift is not None:
        return kind, rift
    # Release the short eastern flank in the second half.
    if boss or index < 3:
        gate = 0
    elif index >= size // 2 and index % 3 == 0:
        gate = 1
    else:
        gate = 2 if index % 2 else 0
    return kind, choose_lane(w, index, boss, gate)


@lru_cache(maxsize=32)
def forecast(wave, serial):
    counts = {}
    lanes = [0] * len(ROADS)
    for i in range(wave_size(wave)):
        kind, lane = wave_entry(wave, i, serial + i)
        counts[kind] = counts.get(kind, 0) + 1
        lanes[lane] += 1
    return {"wave": wave, "counts": counts, "lanes": lanes}


def spawn(room):
    s = room.mode_state
    w = s["wave"]
    index = wave_size(w) - s["left"]
    kind, lane = wave_entry(w, index, s["serial"])
    rift = index in rift_schedule(w)
    s["serial"] += 1
    n = s["serial"]
    boss = kind == "brood"
    name, scale, speed, damage = SPECIES[kind]
    extra = max(0, w - len(WAVES))
    hp = round((66 + min(w, len(WAVES)) * 35 + extra * 21) * scale * s["scale"])
    start = RIFT_START[lane] if rift else 0
    (x, y, z), yaw = sample(start, lane)
    room.zombies.append(
        {
            "id": 64000 + 1 + (n - 1) % 1534,
            "name": f"{name}·{n}",
            "type": kind,
            "hp": hp,
            "max_hp": hp,
            "x": x,
            "y": y,
            "z": z,
            "d": start,
            "rift": rift,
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
    # Short staggered packs, then a gap to reload. Never dump a stalled queue in one tick.
    s["spawn"] = max(.50, .84 - w * .044) + (1.05 if (index + 1) % 6 == 0 else 0)


def march_speed(wave, left, pace, nearby):
    # Late waves already add health and density. Limit stacked sprint and aura
    # bonuses before applying tower slows. Fast travel is for empty roads only.
    late = min(1.0, max(0, wave - 5) / 10)
    if left <= 52:
        base, cap = 3.6 - 0.6 * late, 5.6 - 1.2 * late
    elif left <= 110:
        base, cap = 7 - 1.6 * late, 10 - 3 * late
    else:
        base, cap = 16 - 5 * late, 20 - 6 * late
    if nearby:
        base, cap = min(base, 4.2), min(cap, 5.4)
    return min(cap, base * pace) * UNIT


def close_enough(z, pos, distance, walkable):
    # Compare feet to the route surface, even for hovering monsters. The
    # outdoor ground grid excludes the raised landing and the arch steps.
    x, y, depth = pos
    ground = sample(z["d"], z["lane"])[0][1]
    if abs(y - ground) > 1.25 or abs(y - z["y"]) > 2.05:
        return False
    if ground > 0.4 and -226 <= depth <= -192 and -122 <= x <= -90:
        return True
    steps = max(1, math.ceil(distance / 0.5))
    return all(walkable(z["x"] + (x - z["x"]) * i / steps,
                        z["z"] + (depth - z["z"]) * i / steps) for i in range(1, steps + 1))


def passing_attack(z, targets, clock, walkable, events):
    """Briefly face one nearby player. Never chase or stop the column indefinitely."""
    active = z.get("strike")
    if z.get("jam", 0) > clock:
        z.pop("strike", None)
        return False, False
    reach = (2.35 if z["boss"] else 1.7) * UNIT
    if active:
        target, due = active
        if clock < due:
            return True, True
        del z["strike"]
        # Recheck only the original target. A dodge must not hit a teammate.
        if target in targets:
            player, pos = targets[target]
            distance = math.hypot(pos[0] - z["x"], pos[2] - z["z"])
            if distance <= reach + 0.3 and close_enough(z, pos, distance, walkable):
                damage = 26 if z["boss"] else 17 if z["type"] in ARMORED else 11
                events.append(["hit", z["id"], target, damage, z["name"], position(z)])
        return False, True

    nearby = False
    candidate = None
    best = reach
    for player, pos in targets.values():
        dx, dz = pos[0] - z["x"], pos[2] - z["z"]
        d2 = dx * dx + dz * dz
        if d2 > (12 * UNIT) ** 2 or abs(pos[1] - z["y"]) > 2.05:
            continue
        nearby = True
        if (d2 > best * best or clock < z.get("strike_after", 0)
                or clock < player.mode_stats.get("threat_after", 0)):
            continue
        distance = math.sqrt(d2)
        if close_enough(z, pos, distance, walkable):
            candidate, best = (player, math.atan2(dx, dz)), distance
    if candidate is None:
        return False, nearby
    player, z["yaw"] = candidate
    delay = 0.7 if z["boss"] else 0.5
    z["strike"] = (player.id, clock + delay)
    z["strike_after"] = clock + delay + 2.5
    player.mode_stats["threat_after"] = clock + delay + 0.85
    events.append(["warn", z["id"], player.id, delay, z["name"]])
    return True, True


def damage_mob(s, z, damage):
    actual = min(damage, z["hp"])
    z["hp"] -= actual
    if not z["hp"]:
        z["dead"] = True
        s["kills"] += 1
        s["cash"] += 8 if z["type"] in ARMORED else 4
    return actual


async def hit(hub, room, z, damage):
    if z.get("dead"):
        return 0
    actual = damage_mob(room.mode_state, z, damage)
    await hub.broadcast_fun(["hp", z["id"], z["name"], z["hp"]], room_id=room.id)
    return actual


def ray_hit(z, origin, direction, limit, scatter):
    """Intersect the fixed sight line with the monster silhouette, expanded only for buckshot."""
    kind = z["type"]
    low = kind in ("stalker", "leaper", "brood", "scout", "manta", "bastion", "hound")
    scale = UNIT * SIZES.get(kind, 1)
    x, y, depth_z = position(z)
    delta = (x - origin[0], y + (0.64 if low else 0.89) * scale - origin[1], depth_z - origin[2])
    depth = sum(a * b for a, b in zip(delta, direction))
    if depth <= 0 or depth > limit + scale:
        return None
    spread = 0.115 * depth if scatter else 0
    width = (0.53 if low else 0.42) * scale + spread
    height = (0.59 if low else 0.93) * scale + spread
    if kind == "manta":
        width, height = 0.83 * scale + spread, 0.38 * scale + spread
    elif kind in ("hound", "bastion"):
        width = (0.61 if kind == "hound" else 0.72) * scale + spread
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


async def ammo(hub, p):
    await hub._send_text(p.ws, json.dumps(["df_ammo", p.mode_stats["ammo"]]))


def spin_speed(stats, now):
    # Evaluate only on an input edge or a late join. No per-tick rotor packets.
    held, initial, since = stats.get("spin", (False, 0, now))
    elapsed = max(0, now - since)
    return min(1, initial + elapsed / SPIN_UP) if held else max(0, initial - elapsed / SPIN_DOWN)


async def stop_spin(hub, p):
    if p.mode_stats.pop("spin", None) is not None:
        await hub.broadcast_fun(["df_spin", p.id, False, 0], room_id=p.room_id)


async def reload(hub, p, now):
    stats = p.mode_stats
    k = stats["gun"]
    if not CAPACITY[k] or "loading" in stats or stats["ammo"][k] >= CAPACITY[k]:
        return
    count = CAPACITY[k] - stats["ammo"][k] if k == 1 else 1
    stats["loading"] = now + RELOAD[k]
    await stop_spin(hub, p)
    await hub.broadcast_fun(["df_reload", p.id, k, round(RELOAD[k] * count * 1000)], room_id=p.room_id)


async def finish_reload(hub, p, now):
    stats = p.mode_stats
    k = stats["gun"]
    if now < stats.get("loading", math.inf):
        return
    if k == 1:
        count = 1 + int((now - stats["loading"]) / RELOAD[k])
        stats["ammo"][k] = min(CAPACITY[k], stats["ammo"][k] + count)
        stats["loading"] += count * RELOAD[k]
    else:
        stats["ammo"][k] = CAPACITY[k]
    if stats["ammo"][k] >= CAPACITY[k]:
        del stats["loading"]
    await ammo(hub, p)


async def melee(hub, room, p, data, now):
    stats = p.mode_stats
    pos = p.position()
    if stats["gun"] != SWORD or not pos or p.hp <= 0 or p.car_mode:
        return
    if data[0] == "sword_charge":
        stats["charge"] = max(stats.get("ready", 0), now) if len(data) > 1 and data[1] is True else math.inf
        return
    wave = data[0] == "wave"
    if now < stats.get("ready", 0) - 0.045 or (wave and now < stats.get("wave", 0)):
        return
    combo = data[2] if len(data) > 2 and type(data[2]) is int and 0 <= data[2] <= 3 else 0
    if combo == 3 and now - stats.get("charge", math.inf) < 0.51:
        combo = 0
    heavy = combo == 3
    stats.pop("charge", None)
    stats["ready"] = now + (0.68 if heavy else 0.4)
    if wave:
        stats["wave"] = now + 4
    event = ["wave", p.id, p.yaw, pos] if wave else ["sword", p.id, p.name, p.yaw, combo]
    await hub.broadcast_fun(event, room_id=p.room_id, exclude=p.ws)
    yaw = p.yaw * 0.001
    tier = stats["levels"][SWORD] - 1
    power = int((118 if wave else 205 if heavy else GUNS[SWORD][2]) * WEAPON_POWER[tier] + 0.5)
    contacts = []
    for z in room.zombies:
        if z.get("dead") or abs(z["y"] - pos[1]) > 2.5:
            continue
        dx, dz = z["x"] - pos[0], z["z"] - pos[2]
        dist = math.hypot(dx, dz)
        forward = dx * math.sin(yaw) + dz * math.cos(yaw)
        reach = (12 if wave else 4.4 if heavy else GUNS[SWORD][1]) * UNIT
        if dist > reach or forward <= 0 or forward < dist * (0.83 if wave else 0.23 if heavy else 0.34):
            continue
        damage = await hit(hub, room, z, power)
        if wave and not z["boss"]:
            z["d"] = max(0, z["d"] - 3.5 * UNIT * EFFECT_RANGE[tier])
        contacts.append([z["id"], damage, z["hp"]])
    if contacts:
        strike = data[1] if len(data) > 1 and type(data[1]) is int else 0
        if not wave:
            await hub._send_text(p.ws, json.dumps(["sword_fx", "hit", len(contacts), contacts, strike]))
        else:
            await hub._send_text(p.ws, json.dumps(["df_hits", contacts]))


async def shoot(hub, room, player, ray, now):
    s, stats = room.mode_state, player.mode_stats
    pos = player.position()
    if (
        s["phase"] not in ("ready", "break", "countdown", "fight")
        or not pos
        or player.hp <= 0
        or player.car_mode
        or now < stats.get("ready", 0) - FIRE_GRACE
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
    if k == SWORD:
        return
    fire_time = max(now, stats.get("ready", 0))
    if k == GATLING:
        held, initial, since = stats.get("spin", (False, 0, now))
        full_speed = since + (1 - initial) * SPIN_UP
        if not held or now < full_speed - FIRE_GRACE:
            return
        # Grace can advance an arriving packet but must not compound into a higher rate.
        fire_time = max(fire_time, full_speed)
    if CAPACITY[k]:
        await finish_reload(hub, player, now)
        if not stats["ammo"][k]:
            await reload(hub, player, now)
            return
        if "loading" in stats:
            if k != 1:
                return
            del stats["loading"]
            await hub.broadcast_fun(["df_reload", player.id, k, 0], room_id=room.id)
        stats["ammo"][k] -= 1
    elif now < stats.get("grenade", 0):
        return
    delay, reach, damage = GUNS[k]
    level = stats["levels"][k]
    tier = level - 1
    power = WEAPON_POWER[tier]
    wall = limit < reach * UNIT + offset - 0.08
    limit = min(limit, reach * UNIT + offset)
    if k == GRENADE:
        stats["grenade"] = now + delay
        stats["ready"] = now + 0.46
    else:
        stats["ready"] = fire_time + delay
    impacts = []
    for m in room.zombies:
        if m.get("dead") or math.dist(pos, position(m)) > reach * UNIT + 1:
            continue
        contact = ray_hit(m, origin, direction, limit, k == 1)
        if contact is not None:
            impacts.append((contact, m))
    impacts.sort(key=lambda pair: pair[0])
    max_hits = 6 + tier if k == 1 else 4 + tier if k == 9 else 1
    depth = impacts[0][0] if impacts and k != 1 else limit
    if k == 9 and impacts:
        depth = impacts[:max_hits][-1][0]
    end = [v + d * depth for v, d in zip(origin, direction)]
    hits = []
    if k in (2, GRENADE):
        # Ballistic delay, fixed point of impact. Leading a moving target is up to the player.
        if k == GRENADE:
            end[1] = min(end[1], max(pos[1], 0.08) + 0.26)
        # Damage and radius follow the launch tier even after a swap, upgrade or disconnect.
        due = s["clock"] + (0.85 if k == GRENADE else 0.4)
        s["shots"].append((due, end, int(damage * power + 0.5), player.id, k, level))
        s["shots"].sort(key=lambda shot: shot[0])
    elif k == 8:
        # Plasma discharges only on impact, never at the arbitrary end of a miss.
        if impacts or wall:
            for m in room.zombies:
                if m.get("dead"):
                    continue
                direct = impacts and impacts[0][1] is m
                if direct or math.dist(position(m), end) <= BLAST_RADIUS[k] * EFFECT_RANGE[tier] * UNIT:
                    amount = int((damage if direct else 31) * power + 0.5)
                    hits.append([m["id"], await hit(hub, room, m, amount)])
    else:
        for _, m in impacts[:max_hits]:
            amount = damage
            if k == 1 and math.dist(position(m), pos) >= 13 * UNIT:
                amount = 65
            elif k == 7 and math.dist(position(m), pos) > 18 * UNIT:
                amount = 12
            bonus = ARMOR_POWER[tier] if k in (0, 5, 6, 7) and m["type"] in ARMORED else 1
            hits.append([m["id"], await hit(hub, room, m, int(amount * power * bonus + 0.5))])
    effect = 6 if k == GRENADE else k + 10 if k >= 5 else k
    event = ["df_shot", player.id, effect, pos, end, hits, wall]
    if wall and not impacts and CAPACITY[k]:
        event.extend((None, origin))
    await hub.broadcast_fun(event, room_id=room.id)
    if CAPACITY[k]:
        await ammo(hub, player)
        if not stats["ammo"][k]:
            await reload(hub, player, now)


def tower_targets(k, level, candidates):
    """Candidates are in order of distance to the crystal."""
    first = candidates[0]
    if k == 4:
        return [max(candidates, key=lambda z: z["hp"])]
    if k == 12:
        return [next((z for z in candidates if z["type"] in ARMORED), first)]
    if k in (2, 7, 11):
        radius = {2: 6, 7: 9, 11: 7}[k] * UNIT
        return [z for z in candidates if math.dist(position(z), position(first)) <= radius]
    if k == 6:
        chain = [first]
        for _ in range(level + 1):
            start = position(chain[-1])
            nxt = min(
                (z for z in candidates if z not in chain),
                key=lambda z: math.dist(position(z), start),
                default=None,
            )
            if not nxt or math.dist(start, position(nxt)) > 9 * UNIT:
                break
            chain.append(nxt)
        return chain
    if k == 13:
        return candidates[:3]
    if k in (1, 5, 10, 14):
        return candidates
    return [first]


async def fire_towers(hub, room, s):
    now = s["clock"]
    if not s["towers"] or not room.zombies:
        return
    alive = sorted((m for m in room.zombies if not m.get("dead")), key=remaining)
    changed = {}
    for m in alive:
        if m.get("poison", 0) >= now and m.get("poisonTick", 0) <= now and "venom" in m:
            m["poisonTick"] = now + 0.5
            damage_mob(s, m, m["venom"])
            changed[m["id"]] = m
    for index, t in s["towers"].items():
        if now < t["ready"]:
            continue
        pos, k, level = t["pos"], t["kind"], t["level"]
        _, reach, delay, power = TOWERS[k]
        distance_limit = reach * UNIT * TOWER_RANGE[level - 1]
        candidates = []
        for m in alive:
            if m.get("dead") or k == 3 and m["type"] not in AIR or k == 14 and m["type"] in AIR:
                continue
            dist = math.dist(pos, position(m))
            if dist > distance_limit or (k == 7 and dist < 9 * UNIT):
                continue
            if k == 14 and abs(m["y"] - pos[1]) > .65:
                continue
            if t.get("structural") and not geometry.visible(pos, position(m), (.2 if k == 14 else 1.37) * UNIT):
                continue
            candidates.append(m)
            # These weapons only use the leading visible target.
            if k in (0, 3, 8, 9):
                break
        if not candidates:
            t.update(ready=now + 0.16, lock=None, streak=0)
            continue
        targets = tower_targets(k, level, candidates)
        target = targets[0]
        end = position(target)
        t["ready"] = now + delay
        damage = power * TOWER_POWER[level - 1]
        if k in (8, 9):
            if k == 9 and target["id"] != t.get("lock"):
                t["streak"] = 0
            t["lock"] = target["id"]
            damage *= 1 + 0.15 * t.get("streak", 0)
            t["streak"] = min(6, t.get("streak", 0) + 1)
        for m in targets:
            if k == 1 and m["type"] not in AIR:
                m["slow"] = now + 1.3
            if k == 5 and m is not target:
                dx, dz = end[0] - pos[0], end[2] - pos[2]
                mx, mz = m["x"] - pos[0], m["z"] - pos[2]
                if dx * mx + dz * mz < 0.84 * math.hypot(dx, dz) * math.hypot(mx, mz):
                    continue
            if k == 10 and now >= m.get("resist", 0):
                m.update(jam=now + 0.55, resist=now + 1.6)
            if k == 11:
                if now >= m.get("poison", 0):
                    m.update(poisonTick=now + 0.5, venom=0)
                m.update(poison=now + 2.2, venom=max(m["venom"], int(damage + 0.5)))
            bonus = 2.5 if k == 12 and m["type"] in ARMORED else 1
            damage_mob(s, m, int(damage * bonus + 0.5))
            changed[m["id"]] = m
        points = [position(m) for m in targets[1:]] if k in (6, 13) else []
        await hub.broadcast_fun(["df_shot", -index - 1, k + 3, pos, end, [], False, points], room_id=room.id)
    # Multiple towers may hit the same monster in this tick. Send its final HP once.
    for m in changed.values():
        await hub.broadcast_fun(["hp", m["id"], m["name"], m["hp"]], room_id=room.id)


def valid_point(pos):
    return (
        isinstance(pos, list)
        and len(pos) == 3
        and all(type(v) in (float, int) and -600 < v < 600 for v in pos)
    )


def tower_cost(kind, level):
    """Price of the next level. A new placement starts at level zero."""
    return TOWERS[kind][0] + level * 20


def upgrade_weapon(s, stats, data):
    # Levels belong to weapon IDs, not the three replaceable loadout slots.
    if s["phase"] == "lost":
        return "本局已结束"
    if len(data) != 3 or type(data[1]) is not int or type(data[2]) is not int:
        return "无效的武器升级请求"
    _, k, level = data
    if k not in (SWORD, GRENADE) and k not in stats["owned"]:
        return "请先购买这件武器"
    if stats["levels"][k] != level:
        return "武器等级已变化"
    if level >= len(WEAPON_POWER):
        return "武器已满级"
    if not s["unlimited"]:
        cost = UPGRADE_COSTS[level - 1]
        if s["cash"] < cost:
            return "补给不足"
        s["cash"] -= cost
    stats["levels"][k] += 1
    return None


async def supply_action(hub, room, player, data, now):
    """One server-owned consumable slot, independent of loadout and unlimited ammo."""
    s, stats = room.mode_state, player.mode_stats
    pos = player.position()
    if (s["phase"] in ("ready", "lost") or not pos or player.hp <= 0 or player.car_mode
            or len(data) < 2 or type(data[1]) is not int):
        return
    item = stats.get("supply")
    key = data[1]
    if data[0] == "df_open_crate":
        crate = s["crates"].get(key)
        if len(data) != 2 or not crate or item or math.dist(pos, crate["pos"]) > CRATE_REACH:
            return
        del s["crates"][key]
        choices = ("orbital", "frost", "repair") if s["hp"] < 100 else ("orbital", "frost")
        kind = random.choice(choices)
        stats["supply"] = item = [key, kind, SUPPLIES[kind]]
        await hub._send_text(player.ws, json.dumps(["df_supply", item]))
        await hub.broadcast_fun(["df_special", player.id, "open", crate["pos"]], room_id=room.id)
    else:
        # Include the remaining count so a duplicate cannot spend the next charge.
        if (not item or len(data) != 3 or type(data[2]) is not int or (key, data[2]) != (item[0], item[2])
                or now < stats.get("supply_ready", 0)):
            return
        kind = item[1]
        alive = [m for m in room.zombies if not m.get("dead")]
        hits = []
        point = ROAD[-1]
        if kind == "repair":
            if s["hp"] >= 100:
                return
            s["hp"] = min(100, s["hp"] + 30)
        elif s["phase"] != "fight" or not alive:
            return
        elif kind == "orbital":
            point = position(min(alive, key=remaining))
            amount = 450 + min(s["wave"], 40) * 30
            for m in alive:
                if math.dist(point, position(m)) <= 9 * UNIT:
                    hits.append([m["id"], await hit(hub, room, m, amount)])
        elif kind == "frost":
            point = pos
            for m in alive:
                duration = 1.5 if m["boss"] else 4
                m["frozen"] = s["clock"] + duration
                hits.append([m["id"], duration])
                m.pop("strike", None)
        item[2] -= 1
        stats["supply_ready"] = now + .8
        if not item[2]:
            del stats["supply"]
        await hub._send_text(player.ws, json.dumps(["df_supply", stats.get("supply")]))
        await hub.broadcast_fun(["df_special", player.id, kind, point, hits], room_id=room.id)
    await hub.broadcast_fun(["df_state", status(room, False)], room_id=room.id)


class Defense:
    id = "defense"
    name = "守护高三楼"
    allow_coins = allow_npcs = allow_teams = allow_items = False

    def info(self, hub, room):
        return status(room, False) if room.mode_state else {"phase": "ready"}

    async def on_join(self, hub, room, player):
        if not room.mode_state:
            fresh(room)
        player.mode_stats = {
            "gun": 0, "ammo": list(CAPACITY), "loadout": [0, 1, 2, 3, 4],
            "owned": [0, 1, 2], "levels": [1] * len(GUNS),
        }
        players = hub._joined_players(hub, room.id)
        guns = {p.id: p.mode_stats.get("gun", 0) for p in players}
        levels = {p.id: p.mode_stats["levels"] for p in players}
        await hub._send_text(player.ws, json.dumps(["df_init", CONFIG, status(room), guns, levels]))
        now = time.monotonic()
        for p in players:
            if "spin" in p.mode_stats:
                held = p.mode_stats["spin"][0]
                speed = spin_speed(p.mode_stats, now)
                if held or speed:
                    await hub._send_text(player.ws, json.dumps(["df_spin", p.id, held, speed]))
        await hub.broadcast_fun(["df_gun", player.id, 0], room_id=room.id)

    async def handle_command(self, hub, room, player, data):
        cmd = data[0]
        if cmd in ("equip", "car"):
            return True
        if not cmd.startswith("df_") and cmd not in ("sword", "sword_charge", "wave"):
            return False
        async with hub.lock:
            if not player.joined or player.room_id != room.id:
                return True
            now = time.monotonic()
            s = room.mode_state
            stats = player.mode_stats
            value = data[1] if len(data) > 1 and type(data[1]) is int else -1
            if cmd in ("df_open_crate", "df_use_supply"):
                await supply_action(hub, room, player, data, now)
                return True
            if cmd in ("sword", "sword_charge", "wave"):
                await melee(hub, room, player, data, now)
                return True
            if cmd == "df_reload":
                await reload(hub, player, now)
                return True
            if cmd == "df_spin":
                if len(data) != 2 or type(data[1]) is not bool or stats["gun"] != GATLING:
                    return True
                held = data[1]
                if held == stats.get("spin", (False,))[0]:
                    return True
                if held:
                    if s["phase"] == "lost" or player.hp <= 0 or player.car_mode:
                        return True
                    await finish_reload(hub, player, now)
                    if "loading" in stats or not stats["ammo"][GATLING]:
                        return True
                speed = spin_speed(stats, now)
                stats["spin"] = (held, speed, now)
                await hub.broadcast_fun(["df_spin", player.id, held, speed], room_id=room.id)
                return True
            if cmd == "df_fire":
                await shoot(hub, room, player, data[1:], now)
                return True
            if cmd == "df_upgrade":
                error = upgrade_weapon(s, stats, data)
                if error:
                    await hub._send_text(player.ws, json.dumps(["df_error", error]))
                    return True
                await hub.broadcast_fun(["df_levels", player.id, stats["levels"][:]], room_id=room.id)
                if not s["unlimited"]:
                    await hub.broadcast_fun(["df_state", status(room, False)], room_id=room.id)
                return True
            if cmd == "df_buy":
                if (
                    s["phase"] == "lost"
                    or len(data) != 3
                    or value not in (0, 1, 2)
                    or type(data[2]) is not int
                    or not 0 <= data[2] < len(GUNS)
                    or not CAPACITY[data[2]]
                ):
                    return True
                slots, owned = stats["loadout"], stats["owned"]
                slot, value = value, data[2]
                if value not in owned:
                    if not s["unlimited"]:
                        if s["cash"] < PRICES[value]:
                            await hub._send_text(player.ws, json.dumps(["df_error", "补给不足"]))
                            return True
                        s["cash"] -= PRICES[value]
                        await hub.broadcast_fun(["df_state", status(room, False)], room_id=room.id)
                    owned.append(value)
                if value in slots:
                    slots[slots.index(value)] = slots[slot]
                slots[slot] = value
                await hub._send_text(player.ws, json.dumps(["df_loadout", slots, owned]))
                cmd = "df_gun"
            if cmd == "df_gun" and value in stats["loadout"]:
                if stats["gun"] != value:
                    await finish_reload(hub, player, now)
                    await stop_spin(hub, player)
                    stats.pop("loading", None)
                    stats.pop("charge", None)
                    stats["gun"] = value
                    player.weapon = "sword" if value == SWORD else "empty"
                    await hub.broadcast_fun(["equip", player.id, player.weapon], room_id=room.id)
                    await hub.broadcast_fun([cmd, player.id, value], room_id=room.id)
                    if CAPACITY[value] and not stats["ammo"][value]:
                        await reload(hub, player, now)
                return True
            if cmd == "df_travel" and now >= stats.get("travel", 0):
                if value >= 2:
                    if s["phase"] not in ("ready", *WAIT_PHASES):
                        return True
                    lanes = rift_lanes(s["wave"] + 1)
                    if value - 2 >= len(lanes):
                        return True
                    lane = lanes[value - 2]
                    pos, _ = sample(RIFT_START[lane] + 14, lane)
                    x, _, z = CONFIG["rifts"][lane][0]
                    facing = math.atan2(x - pos[0], z - pos[2])
                    stats["travel"] = now + 3
                    await hub._send_text(player.ws, json.dumps(["df_move", pos, facing]))
                    return True
                stats["travel"] = now + 3
                lead = min((z for z in room.zombies if not z.get("dead")), key=remaining, default=None)
                lane = lead["lane"] if lead and value else 0
                if value and (s["phase"] == "ready" or s["phase"] in WAIT_PHASES):
                    lane = active_routes(s["wave"] + 1)[0]
                end = ENDS[lane]
                d = lead["d"] if lead and value else 0
                ahead = 32 if end - d > 90 * UNIT else 18
                pos, yaw = sample(min(end - 2.5, d + ahead * UNIT) if value else end - 2.5, lane)
                facing = yaw + math.pi
                if lead and value:
                    facing = math.atan2(lead["x"] - pos[0], lead["z"] - pos[2])
                await hub._send_text(player.ws, json.dumps(["df_move", pos, facing]))
                return True
            if cmd == "df_start" and s["phase"] == "ready":
                s.update(phase="countdown", wait=COUNTDOWN_SECONDS)
            elif cmd == "df_start" and s["phase"] in WAIT_PHASES:
                start_wave(s, len(hub._joined_players(hub, room.id)))
            elif cmd == "df_reset" and s["phase"] == "lost":
                fresh(room)
                for p in hub._joined_players(hub, room.id):
                    p.mode_stats.pop("threat_after", None)
                    p.mode_stats.pop("supply", None)
                    p.mode_stats.pop("supply_ready", None)
                    await stop_spin(hub, p)
                    if any(level > 1 for level in p.mode_stats["levels"]):
                        p.mode_stats["levels"] = [1] * len(GUNS)
                        await hub.broadcast_fun(["df_levels", p.id, p.mode_stats["levels"][:]], room_id=room.id)
            elif cmd in TOWER_REPLIES and s["phase"] != "lost":
                # Throttle construction independently. Starting a wave immediately
                # after placing the last tower must not swallow the G key.
                if now < stats.get("action", 0):
                    return True
                stats["action"] = now + 0.16
                error = self.build(s, data) if cmd == "df_build" else self.edit_tower(s, data)
                if error:
                    await hub._send_text(player.ws, json.dumps(["df_error", error]))
                    return True
                reply = [TOWER_REPLIES[cmd]]
                if cmd != "df_build":
                    reply.append(value)
                await hub._send_text(player.ws, json.dumps(reply))
            else:
                return True
            await hub.broadcast_fun(["df_state", status(room)], room_id=room.id)
        return True

    def structural_site(self, pos):
        x, y, z = pos
        court = -122 <= x <= -90 and -226 <= z <= -197 and abs(y - 2.18) < 0.35
        return not court and (abs(y) > 0.55 or not self.walkable(x, z))

    def site_error(self, s, pos, moving=None, *, kind=0):
        if self.structural_site(pos) and not geometry.supports(pos, TOWER_HEIGHTS[kind] * UNIT):
            return "请选择平整、有足够空间的地面、楼板或屋顶"
        if any(math.dist(pos, c["pos"]) < 2.7 for c in s["crates"].values()):
            return "请避开补给宝箱"
        if math.dist(pos, ROAD[-1]) < 4.2 or any(
            i != moving and math.dist(pos, t["pos"]) < 3.1 for i, t in s["towers"].items()
        ):
            return "请避开水晶和已有防御塔"
        return None

    def edit_tower(self, s, data):
        # Check the snapshot the teammate acted on before changing shared state.
        remove = data[0] == "df_remove"
        if len(data) != (4 if remove else 5):
            return "无效的布防请求"
        site, level, old_pos = data[1:4]
        if type(site) is not int or type(level) is not int or not valid_point(old_pos):
            return "无效的布防请求"
        tower = s["towers"].get(site)
        if not tower or tower["level"] != level or tower["pos"] != old_pos:
            return "队友已调整这座塔"
        if remove:
            if not s["unlimited"]:
                s["cash"] += sum(tower_cost(tower["kind"], n) for n in range(level))
            del s["towers"][site]
        else:
            if not valid_point(data[4]):
                return "无效坐标"
            pos = [round(v, 2) for v in data[4]]
            error = self.site_error(s, pos, moving=site, kind=tower["kind"])
            if error:
                return error
            tower["pos"] = pos
            if self.structural_site(pos):
                tower["structural"] = True
            else:
                tower.pop("structural", None)
        return None

    def build(self, s, data):
        # A new tower carries a ground point. Upgrades reference a server-assigned id and level.
        if (
            len(data) != 4
            or type(data[2]) is not int
            or not 0 <= data[2] < len(TOWERS)
            or type(data[3]) is not int
        ):
            return "无效的布防请求"
        _, site, k, level = data
        towers = s["towers"]
        if type(site) is int:
            old = towers.get(site)
            if not old or level != old["level"] or level >= len(TOWER_POWER) or k != old["kind"]:
                return "队友已调整这座塔"
            pos = old["pos"]
        elif valid_point(site) and level == 0:
            pos = [round(v, 2) for v in site]
            error = self.site_error(s, pos, kind=k)
            if error:
                return error
            if len(towers) >= MAX_TOWERS:
                return "房间防御塔已达上限"
            site = s["next_tower"]
        else:
            return "请选择建造位置"
        cost = tower_cost(k, level)
        if not s["unlimited"]:
            if s["cash"] < cost:
                return "补给不足"
            s["cash"] -= cost
        if level == 0:
            s["next_tower"] += 1
            towers[site] = {"pos": pos, "kind": k, "level": 1, "ready": 0}
            if self.structural_site(pos):
                towers[site]["structural"] = True
        else:
            # Preserve firing cooldown, lock and ramp-up across upgrades.
            towers[site]["level"] += 1
        return None

    async def tick(self, hub, room, now, dt):
        players = hub._joined_players(hub, room.id)
        if not players:
            return b""
        s = room.mode_state
        for player in players:
            if "loading" in player.mode_stats:
                await finish_reload(hub, player, now)
        if s["phase"] == "lost":
            return b""
        s["clock"] += dt
        clock = s["clock"]
        while s["shots"] and s["shots"][0][0] <= clock:
            _, point, power, owner, kind, level = s["shots"].pop(0)
            hits = []
            if s["phase"] == "fight":
                radius = BLAST_RADIUS[kind] * EFFECT_RANGE[level - 1] * UNIT
                for z in room.zombies:
                    if not z.get("dead") and math.dist(point, position(z)) <= radius:
                        hits.append([z["id"], await hit(hub, room, z, power)])
            await hub.broadcast_fun(["df_burst", owner, point, hits, level, kind], room_id=room.id)
        if s["phase"] == "ready":
            return b""
        dirty = False
        if s["phase"] in WAIT_PHASES:
            # Send one update per visible second. Ignore sub-nanosecond rounding
            # residue at whole-second boundaries, including the final tick.
            before = s["wait"]
            wait = s["wait"] = max(0, round(before - dt, 9))
            if wait:
                if wait <= COUNTDOWN_SECONDS:
                    s["phase"] = "countdown"
                if math.ceil(wait) != math.ceil(before):
                    await hub.broadcast_fun(["df_state", status(room, False)], room_id=room.id)
                return b""
            dt = max(0, dt - before)
            start_wave(s, len(players))
        if s["phase"] == "fight":
            if s["drop_at"] is not None and clock >= s["drop_at"]:
                drop_crates(s, len(players))
                dirty = True
            s["spawn"] -= dt
            if s["left"] and s["spawn"] <= 0 and len(room.zombies) < MAX_LIVE:
                spawn(room)
                dirty = True
            heralds = [
                position(m)
                for m in room.zombies
                if m["type"] == "herald" and not m.get("dead") and clock >= max(m.get("jam", 0), m.get("frozen", 0))
            ]
            targets = {p.id: (p, pos) for p in players if p.hp > 0 and not p.car_mode and (pos := p.position())}
            attacks = []
            for z in room.zombies:
                if z.get("dead"):
                    continue
                if clock < z.get("frozen", 0):
                    z["velocity"] = 0
                    continue
                left = remaining(z) / UNIT
                waiting, nearby = passing_attack(z, targets, clock, self.walkable, attacks)
                if waiting:
                    z["velocity"] = 0
                    continue
                slow = 0.55 if z["slow"] > clock else 1
                boost = z["type"] != "herald" and any(math.dist(d, position(z)) <= 13 * UNIT for d in heralds)
                if z.get("jam", 0) > clock:
                    slow = 0
                slow = max(0.8, slow) if z["boss"] else slow
                pace = z["speed"]
                if z["type"] == "mantis" and left < 30:
                    pace *= 1.38
                elif z["type"] == "hound":
                    # Short bounds, out of phase across a pack. Never bypass a stun.
                    pace *= 1.42 if (clock + z["id"] * 0.31) % 2 < 0.55 else 0.9
                elif z["type"] == "oracle" and z["hp"] < z["max_hp"] / 2:
                    pace *= 1.35
                z["velocity"] = march_speed(s["wave"], left, pace * (1.22 if boost else 1), nearby) * slow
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
                elif z["type"] == "manta":
                    z["y"] += 1.48 + 0.42 * math.sin(clock * 2 + z["id"])
                elif z["type"] == "oracle":
                    z["y"] += 0.76 + 0.16 * math.sin(clock * 2)
                elif z["type"] == "stalker":
                    z["y"] += 0.079 * abs(math.sin(clock * 6 + z["id"]))
            if attacks:
                await hub.broadcast_fun(["df_attacks", attacks], room_id=room.id)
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
                    s["crates"].clear()
                    for player in players:
                        player.mode_stats.pop("supply", None)
                else:
                    if s["wave"] % BOSS_INTERVAL == 0:
                        s["hp"] = min(100, s["hp"] + 15)
                    s.update(phase="break", wait=BREAK_SECONDS, cash=s["cash"] + 50)
        if dirty:
            await hub.broadcast_roster(room.id)
        if dirty or clock >= s["sync"]:
            s["sync"] = clock + 0.4
            # Construction and join events carry all positions. Keep the 2.5 Hz updates small.
            await hub.broadcast_fun(["df_state", status(room, False)], room_id=room.id)
        return hub._npc_move_packet_locked(room.zombies)
