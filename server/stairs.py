"""Sparse paths shared by all stair chasers. All points are world (x,y,z)."""

import heapq
import json
import math
from collections import defaultdict, deque
from functools import lru_cache
from pathlib import Path


def _load():
    data = json.loads(Path(__file__).with_suffix(".json").read_text())
    edges, buckets = defaultdict(dict), defaultdict(list)
    for path in data["paths"]:
        for a, b in zip(path, path[1:]):
            prev = tuple(a)
            steps = max(1, math.ceil(math.dist(a, b) / 1.5))
            for i in range(1, steps + 1):
                pt = tuple(round(x + (y - x) * i / steps, 3) for x, y in zip(a, b))
                if pt != prev:
                    edges[prev][pt] = edges[pt][prev] = math.dist(pt, prev)
                prev = pt
    for x, y, z in edges:
        buckets[x // 4, z // 4].append((x, y, z))
    return edges, buckets, frozenset(map(tuple, data["gates"]))


EDGES, BUCKETS, GATES = _load()


def nearest(pos):
    x, y, z = pos
    best, score = None, 3.3**2
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            for p in BUCKETS.get((x // 4 + i, z // 4 + j), ()):
                d = (x - p[0]) ** 2 + 4 * (y - p[1]) ** 2 + (z - p[2]) ** 2
                if abs(y - p[1]) <= 1.15 and d < score:
                    best, score = p, d
    return best


@lru_cache(maxsize=48)
def routes(target):
    # Reverse shortest paths are shared across pursuers and ticks.
    cost, via, heap = {target: 0}, {}, [(0, target)]
    while heap:
        d, u = heapq.heappop(heap)
        if d != cost[u]:
            continue
        for v, w in EDGES[u].items():
            if d + w < cost.get(v, math.inf):
                cost[v], via[v] = d + w, u
                heapq.heappush(heap, (d + w, v))
    return cost, via


def approach(start, gate, nav):
    """Bounded A* on outdoor cells. Never scan the campus in the tick loop."""
    if not nav:
        return None
    ox, oz, size = nav["minX"], nav["minZ"], nav["cell"]
    rows, cols, walk = nav["rows"], nav["cols"], nav["walk"]

    def cell(p):
        return int((p[0] - ox) / size), int((p[2] - oz) / size)

    def valid(x, z):
        return 0 <= x < cols and 0 <= z < rows and walk[x * rows + z]

    src, dst = cell(start), cell(gate)
    heap, cost, prev = [(0, 0, src)], {src: 0}, {}
    for _ in range(650):
        if not heap:
            break
        _, d, u = heapq.heappop(heap)
        if u == dst:
            path = deque([gate])
            while u != src:
                x, z = u
                path.appendleft((ox + (x + 0.5) * size, 0.15, oz + (z + 0.5) * size))
                u = prev[u]
            return path
        if d != cost[u]:
            continue
        x, z = u
        for v in ((x + 1, z), (x - 1, z), (x, z + 1), (x, z - 1)):
            if d + 1 < cost.get(v, math.inf) and valid(*v):
                cost[v], prev[v] = d + 1, u
                heapq.heappush(heap, (d + 1 + 1.15 * math.dist(v, dst), d + 1, v))
    return None


def assign(mobs, elevated, nav, now, radius):
    """At most two climbers per player and one outdoor path search per tick."""
    assigned = {}
    budget = 1
    for pid, goal in elevated.items():
        cost, _ = routes(goal)
        gates = [g for g in GATES if g in cost]
        if not gates:
            continue
        candidates = []
        for m in mobs:
            if (
                m["id"] in assigned
                or m.get("dead")
                or m.get("leap_phase") == "leap"
                or m.get("_path_retry", 0) > now
            ):
                continue
            route = m.get("_stairs")
            if route and route["gate"] not in cost:
                continue
            pos = m["x"], m["y"], m["z"]
            distance = math.dist(pos, goal)
            if distance <= radius or (route and distance <= radius + 45):
                candidates.append((distance if not route else -100 + distance, m["id"], m))
        count = 0
        for _, mid, m in sorted(candidates):
            if "_stairs" not in m:
                if not budget:
                    break
                pos = m["x"], m["y"], m["z"]
                gate = min(gates, key=lambda g: math.dist(pos, g) + cost[g])
                budget -= 1
                path = approach(pos, gate, nav)
                if not path:
                    m["_path_retry"] = now + 3
                    continue
                m["_stairs"] = {"gate": gate, "path": path, "node": gate}
                m.update(leap_phase="", dash_until=0)
            assigned[mid] = (pid, goal)
            count += 1
            if count == 2:
                break
    return assigned


def advance(m, goal, pos, step):
    r = m["_stairs"]
    if not goal:
        if r["path"]:
            del m["_stairs"]
            return
        goal = r["gate"]
    _, via = routes(goal)
    while step > 0:
        node = r["node"]
        point = r["path"][0] if r["path"] else node
        if not r["path"] and node == goal and pos:
            point = pos
        dx, dy, dz = point[0] - m["x"], point[1] - m["y"], point[2] - m["z"]
        length = math.hypot(dx, dy, dz)
        if length > 0.0001:
            f = min(1, step / length)
            m["yaw"] = math.atan2(dx, dz)
            m["x"] += dx * f
            m["y"] += dy * f
            m["z"] += dz * f
            step -= length
        if length > 0.0001 and step < 0:
            break
        if r["path"]:
            r["path"].popleft()
        elif node == goal:
            if not pos:
                del m["_stairs"]
            break
        else:
            r["node"] = via[node]
