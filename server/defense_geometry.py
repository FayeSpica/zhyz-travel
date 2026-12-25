"""Read-only campus floors and wall masks baked by tools/bake-defense-geometry.cjs."""

import gzip
import math
import struct
from functools import lru_cache
from pathlib import Path


def _load():
    tiles = {}
    with gzip.open(Path(__file__).with_name("defense_geometry.bin.gz")) as stream:
        while header := stream.read(4):
            tile = stream.read(64 * 48)
            if len(tile) != 64 * 48:
                raise ValueError("Incomplete campus geometry tile")
            tiles[struct.unpack("<i", header)[0]] = tile
    return tiles


_TILES = _load()


def _mask(x, z, offset=0):
    ix, iz = round(x * 2), round(z * 2)
    tile = _TILES.get((ix >> 3) + (iz >> 3) * 4096)
    if not tile:
        return 0
    start = ((iz & 7) * 8 + (ix & 7)) * 48 + offset
    return int.from_bytes(tile[start:start + 24], "little")


def supports(pos, height):
    """Check the base, four feet and headroom independently of the outdoor nav grid."""
    x, y, z = pos
    if not 0 <= y < 48:
        return False
    level = round(y * 4)
    base = 7 << max(0, level - 1)
    clearance = ((1 << max(0, round(height * 4) - 2)) - 1) << (level + 2)
    for dx, dz in ((0, 0), (-.75, -.75), (.75, -.75), (-.75, .75), (.75, .75)):
        if not _mask(x + dx, z + dz) & base:
            return False
        if _mask(x + dx, z + dz, 24) & clearance:
            return False
    return True


def visible(pos, target, muzzle):
    # Targets sharing a route often pass through the same half-metre cells.
    return _visible(pos[0], pos[1] + muzzle, pos[2], round(target[0] * 2),
                    round((target[1] + .93) * 4), round(target[2] * 2))


@lru_cache(maxsize=16384)
def _visible(x, y, z, tx, ty, tz):
    x, y, z = x * 2, y * 4, z * 2
    dx, dy, dz = tx - x, ty - y, tz - z
    steps = math.ceil(max(abs(dx), abs(dy), abs(dz)))
    if steps <= 1:
        return True
    dx, dy, dz = dx / steps, dy / steps, dz / steps
    for _ in range(1, steps):
        x += dx
        y += dy
        z += dz
        ix, iy, iz = round(x), round(y), round(z)
        tile = _TILES.get((ix >> 3) + (iz >> 3) * 4096)
        if tile and 0 <= iy < 192:
            idx = ((iz & 7) * 8 + (ix & 7)) * 48 + 24 + (iy >> 3)
            if tile[idx] & (1 << (iy & 7)):
                return False
    return True
