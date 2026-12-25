#!/usr/bin/env python3
"""Scan campus GLB 3D positions & TEXCOORD_0 UVs to measure real meters_per_uv_tile per material."""
import gzip
import json
import math
import pathlib
import struct
import statistics

ROOT = pathlib.Path(__file__).resolve().parent.parent
GLB_PATH = ROOT / "site" / "large" / "campus-29745ccb16c05480.glb"

# Real-world physical span (meters per 1.0 UV repeat) of each Poly Haven pack
PACK_REAL_METERS = {
    "red_brick_03": 1.6,          # ~7 bricks wide x ~22 courses tall
    "rectangular_paving": 2.0,    # ~8 stone pavers across
    "red_brick_pavers": 1.5,      # ~7 brick pavers across
    "square_tiles": 1.8,          # ~10 exterior ceramic tiles (~18cm each)
    "clay_roof_tiles_02": 2.0,    # ~8 clay roof tile ribs
    "leafy_grass": 2.0,           # natural foliage/grass patch
    "painted_plaster_wall": 2.5,  # architectural plaster panel
    "asphalt_02": 3.0,            # asphalt grain
    "metal_plate_02": 2.0,        # cast metal sheet
    "bark_brown_01": 1.2,         # tree bark wrap
}

MATERIAL_TO_PACK = {
    "Brick": "red_brick_03", "Peach": "red_brick_03", "PeachDeep": "red_brick_03", "ArtsPink": "red_brick_03",
    "Pave": "rectangular_paving", "Pave2": "rectangular_paving", "WestPaver": "rectangular_paving",
    "Path": "rectangular_paving", "Court": "rectangular_paving",
    "RoseTile": "red_brick_pavers", "FloorTile": "red_brick_pavers",
    "GreyTile": "square_tiles", "WashTile": "square_tiles", "Porcelain": "square_tiles",
    "Roof": "clay_roof_tiles_02",
    "Hedge": "leafy_grass", "Hedge2": "leafy_grass", "Hedge3": "leafy_grass",
    "Grass": "leafy_grass", "Turf": "leafy_grass", "Garden": "leafy_grass",
    "Foliage": "leafy_grass", "Foliage2": "leafy_grass", "LeafLight": "leafy_grass", "LeafShade": "leafy_grass",
    "Stucco": "painted_plaster_wall", "Limestone": "painted_plaster_wall", "Plinth": "painted_plaster_wall",
    "GrayStone": "painted_plaster_wall", "ArtsStone": "painted_plaster_wall", "Terrazzo": "painted_plaster_wall",
    "Asphalt": "asphalt_02", "Track": "asphalt_02",
    "Bronze": "metal_plate_02", "Patina": "metal_plate_02", "Dome": "metal_plate_02", "Scroll": "metal_plate_02",
    "Trunk": "bark_brown_01", "Bole": "bark_brown_01",
}

COMP_FMT = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
COMP_SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
TYPE_CNT = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read_accessor(gltf, bin_data, acc_idx):
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    comp = acc["componentType"]
    cnt = TYPE_CNT[acc["type"]]
    csize = COMP_SIZE[comp]
    stride = bv.get("byteStride") or (cnt * csize)
    offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    fmt = "<" + COMP_FMT[comp] * cnt
    n = acc["count"]
    out = []
    for i in range(n):
        pos = offset + i * stride
        vals = struct.unpack_from(fmt, bin_data, pos)
        out.append(vals[0] if cnt == 1 else vals)
    return out


def mat_mul_vec(m, v):
    x, y, z = v
    return (
        m[0]*x + m[4]*y + m[8]*z + m[12],
        m[1]*x + m[5]*y + m[9]*z + m[13],
        m[2]*x + m[6]*y + m[10]*z + m[14],
    )


def mat_mul(a, b):
    r = [0.0] * 16
    for col in range(4):
        for row in range(4):
            r[col*4 + row] = sum(a[k*4 + row] * b[col*4 + k] for k in range(4))
    return r


