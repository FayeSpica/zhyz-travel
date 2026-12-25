#!/usr/bin/env python3
"""Download and resize CC0 photogrammetry PBR packs from Poly Haven into site/pbr/.

License: All Poly Haven textures are CC0 1.0 Public Domain (https://polyhaven.com/license).
Each pack produces 512x512 square JPEGs:
  - diff.jpg : sRGB Albedo
  - nor.jpg  : Linear OpenGL Tangent-Space Normal Map (nor_gl)
  - arm.jpg  : Linear AO (R) / Roughness (G) / Metalness (B)
"""
import concurrent.futures
import json
import pathlib
import ssl
import subprocess
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "site" / "pbr"
SIZE = 512

PACKS = [
    "red_brick_03",
    "rectangular_paving",
    "red_brick_pavers",
    "square_tiles",
    "clay_roof_tiles_02",
    "leafy_grass",
    "painted_plaster_wall",
    "asphalt_02",
    "metal_plate_02",
    "bark_brown_01",
]

MAPS = (
    ("Diffuse", "diff.jpg", "86"),
    ("nor_gl", "nor.jpg", "90"),
    ("arm", "arm.jpg", "86"),
)

CTX = ssl.create_default_context()
UA = {"User-Agent": "zhyz-travel-pbr-tool/1.0"}


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30, context=CTX) as r:
        return r.read()


def fetch_pack(pack: str) -> tuple[str, int]:
    meta = json.loads(fetch_bytes(f"https://api.polyhaven.com/files/{pack}"))
    pdir = OUT_DIR / pack
    pdir.mkdir(parents=True, exist_ok=True)
    total = 0
    for key, fname, quality in MAPS:
        entry = meta.get(key, {}).get("1k", {})
        fmt = entry.get("jpg") or entry.get("png")
        if not fmt or "url" not in fmt:
            raise RuntimeError(f"Missing {key} 1k for {pack}")
        dst = pdir / fname
        tmp = pdir / f".tmp_{fname}"
        tmp.write_bytes(fetch_bytes(fmt["url"]))
        subprocess.run(
            [
                "sips",
                "-z", str(SIZE), str(SIZE),
                "-s", "format", "jpeg",
                "-s", "formatOptions", quality,
                str(tmp),
                "--out", str(dst),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        tmp.unlink(missing_ok=True)
        total += dst.stat().st_size
    return pack, total


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    grand = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        for pack, sz in ex.map(fetch_pack, PACKS):
            grand += sz
            print(f"OK {pack:22s} {sz / 1024:6.1f} KB")
    print(f"Total PBR pack size: {grand / 1024 / 1024:.2f} MB ({len(PACKS)} packs x 3 maps @ {SIZE}x{SIZE})")


if __name__ == "__main__":
    main()
