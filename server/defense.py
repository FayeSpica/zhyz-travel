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
LENGTHS = [0.0]
for a, b in zip(ROAD, ROAD[1:]):
    LENGTHS.append(LENGTHS[-1] + math.dist(a, b))
END = LENGTHS[-1]
# South to north. Build from anywhere so a phone player can keep moving.
PADS = [
    (-97, 0.08, 177),
    (-101, 0.08, 79),
    (-110, 0.08, -42),
    (-103, 0.08, -143),
    (-106, 0.06, -183),
    (-99.4, 2.15, -201.5),
    (-108.7, 2.18, -206),
]
# cooldown, reach, damage
GUNS = ((0.13, 68, 17), (0.68, 24, 105), (1.24, 76, 146))
TOWERS = ((65, 24, 0.52, 14), (55, 16, 1.2, 4), (90, 21, 1.85, 35))
WAVES = (9, 13, 17, 21, 26)
MAX_LIVE = 28
CONFIG = {"road": ROAD, "pads": PADS, "guns": GUNS, "towers": TOWERS, "waves": len(WAVES)}


def sample(distance):
    i = min(len(ROAD) - 2, bisect_right(LENGTHS, distance) - 1)
    a, b = ROAD[i : i + 2]
    t = (distance - LENGTHS[i]) / (LENGTHS[i + 1] - LENGTHS[i])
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
    lead = max((z["d"] for z in alive), default=0)
    return {
        "phase": s["phase"],
        "wave": s["wave"],
        "hp": s["hp"],
        "cash": s["cash"],
        "kills": s["kills"],
        "remaining": len(alive) + s["left"],
        "wait": math.ceil(s["wait"]),
        "distance": round(END - lead),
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
    x, y, z = ROAD[0]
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
            "yaw": math.pi,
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


async def shoot(hub, room, player, target, now):
    s, stats = room.mode_state, player.mode_stats
    pos = player.position()
    if (
        s["phase"] != "fight"
        or not pos
        or player.hp <= 0
        or player.car_mode
        or now < stats.get("ready", 0) - 0.025
    ):
        return
    k = stats["gun"]
    delay, reach, damage = GUNS[k]
    yaw = player.yaw * 0.001
    dx, dz = math.sin(yaw), math.cos(yaw)

    def in_cone(z, cosine):
        x, y, b = position(z)
        r = math.hypot(x - pos[0], b - pos[2])
        return (
            not z.get("dead")
            and math.hypot(r, y - pos[1]) <= reach + 1.5
            and (x - pos[0]) * dx + (b - pos[2]) * dz >= r * cosine
        )

    z = next((m for m in room.zombies if m["id"] == target and in_cone(m, 0.86)), None)
    stats["ready"] = max(now, stats.get("ready", 0)) + delay
    end = list(position(z)) if z else [pos[0] + dx * reach, pos[1], pos[2] + dz * reach]
    hits = []
    if k == 2:
        # Store the impact position, not the victim. Enemies can move out of the blast.
        if z:
            end, _ = sample(min(END, z["d"] + z.get("velocity", 0) * 0.4))
        s["shots"].append((s["clock"] + 0.4, end, damage, player.id))
    else:
        victims = [z] if z else []
        if k == 1:
            victims = [m for m in room.zombies if in_cone(m, 0.91)][:6]
        for m in victims:
            amount = damage if k == 0 or math.dist(position(m), pos) < 13 else 65
            hits.append([m["id"], await hit(hub, room, m, amount)])
    await hub.broadcast_fun(["df_shot", player.id, k, pos, end, hits], room_id=room.id)


async def fire_towers(hub, room, s):
    now = s["clock"]
    for index, t in s["towers"].items():
        if now < t["ready"]:
            continue
        pos, k, level = PADS[index], t["kind"], t["level"]
        _, reach, delay, power = TOWERS[k]
        targets = [z for z in room.zombies if not z.get("dead") and math.dist(pos, position(z)) <= reach]
        if not targets:
            continue
        target = max(targets, key=lambda z: z["d"])
        end = position(target)
        t["ready"] = now + delay
        for m in targets:
            if k == 0 and m is not target:
                continue
            if k == 1 and m["type"] != "scout":
                m["slow"] = now + 1.3
            if k == 2 and math.dist(position(m), end) > 6:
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
                await shoot(hub, room, player, value, now)
                return True
            if cmd == "df_gun" and 0 <= value < len(GUNS):
                if stats["gun"] != value and now >= stats.get("switch", 0):
                    stats.update(gun=value, switch=now + 0.08)
                    await hub.broadcast_fun([cmd, player.id, value], room_id=room.id)
                return True
            if cmd == "df_travel" and now >= stats.get("travel", 0):
                stats["travel"] = now + 3
                d = max([z["d"] for z in room.zombies if not z.get("dead")] + [0])
                pos, yaw = sample(min(END - 8, d + (38 if d < END - 100 else 20)) if value == 1 else END - 8)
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
            heralds = [m["d"] for m in room.zombies if m["type"] == "herald" and not m.get("dead")]
            for z in room.zombies:
                if z.get("dead"):
                    continue
                remaining = END - z["d"]
                base = 16 if remaining > 110 else 7 if remaining > 52 else 3.6
                slow = 0.55 if z["slow"] > clock else 1
                boost = z["type"] != "herald" and any(abs(d - z["d"]) <= 13 for d in heralds)
                slow = max(0.8, slow) if z["boss"] else slow
                z["velocity"] = base * z["speed"] * slow * (1.22 if boost else 1)
                z["d"] += dt * z["velocity"]
                if z["d"] >= END - 1:
                    s["hp"] = max(0, s["hp"] - z["damage"])
                    z["dead"] = True
                    await hub.broadcast_fun(["df_leak", z["damage"]], room_id=room.id)
                    continue
                (z["x"], z["y"], z["z"]), z["yaw"] = sample(z["d"])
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
                    if not z.get("dead") and math.dist(point, position(z)) <= 8:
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