def node_local_matrix(node):
    if "matrix" in node:
        return node["matrix"]
    tx, ty, tz = node.get("translation", (0.0, 0.0, 0.0))
    sx, sy, sz = node.get("scale", (1.0, 1.0, 1.0))
    qx, qy, qz, qw = node.get("rotation", (0.0, 0.0, 0.0, 1.0))
    x2, y2, z2 = qx + qx, qy + qy, qz + qz
    xx, xy, xz = qx*x2, qx*y2, qx*z2
    yy, yz, zz = qy*y2, qy*z2, qz*z2
    wx, wy, wz = qw*x2, qw*y2, qw*z2
    return [
        (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0.0,
        (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0.0,
        (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0.0,
        tx, ty, tz, 1.0,
    ]


def main():
    raw = gzip.decompress(GLB_PATH.read_bytes())
    clen, _ = struct.unpack("<II", raw[12:20])
    gltf = json.loads(raw[20:20 + clen])
    bin_off = 20 + clen + 8
    bin_data = memoryview(raw)[bin_off:]

    # Build world transforms for all nodes
    nodes = gltf.get("nodes", [])
    parent_of = {}
    for idx, nd in enumerate(nodes):
        for ch in nd.get("children", []):
            parent_of[ch] = idx

    world_mats = {}
    def get_world(idx):
        if idx in world_mats:
            return world_mats[idx]
        loc = node_local_matrix(nodes[idx])
        if idx in parent_of:
            wm = mat_mul(get_world(parent_of[idx]), loc)
        else:
            wm = loc
        world_mats[idx] = wm
        return wm

    mats = gltf.get("materials", [])
    meshes = gltf.get("meshes", [])
    samples = {}  # mat_name -> list of (meters_per_u, area3d)

    for n_idx, nd in enumerate(nodes):
        if "mesh" not in nd:
            continue
        wm = get_world(n_idx)
        mesh = meshes[nd["mesh"]]
        for prim in mesh.get("primitives", []):
            mi = prim.get("material")
            if mi is None:
                continue
            mname = mats[mi].get("name", "")
            if mname not in MATERIAL_TO_PACK:
                continue
            attrs = prim.get("attributes", {})
            if "POSITION" not in attrs or "TEXCOORD_0" not in attrs:
                continue
            pos = read_accessor(gltf, bin_data, attrs["POSITION"])
            uvs = read_accessor(gltf, bin_data, attrs["TEXCOORD_0"])
            idxs = read_accessor(gltf, bin_data, prim["indices"]) if "indices" in prim else list(range(len(pos)))

            # Sample up to 600 triangles per primitive for speed
            tri_cnt = len(idxs) // 3
            step = max(1, tri_cnt // 600)
            arr = samples.setdefault(mname, [])
            for t in range(0, tri_cnt, step):
                i0, i1, i2 = idxs[t*3], idxs[t*3+1], idxs[t*3+2]
                p0 = mat_mul_vec(wm, pos[i0])
                p1 = mat_mul_vec(wm, pos[i1])
                p2 = mat_mul_vec(wm, pos[i2])
                e1 = (p1[0]-p0[0], p1[1]-p0[1], p1[2]-p0[2])
                e2 = (p2[0]-p0[0], p2[1]-p0[1], p2[2]-p0[2])
                cx = e1[1]*e2[2] - e1[2]*e2[1]
                cy = e1[2]*e2[0] - e1[0]*e2[2]
                cz = e1[0]*e2[1] - e1[1]*e2[0]
                area3d = 0.5 * math.sqrt(cx*cx + cy*cy + cz*cz)
                if area3d < 1e-4:
                    continue
                u0, v0 = uvs[i0]
                u1, v1 = uvs[i1]
                u2, v2 = uvs[i2]
                areauv = 0.5 * abs((u1-u0)*(v2-v0) - (u2-u0)*(v1-v0))
                if areauv < 1e-7:
                    continue
                mpt = math.sqrt(area3d / areauv)
                if 0.05 <= mpt <= 100.0:
                    arr.append(mpt)

    print(f"{'Material':14s} | {'Pack':20s} | {'Tris':5s} | {'Med m/UV':8s} | {'Target m':8s} | {'Rec uvScale':11s}")
    print("-" * 80)
    recs = {}
    for mname in sorted(samples.keys()):
        arr = samples[mname]
        if not arr:
            continue
        med = statistics.median(arr)
        pack = MATERIAL_TO_PACK[mname]
        target = PACK_REAL_METERS[pack]
        uv_scale = round(med / target, 2)
        recs[mname] = {"pack": pack, "median_m_per_uv": round(med, 3), "target_m": target, "uvScale": uv_scale}
        print(f"{mname:14s} | {pack:20s} | {len(arr):5d} | {med:8.3f} | {target:8.2f} | {uv_scale:11.2f}")

    out_json = ROOT / "tools" / "glb_uv_audit.json"
    out_json.write_text(json.dumps(recs, indent=2), encoding="utf-8")
    print(f"\nWrote {len(recs)} calibrated entries to {out_json}")


if __name__ == "__main__":
    main()
