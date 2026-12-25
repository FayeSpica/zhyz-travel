#!/usr/bin/env python3
"""Local server for the campus tour: static files + multiplayer + weapons.

It implements the small protocol already used by the V2.3 frontend on
/campus/live (JSON control messages + 11-byte binary position records), plus
new firecracker fan-out channels:

    GET  /campus/live     existing avatar / chat / emote websocket
    GET  /campus/fun      lightweight event listener websocket
    POST /api/firecracker {"name": "<online player name>"}  (legacy screen burst)
    POST /api/throw       {"name", "start", "target", "duration"}  (parabolic throw)
    POST /api/spray       {"name", "active", "start", "target"}    (water gun stream)

Usage:
    python3 server/app.py --host 0.0.0.0 --port 4173
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import os
import ipaddress
import json
import logging
import math
import re
import secrets
import signal
import struct
import subprocess
import tempfile
import time
from datetime import datetime
from functools import lru_cache
from zoneinfo import ZoneInfo
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

if __package__:
    from . import stairs, defense, online_history
else:
    import stairs, defense, online_history

from aiohttp import WSMsgType, web

ROOT = Path(__file__).resolve().parents[1]
SITE_DIR = ROOT / "site"
OSS_URLS_FILE = Path(__file__).resolve().with_name("oss_urls.json")
SCHEDULE_FILE = Path(__file__).resolve().with_name("schedule.json")
VERSION_FILE = Path(__file__).resolve().with_name("version.txt")
TEST_SERVER_MARKER = Path(__file__).resolve().with_name("TEST_SERVER")  # 测试服标记文件（不进 Git）
ADMIN_FILE = Path(__file__).resolve().with_name("admin.json")
NPC_POINTS_FILE = Path(__file__).resolve().with_name("npc_points.json")
CHAT_HISTORY_FILE = Path(__file__).resolve().with_name("chat_history.jsonl")
TEAMS_FILE = Path(__file__).resolve().with_name("teams.json")
ROOM_STATE_FILE = Path(__file__).resolve().with_name("room_state.json")  # 房间世界状态持久化（僵尸模式僵尸/击杀榜，不入库）
TEAM_MAX_DEFAULT = 4
TEAM_MAX_LIMIT = 40
TEAM_NAME_PATTERN = re.compile(r"^[A-Za-z0-9_\u4e00-\u9fff]{1,10}$")
TEAM_ACTION_COOLDOWN_S = 1.0
TEAM_OFFLINE_TTL_S = 180.0  # 成员下线后保留队伍席位 3 分钟，超时未重连则移出；全员离线 3 分钟后队伍消失
TEAM_BASE_RADIUS = 1.5  # 队伍基地圈半径（米），圈内队伍成员每秒回复 20 HP
TEAM_BASE_MOVE_COOLDOWN_S = 60.0  # 基地设置/移动冷却（秒）
CHAT_HISTORY_MAX = 5000
CHAT_HISTORY_TEXT_MAX = 240
ADMIN_USERNAME = "zhongpao"
ADMIN_INITIAL_PASSWORD = "123456"
ADMIN_SESSION_TTL_S = 86400
JIANGSHI_MAX_PLAYERS = 10  # 僵尸模式房间最多 10 名玩家
NPC_ID_BASE = 60000
NPC_MAX = 200


def _hash_admin_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 120000).hex()


def _new_admin_config() -> dict[str, Any]:
    salt = secrets.token_hex(16)
    return {
        "username": ADMIN_USERNAME,
        "salt": salt,
        "passwordHash": _hash_admin_password(ADMIN_INITIAL_PASSWORD, salt),
        "mustChangePassword": True,
        "npcCount": 0,
        "npcWeights": dict(NPC_DEFAULT_WEIGHTS),
        "teamMax": TEAM_MAX_DEFAULT,
        "defenseMaxRooms": DEFENSE_MAX_ROOMS,
        "zombieConfig": dict(ZOMBIE_DEFAULT_CONFIG),
    }


def _game_version() -> str:
    """游戏版本：优先 version.txt，否则取 git commit 时间 (yyyymmddhhmi)。"""
    try:
        v = VERSION_FILE.read_text(encoding="utf-8").strip()
        if v:
            return v
    except Exception:
        pass
    try:
        out = subprocess.check_output(
            ["git", "-C", str(ROOT), "log", "-1", "--format=%cd", "--date=format-local:%Y%m%d%H%M"],
            stderr=subprocess.DEVNULL, timeout=2)
        v = out.decode("utf-8", "ignore").strip()
        if v:
            return v
    except Exception:
        pass
    return ""
TOUR_ASSET_PATTERN = re.compile(r"^/tour-[0-9A-Za-z]+\.js$")


def load_public_asset_urls() -> dict[str, str]:
    """本地大资源路径 -> OSS 签名 URL；互联网访问时重定向过去，局域网/本地仍直出。"""
    urls: dict[str, str] = {}
    try:
        raw = json.loads(OSS_URLS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return urls
    if isinstance(raw, dict):
        for key, value in raw.items():
            if isinstance(key, str) and isinstance(value, str) and key.startswith("/"):
                urls[key] = value
    return urls


PUBLIC_ASSET_URLS = load_public_asset_urls()
TOUR_ASSET_URL = next((url for path, url in PUBLIC_ASSET_URLS.items() if TOUR_ASSET_PATTERN.match(path)), None)


def is_local_or_lan_client(request: web.Request) -> bool:
    forwarded = request.headers.get("X-Forwarded-For", "")
    raw_ip = forwarded.split(",")[0].strip() if forwarded else (request.remote or "")
    if raw_ip.startswith("[") and "]" in raw_ip:
        raw_ip = raw_ip[1:raw_ip.index("]")]
    if "%" in raw_ip:
        raw_ip = raw_ip.split("%", 1)[0]
    try:
        ip = ipaddress.ip_address(raw_ip)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return bool(ip.is_private or ip.is_loopback or ip.is_link_local)
MAX_PLAYERS = 40
# 8 种普通颜色 + 蓝精灵(polo) + 红蓝校服(track)
COLOR_COUNT = 10
NEAR_DISTANCE_M = 30.0
# 鞭炮限流：客户端按 0.5 秒一个节流，服务端留一点网络抖动余量。
THROW_COOLDOWN_S = 2.0
# 水枪广播优化：限频到 5Hz，并且喷水起点/落点相对上次广播变化不超过 0.1 米时不广播。
SPRAY_BROADCAST_INTERVAL_S = 0.2
SPRAY_MOVE_EPS_M = 0.1
# 鞭炮爆炸击退：爆炸点附近小范围玩家被弹开
BLAST_RADIUS_M = 4.0
BLAST_MAX_PUSH_M = 3.0
BLAST_PUSH_DURATION_S = 0.45
BLAST_KNOCKBACK_COOLDOWN_S = 1.0
BASKETBALL_COOLDOWN_S = 1.0
# 近战挥剑：扇形范围（前方半角 60°、距离 3 米），对僵尸 40 伤害，对其他玩家 20 伤害
SWORD_COOLDOWN_S = 0.45
JIANGSHI_SWORD_COOLDOWN_S = 0.40
SWORD_RANGE_M = 3.0
HEAVY_HOLD_S = 0.60
HEAVY_RECOVERY_S = 0.68
HEAVY_RANGE_M = 3.6
HEAVY_COS = math.cos(math.radians(40))
SWORD_COS = 0.5
SWORD_DAMAGE_ZOMBIE = 40
SWORD_DAMAGE_NPC = 25
SWORD_DAMAGE_PLAYER = 20
WAVE_COOLDOWN_S = 4.0
WAVE_RANGE_M = 7.0
WAVE_COS = math.cos(math.radians(38))
# 毒气尾迹：开启后按移动距离/时间采样毒气点，单点存在 4.2 秒。
GAS_TTL_S = 4.2
GAS_MIN_DIST_M = 0.5
GAS_MIN_INTERVAL_S = 0.11
GAS_IDLE_INTERVAL_S = 0.5
GAS_MAX_PER_PLAYER = 40
GAS_MAX_GLOBAL = 180
# 随机掉落金币：全场同时最多 50 枚；每个 60 秒周期投放 max(1, floor(在线玩家数/3)) 枚，单枚存在 75 秒。
COIN_MAX_ACTIVE = 50
COIN_SPAWN_CYCLE_S = 60.0
COIN_PLAYERS_PER_COIN = 3
COIN_LIFETIME_S = 75.0
COIN_PICKUP_RADIUS_M = 2.0
# 客户端位置每 100ms 上报一次，服务器校验时留出一点移动延迟余量。
COIN_PICKUP_LAG_M = 0.7
COIN_POINTS = 1
COIN_MIN_SPAWN_PLAYER_DIST_M = 6.0
COIN_MIN_SPAWN_COIN_DIST_M = 4.0
COIN_LEADERBOARD_SIZE = 10
COIN_PLAYER_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
COIN_SCORES_FILE = Path(__file__).resolve().with_name("coin_scores.json")
# 金币候选点：20 个校园地标，每个地标取中心 + 四周 4 个安全偏移点，共 100 个候选点。
# 地图 places 的 z 轴与 Three.js 世界坐标相反；spread 为偏移半径（米），
# 水域 / 建筑 / 台阶附近使用较小的 spread，避免刷到不可达位置。
COIN_ANCHOR_BASES: list[tuple[str, float, float, float, float]] = [
    ("胜券广场", -91.28, 0.07, 176.76, 6.0),
    ("双塔棕榈道", -92.88, 0.08, 188.92, 4.0),
    ("转盘", -93.84, 0.08, -181.96, 4.0),
    ("三拱内院", -106.64, 2.18, -211.40, 3.5),
    ("图书馆前", -123.28, 0.08, -237.00, 5.0),
    ("四水归堂", -33.04, 0.08, 166.84, 4.0),
    ("田径场", 46.96, 0.26, 204.92, 12.0),
    ("篮球棚", 126.96, 0.08, 259.00, 5.0),
    ("排球场", 126.00, 0.08, 217.08, 6.0),
    ("创美园", -102.16, 0.08, -11.72, 2.5),
    ("宿舍区球场", -86.16, 0.08, -55.88, 6.0),
    ("东门", -34.96, 0.08, -205.64, 4.0),
    ("疯狂水世界", -56.08, 0.08, -198.28, 2.5),
    ("厚德楼停车区", -129.04, 0.08, -168.52, 4.5),
    ("架空车位", -131.28, 0.08, -173.96, 2.5),
    ("艺体楼", -2.00, 0.08, 86.52, 2.5),
    ("体育馆台阶", -135.12, 0.08, -280.84, 2.0),
    ("体育馆西坡道", -172.88, 0.08, -247.24, 2.0),
    ("西门", -180.88, 0.08, 160.12, 4.0),
    ("格致楼双塔", -91.92, 0.08, 236.92, 3.0),
]
COIN_ANCHOR_OFFSETS: list[tuple[float, float]] = [
    (0.0, 0.0),
    (1.0, 0.0),
    (-1.0, 0.0),
    (0.0, 1.0),
    (0.0, -1.0),
]
COIN_ANCHORS: list[tuple[str, float, float, float]] = [
    (
        area,
        round(x + dx * spread, 2),
        y,
        round(z + dz * spread, 2),
    )
    for area, x, y, z, spread in COIN_ANCHOR_BASES
    for dx, dz in COIN_ANCHOR_OFFSETS
]
assert len(COIN_ANCHORS) == 100
NPC_ANCHORS = [(x, y, z, max(4.0, min(14.0, spread * 1.6))) for _a, x, y, z, spread in COIN_ANCHOR_BASES]
# ── NPC 运动：性格 + 状态机 + 锚点路网 ──
# 性格占比（合计 100）：飞毛腿 / 散步党 / 好奇宝宝 / 跳跳糖 / 佛系
NPC_PERSONALITIES: list[tuple[str, int]] = [
    ("sprinter", 30),
    ("stroller", 25),
    ("explorer", 20),
    ("jumper", 15),
    ("loafer", 10),
]
NPC_DEFAULT_WEIGHTS: dict[str, int] = {name: weight for name, weight in NPC_PERSONALITIES}


def _normalize_team_max(raw: Any) -> int | None:
    """队伍人数上限：2~TEAM_MAX_LIMIT 的整数，非法返回 None。"""
    if isinstance(raw, bool):
        return None
    try:
        v = int(raw)
    except (TypeError, ValueError):
        return None
    if v < 2 or v > TEAM_MAX_LIMIT:
        return None
    return v


def _normalize_npc_weights(raw: Any) -> dict[str, int] | None:
    """校验后台配置的性格权重：5 个性格均为 0~1000 的整数且总和 > 0。"""
    if not isinstance(raw, dict):
        return None
    out: dict[str, int] = {}
    for name, default in NPC_PERSONALITIES:
        val = raw.get(name, default)
        if isinstance(val, bool):
            return None
        try:
            iv = int(val)
        except (TypeError, ValueError):
            return None
        if iv < 0 or iv > 1000:
            return None
        out[name] = iv
    if sum(out.values()) <= 0:
        return None
    return out
NPC_PROFILES: dict[str, dict[str, Any]] = {
    "sprinter": {
        "sprint_p": 0.62, "sprint_dist": (50.0, 100.0), "sprint_speed": (6.0, 8.0),
        "walk_p": 1.0, "walk_speed": (1.8, 2.6), "idle": (0.5, 2.2), "tired": (2.0, 5.0),
        "wander_r": (5.0, 12.0), "walk_dist": (10.0, 32.0),
        "walk_jump_gap": (3.0, 8.0), "sprint_jump_gap": (1.2, 3.5),
    },
    "explorer": {
        "sprint_p": 0.45, "sprint_dist": (35.0, 80.0), "sprint_speed": (4.5, 6.0),
        "walk_p": 1.0, "walk_speed": (2.0, 3.0), "idle": (0.8, 2.8), "tired": (1.5, 4.0),
        "wander_r": (5.0, 12.0), "walk_dist": (12.0, 36.0),
        "walk_jump_gap": (3.5, 9.0), "sprint_jump_gap": (1.8, 4.5),
    },
    "stroller": {
        "sprint_p": 0.0, "sprint_dist": (50.0, 80.0), "sprint_speed": (4.0, 5.0),
        "walk_p": 1.0, "walk_speed": (1.0, 1.8), "idle": (1.5, 5.0), "tired": (1.5, 3.0),
        "wander_r": (4.0, 10.0), "walk_dist": (8.0, 24.0),
        "walk_jump_gap": (6.0, 14.0), "sprint_jump_gap": (2.0, 5.0),
    },
    "jumper": {
        "sprint_p": 0.18, "sprint_dist": (30.0, 60.0), "sprint_speed": (4.0, 5.5),
        "walk_p": 1.0, "walk_speed": (1.2, 2.0), "idle": (0.8, 3.0), "tired": (1.5, 3.0),
        "wander_r": (4.0, 10.0), "walk_dist": (6.0, 20.0),
        "walk_jump_gap": (1.0, 3.0), "sprint_jump_gap": (1.2, 3.0),
    },
    "loafer": {
        "sprint_p": 0.0, "sprint_dist": (50.0, 80.0), "sprint_speed": (3.5, 4.5),
        "walk_p": 0.45, "walk_speed": (0.9, 1.4), "idle": (3.0, 9.0), "tired": (2.0, 4.0),
        "wander_r": (3.0, 7.0), "walk_dist": (4.0, 14.0),
        "walk_jump_gap": (10.0, 22.0), "sprint_jump_gap": (2.0, 5.0),
    },
}
# NPC 互斥：空间哈希 + 软排斥，避免聚集
NPC_REPEL_RADIUS = 2.2
NPC_REPEL_MAX_STEP = 0.15
NPC_CELL = 2.4
NPC_MIN_SPAWN_GAP = 1.8
# NPC 存活满 3 分钟后自然死亡，3 秒后走正常复活流程
NPC_AUTO_DIE_S = 180.0

# ── 房间 / 模式（多模式与用户自建房架构预留）──
ROOM_DEFAULT_ID = 0
ROOM_JIANGSHI_ID = 1
USER_ROOMS_ENABLED = False  # 用户自建房：架构已预留，本期不开放入口
ROOM_IDLE_DESTROY_S = 600.0
DEFENSE_SEAT_S = 180.0  # 选择房间后预留下载地图的时间
DEFENSE_MAX_ROOMS = 5
DEFENSE_ROOM_LIMIT = 64
DEFENSE_OWNER_GRACE_S = 30.0
DEFENSE_CAPACITY = 6


def _defense_guest(request: web.Request, response: web.StreamResponse | None = None) -> str:
    # A player id only lasts for a socket. The browser keeps the guest identity
    # across reloads, without publishing it in player lists or invitation URLs.
    cookie = "campus_guest_test" if _server_env() == "test" else "campus_guest"
    value = request.cookies.get(cookie, "")
    if re.fullmatch(r"[a-f0-9]{48}", value):
        return value
    if response is None:
        return ""
    value = secrets.token_hex(24)
    response.set_cookie(cookie, value, path="/", httponly=True, samesite="Lax", secure=request.secure)
    return value


def _valid_room_limit(value: Any) -> bool:
    return type(value) is int and 1 <= value <= DEFENSE_ROOM_LIMIT

# ── 僵尸模式（清代小僵尸）──
ZOMBIE_ID_BASE = 64000
ZOMBIE_NAME_PREFIX = "姜诗"
ZOMBIE_TYPES: dict[str, dict[str, Any]] = {
    "normal": {"label": "小姜诗", "desc": "均衡型：只会普通追击与扑击",
               "hp": 1.0, "speed": 1.0, "damage": 1.0, "reward": 1.0, "range": 1.0,
               "jump_dur": 1.0, "jump_h": 1.0, "jump_gap": 1.0},
    "hopper": {"label": "跳跳姜诗", "desc": "蓄力大跳：短暂下蹲后高高跃起扑向玩家（约 6.5 米跳距），血量 0.7 倍",
               "hp": 0.7, "speed": 1.15, "damage": 1.0, "reward": 1.0, "range": 1.0,
               "jump_dur": 0.7, "jump_h": 1.35, "jump_gap": 0.65},
    "tank": {"label": "胖姜诗", "desc": "震地重击：攻击会波及身边约 3 米内所有玩家，血厚（2.2 倍）伤害 1.5 倍、行动缓慢、奖励 2 倍",
             "hp": 2.2, "speed": 0.7, "damage": 1.5, "reward": 2.0, "range": 1.2,
             "jump_dur": 1.2, "jump_h": 0.85, "jump_gap": 1.4},
    "runner": {"label": "疾风姜诗", "desc": "疾风冲刺：定时沿直线高速冲刺追击（约 2.2 倍冲刺速度），血量 0.55 倍、奖励 1.5 倍",
               "hp": 0.55, "speed": 1.25, "damage": 0.8, "reward": 1.5, "range": 1.0,
               "jump_dur": 0.85, "jump_h": 1.0, "jump_gap": 0.8},
}
# 各类型特殊能力参数
ZOMBIE_ABILITY: dict[str, dict[str, float]] = {
    "hopper": {"pounce_min": 3.5, "pounce_max": 14.0, "pounce_cd": 3.5, "windup": 0.35,
               "leap_dur": 0.34, "leap_dist": 6.5, "leap_arc": 1.6},
    "tank": {"slam_radius_mult": 1.8, "interval_mult": 1.6},
    "runner": {"dash_min": 4.0, "dash_max": 20.0, "dash_cd": 4.5, "dash_dur": 0.55, "dash_speed_mult": 2.2},
}
ZOMBIE_DEFAULT_WEIGHTS: dict[str, int] = {"normal": 50, "hopper": 20, "tank": 15, "runner": 15}
ZOMBIE_DEFAULT_CONFIG: dict[str, Any] = {
    "minAlive": 4, "maxAlive": 32, "perPlayer": 4,
    "hp": 80, "walkSpeed": 1.8, "chaseSpeed": 3.4,
    "attackDamage": 6, "attackInterval": 1.0, "attackRange": 1.5,
    "aggroRadius": 28.0, "deaggroRadius": 40.0,
    "reward": 5, "respawnS": 6.0, "spawnMinDist": 25.0,
    "weights": dict(ZOMBIE_DEFAULT_WEIGHTS),
}
ZOMBIE_CONFIG_LIMITS: dict[str, tuple[float, float]] = {
    "minAlive": (0, 100), "maxAlive": (1, 100), "perPlayer": (1, 20),
    "hp": (10, 2000), "walkSpeed": (0.5, 6.0), "chaseSpeed": (0.5, 8.0),
    "attackDamage": (1, 50), "attackInterval": (0.3, 5.0), "attackRange": (0.5, 4.0),
    "aggroRadius": (5.0, 60.0), "deaggroRadius": (5.0, 80.0),
    "reward": (0, 100), "respawnS": (1.0, 60.0), "spawnMinDist": (5.0, 80.0),
}


def _normalize_zombie_weights(raw: Any) -> dict[str, int] | None:
    """校验僵尸类型权重：4 种类型均为 0~1000 的整数且总和 > 0，缺失取默认。"""
    if raw is None:
        return dict(ZOMBIE_DEFAULT_WEIGHTS)
    if not isinstance(raw, dict):
        return None
    out: dict[str, int] = {}
    for name, default in ZOMBIE_DEFAULT_WEIGHTS.items():
        val = raw.get(name, default)
        if isinstance(val, bool):
            return None
        try:
            iv = int(val)
        except (TypeError, ValueError):
            return None
        if iv < 0 or iv > 1000:
            return None
        out[name] = iv
    if sum(out.values()) <= 0:
        return None
    return out


def _pick_zombie_type(weights: dict[str, Any] | None) -> str:
    w = _normalize_zombie_weights(weights) or dict(ZOMBIE_DEFAULT_WEIGHTS)
    total = sum(w.values())
    if total <= 0:
        return "normal"
    r = secrets.randbelow(total)
    acc = 0
    for name in ZOMBIE_TYPES:
        acc += w.get(name, 0)
        if r < acc:
            return name
    return "normal"


def _normalize_zombie_config(raw: Any) -> dict[str, Any] | None:
    """校验僵尸模式配置：缺失字段取默认值，返回完整配置；非法返回 None。"""
    if not isinstance(raw, dict):
        return None
    out: dict[str, Any] = {}
    for key, default in ZOMBIE_DEFAULT_CONFIG.items():
        if key == "weights":
            continue
        val = raw.get(key, default)
        if isinstance(val, bool):
            return None
        try:
            fv = float(val)
        except (TypeError, ValueError):
            return None
        lo, hi = ZOMBIE_CONFIG_LIMITS[key]
        if not (lo <= fv <= hi):
            return None
        if key in ("minAlive", "maxAlive", "perPlayer", "hp", "attackDamage", "reward"):
            out[key] = int(round(fv))
        else:
            out[key] = round(fv, 2)
    weights = _normalize_zombie_weights(raw.get("weights"))
    if weights is None:
        return None
    out["weights"] = weights
    if out["deaggroRadius"] < out["aggroRadius"]:
        out["deaggroRadius"] = out["aggroRadius"]
    if out["maxAlive"] < out["minAlive"]:
        out["maxAlive"] = out["minAlive"]
    return out

def _load_npc_points() -> list[tuple[float, float, float]]:
    """NPC 随机目的点池：由校园 GLB 地面网格（道路/步道/广场/运动场）均匀采样得到。"""
    try:
        raw = json.loads(NPC_POINTS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return []
    pts: list[tuple[float, float, float]] = []
    if isinstance(raw, list):
        for item in raw:
            if not isinstance(item, (list, tuple)) or len(item) != 3:
                continue
            try:
                x, y, z = float(item[0]), float(item[1]), float(item[2])
            except (TypeError, ValueError):
                continue
            if math.isfinite(x) and math.isfinite(y) and math.isfinite(z):
                pts.append((x, y, z))
    return pts


NAV_GRID_FILE = Path(__file__).resolve().with_name("nav_grid.json")


def _load_nav_grid() -> dict[str, Any] | None:
    """加载离线烘焙的室外可行走网格（1m 栅格，已排除建筑内部/墙体/台阶上方；缺失时退化为不限制）。"""
    try:
        raw = json.loads(NAV_GRID_FILE.read_text(encoding="utf-8"))
        cell = float(raw["cell"])
        min_x = float(raw["minX"])
        min_z = float(raw["minZ"])
        cols = int(raw["cols"])
        rows = int(raw["rows"])
        bits = base64.b64decode(raw["bits"])
        walk = bytearray(cols * rows)
        for byte_i, b in enumerate(bits):
            if not b:
                continue
            base = byte_i * 8
            for bit in range(8):
                if b & (1 << bit):
                    idx = base + bit
                    if idx < cols * rows:
                        walk[idx] = 1
        return {"cell": cell, "minX": min_x, "minZ": min_z, "cols": cols, "rows": rows, "walk": walk}
    except Exception as exc:
        log("nav grid load failed: %r", exc)
        return None


_NAV_GRID = _load_nav_grid()


def _nav_walkable(x: float, z: float) -> bool:
    nav = _NAV_GRID
    if nav is None:
        return True
    ci = int((x - nav["minX"]) / nav["cell"])
    cj = int((z - nav["minZ"]) / nav["cell"])
    if ci < 0 or ci >= nav["cols"] or cj < 0 or cj >= nav["rows"]:
        return False
    return bool(nav["walk"][ci * nav["rows"] + cj])


def _nav_step_ok(x0: float, z0: float, x1: float, z1: float) -> bool:
    """一步移动是否合法：终点与中点都在室外可行走网格内（不穿墙、不上楼梯）。"""
    if not _nav_walkable(x1, z1):
        return False
    if not _nav_walkable((x0 + x1) * 0.5, (z0 + z1) * 0.5):
        return False
    return True


def _nav_reachable_near(x: float, z: float, radius: int = 1) -> bool:
    """位置附近（±radius 格）是否有可行走格：用于判断目标玩家是否在室外可达区域。"""
    nav = _NAV_GRID
    if nav is None:
        return True
    ci = int((x - nav["minX"]) / nav["cell"])
    cj = int((z - nav["minZ"]) / nav["cell"])
    rows = nav["rows"]
    for di in range(-radius, radius + 1):
        i = ci + di
        if i < 0 or i >= nav["cols"]:
            continue
        base = i * rows
        for dj in range(-radius, radius + 1):
            j = cj + dj
            if 0 <= j < rows and nav["walk"][base + j]:
                return True
    return False


def _nav_slide_dir(x: float, z: float, dx: float, dz: float, step: float) -> tuple[float, float] | None:
    """朝 (dx,dz) 走 step 距离；被墙挡住时依次尝试左右偏转绕行，全被挡返回 None。"""
    if _NAV_GRID is None:
        d = math.hypot(dx, dz) or 1.0
        return (x + dx / d * step, z + dz / d * step)
    if dx or dz:
        base = math.atan2(dx, dz)
    else:
        return None
    for off in (0.0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.9, -1.9, 2.5, -2.5):
        ang = base + off
        nx = x + math.sin(ang) * step
        nz = z + math.cos(ang) * step
        if _nav_step_ok(x, z, nx, nz):
            return nx, nz
    return None


def _nav_line_walkable(x0: float, z0: float, x1: float, z1: float) -> float:
    """沿 (x0,z0)->(x1,z1) 直线检查可行走性，返回从起点出发最远可连续行走的距离。"""
    total = math.hypot(x1 - x0, z1 - z0)
    if total < 1e-4:
        return 0.0
    ux = (x1 - x0) / total
    uz = (z1 - z0) / total
    step = 0.5
    d = step
    last_ok = 0.0
    while d <= total + 1e-6:
        dd = min(d, total)
        if not _nav_step_ok(x0, z0, x0 + ux * dd, z0 + uz * dd):
            return last_ok
        last_ok = dd
        d += step
    if not _nav_step_ok(x0, z0, x1, z1):
        return last_ok
    return total


_raw_npc_points = _load_npc_points()
if _NAV_GRID is not None:
    _outdoor_points = [p for p in _raw_npc_points if _nav_walkable(p[0], p[2])]
    if _outdoor_points:
        _raw_npc_points = _outdoor_points
NPC_POINTS = _raw_npc_points or [(x, y, z) for x, y, z, _hr in NPC_ANCHORS]
_ZOMBIE_POINT_CELL = 8.0
_ZOMBIE_POINT_GRID: dict[tuple[int, int], list[tuple[float, float, float]]] = {}
for _px, _py, _pz in NPC_POINTS:
    _ZOMBIE_POINT_GRID.setdefault(
        (int(math.floor(_px / _ZOMBIE_POINT_CELL)), int(math.floor(_pz / _ZOMBIE_POINT_CELL))), []
    ).append((_px, _py, _pz))


def nearest_walkable_point(x: float, z: float) -> tuple[float, float, float]:
    """在可行走点池中找离 (x, z) 最近的点（3x3 网格查找，找不到再扩圈），用于贴地高度。"""
    cx, cz = int(math.floor(x / _ZOMBIE_POINT_CELL)), int(math.floor(z / _ZOMBIE_POINT_CELL))
    best: tuple[float, float, float] | None = None
    best_d = float("inf")
    for ring in range(0, 4):
        found = False
        for ix in range(cx - ring, cx + ring + 1):
            for iz in range(cz - ring, cz + ring + 1):
                if ring and abs(ix - cx) != ring and abs(iz - cz) != ring:
                    continue
                for px, py, pz in _ZOMBIE_POINT_GRID.get((ix, iz), ()):
                    found = True
                    d = (px - x) ** 2 + (pz - z) ** 2
                    if d < best_d:
                        best_d = d
                        best = (px, py, pz)
        if found:
            break
    return best if best is not None else (x, 0.08, z)


def _rand_between(lo: float, hi: float) -> float:
    return lo + (hi - lo) * (secrets.randbelow(1000) / 1000.0)


def _area_name_for_position(x: float, z: float) -> str:
    """按最近地标返回玩家所在区域名称（45m 内取最近地标，否则为其他区域）。"""
    best_name = ""
    best_d2 = float("inf")
    for name, ax, _ay, az, _spread in COIN_ANCHOR_BASES:
        d2 = (x - ax) ** 2 + (z - az) ** 2
        if d2 < best_d2:
            best_d2 = d2
            best_name = name
    if best_d2 <= 45.0 * 45.0:
        return best_name
    return "其他区域"


def _pick_npc_personality(weights: dict[str, Any] | None = None) -> str:
    entries: list[tuple[str, int]] = []
    for name, default in NPC_PERSONALITIES:
        raw = (weights or {}).get(name, default)
        try:
            w = max(0, int(raw))
        except (TypeError, ValueError):
            w = default
        entries.append((name, w))
    total = sum(w for _name, w in entries)
    if total <= 0:
        entries = list(NPC_PERSONALITIES)
        total = sum(w for _name, w in entries)
    roll = secrets.randbelow(total)
    acc = 0
    for name, w in entries:
        acc += w
        if roll < acc:
            return name
    return entries[-1][0]


def _npc_min_dist(x: float, z: float, npcs: list[dict[str, Any]], skip_id: int = -1) -> float:
    """\u5230\u6700\u8fd1\u4e00\u4e2a\u5b58\u6d3b NPC \u7684\u8ddd\u79bb\uff1b\u6ca1\u6709\u5176\u4ed6 NPC \u65f6\u8fd4\u56de\u4e00\u4e2a\u5f88\u5927\u7684\u503c\u3002"""
    best2 = float("inf")
    for o in npcs:
        if o["id"] == skip_id or o.get("dead"):
            continue
        d2 = (o["x"] - x) ** 2 + (o["z"] - z) ** 2
        if d2 < best2:
            best2 = d2
    return 999.0 if best2 == float("inf") else math.sqrt(best2)


NAME_PATTERN = re.compile(r"^[A-Za-z0-9_\u4e00-\u9fff]{1,14}$")
MOVE_STRUCT = struct.Struct("<HhhhhB")  # id, x*50, y*50, z*50, yaw*1000, air
LOG = logging.getLogger("campus")


def log(message: str, *args: Any) -> None:
    LOG.info(message, *args)


def compact_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def finite_point(value: Any) -> list[float] | None:
    """Return a small finite [x, y, z] point, or None for malformed input."""
    if not isinstance(value, (list, tuple)) or len(value) != 3:
        return None
    try:
        point = [float(component) for component in value]
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(component) and abs(component) <= 2000 for component in point):
        return None
    return [round(component, 3) for component in point]


@dataclass
class Player:
    ws: web.WebSocketResponse
    id: int
    name: str = ""
    color: int = 0
    joined: bool = False
    # Positions are stored in the compact wire units used by the page.
    x: int | None = None
    y: int | None = None
    z: int | None = None
    yaw: int = 0
    air: int = 0  # 移动包末字节，0 落地，1 腾空，2..255 为平飞姿态权重。
    last_say: float = 0.0
    last_fire: float = 0.0
    last_rocket: float = 0.0
    last_basketball: float = 0.0
    last_sword: float = -1.0
    charge_start: float | None = None
    sword_ready: float = 0.0
    last_wave: float = -WAVE_COOLDOWN_S
    weapon: str = "sword"
    last_knockback: float = -BLAST_KNOCKBACK_COOLDOWN_S
    spray_start: list[float] | None = None
    spray_target: list[float] | None = None
    spray_seen: float = 0.0
    spray_ws: bool = False
    spray_anchor_start: list[float] | None = None
    spray_anchor_target: list[float] | None = None
    spray_last_broadcast: float = 0.0
    spray_pending: tuple[list[float], list[float]] | None = None
    spray_broadcast_task: asyncio.Task | None = None
    coin_player_id: str = ""
    car_mode: bool = False
    gas_active: bool = False
    gas_last_x: float = 0.0
    gas_last_z: float = 0.0
    gas_last_emit_at: float = 0.0
    gas_seq: int = 0
    team_id: int | None = None
    last_team: float = 0.0
    room_id: int = 0
    hp: int = 100
    mode_stats: dict[str, Any] = field(default_factory=dict)
    last_room_create: float = -5.0
    guest: str = field(default_factory=lambda: secrets.token_hex(24), repr=False)
    uniform: str = ""

    def position(self) -> list[float] | None:
        if self.x is None or self.y is None or self.z is None:
            return None
        return [round(self.x / 50.0, 2), round(self.y / 50.0, 2), round(self.z / 50.0, 2)]

    def movement_bytes(self) -> bytes:
        return MOVE_STRUCT.pack(
            self.id,
            self.x or 0,
            self.y or 0,
            self.z or 0,
            self.yaw,
            self.air,
        )


@dataclass
class GasSegment:
    id: int
    owner_id: int
    owner_name: str
    x: float
    y: float
    z: float
    created_at: float
    expires_at: float
    seq: int
    room_id: int = 0


@dataclass
class Coin:
    id: int
    x: float
    y: float
    z: float
    area: str
    spawned_at: float
    expires_at: float


class Room:
    """一个独立的玩法空间：玩家、实体与模式状态都按房间隔离。房间 0 为默认自由漫游。"""

    def __init__(self, rid: int, name: str, mode_id: str, *, system: bool = True,
                 owner_id: int | None = None, owner_name: str = "") -> None:
        self.id = rid
        self.name = name
        self.mode_id = mode_id
        self.system = system
        self.owner_id = owner_id
        self.owner_name = owner_name
        self.visibility = "public"
        self.owner_guest = ""
        self.owner_deadline: float | None = None
        self.kicked_until: dict[str, float] = {}
        self.last_members = None
        self.password_hash: str | None = None
        self.max_players = MAX_PLAYERS
        self.created_at = time.time()
        self.empty_since: float | None = None
        self.reservations: dict[web.WebSocketResponse, float] = {}
        # 世界状态容器（房间 0 通过 Hub 属性兼容访问）
        self.npcs: list[dict[str, Any]] = []
        self.zombies: list[dict[str, Any]] = []
        self.coins: dict[int, Any] = {}
        self.next_coin_id = 1
        self.coin_cycle_start: float | None = None
        self.coin_cycle_quota = 1
        self.coin_cycle_spawned = 0
        self.coin_next_spawn = 0.0
        self.gas_segments: dict[int, Any] = {}
        self.next_gas_id = 1
        self.mode_state: dict[str, Any] = {}


class GameMode:
    """玩法模式接口：自由漫游 / 僵尸模式各实现一份，后续新模式插拔即可。"""

    id = ""
    name = ""
    allow_teams = True
    allow_items = True
    allow_coins = True
    allow_npcs = True

    def snapshot(self, hub: "CampusHub", room: Room) -> list[list[Any]] | None:
        return None

    async def on_join(self, hub: "CampusHub", room: Room, player: "Player") -> None:
        pass

    async def on_leave(self, hub: "CampusHub", room: Room, player: "Player") -> None:
        pass

    async def tick(self, hub: "CampusHub", room: Room, now: float, dt: float) -> bytes:
        return b""

    async def handle_command(self, hub: "CampusHub", room: Room, player: "Player", data: list[Any]) -> bool:
        return False

    def info(self, hub: "CampusHub", room: Room) -> dict[str, Any]:
        return {}


class FreeMode(GameMode):
    id = "free"
    name = "自由漫游"


class JiangshiMode(GameMode):
    id = "jiangshi"
    name = "僵尸模式"
    allow_coins = False
    allow_npcs = False

    def snapshot(self, hub: "CampusHub", room: Room) -> list[list[Any]] | None:
        return hub._jiangshi_snapshot_locked(room)

    async def on_join(self, hub: "CampusHub", room: Room, player: "Player") -> None:
        await hub._jiangshi_on_join_locked(room, player)

    async def tick(self, hub: "CampusHub", room: Room, now: float, dt: float) -> bytes:
        return await hub._jiangshi_tick_locked(room, now, dt)

    def info(self, hub: "CampusHub", room: Room) -> dict[str, Any]:
        return {
            "zombies": sum(1 for z in room.zombies if not z.get("dead")),
            "leaderboard": hub._jiangshi_leaderboard_locked(room),
        }


class DefenseMode(defense.Defense, GameMode):
    walkable = staticmethod(_nav_walkable)

    async def on_leave(self, hub: "CampusHub", room: Room, player: "Player") -> None:
        if room.owner_id == player.id:
            room.owner_id = None
            room.owner_deadline = time.monotonic() + DEFENSE_OWNER_GRACE_S
        if not hub._room_players(room.id):
            room.empty_since = time.monotonic()
            room.last_members = None


class CampusHub:
    restart_at: float | None = None

    def __init__(self) -> None:
        self.clients: dict[web.WebSocketResponse, Player] = {}
        self.fun_listeners: set[web.WebSocketResponse] = set()
        self.lock = asyncio.Lock()
        self.next_id = 1
        self.last_event: dict[str, Any] | None = None
        self.blast_tasks: set[asyncio.Task] = set()
        self.ball_tasks: set[asyncio.Task] = set()
        self.rooms: dict[int, Room] = {}
        self.modes: dict[str, GameMode] = {"free": FreeMode(), "jiangshi": JiangshiMode(), "defense": DefenseMode()}
        self._init_rooms()
        self.coins: dict[int, Coin] = {}
        self.next_coin_id = 1
        self.coin_cycle_start: float | None = None
        self.coin_cycle_quota = 1
        self.coin_cycle_spawned = 0
        self.coin_next_spawn = 0.0
        self.coin_scores: dict[str, dict[str, Any]] = self._load_coin_scores()
        self.gas_segments: dict[int, GasSegment] = {}
        self.next_gas_id = 1
        self.admin_config: dict[str, Any] = self._load_admin_config()
        # 同一域名下不同端口共享 Cookie，测试服与正式服需要独立名称。
        self.admin_cookie = "admin_session_test" if _server_env() == "test" else "admin_session"
        self.admin_config["sessions"] = self._active_admin_sessions()
        self.admin_fail: dict[str, list[float]] = {}
        self.chat_history: list[dict[str, Any]] = self._load_chat_history()
        self.teams, self.next_team_id = self._load_teams()
        if self.teams:
            log("teams restored: %d", len(self.teams))
        self.npcs: list[dict[str, Any]] = []
        self._apply_npc_count_locked(int(self.admin_config.get("npcCount") or 0))

    def _init_rooms(self) -> None:
        self.rooms[ROOM_DEFAULT_ID] = Room(ROOM_DEFAULT_ID, "自由漫游", "free")
        room = Room(ROOM_JIANGSHI_ID, "僵尸模式", "jiangshi")
        room.max_players = JIANGSHI_MAX_PLAYERS
        self.rooms[ROOM_JIANGSHI_ID] = room
        self._load_room_state()
        log("rooms initialized: %s, zombies restored: %s", [(r.id, r.name, r.mode_id) for r in self.rooms.values()], len(room.zombies))

    # ── 房间世界状态持久化（当前只保存僵尸模式：僵尸实体、击杀榜、编号计数）──
    _ZOMBIE_FIELD_DEFAULTS: dict[str, Any] = {
        "type": "normal", "color": 0, "yaw": 0.0, "air": 0, "hp": 80, "max_hp": 80,
        "dead": False, "hidden": False, "dead_at": 0.0, "respawn_at": 0.0,
        "state": "idle", "target_id": 0, "lose_at": 0.0, "next_goal_at": 0.0,
        "cur_speed": 0.0, "last_attack_at": 0.0, "last_hit_by": "", "last_hit_at": 0.0,
        "last_gas_at": 0.0, "jump_start": 0.0, "jump_dur": 0.5, "jump_h": 0.32,
        "next_jump_at": 0.0, "spawned_at": 0.0,
        "leap_phase": "", "leap_until": 0.0, "leap_start": 0.0,
        "leap_fx": 0.0, "leap_fz": 0.0, "leap_tx": 0.0, "leap_tz": 0.0,
        "next_pounce_at": 0.0, "dash_until": 0.0, "dash_x": 0.0, "dash_z": 0.0,
        "next_dash_at": 0.0,
    }

    def _save_room_state_locked(self) -> None:
        try:
            room = self.rooms.get(ROOM_JIANGSHI_ID)
            if room is None:
                return
            st = room.mode_state
            zombies = []
            for z in room.zombies:
                if z.get("hidden") or "_stairs" in z:
                    continue
                zombies.append({k: v for k, v in z.items() if not k.startswith("_")})
            payload = {
                "version": 1,
                "rooms": {
                    str(ROOM_JIANGSHI_ID): {
                        "kills": st.get("kills") or {},
                        "next_idx": int(st.get("next_idx") or 0),
                        "zombies": zombies,
                    }
                },
            }
            tmp = ROOM_STATE_FILE.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            tmp.replace(ROOM_STATE_FILE)
        except Exception as exc:
            log("room state save failed: %r", exc)

    def _load_room_state(self) -> None:
        try:
            raw = json.loads(ROOM_STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            return
        room = self.rooms.get(ROOM_JIANGSHI_ID)
        if room is None or not isinstance(raw, dict):
            return
        data = (raw.get("rooms") or {}).get(str(ROOM_JIANGSHI_ID))
        if not isinstance(data, dict):
            return
        st = room.mode_state
        kills = data.get("kills")
        if isinstance(kills, dict):
            st["kills"] = {str(k): int(v) for k, v in kills.items() if isinstance(v, (int, float))}
        try:
            st["next_idx"] = max(0, int(data.get("next_idx") or 0))
        except (TypeError, ValueError):
            pass
        used_ids: set[int] = set()
        for item in data.get("zombies") or []:
            if not isinstance(item, dict):
                continue
            try:
                zid = int(item.get("id"))
            except (TypeError, ValueError):
                continue
            if zid < ZOMBIE_ID_BASE or zid >= 65535 or zid in used_ids:
                continue
            try:
                x = float(item.get("x")); y = float(item.get("y")); zz = float(item.get("z"))
            except (TypeError, ValueError):
                continue
            if not all(math.isfinite(v) for v in (x, y, zz)):
                continue
            if not _nav_walkable(x, zz):
                continue
            tkey = item.get("type")
            if tkey not in ZOMBIE_TYPES:
                tkey = "normal"
            tinfo = ZOMBIE_TYPES[tkey]
            zombie: dict[str, Any] = dict(self._ZOMBIE_FIELD_DEFAULTS)
            zombie.update(item)
            zombie["id"] = zid
            zombie["type"] = tkey
            zombie["name"] = str(item.get("name") or f"{tinfo['label']}·{zid - ZOMBIE_ID_BASE + 1:03d}")[:24]
            zombie["x"], zombie["y"], zombie["z"] = x, y, zz
            zombie["wx"], zombie["wy"], zombie["wz"] = x, y, zz
            if bool(zombie.get("dead")) or bool(zombie.get("hidden")):
                continue
            hp = int(item.get("hp") if isinstance(item.get("hp"), (int, float)) else tinfo["hp"] * 80)
            zombie["hp"] = max(1, hp)
            zombie["max_hp"] = max(zombie["hp"], int(item.get("max_hp") or zombie["hp"]))
            zombie["state"] = "idle"
            zombie["target_id"] = 0
            zombie["lose_at"] = 0.0
            zombie["leap_phase"] = ""
            zombie["cur_speed"] = 0.0
            zombie["jump_start"] = 0.0
            room.zombies.append(zombie)
            used_ids.add(zid)

    # ── 房间 0 世界状态兼容属性（原有 self.npcs / self.coins / self.gas_segments 访问方式不变）──
    @property
    def _room0(self) -> Room:
        return self.rooms[ROOM_DEFAULT_ID]

    @property
    def npcs(self) -> list[dict[str, Any]]:
        return self._room0.npcs

    @npcs.setter
    def npcs(self, value: list[dict[str, Any]]) -> None:
        self._room0.npcs = value

    @property
    def coins(self) -> dict[int, Any]:
        return self._room0.coins

    @coins.setter
    def coins(self, value: dict[int, Any]) -> None:
        self._room0.coins = value

    @property
    def next_coin_id(self) -> int:
        return self._room0.next_coin_id

    @next_coin_id.setter
    def next_coin_id(self, value: int) -> None:
        self._room0.next_coin_id = value

    @property
    def coin_cycle_start(self) -> float | None:
        return self._room0.coin_cycle_start

    @coin_cycle_start.setter
    def coin_cycle_start(self, value: float | None) -> None:
        self._room0.coin_cycle_start = value

    @property
    def coin_cycle_quota(self) -> int:
        return self._room0.coin_cycle_quota

    @coin_cycle_quota.setter
    def coin_cycle_quota(self, value: int) -> None:
        self._room0.coin_cycle_quota = value

    @property
    def coin_cycle_spawned(self) -> int:
        return self._room0.coin_cycle_spawned

    @coin_cycle_spawned.setter
    def coin_cycle_spawned(self, value: int) -> None:
        self._room0.coin_cycle_spawned = value

    @property
    def coin_next_spawn(self) -> float:
        return self._room0.coin_next_spawn

    @coin_next_spawn.setter
    def coin_next_spawn(self, value: float) -> None:
        self._room0.coin_next_spawn = value

    @property
    def gas_segments(self) -> dict[int, GasSegment]:
        return self._room0.gas_segments

    @gas_segments.setter
    def gas_segments(self, value: dict[int, GasSegment]) -> None:
        self._room0.gas_segments = value

    @property
    def next_gas_id(self) -> int:
        return self._room0.next_gas_id

    @next_gas_id.setter
    def next_gas_id(self, value: int) -> None:
        self._room0.next_gas_id = value

    def _room_of(self, player: "Player") -> Room:
        return self.rooms.get(player.room_id) or self._room0

    def _mode_of_room(self, room: Room) -> GameMode:
        return self.modes.get(room.mode_id) or self.modes["free"]

    def _room_players(self, room_id: int) -> list["Player"]:
        return self._joined_players(self, room_id)

    def _init_mode_state(self) -> None:
        pass

    @staticmethod
    def _load_coin_scores() -> dict[str, dict[str, Any]]:
        try:
            raw = json.loads(COIN_SCORES_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        players = raw.get("players") if isinstance(raw, dict) else None
        if not isinstance(players, dict):
            return {}
        scores: dict[str, dict[str, Any]] = {}
        for player_id, record in players.items():
            if not isinstance(player_id, str) or not COIN_PLAYER_ID_PATTERN.fullmatch(player_id):
                continue
            if not isinstance(record, dict):
                continue
            name = record.get("name")
            score = record.get("score")
            if not isinstance(name, str) or not isinstance(score, int) or isinstance(score, bool):
                continue
            if score <= 0:
                continue
            name = name.strip()[:24] or "玩家"
            scores[player_id] = {"name": name, "score": score}
        return scores

    def _save_coin_scores(self) -> None:
        payload = {"players": self.coin_scores}
        try:
            temp = COIN_SCORES_FILE.with_suffix(".json.tmp")
            temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            temp.replace(COIN_SCORES_FILE)
        except OSError as exc:
            log("coin score save failed: %r", exc)

    def _coin_leaderboard(self) -> list[list[Any]]:
        ranked = sorted(
            ((record["name"], record["score"]) for record in self.coin_scores.values() if record["score"] > 0),
            key=lambda item: (-item[1], item[0].casefold()),
        )
        return [[name, score] for name, score in ranked[:COIN_LEADERBOARD_SIZE]]

    def _coin_state_event(self, player: Player) -> list[Any]:
        now = time.monotonic()
        coins = [
            [
                coin.id,
                coin.x,
                coin.y,
                coin.z,
                max(0, round((coin.expires_at - now) * 1000)),
                coin.area,
            ]
            for coin in self.coins.values()
        ]
        my_score = 0
        if player.coin_player_id:
            record = self.coin_scores.get(player.coin_player_id)
            if record:
                my_score = record["score"]
        return ["coin_state", coins, self._coin_leaderboard(), my_score]

    def _coin_sync_name_locked(self, player: Player) -> bool:
        """同步玩家最新昵称到金币积分记录；返回排行榜是否需要刷新。"""
        player_id = player.coin_player_id
        if not player_id or not player.joined or not player.name:
            return False
        record = self.coin_scores.get(player_id)
        if record is None or record["name"] == player.name:
            return False
        record["name"] = player.name
        self._save_coin_scores()
        return True

    def _pick_coin_anchor_locked(self) -> tuple[str, float, float, float] | None:
        positions = [pos for player in self._joined_players(self, ROOM_DEFAULT_ID) if (pos := player.position()) is not None]
        candidates: list[tuple[str, float, float, float]] = []
        for anchor in COIN_ANCHORS:
            _, x, _, z = anchor
            if any(math.hypot(pos[0] - x, pos[2] - z) < COIN_MIN_SPAWN_PLAYER_DIST_M for pos in positions):
                continue
            if any(math.hypot(coin.x - x, coin.z - z) < COIN_MIN_SPAWN_COIN_DIST_M for coin in self.coins.values()):
                continue
            candidates.append(anchor)
        if not candidates:
            return None
        return secrets.choice(candidates)

    def _coin_players_per_minute(self) -> int:
        """每分钟投放金币数：在线玩家数 / 3 向下取整，至少 1 枚。"""
        online = len(self._joined_players(self, ROOM_DEFAULT_ID))
        return max(1, online // COIN_PLAYERS_PER_COIN)

    async def coin_tick_locked(self) -> None:
        now = time.monotonic()
        expired = [coin for coin in self.coins.values() if coin.expires_at <= now]
        for coin in expired:
            self.coins.pop(coin.id, None)
        for coin in expired:
            await self.broadcast_fun(["coin_remove", coin.id, "", "", 0, ""])
            log("coin expired id=%s area=%s", coin.id, coin.area)

        if self.coin_cycle_start is None or now - self.coin_cycle_start >= COIN_SPAWN_CYCLE_S:
            self.coin_cycle_start = now
            self.coin_cycle_quota = self._coin_players_per_minute()
            self.coin_cycle_spawned = 0
            # 新周期开始后很快投放第一枚，其余均匀分布在剩下的一分钟里。
            self.coin_next_spawn = now + 0.5
            log(
                "coin cycle reset players=%s quota=%s/min",
                len(self._joined_players(self, ROOM_DEFAULT_ID)),
                self.coin_cycle_quota,
            )

        if self.coin_cycle_spawned >= self.coin_cycle_quota:
            return
        if now < self.coin_next_spawn:
            return
        if len(self.coins) >= COIN_MAX_ACTIVE:
            return
        anchor = self._pick_coin_anchor_locked()
        if anchor is None:
            self.coin_next_spawn = now + 1.5
            return
        area, x, y, z = anchor
        coin = Coin(
            id=self.next_coin_id,
            x=x,
            y=y,
            z=z,
            area=area,
            spawned_at=now,
            expires_at=now + COIN_LIFETIME_S,
        )
        self.next_coin_id = 1 if self.next_coin_id >= 2147483647 else self.next_coin_id + 1
        self.coins[coin.id] = coin
        self.coin_cycle_spawned += 1
        interval = COIN_SPAWN_CYCLE_S / max(1, self.coin_cycle_quota)
        self.coin_next_spawn = max(now + 0.3, now + interval)
        await self.broadcast_fun(
            ["coin_spawn", coin.id, coin.x, coin.y, coin.z, round(COIN_LIFETIME_S * 1000), coin.area]
        )
        log(
            "coin spawn id=%s area=%s (%.1f, %.1f) active=%s cycle=%s/%s",
            coin.id,
            coin.area,
            coin.x,
            coin.z,
            len(self.coins),
            self.coin_cycle_spawned,
            self.coin_cycle_quota,
        )

    async def coin_loop(self) -> None:
        while True:
            await asyncio.sleep(0.25)
            async with self.lock:
                await self.coin_tick_locked()

    def _prune_gas_locked(self, now: float) -> None:
        if not self.gas_segments:
            return
        expired = [seg_id for seg_id, seg in self.gas_segments.items() if seg.expires_at <= now]
        for seg_id in expired:
            self.gas_segments.pop(seg_id, None)

    def _gas_state_event_locked(self, now: float, room_id: int = 0) -> list[Any]:
        self._prune_gas_locked(now)
        segments = [
            [
                seg.id,
                seg.owner_id,
                seg.owner_name,
                seg.x,
                seg.y,
                seg.z,
                max(0, round((seg.expires_at - now) * 1000)),
                seg.seq,
            ]
            for seg in self.gas_segments.values()
            if seg.room_id == room_id
        ]
        return ["gas_state", segments]

    def _create_gas_segment_locked(
        self, player: Player, pos: list[float], now: float
    ) -> GasSegment:
        rid = player.room_id
        own = [seg for seg in self.gas_segments.values() if seg.owner_id == player.id and seg.room_id == rid]
        if len(own) >= GAS_MAX_PER_PLAYER:
            oldest = min(own, key=lambda seg: seg.id)
            self.gas_segments.pop(oldest.id, None)
        room_segs = [seg for seg in self.gas_segments.values() if seg.room_id == rid]
        if len(room_segs) >= GAS_MAX_GLOBAL:
            oldest = min(room_segs, key=lambda seg: seg.id)
            self.gas_segments.pop(oldest.id, None)
        seg = GasSegment(
            id=self.next_gas_id,
            owner_id=player.id,
            owner_name=player.name or "玩家",
            x=round(pos[0], 2),
            y=round(pos[1], 2),
            z=round(pos[2], 2),
            created_at=now,
            expires_at=now + GAS_TTL_S,
            seq=player.gas_seq,
            room_id=rid,
        )
        player.gas_seq = 1 if player.gas_seq >= 2147483647 else player.gas_seq + 1
        self.next_gas_id = 1 if self.next_gas_id >= 2147483647 else self.next_gas_id + 1
        self.gas_segments[seg.id] = seg
        player.gas_last_x = pos[0]
        player.gas_last_z = pos[2]
        player.gas_last_emit_at = now
        return seg

    async def gas_loop(self) -> None:
        while True:
            await asyncio.sleep(0.2)
            async with self.lock:
                now = time.monotonic()
                self._prune_gas_locked(now)
                # 开启未名气体后即使原地不动也持续释放，同时作为移动采样之间的最大间隔兜底。
                for player in self._joined_players(self):
                    if not player.gas_active:
                        continue
                    if now - player.gas_last_emit_at < GAS_IDLE_INTERVAL_S:
                        continue
                    pos = player.position()
                    if pos is None:
                        continue
                    seg = self._create_gas_segment_locked(player, pos, now)
                    await self.broadcast_fun(
                        [
                            "gas_seg",
                            seg.id,
                            seg.owner_id,
                            seg.owner_name,
                            seg.x,
                            seg.y,
                            seg.z,
                            round(GAS_TTL_S * 1000),
                            seg.seq,
                        ],
                        room_id=player.room_id,
                    )

    def _new_id(self) -> int:
        used = {player.id for player in self.clients.values()}
        # Leave the high part of the 16-bit movement ID space for NPCs and mobs.
        for _ in range(NPC_ID_BASE-1):
            candidate = self.next_id
            self.next_id = 1 if candidate >= NPC_ID_BASE-1 else candidate + 1
            if candidate not in used:
                return candidate
        raise RuntimeError("No player ids available")

    @staticmethod
    def _valid_name(value: Any) -> bool:
        return isinstance(value, str) and bool(NAME_PATTERN.fullmatch(value))

    def _unique_name(self, requested: Any, current: Player) -> str:
        if self._valid_name(requested):
            base = requested
        else:
            base = f"玩家{current.id}"
        used = {
            player.name.casefold()
            for player in self.clients.values()
            if player.joined and player is not current and player.name
        }
        if base.casefold() not in used:
            return base
        number = 2
        while True:
            suffix = f"_{number}"
            candidate = base[: 14 - len(suffix)] + suffix
            if candidate.casefold() not in used:
                return candidate
            number += 1

    @staticmethod
    def _valid_appearance(color: Any, uniform: Any) -> tuple[int, str]:
        # Legacy clients used palette entries 8/9 for two yellow uniform presets.
        if type(color) is not int or not 0 <= color < COLOR_COUNT:
            color = 0
        if color in (8, 9):
            return 0, "polo" if color == 8 else "track"
        return color, uniform if uniform in ("polo", "track") else ""

    async def schedule_loop(self) -> None:
        """课表铃声：每 10s 检查是否跨越时段边界，跨越时全服广播 bell 事件。"""
        last_key = ""
        while True:
            try:
                sched = json.loads(SCHEDULE_FILE.read_text(encoding="utf-8"))
                tz = ZoneInfo(sched.get("timezone", "Asia/Shanghai"))
                now = datetime.now(tz)
                if sched.get("weekdays_only", True) and now.weekday() >= 5:
                    await asyncio.sleep(30)
                    continue
                today = now.strftime("%Y-%m-%d")
                if today in sched.get("holiday_dates", []):
                    await asyncio.sleep(30)
                    continue
                hm = now.hour * 60 + now.minute
                periods = sched.get("periods", [])
                current = None
                next_p = None
                for i, p in enumerate(periods):
                    sh, sm = map(int, p["start"].split(":"))
                    eh, em = map(int, p["end"].split(":"))
                    s, e = sh * 60 + sm, eh * 60 + em
                    if s <= hm < e:
                        current = p
                        next_p = periods[i + 1] if i + 1 < len(periods) else None
                        break
                if current and current.get("type") != "silent":
                    key = f"{today}:{current['name']}:start"
                    if key != last_key:
                        last_key = key
                        await self.broadcast_fun(["bell", "class_start", current["name"],
                                                  next_p["name"] if next_p else "",
                                                  current.get("music", "")], room_id=None)
                        log("bell class_start %s", current["name"])
                if current:
                    eh, em = map(int, current["end"].split(":"))
                    end_min = eh * 60 + em
                    if hm == end_min - 1 and now.second >= 50:
                        ekey = f"{today}:{current['name']}:end"
                        if ekey != last_key:
                            last_key = ekey
                            await self.broadcast_fun(["bell", "class_end", current["name"],
                                                      next_p["name"] if next_p else "", ""], room_id=None)
                            log("bell class_end %s", current["name"])
            except Exception as exc:
                log("schedule_loop error: %s", exc)
            await asyncio.sleep(10)

    async def api_schedule(self, request: web.Request) -> web.Response:
        try:
            sched = json.loads(SCHEDULE_FILE.read_text(encoding="utf-8"))
        except Exception:
            sched = {"periods": []}
        return web.json_response(sched)

    @staticmethod
    def _load_chat_history() -> list[dict[str, Any]]:
        try:
            lines = CHAT_HISTORY_FILE.read_text(encoding="utf-8").splitlines()
        except OSError:
            return []
        out: list[dict[str, Any]] = []
        for line in lines[-CHAT_HISTORY_MAX:]:
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            if isinstance(rec, dict) and isinstance(rec.get("text"), str):
                out.append(rec)
        return out

    def _record_chat(self, kind: str, name: str, text: str, scope: str = "") -> None:
        """记录聊天/系统消息：内存保留最近 CHAT_HISTORY_MAX 条，并追加写入 jsonl 文件。"""
        rec = {
            "ts": int(time.time()),
            "kind": kind,  # say / announce / system
            "name": name,
            "scope": scope,
            "text": str(text)[:CHAT_HISTORY_TEXT_MAX],
        }
        self.chat_history.append(rec)
        if len(self.chat_history) > CHAT_HISTORY_MAX:
            del self.chat_history[: len(self.chat_history) - CHAT_HISTORY_MAX]
        try:
            with CHAT_HISTORY_FILE.open("a", encoding="utf-8") as fp:
                fp.write(json.dumps(rec, ensure_ascii=False) + "\n")
        except OSError as exc:
            log("chat history write failed: %r", exc)

    @staticmethod
    def _load_admin_config() -> dict[str, Any]:
        try:
            cfg = json.loads(ADMIN_FILE.read_text(encoding="utf-8"))
            if (
                isinstance(cfg, dict)
                and isinstance(cfg.get("salt"), str)
                and isinstance(cfg.get("passwordHash"), str)
            ):
                cfg.setdefault("username", ADMIN_USERNAME)
                cfg.setdefault("mustChangePassword", False)
                cfg.setdefault("npcCount", 0)
                cfg["npcWeights"] = _normalize_npc_weights(cfg.get("npcWeights")) or dict(NPC_DEFAULT_WEIGHTS)
                cfg["teamMax"] = _normalize_team_max(cfg.get("teamMax")) or TEAM_MAX_DEFAULT
                if not _valid_room_limit(cfg.get("defenseMaxRooms")):
                    cfg["defenseMaxRooms"] = DEFENSE_MAX_ROOMS
                cfg["zombieConfig"] = _normalize_zombie_config(cfg.get("zombieConfig")) or dict(ZOMBIE_DEFAULT_CONFIG)
                return cfg
        except Exception:
            pass
        cfg = _new_admin_config()
        try:
            ADMIN_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as exc:
            log("admin config write error: %r", exc)
        return cfg

    def _active_admin_sessions(self) -> dict[str, float]:
        # 只保存随机令牌的摘要和绝对过期时间，重启、轮询均不续期。
        saved = self.admin_config.get("sessions")
        if not isinstance(saved, dict):
            return {}
        now = time.time()
        return {key: expiry for key, expiry in saved.items()
                if isinstance(key, str) and re.fullmatch(r"[a-f0-9]{64}", key)
                and isinstance(expiry, (int, float)) and now < expiry <= now + ADMIN_SESSION_TTL_S}

    def _save_admin_config(self, **updates: Any) -> None:
        # 同一次原子替换提交密码与会话，写入失败时继续使用上一次成功的配置。
        cfg = {**self.admin_config, **updates}
        temp_path = None
        try:
            with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=ADMIN_FILE.parent,
                                             prefix=".admin-", delete=False) as out:
                temp_path = Path(out.name)
                json.dump(cfg, out, ensure_ascii=False, indent=2)
                out.flush()
                os.fsync(out.fileno())
            temp_path.replace(ADMIN_FILE)
        except OSError as exc:
            log("admin config save error: %r", exc)
            if temp_path:
                temp_path.unlink(missing_ok=True)
            raise web.HTTPServiceUnavailable(text="Admin settings unavailable") from exc
        self.admin_config = cfg

    def _admin_session_key(self, request: web.Request) -> str:
        tok = request.cookies.get(self.admin_cookie) or ""
        return hashlib.sha256(tok.encode()).hexdigest() if tok else ""

    def _admin_session(self, request: web.Request) -> dict[str, Any] | None:
        key = self._admin_session_key(request)
        expiry = self.admin_config["sessions"].get(key, 0)
        if expiry <= time.time():
            return None
        return {"expires": expiry, "username": self.admin_config["username"]}

    def _admin_guard(self, request: web.Request, allow_must_change: bool = False):
        sess = self._admin_session(request)
        if not sess:
            return None, web.json_response({"ok": False, "error": "unauthorized"}, status=401)
        if not allow_must_change and self.admin_config.get("mustChangePassword"):
            return None, web.json_response({"ok": False, "error": "must_change_password"}, status=403)
        return sess, None

    async def api_admin_status(self, request: web.Request) -> web.Response:
        sess = self._admin_session(request)
        return web.json_response({
            "loggedIn": bool(sess),
            "mustChangePassword": bool(self.admin_config.get("mustChangePassword")),
            "username": self.admin_config.get("username", ADMIN_USERNAME),
            "npcCount": len(self.npcs),
            "npcMax": NPC_MAX,
            "npcWeights": self.admin_config.get("npcWeights") or dict(NPC_DEFAULT_WEIGHTS),
            "teamMax": self._team_max(),
            "defenseMaxRooms": self._defense_max_rooms(),
            "zombieConfig": self._zombie_config(),
        })

    async def api_admin_login(self, request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        username = str(body.get("username") or "")
        password = str(body.get("password") or "")
        ip = request.remote or "?"
        now = time.time()
        info = self.admin_fail.get(ip) or [0, 0.0]
        if info[1] > now:
            return web.json_response({"ok": False, "error": "too_many_attempts"}, status=429)
        cfg = self.admin_config
        ok_user = username == cfg.get("username", ADMIN_USERNAME)
        ok_pass = False
        try:
            ok_pass = secrets.compare_digest(_hash_admin_password(password, cfg["salt"]), cfg["passwordHash"])
        except Exception:
            ok_pass = False
        if not (ok_user and ok_pass):
            info[0] = float(info[0]) + 1
            if info[0] >= 5:
                info = [0.0, now + 60.0]
            self.admin_fail[ip] = info
            return web.json_response({"ok": False, "error": "invalid_credentials"}, status=401)
        self.admin_fail.pop(ip, None)
        token = secrets.token_urlsafe(24)
        sessions = self._active_admin_sessions()
        sessions.pop(self._admin_session_key(request), None)
        sessions[hashlib.sha256(token.encode()).hexdigest()] = now + ADMIN_SESSION_TTL_S
        self._save_admin_config(sessions=sessions)
        resp = web.json_response({"ok": True, "mustChangePassword": bool(cfg.get("mustChangePassword"))})
        resp.set_cookie(self.admin_cookie, token, max_age=ADMIN_SESSION_TTL_S, httponly=True, samesite="Strict", path="/")
        return resp

    async def api_admin_change_password(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request, allow_must_change=True)
        if err:
            return err
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        new_pass = str(body.get("newPassword") or "")
        if len(new_pass) < 6:
            return web.json_response({"ok": False, "error": "password_too_short"}, status=400)
        salt = secrets.token_hex(16)
        self._save_admin_config(salt=salt, passwordHash=_hash_admin_password(new_pass, salt),
                                mustChangePassword=False, sessions={})
        resp = web.json_response({"ok": True})
        resp.del_cookie(self.admin_cookie, path="/")
        return resp

    async def api_admin_logout(self, request: web.Request) -> web.Response:
        key = self._admin_session_key(request)
        if key in self.admin_config["sessions"]:
            sessions = self._active_admin_sessions()
            sessions.pop(key, None)
            self._save_admin_config(sessions=sessions)
        resp = web.json_response({"ok": True})
        resp.del_cookie(self.admin_cookie, path="/")
        return resp

    def _online_counts(self):
        counts = {"free": 0, "jiangshi": 0, "defense": 0}
        for player in self._joined_players(self):
            room = self.rooms.get(player.room_id)
            if room and not player.ws.closed:
                counts[room.mode_id] += 1
        return counts["free"], counts["jiangshi"], counts["defense"]

    async def online_history_loop(self):
        while True:
            try:
                await asyncio.to_thread(online_history.record, int(time.time()), self._online_counts())
            except Exception as exc:
                log("online history sample failed: %r", exc)
            await asyncio.sleep(online_history.PERIOD)

    async def api_admin_online_history(self, request: web.Request) -> web.Response:
        _, err = self._admin_guard(request)
        if err is not None:
            return err
        now = int(time.time())
        option = request.query.get("range", "1h")
        if option == "custom":
            try:
                start = int(request.query["start"])
                end = min(now, int(request.query["end"]))
            except (ValueError, KeyError):
                raise web.HTTPBadRequest()
            if not now - online_history.RETENTION <= start < end:
                raise web.HTTPBadRequest()
        elif option in online_history.RANGES:
            start, end = now - online_history.RANGES[option], now
        else:
            raise web.HTTPBadRequest()
        data = await asyncio.to_thread(online_history.query, start, end)
        if option != "custom":
            point = (now, *self._online_counts())
            if data["points"] and data["points"][-1][0] == now:
                data["points"][-1] = point
            else:
                data["points"].append(point)
        return web.json_response(data, headers={"Cache-Control": "no-store"})

    async def api_admin_players(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request)
        if err:
            return err
        players = []
        for p in self._joined_players(self):
            pos = p.position()
            area = _area_name_for_position(pos[0], pos[2]) if pos else "未知区域"
            room = self.rooms.get(p.room_id)
            players.append({"id": p.id, "name": p.name, "area": area, "room": room.name if room else ""})
        return web.json_response({"ok": True, "players": players, "npcCount": len(self.npcs)})

    async def api_admin_kick(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request)
        if err:
            return err
        try:
            body = await request.json()
            target_id = int(body.get("id"))
        except Exception:
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        target = next((p for p in self.clients.values() if p.id == target_id), None)
        if target is None:
            return web.json_response({"ok": False, "error": "not_found"}, status=404)
        name = target.name
        try:
            await target.ws.close(code=4008, message=b"kicked")
        except Exception:
            pass
        log("admin kick id=%s name=%s", target_id, name)
        return web.json_response({"ok": True})

    async def api_admin_chat(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request)
        if err:
            return err
        try:
            limit = int(request.query.get("limit", str(CHAT_HISTORY_MAX)))
        except ValueError:
            limit = CHAT_HISTORY_MAX
        limit = max(1, min(CHAT_HISTORY_MAX, limit))
        messages = self.chat_history[-limit:]
        return web.json_response({"ok": True, "total": len(self.chat_history), "messages": messages})

    async def api_admin_announce(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request)
        if err:
            return err
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        text = str(body.get("text") or "").strip()[:160]
        if not text:
            return web.json_response({"ok": False, "error": "empty"}, status=400)
        payload = compact_json(["system_say", text])
        self._record_chat("announce", "管理员", text)
        for player in self._joined_players(self):
            await self._send_text(player.ws, payload)
        log("admin announce: %s", text)
        return web.json_response({"ok": True})

    async def api_admin_npc(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request)
        if err:
            return err
        try:
            body = await request.json()
            count = int(body.get("count"))
        except Exception:
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        count = max(0, min(NPC_MAX, count))
        self._save_admin_config(npcCount=count)
        async with self.lock:
            self._apply_npc_count_locked(count)
            await self.broadcast_roster()
            for n in self.npcs:
                await self.broadcast_fun(["hp", n["id"], n["name"], int(n.get("hp", 100))])
        return web.json_response({"ok": True, "npcCount": count})

    async def api_admin_npc_weights(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request)
        if err:
            return err
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        weights = _normalize_npc_weights(body.get("weights"))
        if weights is None:
            return web.json_response({"ok": False, "error": "invalid_weights"}, status=400)
        self._save_admin_config(npcWeights=weights)
        log("admin npc weights: %s", weights)
        return web.json_response({"ok": True, "npcWeights": weights})

    async def api_admin_team_max(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request)
        if err:
            return err
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        val = _normalize_team_max(body.get("teamMax"))
        if val is None:
            return web.json_response({"ok": False, "error": "invalid_range"}, status=400)
        self._save_admin_config(teamMax=val)
        log("admin teamMax: %s", val)
        return web.json_response({"ok": True, "teamMax": val})

    def _defense_max_rooms(self) -> int:
        return self.admin_config.get("defenseMaxRooms", DEFENSE_MAX_ROOMS)

    async def api_admin_defense_max_rooms(self, request: web.Request) -> web.Response:
        _, err = self._admin_guard(request)
        if err:
            return err
        try:
            body = await request.json()
        except (TypeError, ValueError):
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        value = body.get("defenseMaxRooms") if isinstance(body, dict) else None
        if not _valid_room_limit(value):
            return web.json_response({"ok": False, "error": "invalid_range"}, status=400)
        # Lowering the cap only limits creation. Never destroy a running room.
        self._save_admin_config(defenseMaxRooms=value)
        return web.json_response({"ok": True, "defenseMaxRooms": value})

    async def api_teams(self, request: web.Request) -> web.Response:
        max_n = self._team_max()
        try:
            room_id = int(request.query.get("room", ROOM_DEFAULT_ID))
        except (TypeError, ValueError):
            room_id = ROOM_DEFAULT_ID
        teams = []
        for team in self.teams.values():
            if int(team.get("roomId", 0)) != room_id:
                continue
            members = self._team_members_payload(team)
            if not members:
                continue
            teams.append({
                "id": team["id"],
                "name": team["name"],
                "leaderId": self._team_leader_id(team),
                "leaderName": team.get("leaderName", ""),
                "members": [m["name"] for m in members],
                "memberCount": len(members),
                "onlineCount": sum(1 for m in members if m.get("online")),
                "max": max_n,
                "score": self._team_score(team),
                "joinApproval": bool(team.get("joinApproval")),
                "pendingCount": len(team.get("pending") or []),
                "base": team.get("base"),
            })
        teams.sort(key=lambda x: (-x["score"], x["id"]))
        return web.json_response({"ok": True, "teamMax": max_n, "teams": teams})

    def _zombie_config(self) -> dict[str, Any]:
        return _normalize_zombie_config(self.admin_config.get("zombieConfig")) or dict(ZOMBIE_DEFAULT_CONFIG)

    async def api_admin_zombie_config(self, request: web.Request) -> web.Response:
        sess, err = self._admin_guard(request)
        if err:
            return err
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "bad_request"}, status=400)
        raw = body.get("config") if isinstance(body, dict) and isinstance(body.get("config"), dict) else body
        cfg = _normalize_zombie_config(raw)
        if cfg is None:
            return web.json_response({"ok": False, "error": "invalid_config"}, status=400)
        self._save_admin_config(zombieConfig=cfg)
        log("admin zombie config: %s", cfg)
        return web.json_response({"ok": True, "zombieConfig": cfg})

    # ────────── 僵尸模式（清代小僵尸）服务端逻辑 ──────────

    def _jiangshi_leaderboard_locked(self, room: Room) -> list[list[Any]]:
        kills: dict[str, int] = room.mode_state.get("kills") or {}
        rows = sorted(kills.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
        return [[name, cnt] for name, cnt in rows if cnt > 0]

    @staticmethod
    def _zombie_target_count(online: int, cfg: dict[str, Any]) -> int:
        if online <= 0:
            return 0
        return max(int(cfg["minAlive"]), min(int(cfg["maxAlive"]), online * int(cfg["perPlayer"])))

    def _jiangshi_state_payload_locked(self, room: Room) -> str:
        cfg = self._zombie_config()
        alive = sum(1 for z in room.zombies if not z.get("dead") and not z.get("hidden"))
        return compact_json(["mode_state", "jiangshi", {
            "zombies": alive,
            "target": self._zombie_target_count(len(self._joined_players(self, room.id)), cfg),
            "kills": self._jiangshi_leaderboard_locked(room),
            "reward": int(cfg["reward"]),
            "attackDamage": int(cfg["attackDamage"]),
        }])

    async def _broadcast_jiangshi_state_locked(self, room: Room) -> None:
        payload = self._jiangshi_state_payload_locked(room)
        for p in self._joined_players(self, room.id):
            await self._send_text(p.ws, payload)

    def _jiangshi_snapshot_locked(self, room: Room) -> list[list[Any]]:
        return [json.loads(self._jiangshi_state_payload_locked(room))]

    async def _jiangshi_on_join_locked(self, room: Room, player: Player) -> None:
        await self._send_text(player.ws, self._jiangshi_state_payload_locked(room))

    def _pick_zombie_spawn_point(self, room: Room, cfg: dict[str, Any]) -> tuple[float, float, float]:
        positions = [pos for p in self._joined_players(self, room.id) if (pos := p.position()) is not None]
        min_dist = float(cfg["spawnMinDist"])
        best: tuple[float, float, float] | None = None
        best_score = -1.0
        for _ in range(16):
            if not NPC_POINTS:
                break
            px, py, pz = NPC_POINTS[secrets.randbelow(len(NPC_POINTS))]
            score = min((math.hypot(px - pos[0], pz - pos[2]) for pos in positions), default=min_dist)
            if any(
                (z["x"] - px) ** 2 + (z["z"] - pz) ** 2 < 1.5 * 1.5
                for z in room.zombies if not z.get("dead")
            ):
                score *= 0.5
            if score > best_score:
                best_score = score
                best = (px, py, pz)
            if score >= min_dist:
                break
        return best if best is not None else (0.0, 0.08, 0.0)

    def _spawn_zombie_locked(self, room: Room, now: float) -> dict[str, Any]:
        cfg = self._zombie_config()
        st = room.mode_state
        used = {z["id"] for z in room.zombies}
        idx = int(st.get("next_idx") or 0)
        for _ in range(600):
            if ZOMBIE_ID_BASE + idx < 65535 and ZOMBIE_ID_BASE + idx not in used:
                break
            idx = 0 if ZOMBIE_ID_BASE + idx >= 65535 else idx + 1
        st["next_idx"] = idx + 1
        x, y, z = self._pick_zombie_spawn_point(room, cfg)
        tkey = _pick_zombie_type(cfg.get("weights"))
        tinfo = ZOMBIE_TYPES.get(tkey, ZOMBIE_TYPES["normal"])
        hp = max(1, int(round(int(cfg["hp"]) * float(tinfo["hp"]))))
        zombie = {
            "id": ZOMBIE_ID_BASE + idx,
            "name": f"{tinfo['label']}·{idx + 1:03d}",
            "type": tkey,
            "color": secrets.randbelow(COLOR_COUNT),
            "x": x, "y": y, "z": z, "yaw": secrets.randbelow(628) / 100.0, "air": 0,
            "hp": hp, "max_hp": hp,
            "dead": False, "hidden": False, "dead_at": 0.0, "respawn_at": 0.0,
            "state": "idle", "target_id": 0, "lose_at": 0.0,
            "wx": x, "wy": y, "wz": z, "next_goal_at": now + _rand_between(0.6, 2.2),
            "cur_speed": 0.0, "last_attack_at": 0.0, "last_hit_by": "", "last_hit_at": 0.0,
            "last_gas_at": 0.0, "jump_start": 0.0, "jump_dur": 0.5, "jump_h": 0.32,
            "next_jump_at": now + _rand_between(0.5, 2.0), "spawned_at": now,
            "leap_phase": "", "leap_until": 0.0, "leap_start": 0.0,
            "leap_fx": 0.0, "leap_fz": 0.0, "leap_tx": 0.0, "leap_tz": 0.0,
            "next_pounce_at": 0.0, "dash_until": 0.0, "dash_x": 0.0, "dash_z": 0.0,
            "next_dash_at": 0.0,
        }
        room.zombies.append(zombie)
        return zombie

    def _award_points_locked(self, player: Player, points: int) -> None:
        pid = player.coin_player_id
        if not pid or points == 0:
            return
        record = self.coin_scores.get(pid)
        if record is None:
            record = {"name": player.name or "玩家", "score": 0}
            self.coin_scores[pid] = record
        elif player.name:
            record["name"] = player.name
        record["score"] = int(record.get("score", 0)) + int(points)
        self._save_coin_scores()

    async def _zombie_slam_locked(
        self, room: Room, z: dict[str, Any], cfg: dict[str, Any],
        players: list[Player], alive_players: dict[int, list[float]], attack_range: float,
    ) -> None:
        """胖姜诗震地重击：对身边范围内所有存活玩家造成伤害。"""
        tinfo = ZOMBIE_TYPES.get(z.get("type") or "normal", ZOMBIE_TYPES["normal"])
        dmg = max(1, int(round(float(cfg["attackDamage"]) * float(tinfo["damage"]))))
        radius = attack_range * float(ZOMBIE_ABILITY["tank"]["slam_radius_mult"])
        await self.broadcast_fun(["zombie_action", z["id"], "slam"], room_id=room.id)
        for p in players:
            pos = alive_players.get(p.id)
            if pos is None:
                continue
            if abs(pos[1] - z["y"]) > 1.2 or math.hypot(pos[0] - z["x"], pos[2] - z["z"]) > radius:
                continue
            payload = compact_json(["zombie_attack", z["id"], z["name"], p.id, p.name, dmg])
            for q in players:
                await self._send_text(q.ws, payload)

    async def _zombie_attack_locked(self, room: Room, z: dict[str, Any], target: Player, cfg: dict[str, Any]) -> None:
        tinfo = ZOMBIE_TYPES.get(z.get("type") or "normal", ZOMBIE_TYPES["normal"])
        dmg = max(1, int(round(float(cfg["attackDamage"]) * float(tinfo["damage"]))))
        payload = compact_json([
            "zombie_attack", z["id"], z["name"], target.id, target.name, dmg,
        ])
        for p in self._joined_players(self, room.id):
            await self._send_text(p.ws, payload)

    async def _reward_zombie_kill_locked(self, room: Room, z: dict[str, Any], killer_name: str) -> None:
        cfg = self._zombie_config()
        tinfo = ZOMBIE_TYPES.get(z.get("type") or "normal", ZOMBIE_TYPES["normal"])
        reward = max(0, int(round(int(cfg["reward"]) * float(tinfo["reward"]))))
        killer = next((p for p in self._joined_players(self, room.id) if p.name == killer_name), None)
        if killer is None:
            return
        killer.mode_stats["zombie_kills"] = int(killer.mode_stats.get("zombie_kills") or 0) + 1
        kills: dict[str, int] = room.mode_state.setdefault("kills", {})
        kills[killer.name] = int(kills.get(killer.name) or 0) + 1
        scored = reward > 0 and bool(killer.coin_player_id)
        if scored:
            self._award_points_locked(killer, reward)
        text = f"{killer.name} 击败了 {z['name']}" + (f"，+{reward} 分" if scored else "")
        self._record_chat("system", "", text)
        payload = compact_json(["system_say", text])
        for p in self._joined_players(self, room.id):
            await self._send_text(p.ws, payload)
        team = self._team_of(killer)
        if team:
            await self._broadcast_team_state_locked(team)
        await self._broadcast_jiangshi_state_locked(room)
        await self.broadcast_fun(["coin_board", self._coin_leaderboard()], room_id=None)

    async def _apply_zombie_damage_locked(
        self, room: Room, z: dict[str, Any], amount: int, attacker: str = ""
    ) -> None:
        if z.get("dead"):
            return
        hp = max(0, int(z.get("hp", 0)) - max(0, int(round(amount))))
        z["hp"] = hp
        now = time.monotonic()
        if attacker:
            z["last_hit_by"] = attacker[:24]
            z["last_hit_at"] = now
        await self.broadcast_fun(["hp", z["id"], z["name"], hp], room_id=room.id)
        if hp > 0:
            if attacker:
                attacker_p = next((p for p in self._joined_players(self, room.id) if p.name == attacker), None)
                if attacker_p is not None:
                    z["target_id"] = attacker_p.id
                    z["lose_at"] = 0.0
                    if z.get("state") != "attack":
                        z["state"] = "chase"
            return
        cfg = self._zombie_config()
        z["dead"] = True
        z["dead_at"] = now
        z["respawn_at"] = now + float(cfg["respawnS"])
        z["state"] = "idle"
        z["target_id"] = 0
        z["cur_speed"] = 0.0
        z["jump_start"] = 0.0
        killer_name = attacker or z.get("last_hit_by") or ""
        room.mode_state["persist_dirty"] = True
        log("zombie %s killed by %s", z["name"], killer_name or "?")
        await self._reward_zombie_kill_locked(room, z, killer_name)

    async def _blast_room_entities_locked(
        self, room_id: int, target: list[float], damage: int, attacker: str
    ) -> None:
        room = self.rooms.get(room_id)
        if room is None or room_id == ROOM_DEFAULT_ID:
            return
        for z in list(room.zombies):
            if z.get("dead"):
                continue
            if math.dist((z["x"], z["y"], z["z"]), target) >= BLAST_RADIUS_M:
                continue
            await self._apply_zombie_damage_locked(room, z, damage, attacker)

    async def _basketball_room_entities_locked(
        self, room: Room, x: float, y: float, z: float, hit_ids: set[int], attacker: str
    ) -> None:
        for zb in list(room.zombies):
            if zb.get("dead") or zb["id"] in hit_ids:
                continue
            dx = x - zb["x"]
            dz = z - zb["z"]
            if dx * dx + dz * dz > 1.0:
                continue
            if y < zb["y"] - 0.25 or y > zb["y"] + 1.75:
                continue
            hit_ids.add(zb["id"])
            await self._apply_zombie_damage_locked(room, zb, 10, attacker)

    def _schedule_rocket_blast(self, room_id: int, point: list[float], attacker: str) -> None:
        if room_id == ROOM_DEFAULT_ID:
            return
        task = asyncio.create_task(self._rocket_blast_later(room_id, point, attacker))
        self.blast_tasks.add(task)
        task.add_done_callback(self.blast_tasks.discard)

    async def _rocket_blast_later(self, room_id: int, point: list[float], attacker: str) -> None:
        await asyncio.sleep(1.0)
        async with self.lock:
            room = self.rooms.get(room_id)
            if room is None or room_id == ROOM_DEFAULT_ID:
                return
            for z in list(room.zombies):
                if z.get("dead"):
                    continue
                if math.dist((z["x"], z["y"], z["z"]), point) >= 4.0:
                    continue
                await self._apply_zombie_damage_locked(room, z, 50, attacker)

    @staticmethod
    def _zombie_separate(room: Room) -> None:
        alive = [z for z in room.zombies if not z.get("dead") and "_stairs" not in z]
        n = len(alive)
        if n < 2:
            return
        origin = [(z, z["x"], z["z"]) for z in alive]
        for i in range(n):
            a = alive[i]
            for j in range(i + 1, n):
                b = alive[j]
                dx = b["x"] - a["x"]
                dz = b["z"] - a["z"]
                d2 = dx * dx + dz * dz
                if d2 >= 0.81:
                    continue
                if d2 < 1e-6:
                    dx, dz, d2 = 1.0, 0.0, 1.0
                d = math.sqrt(d2)
                push = (0.9 - d) * 0.5
                ux, uz = dx / d, dz / d
                a["x"] -= ux * push
                a["z"] -= uz * push
                b["x"] += ux * push
                b["z"] += uz * push
        for z, ox, oz in origin:
            if not _nav_step_ok(ox, oz, z["x"], z["z"]):
                z["x"], z["z"] = ox, oz

    async def _jiangshi_tick_locked(self, room: Room, now: float, dt: float) -> bytes:
        cfg = self._zombie_config()
        players = self._joined_players(self, room.id)
        online = len(players)
        target = self._zombie_target_count(online, cfg)
        st = room.mode_state
        if online == 0:
            # 房间无人时冻结僵尸（不清空）：保留位置/血量/名字，重新进入可继续；状态变化时落盘
            st["next_spawn_at"] = 0.0
            if st.pop("persist_dirty", False) or st.get("last_saved_at", 0.0) == 0.0:
                self._save_room_state_locked()
                st["last_saved_at"] = now
            return b""
        dirty_roster = False
        if len(room.zombies) > target:
            while len(room.zombies) > target:
                idx = next(
                    (i for i in range(len(room.zombies) - 1, -1, -1) if room.zombies[i].get("state") == "idle"),
                    len(room.zombies) - 1,
                )
                room.zombies.pop(idx)
            dirty_roster = True
        elif len(room.zombies) < target and now >= float(st.get("next_spawn_at") or 0.0):
            self._spawn_zombie_locked(room, now)
            st["next_spawn_at"] = now + 0.35
            dirty_roster = True

        pbyid = {p.id: p for p in players}
        alive_players: dict[int, list[float]] = {}
        elevated = {}
        for p in players:
            pos = p.position()
            if pos is None or p.hp <= 0:
                continue
            if pos[1] > 1.25:
                node = stairs.nearest(pos)
                if node and node[1] > .5:
                    elevated[p.id] = node
                    alive_players[p.id] = pos
            elif _nav_reachable_near(pos[0], pos[2], 1):
                alive_players[p.id] = pos

        # 未名气体对僵尸持续掉血
        if self.gas_segments:
            self._prune_gas_locked(now)
            segs = [seg for seg in self.gas_segments.values() if seg.room_id == room.id and seg.expires_at > now]
            if segs:
                for z in room.zombies:
                    if z.get("dead") or now - z.get("last_gas_at", 0.0) < 0.5:
                        continue
                    for seg in segs:
                        if abs(seg.y - z["y"]) > 2.5:
                            continue
                        dx = seg.x - z["x"]
                        dz = seg.z - z["z"]
                        if dx * dx + dz * dz <= 1.3 * 1.3:
                            z["last_gas_at"] = now
                            await self._apply_zombie_damage_locked(room, z, 1, seg.owner_name)
                            break

        aggro = float(cfg["aggroRadius"])
        deaggro = float(cfg["deaggroRadius"])
        attack_range_base = float(cfg["attackRange"])
        attack_interval = float(cfg["attackInterval"])
        walk_speed_base = float(cfg["walkSpeed"])
        chase_speed_base = float(cfg["chaseSpeed"])
        climbs = stairs.assign(room.zombies, elevated, _NAV_GRID, now, aggro)
        for z in list(room.zombies):
            if z.get("dead"):
                if z.get("hidden") is False and now >= z.get("dead_at", 0.0) + 1.2:
                    z["hidden"] = True
                    dirty_roster = True
                if z.get("hidden") and now >= z.get("respawn_at", 0.0) and target > 0:
                    z.pop("_stairs", None)
                    x, y, zz = self._pick_zombie_spawn_point(room, cfg)
                    tinfo0 = ZOMBIE_TYPES.get(z.get("type") or "normal", ZOMBIE_TYPES["normal"])
                    hp = max(1, int(round(int(cfg["hp"]) * float(tinfo0["hp"]))))
                    z.update({
                        "x": x, "y": y, "z": zz, "yaw": 0.0, "hp": hp, "max_hp": hp,
                        "dead": False, "hidden": False, "dead_at": 0.0, "respawn_at": 0.0,
                        "state": "idle", "target_id": 0, "lose_at": 0.0,
                        "wx": x, "wy": y, "wz": zz, "next_goal_at": now + _rand_between(0.6, 2.0),
                        "cur_speed": 0.0, "last_attack_at": 0.0, "last_hit_by": "", "last_gas_at": 0.0,
                        "jump_start": 0.0, "next_jump_at": now + _rand_between(0.4, 1.4), "spawned_at": now,
                        "leap_phase": "", "leap_until": 0.0, "leap_start": 0.0,
                        "leap_fx": 0.0, "leap_fz": 0.0, "leap_tx": 0.0, "leap_tz": 0.0,
                        "next_pounce_at": 0.0, "dash_until": 0.0, "dash_x": 0.0, "dash_z": 0.0,
                        "next_dash_at": 0.0,
                    })
                    dirty_roster = True
                    await self.broadcast_fun(["hp", z["id"], z["name"], hp], room_id=room.id)
                continue

            if self._step_wave(z, now):
                continue
            if z.get("_stagger_until", 0) > now:
                z["cur_speed"] = 0.0
                continue

            # 目标选择：追击中目标在脱战半径内继续追，否则丢失 3 秒后放弃；空闲时在仇恨半径内找最近玩家
            cur = pbyid.get(z.get("target_id") or 0)
            tgt: Player | None = None
            if cur is not None and cur.id in alive_players and cur.id not in elevated:
                dcur = math.hypot(alive_players[cur.id][0] - z["x"], alive_players[cur.id][2] - z["z"])
                if dcur <= deaggro:
                    tgt = cur
                    z["lose_at"] = 0.0
                elif not z.get("lose_at"):
                    z["lose_at"] = now
                    tgt = cur
                elif now - z["lose_at"] < 3.0:
                    tgt = cur
                else:
                    z["target_id"] = 0
                    z["lose_at"] = 0.0
            if tgt is None:
                best_d = aggro
                for p in players:
                    pos = alive_players.get(p.id)
                    if pos is None or p.id in elevated:
                        continue
                    d = math.hypot(pos[0] - z["x"], pos[2] - z["z"])
                    if d <= best_d:
                        best_d = d
                        tgt = p
                if tgt is not None:
                    z["target_id"] = tgt.id
                    z["lose_at"] = 0.0

            ztype = z.get("type") or "normal"
            tinfo = ZOMBIE_TYPES.get(ztype, ZOMBIE_TYPES["normal"])
            ab = ZOMBIE_ABILITY.get(ztype) or {}
            scale_spd = float(tinfo["speed"])
            walk_speed = walk_speed_base * scale_spd
            chase_speed = chase_speed_base * scale_spd
            attack_range = attack_range_base * float(tinfo.get("range", 1.0))

            if "_stairs" in z:
                pid, goal = climbs.get(z["id"], (0, None))
                tgt = pbyid.get(pid)
                pos = alive_players.get(pid)
                z.update(target_id=pid, state="chase", cur_speed=min(chase_speed*.8, 3.2))
                if (not pos or abs(pos[1]-z["y"]) > 1.2
                        or math.hypot(pos[0]-z["x"], pos[2]-z["z"]) > attack_range):
                    stairs.advance(z, goal, pos, z["cur_speed"] * dt)
                    continue

            # 跳跳姜诗：蓄力下蹲阶段（原地不动）
            if ztype == "hopper" and z.get("leap_phase") == "windup":
                z["state"] = "chase"
                z["cur_speed"] = 0.0
                if now < z.get("leap_until", 0.0):
                    continue
                if tgt is not None:
                    tpos = alive_players[tgt.id]
                    dx2 = tpos[0] - z["x"]
                    dz2 = tpos[2] - z["z"]
                    d2 = math.hypot(dx2, dz2)
                    if d2 > 1e-4:
                        ux2, uz2 = dx2 / d2, dz2 / d2
                        want_d = min(float(ab["leap_dist"]), max(1.5, d2 - 0.6))
                        avail = _nav_line_walkable(z["x"], z["z"], z["x"] + ux2 * want_d, z["z"] + uz2 * want_d)
                        leap_d = min(want_d, avail)
                        if leap_d < 1.2:
                            # 前方被墙挡住，放弃起跳
                            z["leap_phase"] = ""
                            z["next_pounce_at"] = now + 1.5
                            continue
                        z["leap_fx"], z["leap_fz"] = z["x"], z["z"]
                        z["leap_tx"] = z["x"] + ux2 * leap_d
                        z["leap_tz"] = z["z"] + uz2 * leap_d
                        z["yaw"] = math.atan2(dx2, dz2)
                        z["leap_phase"] = "leap"
                        z["leap_start"] = now
                        z["leap_until"] = now + float(ab["leap_dur"])
                        z["next_pounce_at"] = now + float(ab["pounce_cd"])
                        z["jump_start"] = 0.0
                        await self.broadcast_fun(["zombie_action", z["id"], "hop_leap"], room_id=room.id)
                        continue
                z["leap_phase"] = ""
                z["next_pounce_at"] = now + 1.5

            # 跳跳姜诗：腾空阶段（沿抛物线飞向落点）
            if ztype == "hopper" and z.get("leap_phase") == "leap":
                l0 = z.get("leap_start", now)
                l1 = z.get("leap_until", now)
                dur = max(0.05, l1 - l0)
                p = min(1.0, max(0.0, (now - l0) / dur))
                z["x"] = z.get("leap_fx", z["x"]) + (z.get("leap_tx", z["x"]) - z.get("leap_fx", z["x"])) * p
                z["z"] = z.get("leap_fz", z["z"]) + (z.get("leap_tz", z["z"]) - z.get("leap_fz", z["z"])) * p
                z["cur_speed"] = chase_speed * 2.0
                wy0 = nearest_walkable_point(z["x"], z["z"])[1]
                if p >= 1.0:
                    z["leap_phase"] = ""
                    z["y"] = wy0
                else:
                    z["y"] = wy0 + math.sin(p * math.pi) * float(ab.get("leap_arc", 1.5))
                continue

            # 疾风姜诗：冲刺阶段（沿锁定方向高速直线移动）
            if ztype == "runner" and z.get("dash_until", 0.0) > now:
                dash_spd = chase_speed * float(ab["dash_speed_mult"])
                step = dash_spd * dt
                nx = z["x"] + z.get("dash_x", 0.0) * step
                nz = z["z"] + z.get("dash_z", 0.0) * step
                if _nav_step_ok(z["x"], z["z"], nx, nz):
                    z["x"], z["z"] = nx, nz
                    z["state"] = "chase"
                    z["cur_speed"] = dash_spd
                    wy = nearest_walkable_point(nx, nz)[1]
                    z["y"] += (wy - z["y"]) * min(1.0, dt * 6.0)
                else:
                    # 撞墙：提前结束冲刺
                    z["dash_until"] = 0.0
                    z["cur_speed"] = 0.0
                    z["next_dash_at"] = now + 2.0
                continue

            if tgt is not None:
                pos = alive_players[tgt.id]
                dx = pos[0] - z["x"]
                dz = pos[2] - z["z"]
                dist = math.hypot(dx, dz)
                if dist <= attack_range and abs(pos[1] - z["y"]) <= 1.2:
                    z["state"] = "attack"
                    z["cur_speed"] = 0.0
                    if dist > 1e-4:
                        z["yaw"] = math.atan2(dx, dz)
                    if ztype == "tank":
                        atk_iv = attack_interval * float(ab["interval_mult"])
                    else:
                        atk_iv = attack_interval
                    if now - z.get("last_attack_at", 0.0) >= atk_iv:
                        z["last_attack_at"] = now
                        if ztype == "tank":
                            await self._zombie_slam_locked(room, z, cfg, players, alive_players, attack_range)
                        else:
                            await self._zombie_attack_locked(room, z, tgt, cfg)
                else:
                    z["state"] = "chase"
                    if dist > 1e-4:
                        if (
                            ztype == "hopper"
                            and float(ab.get("pounce_min", 1e9)) <= dist <= float(ab.get("pounce_max", 0.0))
                            and now >= z.get("next_pounce_at", 0.0)
                        ):
                            # 原地蓄力，随后大跳突进
                            z["leap_phase"] = "windup"
                            z["leap_until"] = now + float(ab["windup"])
                            z["cur_speed"] = 0.0
                            z["yaw"] = math.atan2(dx, dz)
                            await self.broadcast_fun(["zombie_action", z["id"], "hop_windup"], room_id=room.id)
                        elif (
                            ztype == "runner"
                            and float(ab.get("dash_min", 1e9)) <= dist <= float(ab.get("dash_max", 0.0))
                            and now >= z.get("next_dash_at", 0.0)
                        ):
                            z["dash_x"] = dx / dist
                            z["dash_z"] = dz / dist
                            z["dash_until"] = now + float(ab["dash_dur"])
                            z["next_dash_at"] = now + float(ab["dash_cd"])
                            z["yaw"] = math.atan2(dx, dz)
                            await self.broadcast_fun(["zombie_action", z["id"], "dash"], room_id=room.id)
                            step = chase_speed * float(ab["dash_speed_mult"]) * dt
                            nx = z["x"] + z["dash_x"] * step
                            nz = z["z"] + z["dash_z"] * step
                            if _nav_step_ok(z["x"], z["z"], nx, nz):
                                z["x"], z["z"] = nx, nz
                                z["cur_speed"] = chase_speed * float(ab["dash_speed_mult"])
                                wy = nearest_walkable_point(nx, nz)[1]
                                z["y"] += (wy - z["y"]) * min(1.0, dt * 6.0)
                            else:
                                z["dash_until"] = 0.0
                                z["cur_speed"] = 0.0
                                z["next_dash_at"] = now + 1.5
                        else:
                            moved = _nav_slide_dir(z["x"], z["z"], dx, dz, chase_speed * dt)
                            if moved is not None:
                                nx, nz = moved
                                z["yaw"] = math.atan2(nx - z["x"], nz - z["z"])
                                z["x"], z["z"] = nx, nz
                                z["cur_speed"] = chase_speed
                                wy = nearest_walkable_point(nx, nz)[1]
                                z["y"] += (wy - z["y"]) * min(1.0, dt * 6.0)
                            else:
                                z["cur_speed"] = 0.0
            else:
                z["state"] = "idle"
                dx = z["wx"] - z["x"]
                dz = z["wz"] - z["z"]
                dist_goal = math.hypot(dx, dz)
                if dist_goal < 1.0 or now >= z.get("next_goal_at", 0.0):
                    gx, gy, gz = NPC_POINTS[secrets.randbelow(len(NPC_POINTS))]
                    z["wx"], z["wy"], z["wz"] = gx, gy, gz
                    z["next_goal_at"] = now + _rand_between(4.0, 9.0)
                    dx = gx - z["x"]
                    dz = gz - z["z"]
                    dist_goal = math.hypot(dx, dz)
                if dist_goal > 1e-4:
                    step = min(walk_speed * dt, dist_goal)
                    moved = _nav_slide_dir(z["x"], z["z"], dx, dz, step)
                    if moved is None:
                        # 目的点方向被挡：立刻换一个目的点
                        z["next_goal_at"] = 0.0
                        z["cur_speed"] = 0.0
                    else:
                        nx, nz = moved
                        z["yaw"] = math.atan2(nx - z["x"], nz - z["z"])
                        z["x"], z["z"] = nx, nz
                        z["cur_speed"] = walk_speed
                        wy = nearest_walkable_point(nx, nz)[1]
                        z["y"] += (wy - z["y"]) * min(1.0, dt * 6.0)

        # 蹦跳节奏：追击时跳得快，空闲时慢慢蹦；不同僵尸类型跳跃幅度不同
        for z in room.zombies:
            if z.get("dead") or z.get("leap_phase"):
                continue
            if not z.get("jump_start") and now >= z.get("next_jump_at", 0.0):
                tinfo = ZOMBIE_TYPES.get(z.get("type") or "normal", ZOMBIE_TYPES["normal"])
                jd = float(tinfo.get("jump_dur", 1.0))
                jh = float(tinfo.get("jump_h", 1.0))
                jg = float(tinfo.get("jump_gap", 1.0))
                if z.get("state") == "chase":
                    z["jump_start"] = now
                    z["jump_dur"] = (0.36 + secrets.randbelow(8) / 100.0) * jd
                    z["jump_h"] = 0.42 * jh
                    z["next_jump_at"] = now + _rand_between(0.45, 0.8) * jg
                elif z.get("state") == "idle":
                    z["jump_start"] = now
                    z["jump_dur"] = (0.5 + secrets.randbelow(15) / 100.0) * jd
                    z["jump_h"] = 0.32 * jh
                    z["next_jump_at"] = now + _rand_between(1.4, 2.8) * jg
                else:
                    z["next_jump_at"] = now + 0.5
        self._zombie_separate(room)
        if dirty_roster:
            await self.broadcast_roster()
        if dirty_roster or st.pop("persist_dirty", False) or now - float(st.get("last_saved_at", 0.0)) >= 8.0:
            self._save_room_state_locked()
            st["last_saved_at"] = now
        alive_now = sum(1 for z in room.zombies if not z.get("dead") and not z.get("hidden"))
        if alive_now != st.get("last_alive") or now - float(st.get("last_state_at") or 0.0) >= 2.0:
            st["last_alive"] = alive_now
            st["last_state_at"] = now
            await self._broadcast_jiangshi_state_locked(room)
        return self._npc_move_packet_locked([
            z for z in room.zombies if not z.get("dead") and not z.get("hidden")
        ])

    def _pick_spawn_point(self) -> tuple[float, float, float]:
        """在全校园可行走地面上随机出生：目的点池里采样，选离其他 NPC 最远的一个，
        再叠加小范围随机抖动，使出生点连续分布而不是固定在采样点上。"""
        pts = NPC_POINTS
        best = pts[secrets.randbelow(len(pts))]
        best_gap = -1.0
        for _ in range(12):
            cand = pts[secrets.randbelow(len(pts))]
            gap = _npc_min_dist(cand[0], cand[2], self.npcs)
            if gap > best_gap:
                best_gap = gap
                best = cand
            if gap >= 6.0:
                break
        bx, by, bz = best
        ang = _rand_between(0.0, 2.0 * math.pi)
        r = 1.5 * math.sqrt(_rand_between(0.0, 1.0))
        jx = bx + math.cos(ang) * r
        jz = bz + math.sin(ang) * r
        if _nav_walkable(jx, jz):
            return (jx, by, jz)
        return (bx, by, bz)

    def _pick_npc_destination(self, n: dict[str, Any], min_d: float, max_d: float) -> tuple[float, float, float] | None:
        """随机生成目的点：在距离区间内采样，优先选离其他 NPC 较远的位置。"""
        pts = NPC_POINTS
        if not pts:
            return None
        best = None
        best_score = -1.0
        fallback = None
        fallback_miss = float("inf")
        for _ in range(32):
            x, y, z = pts[secrets.randbelow(len(pts))]
            d = math.hypot(x - n["x"], z - n["z"])
            if min_d <= d <= max_d:
                score = min(_npc_min_dist(x, z, self.npcs, skip_id=n["id"]), 16.0)
                if score > best_score:
                    best_score = score
                    best = (x, y, z)
                    if score >= 8.0:
                        break
            else:
                miss = (min_d - d) if d < min_d else (d - max_d)
                if miss < fallback_miss:
                    fallback_miss = miss
                    fallback = (x, y, z)
        return best or fallback

    def _spawn_npc_locked(self, idx: int) -> dict[str, Any]:
        hx, hy, hz = self._pick_spawn_point()
        hr = 8.0
        now = time.monotonic()
        used_names = {p.name for p in self._joined_players(self)} | {n["name"] for n in self.npcs}
        npc_name = ""
        for _ in range(200):
            cand = "zh1z_" + str(secrets.randbelow(10000)).zfill(4)
            if cand not in used_names:
                npc_name = cand
                break
        if not npc_name:
            npc_name = "zh1z_" + str(secrets.randbelow(1000000)).zfill(6)[-4:]
        personality = _pick_npc_personality(self.admin_config.get("npcWeights"))
        prof = NPC_PROFILES[personality]
        wander_r = _rand_between(*prof["wander_r"])
        return {
            "id": NPC_ID_BASE + idx,
            "name": npc_name,
            "color": secrets.randbelow(COLOR_COUNT),
            "x": hx, "y": hy, "z": hz, "yaw": 0.0, "air": 0,
            "hx": hx, "hz": hz, "hr": hr,
            "personality": personality,
            "state": "idle",
            "state_until": now + _rand_between(*prof["idle"]),
            "lx": hx, "lz": hz,
            "lr": wander_r,
            "wx": hx, "wy": hy, "wz": hz,
            "waypoints": [],
            "seg_y0": hy, "seg_d0": 0.01,
            "walk_speed": _rand_between(*prof["walk_speed"]),
            "sprint_speed": _rand_between(*prof["sprint_speed"]),
            "cur_speed": 0.0,
            "weave_phase": _rand_between(0.0, 2.0 * math.pi),
            "stuck_at": now, "stuck_x": hx, "stuck_z": hz,
            "next_jump_at": now + _rand_between(0.5, 4.0),
            "jump_start": 0.0, "jump_dur": 0.45, "jump_h": 0.55,
            "hp": 100, "dead": False, "revive_at": 0.0,
            "death_x": hx, "death_z": hz, "last_gas_damage": 0.0,
            "auto_die_at": now + NPC_AUTO_DIE_S,
        }

    def _apply_npc_count_locked(self, count: int) -> int:
        count = max(0, min(NPC_MAX, int(count)))
        if count < len(self.npcs):
            self.npcs = self.npcs[:count]
        while len(self.npcs) < count:
            idx = len(self.npcs)
            self.npcs.append(self._spawn_npc_locked(idx))
        return count

    def _npc_move_packet_locked(self, entities: list[dict[str, Any]] | None = None) -> bytes:
        items = self.npcs if entities is None else entities
        if not items:
            return b""
        now = time.monotonic()
        parts: list[bytes] = []
        for n in items:
            y = n["y"]
            air = 0
            if n["jump_start"]:
                u = (now - n["jump_start"]) / n["jump_dur"]
                if u >= 1.0:
                    n["jump_start"] = 0.0
                    u = 1.0
                else:
                    air = 1
                y = n["y"] + 4.0 * n["jump_h"] * u * (1.0 - u)
            wrapped = ((n["yaw"] + math.pi) % (2 * math.pi)) - math.pi
            parts.append(MOVE_STRUCT.pack(
                n["id"],
                max(-32768, min(32767, int(round(n["x"] * 50)))),
                max(-32768, min(32767, int(round(y * 50)))),
                max(-32768, min(32767, int(round(n["z"] * 50)))),
                max(-32768, min(32767, int(round(wrapped * 1000)))),
                air,
            ))
        return b"".join(parts)

    def _npc_set_idle(self, n: dict[str, Any], now: float, duration: float | None = None) -> None:
        prof = NPC_PROFILES[n["personality"]]
        n["state"] = "idle"
        n["state_until"] = now + (duration if duration is not None else _rand_between(*prof["idle"]))
        n["waypoints"] = []
        n["cur_speed"] = 0.0

    def _npc_choose_next(self, n: dict[str, Any], now: float) -> None:
        prof = NPC_PROFILES[n["personality"]]
        if secrets.randbelow(1000) / 1000.0 < prof["sprint_p"]:
            dest = self._pick_npc_destination(n, *prof["sprint_dist"])
            if dest:
                wx, wy, wz = dest
                n["waypoints"] = [dest]
                n["wx"], n["wy"], n["wz"] = wx, wy, wz
                n["seg_y0"] = n["y"]
                n["seg_d0"] = max(0.01, math.hypot(wx - n["x"], wz - n["z"]))
                n["state"] = "sprint"
                n["cur_speed"] = 0.0
                n["weave_phase"] = _rand_between(0.0, 2.0 * math.pi)
                n["stuck_at"] = now + 1.5
                n["stuck_x"], n["stuck_z"] = n["x"], n["z"]
                return
        if secrets.randbelow(1000) / 1000.0 >= prof["walk_p"]:
            self._npc_set_idle(n, now)
            return
        dest = self._pick_npc_destination(n, *prof.get("walk_dist", (6.0, 24.0)))
        if not dest:
            self._npc_set_idle(n, now)
            return
        wx, wy, wz = dest
        n["wx"], n["wy"], n["wz"] = wx, wy, wz
        n["lx"], n["lz"] = wx, wz
        n["seg_y0"] = n["y"]
        n["seg_d0"] = max(0.01, math.hypot(wx - n["x"], wz - n["z"]))
        n["state"] = "walk"
        n["cur_speed"] = n["walk_speed"]

    def _npc_advance(self, n: dict[str, Any], now: float, dt: float) -> None:
        prof = NPC_PROFILES[n["personality"]]
        state = n["state"]
        if state in ("idle", "tired"):
            if now >= n["state_until"]:
                self._npc_choose_next(n, now)
            return
        if state == "walk":
            dx = n["wx"] - n["x"]
            dz = n["wz"] - n["z"]
            dist = math.hypot(dx, dz)
            if dist <= 0.12:
                n["x"], n["z"], n["y"] = n["wx"], n["wz"], n["wy"]
                self._npc_set_idle(n, now)
                return
            step = min(dist, n["walk_speed"] * dt)
            moved = _nav_slide_dir(n["x"], n["z"], dx, dz, step)
            if moved is None:
                # 被墙/建筑挡住：短停后重新选择可达目的点
                n["state"] = "idle"
                n["state_until"] = now + 0.15
                n["cur_speed"] = 0.0
                return
            nx, nz = moved
            n["yaw"] = math.atan2(nx - n["x"], nz - n["z"])
            n["x"], n["z"] = nx, nz
            if n["seg_d0"] > 0.05:
                dist_after = math.hypot(n["wx"] - nx, n["wz"] - nz)
                frac = max(0.0, min(1.0, 1.0 - dist_after / n["seg_d0"]))
                n["y"] = n["seg_y0"] + (n["wy"] - n["seg_y0"]) * frac
            return
        # sprint：沿路点冲刺，起步加速、终点减速，带轻微蛇形
        if now >= n["stuck_at"]:
            if math.hypot(n["x"] - n["stuck_x"], n["z"] - n["stuck_z"]) < 0.25:
                n["lx"], n["lz"] = n["x"], n["z"]
                n["state"] = "tired"
                n["state_until"] = now + 1.5
                n["waypoints"] = []
                n["cur_speed"] = 0.0
                return
            n["stuck_at"] = now + 1.5
            n["stuck_x"], n["stuck_z"] = n["x"], n["z"]
        while True:
            dx = n["wx"] - n["x"]
            dz = n["wz"] - n["z"]
            dist = math.hypot(dx, dz)
            if dist > 0.45:
                break
            if len(n["waypoints"]) > 1:
                n["waypoints"].pop(0)
                wx, wy, wz = n["waypoints"][0]
                n["wx"], n["wy"], n["wz"] = wx, wy, wz
                n["seg_y0"] = n["y"]
                n["seg_d0"] = max(0.01, math.hypot(wx - n["x"], wz - n["z"]))
                continue
            # 到达终点：更新本地闲逛中心，原地喘气
            n["x"], n["z"], n["y"] = n["wx"], n["wz"], n["wy"]
            n["lx"], n["lz"] = n["x"], n["z"]
            n["waypoints"] = []
            n["state"] = "tired"
            n["state_until"] = now + _rand_between(*prof["tired"])
            n["cur_speed"] = 0.0
            return
        if n["cur_speed"] < n["sprint_speed"]:
            n["cur_speed"] = min(n["sprint_speed"], n["cur_speed"] + 12.0 * dt)
        if len(n["waypoints"]) == 1 and dist < 5.0:
            cap = max(0.8, n["sprint_speed"] * dist / 5.0)
            if n["cur_speed"] > cap:
                n["cur_speed"] = max(cap, n["cur_speed"] - 14.0 * dt)
        heading = math.atan2(dx, dz)
        weave = 0.16 * math.sin(now * 2.6 + n["weave_phase"])
        vx = math.sin(heading + weave)
        vz = math.cos(heading + weave)
        step = min(dist, n["cur_speed"] * dt)
        moved = _nav_slide_dir(n["x"], n["z"], vx, vz, step)
        if moved is None:
            # 冲刺被墙挡住：换下一个路点，否则原地停下喘气
            if len(n["waypoints"]) > 1:
                n["waypoints"].pop(0)
                wx, wy, wz = n["waypoints"][0]
                n["wx"], n["wy"], n["wz"] = wx, wy, wz
                n["seg_y0"] = n["y"]
                n["seg_d0"] = max(0.01, math.hypot(wx - n["x"], wz - n["z"]))
                n["cur_speed"] = max(0.6, n["cur_speed"] * 0.5)
                n["stuck_at"] = now + 1.5
                n["stuck_x"], n["stuck_z"] = n["x"], n["z"]
                return
            n["cur_speed"] = 0.0
            n["state"] = "tired"
            n["state_until"] = now + _rand_between(*prof["tired"])
            n["waypoints"] = []
            return
        nx, nz = moved
        if step >= dist and math.hypot(n["wx"] - nx, n["wz"] - nz) < 0.25:
            nx, nz = n["wx"], n["wz"]
        n["x"], n["z"] = nx, nz
        n["yaw"] = math.atan2(vx, vz)
        if n["seg_d0"] > 0.05:
            dist_after = math.hypot(n["wx"] - nx, n["wz"] - nz)
            frac = max(0.0, min(1.0, 1.0 - dist_after / n["seg_d0"]))
            n["y"] = n["seg_y0"] + (n["wy"] - n["seg_y0"]) * frac

    def _apply_npc_repulsion(self, dt: float) -> None:
        """空间哈希软排斥：相邻 NPC 保持个人空间，冲刺者带切向绕行。O(n) 级开销。"""
        alive = [n for n in self.npcs if not n.get("dead")]
        if len(alive) < 2:
            return
        cell = NPC_CELL
        grid: dict[tuple[int, int], list[dict[str, Any]]] = {}
        for n in alive:
            n["_rx"] = 0.0
            n["_rz"] = 0.0
            key = (int(math.floor(n["x"] / cell)), int(math.floor(n["z"] / cell)))
            bucket = grid.get(key)
            if bucket is None:
                grid[key] = [n]
            else:
                bucket.append(n)
        r = NPC_REPEL_RADIUS
        r2 = r * r
        max_step = NPC_REPEL_MAX_STEP * (dt / 0.1)
        # 自身格内两两检查，其余只查右/下/右下/左下四个半邻域，每对只算一次
        half = ((1, 0), (0, 1), (1, 1), (-1, 1))
        for (cx, cz), bucket in grid.items():
            for i in range(len(bucket)):
                a = bucket[i]
                for j in range(i + 1, len(bucket)):
                    self._npc_repel_pair(a, bucket[j], r, r2, max_step)
            for ox, oz in half:
                other = grid.get((cx + ox, cz + oz))
                if not other:
                    continue
                for a in bucket:
                    for b in other:
                        self._npc_repel_pair(a, b, r, r2, max_step)
        for n in alive:
            rx = n["_rx"]
            rz = n["_rz"]
            if rx or rz:
                mag = math.hypot(rx, rz)
                cap = max_step * 1.2
                if mag > cap:
                    scale = cap / mag
                    rx *= scale
                    rz *= scale
                nx, nz = n["x"] + rx, n["z"] + rz
                if _nav_step_ok(n["x"], n["z"], nx, nz):
                    n["x"], n["z"] = nx, nz

    @staticmethod
    def _npc_repel_pair(a: dict[str, Any], b: dict[str, Any], r: float, r2: float, max_step: float) -> None:
        dx = a["x"] - b["x"]
        dz = a["z"] - b["z"]
        d2 = dx * dx + dz * dz
        if d2 >= r2:
            return
        if d2 < 1e-6:
            ang = (a["id"] * 2.399963 + b["id"] * 1.1) % 6.283185307
            nx, nz = math.cos(ang), math.sin(ang)
            d = 0.0
        else:
            d = math.sqrt(d2)
            nx, nz = dx / d, dz / d
        overlap = r - d
        push = min(max_step, overlap * 0.3)
        half = push * 0.5
        a["_rx"] += nx * half
        a["_rz"] += nz * half
        b["_rx"] -= nx * half
        b["_rz"] -= nz * half
        # 冲刺中的人加切向分量：侧身绕过而不是顶着推
        if a.get("state") == "sprint":
            vx = math.sin(a["yaw"])
            vz = math.cos(a["yaw"])
            side = -vx * dz + vz * dx
            tx, tz = (vz, -vx) if side > 0 else (-vz, vx)
            a["_rx"] += tx * push * 0.6
            a["_rz"] += tz * push * 0.6
        if b.get("state") == "sprint":
            vx = math.sin(b["yaw"])
            vz = math.cos(b["yaw"])
            side = vx * dz - vz * dx
            tx, tz = (vz, -vx) if side > 0 else (-vz, vx)
            b["_rx"] += tx * push * 0.6
            b["_rz"] += tz * push * 0.6

    async def _apply_npc_damage_locked(self, npc: dict[str, Any], amount: int, attacker: str = "") -> None:
        if npc.get("dead"):
            return
        hp = max(0, int(npc.get("hp", 100)) - int(round(amount)))
        npc["hp"] = hp
        await self.broadcast_fun(["hp", npc["id"], npc["name"], hp])
        if hp <= 0 and not npc.get("dead"):
            npc["dead"] = True
            npc["revive_at"] = time.monotonic() + 3.0
            npc["jump_start"] = 0.0
            npc["death_x"] = npc["x"]
            npc["death_z"] = npc["z"]
            npc["waypoints"] = []
            npc["cur_speed"] = 0.0
            npc["state"] = "idle"
            log("npc %s killed by %s", npc["name"], attacker or "?")
            if attacker:
                text = f"{attacker} 击败了 {npc['name']}"
                self._record_chat("system", "", text)
                payload = compact_json(["system_say", text])
                for recipient in self._joined_players(self, ROOM_DEFAULT_ID):
                    await self._send_text(recipient.ws, payload)

    async def _npc_tick_locked(self) -> bytes:
        now = time.monotonic()
        # 气体持续掉血（1/0.5s）
        if self.gas_segments:
            self._prune_gas_locked(now)
            for n in self.npcs:
                if n.get("dead"):
                    continue
                if now - n.get("last_gas_damage", 0.0) < 0.5:
                    continue
                for seg in self.gas_segments.values():
                    if seg.expires_at <= now:
                        continue
                    if abs(seg.y - n["y"]) > 2.5:
                        continue
                    dx = seg.x - n["x"]
                    dz = seg.z - n["z"]
                    if dx * dx + dz * dz <= 1.3 * 1.3:
                        n["last_gas_damage"] = now
                        await self._apply_npc_damage_locked(n, 1, seg.owner_name)
                        break
        # 存活满 3 分钟自然死亡（不广播击杀），随后走正常 3s 复活流程
        for n in self.npcs:
            if n.get("dead"):
                continue
            if now >= n.get("auto_die_at", 0.0):
                await self._apply_npc_damage_locked(n, max(1, int(n.get("hp", 100))), "")
        # 死亡后 3s 在尸体 5m 内随机复活（采样若干候选点，尽量离其他 NPC 远一点）
        for n in self.npcs:
            if n.get("dead") and now >= n.get("revive_at", 0.0):
                best_pt = (n["death_x"], n["death_z"])
                best_gap = -1.0
                for _ in range(6):
                    ang = secrets.randbelow(360) * math.pi / 180.0
                    rad = 5.0 * math.sqrt(secrets.randbelow(1001) / 1000.0)
                    cx = n["death_x"] + math.cos(ang) * rad
                    cz = n["death_z"] + math.sin(ang) * rad
                    gap = _npc_min_dist(cx, cz, self.npcs, skip_id=n["id"])
                    if gap > best_gap:
                        best_gap = gap
                        best_pt = (cx, cz)
                    if gap >= NPC_MIN_SPAWN_GAP:
                        break
                nx, nz = best_pt
                n["x"] = nx
                n["z"] = nz
                n["hx"] = nx
                n["hz"] = nz
                n["lx"], n["lz"] = nx, nz
                n["wx"], n["wz"] = nx, nz
                n["wy"] = n["y"]
                n["waypoints"] = []
                n["hp"] = 100
                n["dead"] = False
                n["cur_speed"] = 0.0
                n["state"] = "idle"
                n["state_until"] = now + 1.0 + _rand_between(0.0, 1.5)
                n["stuck_at"] = now
                n["stuck_x"], n["stuck_z"] = nx, nz
                n["next_jump_at"] = now + _rand_between(1.5, 5.0)
                n["auto_die_at"] = now + NPC_AUTO_DIE_S
                await self.broadcast_fun(["hp", n["id"], n["name"], 100])
        dt = 0.1
        for n in self.npcs:
            if n.get("dead"):
                continue
            if self._step_wave(n, now):
                continue
            self._npc_advance(n, now, dt)
            if not n["jump_start"] and now >= n["next_jump_at"]:
                n["jump_start"] = now
                n["jump_dur"] = 0.42 + secrets.randbelow(14) / 100.0
                n["jump_h"] = 0.45 + secrets.randbelow(25) / 100.0
                prof = NPC_PROFILES[n["personality"]]
                gap = prof["sprint_jump_gap"] if n.get("state") == "sprint" else prof["walk_jump_gap"]
                n["next_jump_at"] = now + _rand_between(*gap)
        self._apply_npc_repulsion(dt)
        return self._npc_move_packet_locked()

    def _schedule_basketball_task(self, start, target, duration, attacker, room_id: int = 0):
        task = asyncio.create_task(self._basketball_hits_task(start, target, duration, attacker, room_id))
        self.ball_tasks.add(task)
        task.add_done_callback(self.ball_tasks.discard)

    async def _basketball_hits_task(self, start, target, duration, attacker, room_id: int = 0):
        g = 9.8
        d = max(0.4, min(3.0, float(duration)))
        vx = (target[0] - start[0]) / d
        vz = (target[2] - start[2]) / d
        vy = (target[1] - start[1] + 0.5 * g * d * d) / d
        t0 = time.monotonic()
        hit_ids: set[int] = set()
        while True:
            await asyncio.sleep(0.05)
            elapsed = time.monotonic() - t0
            if elapsed > d + 0.12:
                break
            x = start[0] + vx * elapsed
            y = start[1] + vy * elapsed - 0.5 * g * elapsed * elapsed
            z = start[2] + vz * elapsed
            try:
                async with self.lock:
                    if room_id == ROOM_DEFAULT_ID:
                        for n in self.npcs:
                            if n.get("dead") or n["id"] in hit_ids:
                                continue
                            dx = x - n["x"]
                            dz = z - n["z"]
                            if dx * dx + dz * dz > 1.0:
                                continue
                            if y < n["y"] - 0.25 or y > n["y"] + 1.75:
                                continue
                            hit_ids.add(n["id"])
                            await self._apply_npc_damage_locked(n, 10, attacker)
                    else:
                        room = self.rooms.get(room_id)
                        if room is not None:
                            await self._basketball_room_entities_locked(room, x, y, z, hit_ids, attacker)
            except Exception as exc:
                log("basketball npc task error: %r", exc)
                break

    async def mode_loop(self) -> None:
        """僵尸与各守晶房间独立模拟，约 10Hz。"""
        last = time.monotonic()
        next_gc = last
        while True:
            await asyncio.sleep(0.1)
            now = time.monotonic()
            dt = max(0.02, min(0.5, now - last))
            last = now
            try:
                packets: list[tuple[bytes, list[web.WebSocketResponse]]] = []
                async with self.lock:
                    if now >= next_gc:
                        self._expire_defense_rooms_locked(now)
                        for room in self.rooms.values():
                            if room.owner_deadline is not None and now >= room.owner_deadline:
                                await self._defense_members_locked(room)
                        next_gc = now + 1.0
                    for room in list(self.rooms.values()):
                        mode = self._mode_of_room(room)
                        if mode.id == "free" or room.empty_since is not None:
                            continue
                        packet = await mode.tick(self, room, now, dt)
                        if packet:
                            targets = [p.ws for p in self._joined_players(self, room.id) if not p.ws.closed]
                            if targets:
                                packets.append((packet, targets))
                for packet, targets in packets:
                    for ws in targets:
                        await self._send_bytes(ws, packet)
            except Exception as exc:
                log("mode_loop error: %r", exc)

    async def npc_loop(self) -> None:
        while True:
            try:
                if self.npcs:
                    async with self.lock:
                        packet = await self._npc_tick_locked()
                        targets = [p.ws for p in self._joined_players(self, ROOM_DEFAULT_ID) if not p.ws.closed]
                    if packet:
                        for ws in targets:
                            await self._send_bytes(ws, packet)
            except Exception as exc:
                log("npc_loop error: %r", exc)
            await asyncio.sleep(0.1)

    @staticmethod
    def _joined_players(hub: "CampusHub", room_id: int | None = None) -> list[Player]:
        if room_id is None:
            return [player for player in hub.clients.values() if player.joined]
        return [player for player in hub.clients.values() if player.joined and player.room_id == room_id]

    async def _send_text(self, ws: web.WebSocketResponse, payload: str) -> bool:
        if ws.closed:
            return False
        try:
            await ws.send_str(payload)
            return True
        except (ConnectionError, RuntimeError):
            return False

    async def _send_bytes(self, ws: web.WebSocketResponse, payload: bytes) -> bool:
        if ws.closed:
            return False
        try:
            await ws.send_bytes(payload)
            return True
        except (ConnectionError, RuntimeError):
            return False

    def _team_max(self) -> int:
        return _normalize_team_max(self.admin_config.get("teamMax")) or TEAM_MAX_DEFAULT

    def _teams_payload(self, room_id: int | None = None) -> dict[str, Any]:
        teams = []
        for team in self.teams.values():
            if room_id is not None and int(team.get("roomId", 0)) != room_id:
                continue
            teams.append({
                "id": team["id"],
                "name": team["name"],
                "roomId": int(team.get("roomId", 0)),
                "leaderName": team.get("leaderName", ""),
                "members": [
                    {"name": m["name"], "coin_id": m.get("coin_id", "")}
                    for m in team["members"]
                ],
                "joinApproval": bool(team.get("joinApproval")),
                "pending": list(team.get("pending") or []),
                "base": team.get("base"),
                "baseSetAt": team.get("baseSetAt", 0.0),
                "createdAt": team.get("createdAt", 0),
            })
        return {"nextTeamId": self.next_team_id, "teams": teams}

    def _save_teams_locked(self) -> None:
        """持久化队伍重要信息（队名、成员、积分关联、审核开关、待审核、基地、队长）。"""
        try:
            tmp = TEAMS_FILE.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(self._teams_payload(), ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(TEAMS_FILE)
        except Exception as exc:
            log("teams save failed: %r", exc)

    @staticmethod
    def _load_teams() -> tuple[dict[int, dict[str, Any]], int]:
        """读取持久化队伍；重启后成员均为离线休眠状态（不立刻过期），重连同名自动恢复。"""
        try:
            raw = json.loads(TEAMS_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}, 1
        teams: dict[int, dict[str, Any]] = {}
        next_id = 1
        if not isinstance(raw, dict):
            return teams, next_id
        try:
            next_id = max(1, int(raw.get("nextTeamId") or 1))
        except (TypeError, ValueError):
            next_id = 1
        for item in raw.get("teams") or []:
            if not isinstance(item, dict):
                continue
            try:
                tid = int(item.get("id"))
            except (TypeError, ValueError):
                continue
            name = item.get("name")
            if not isinstance(name, str) or not name:
                continue
            members: list[dict[str, Any]] = []
            for m in item.get("members") or []:
                if isinstance(m, dict) and isinstance(m.get("name"), str) and m["name"]:
                    members.append({
                        "name": m["name"],
                        "id": 0,
                        "online": False,
                        "offline_since": None,
                        "coin_id": str(m.get("coin_id") or ""),
                    })
            if not members:
                continue
            leader_name = item.get("leaderName") if isinstance(item.get("leaderName"), str) else members[0]["name"]
            if not any(m["name"] == leader_name for m in members):
                leader_name = members[0]["name"]
            base = item.get("base")
            if isinstance(base, dict):
                try:
                    base = {
                        "x": round(float(base.get("x")), 2),
                        "y": round(float(base.get("y", 0)), 2),
                        "z": round(float(base.get("z")), 2),
                        "r": round(float(base.get("r", TEAM_BASE_RADIUS)), 2),
                    }
                except (TypeError, ValueError):
                    base = None
            else:
                base = None
            pending = [p for p in (item.get("pending") or []) if isinstance(p, str)]
            try:
                created_at = float(item.get("createdAt") or 0)
            except (TypeError, ValueError):
                created_at = 0.0
            try:
                base_set_at = float(item.get("baseSetAt") or 0.0)
            except (TypeError, ValueError):
                base_set_at = 0.0
            try:
                room_id = int(item.get("roomId") or 0)
            except (TypeError, ValueError):
                room_id = 0
            teams[tid] = {
                "id": tid,
                "name": name,
                "roomId": room_id,
                "leaderName": leader_name,
                "members": members,
                "joinApproval": bool(item.get("joinApproval")),
                "pending": pending,
                "base": base,
                "baseSetAt": base_set_at,
                "createdAt": created_at,
            }
            next_id = max(next_id, tid + 1)
        return teams, next_id

    def _team_of(self, player: Player) -> dict[str, Any] | None:
        tid = player.team_id
        return self.teams.get(tid) if tid else None

    def _team_by_name(self, name: str, room_id: int | None = None) -> dict[str, Any] | None:
        folded = name.casefold()
        for team in self.teams.values():
            if room_id is not None and int(team.get("roomId", 0)) != room_id:
                continue
            if team["name"].casefold() == folded:
                return team
        return None

    def _player_by_id(self, pid: int) -> Player | None:
        for p in self.clients.values():
            if p.id == pid and p.joined:
                return p
        return None

    def _team_member_by_name(self, team: dict[str, Any], name: str) -> dict[str, Any] | None:
        for m in team["members"]:
            if m["name"] == name:
                return m
        return None

    def _team_members_payload(self, team: dict[str, Any]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        leader_name = team.get("leaderName", "")
        for m in team["members"]:
            p = self._player_by_id(m.get("id", 0)) if m.get("online") else None
            online = p is not None
            out.append({
                "id": p.id if p else 0,
                "name": m["name"],
                "online": online,
                "leader": m["name"] == leader_name,
            })
        return out

    def _team_leader_id(self, team: dict[str, Any]) -> int:
        leader_name = team.get("leaderName", "")
        for m in team["members"]:
            if m["name"] == leader_name:
                p = self._player_by_id(m.get("id", 0)) if m.get("online") else None
                return p.id if p else 0
        return 0

    def _team_score(self, team: dict[str, Any]) -> int:
        total = 0
        for m in team["members"]:
            p = self._player_by_id(m.get("id", 0)) if m.get("online") else None
            cid = (p.coin_player_id if p and p.coin_player_id else "") or m.get("coin_id", "")
            if not cid:
                continue
            record = self.coin_scores.get(cid)
            if record:
                total += int(record.get("score", 0))
        return total

    def _team_state_payload(self, team: dict[str, Any]) -> str:
        members = self._team_members_payload(team)
        return compact_json(["team_state", {
            "id": team["id"],
            "name": team["name"],
            "leaderId": self._team_leader_id(team),
            "leaderName": team.get("leaderName", ""),
            "max": self._team_max(),
            "members": members,
            "score": self._team_score(team),
            "joinApproval": bool(team.get("joinApproval")),
            "pending": list(team.get("pending") or []),
            "base": team.get("base"),
            "baseCooldownUntil": (float(team.get("baseSetAt") or 0.0) + TEAM_BASE_MOVE_COOLDOWN_S)
                if team.get("baseSetAt") else 0,
        }])

    async def _broadcast_team_state_locked(self, team: dict[str, Any]) -> None:
        payload = self._team_state_payload(team)
        for m in team["members"]:
            if not m.get("online"):
                continue
            p = self._player_by_id(m.get("id", 0))
            if p:
                await self._send_text(p.ws, payload)
        self._save_teams_locked()

    async def _team_player_offline_locked(self, player: Player) -> None:
        """玩家下线：保留队伍席位与离线时间（3 分钟内重连可恢复），队长顺位给下一位成员。"""
        changed: list[dict[str, Any]] = []
        for t in self.teams.values():
            pend = t.get("pending") or []
            if player.name in pend:
                pend.remove(player.name)
                changed.append(t)
        team = self._team_of(player)
        if team:
            m = self._team_member_by_name(team, player.name)
            player.team_id = None
            if m:
                m["online"] = False
                m["offline_since"] = time.monotonic()
                if player.coin_player_id:
                    m["coin_id"] = player.coin_player_id
                if team.get("leaderName") == m["name"]:
                    idx = team["members"].index(m)
                    nxt = team["members"][(idx + 1) % len(team["members"])]
                    team["leaderName"] = nxt["name"]
                    log("team leader offline -> transfer id=%s %s -> %s", team["id"], m["name"], nxt["name"])
                if team not in changed:
                    changed.append(team)
        for t in changed:
            await self._broadcast_team_state_locked(t)
        self._save_teams_locked()

    async def _team_clear_pending_locked(self, name: str) -> None:
        for t in self.teams.values():
            pend = t.get("pending")
            if pend and name in pend:
                pend.remove(name)
                await self._broadcast_team_state_locked(t)

    async def _team_restore_on_join_locked(self, player: Player) -> None:
        """重连恢复：名字匹配到离线队伍席位则重新上线（3 分钟宽限期内）。"""
        for team in self.teams.values():
            if int(team.get("roomId", 0)) != player.room_id:
                continue
            m = self._team_member_by_name(team, player.name)
            if not m or m.get("online"):
                continue
            m["online"] = True
            m["id"] = player.id
            m["offline_since"] = None
            if player.coin_player_id:
                m["coin_id"] = player.coin_player_id
            player.team_id = team["id"]
            log("team member rejoined id=%s name=%s team=%s", team["id"], player.name, team["name"])
            await self._team_clear_pending_locked(player.name)
            await self._broadcast_team_state_locked(team)
            return

    async def _team_cleanup_locked(self, now: float) -> None:
        for tid in list(self.teams.keys()):
            team = self.teams.get(tid)
            if not team:
                continue
            old = team["members"]
            kept = []
            removed = []
            for m in old:
                if m.get("online") or (now - (m.get("offline_since") or now)) < TEAM_OFFLINE_TTL_S:
                    kept.append(m)
                else:
                    removed.append(m)
            if not kept:
                self.teams.pop(tid, None)
                log("team expired id=%s name=%s", tid, team["name"])
                self._save_teams_locked()
                continue
            if removed:
                if any(m["name"] == team.get("leaderName") for m in removed):
                    idx = next((i for i, m in enumerate(old) if m["name"] == team.get("leaderName")), 0)
                    order = old[idx + 1:] + old[:idx + 1]
                    nxt = next((m for m in order if m in kept), kept[0])
                    team["leaderName"] = nxt["name"]
                team["members"] = kept
                log("team offline members removed id=%s names=%s", tid, [m["name"] for m in removed])
                await self._broadcast_team_state_locked(team)

    async def _team_loop(self) -> None:
        """定期清理：离线超 3 分钟的成员移出队伍；全员离线超 3 分钟则队伍消失。"""
        while True:
            try:
                async with self.lock:
                    await self._team_cleanup_locked(time.monotonic())
            except Exception as exc:
                log("team_loop error: %r", exc)
            await asyncio.sleep(2.0)

    async def broadcast_roster(self, room_id: int | None = None) -> None:
        for rid in list(self.rooms.keys()) if room_id is None else [room_id]:
            room = self.rooms[rid]
            players = self._joined_players(self, rid)
            if not players:
                continue
            entries = []
            for player in players:
                team = self._team_of(player)
                entries.append([player.id, player.name, player.color, 1 if player.car_mode else 0, team["name"] if team else "",
                                "player", player.weapon, player.uniform])
            entries.extend([n["id"], n["name"], n["color"], 0, ""] for n in room.npcs)
            # 僵尸等模式实体：第 6 字段 kind="zombie"，客户端在线名单中跳过、渲染为专属模型
            entries.extend(
                [z["id"], z["name"], z.get("color", 0), 0, "", "zombie", z.get("type", "normal"),
                 z["hp"], z["max_hp"]]
                for z in room.zombies
                if not z.get("dead") and not z.get("hidden")
            )
            payload = compact_json(["list", entries, room.max_players])
            for player in players:
                await self._send_text(player.ws, payload)
            if room.mode_id == DefenseMode.id:
                await self._defense_members_locked(room, players)

    async def send_snapshots(self, target: Player) -> None:
        """Give a newly joined client the most recent position of everyone else in the same room."""
        rid = target.room_id
        room = self.rooms.get(rid) or self._room0
        for player in self._joined_players(self, rid):
            if player is target or player.x is None:
                continue
            await self._send_bytes(target.ws, player.movement_bytes())
        entities = list(room.npcs) + [
            z for z in room.zombies if not z.get("dead") and not z.get("hidden")
        ]
        if entities:
            packet = self._npc_move_packet_locked(entities)
            if packet:
                await self._send_bytes(target.ws, packet)
            for n in entities:
                await self._send_text(target.ws, compact_json(["hp", n["id"], n["name"], int(n.get("hp", 100))]))

    async def broadcast_movement(self, sender: Player) -> None:
        payload = sender.movement_bytes()
        for player in self._joined_players(self, sender.room_id):
            if player is not sender:
                await self._send_bytes(player.ws, payload)

    def find_by_name(self, name: str) -> Player | None:
        folded = name.casefold()
        for player in self._joined_players(self):
            if player.name.casefold() == folded:
                return player
        return None

    def is_near(self, sender: Player, recipient: Player) -> bool:
        if recipient is sender:
            return True
        if sender.room_id != recipient.room_id:
            return False
        if None in (sender.x, sender.z, recipient.x, recipient.z):
            return False
        return (
            math.hypot(
                (sender.x - recipient.x) / 50.0,
                (sender.z - recipient.z) / 50.0,
            )
            <= NEAR_DISTANCE_M
        )

    async def broadcast_fun(self, event: list[Any], exclude: web.WebSocketResponse | None = None,
                            room_id: int | None = 0) -> int:
        """广播道具/玩法事件。room_id 默认 0（自由漫游房）；None 表示全房间广播。"""
        payload = compact_json(event)
        for ws in list(self.fun_listeners):
            if ws.closed:
                self.fun_listeners.discard(ws)

        def in_room(ws: web.WebSocketResponse) -> bool:
            if room_id is None:
                return True
            owner = self.clients.get(ws)
            return (owner.room_id if owner is not None else 0) == room_id

        listeners = [ws for ws in list(self.fun_listeners) if not ws.closed and ws is not exclude and in_room(ws)]
        if not listeners:
            return 0
        results = await asyncio.gather(*(self._send_text(ws, payload) for ws in listeners))
        delivered = 0
        for ws, ok in zip(listeners, results):
            if ok:
                delivered += 1
            else:
                self.fun_listeners.discard(ws)
        return delivered

    @staticmethod
    def _spray_moved(start: list[float], target: list[float], a_start: list[float] | None, a_target: list[float] | None) -> bool:
        if a_start is None or a_target is None:
            return True
        return (
            math.dist(start, a_start) > SPRAY_MOVE_EPS_M
            or math.dist(target, a_target) > SPRAY_MOVE_EPS_M
        )

    @staticmethod
    def _cancel_spray_task(player: Player) -> None:
        task = player.spray_broadcast_task
        player.spray_broadcast_task = None
        if task is not None and not task.done():
            task.cancel()

    def _reset_spray(self, player: Player) -> bool:
        had_spray = player.spray_start is not None
        self._cancel_spray_task(player)
        player.spray_start = None
        player.spray_target = None
        player.spray_seen = 0.0
        player.spray_ws = False
        player.spray_anchor_start = None
        player.spray_anchor_target = None
        player.spray_last_broadcast = 0.0
        player.spray_pending = None
        return had_spray

    async def _apply_spray_locked(
        self,
        player: Player,
        active: bool,
        start: list[float] | None,
        target: list[float] | None,
        via_ws: bool,
    ) -> dict[str, Any]:
        """Apply a spray start/update/stop. Must be called while holding self.lock."""
        if not active:
            had_spray = self._reset_spray(player)
            if not had_spray:
                return {"delivered": 0, "broadcast": False}
            delivered = await self.broadcast_fun(["spray", player.id, player.name, False], room_id=player.room_id)
            log("spray stop %s (%s)", player.name, player.id)
            return {"delivered": delivered, "broadcast": True}

        assert start is not None and target is not None
        now = time.monotonic()
        was_idle = player.spray_start is None
        player.spray_start = start
        player.spray_target = target
        player.spray_seen = now
        player.spray_ws = via_ws

        if was_idle:
            self._cancel_spray_task(player)
            player.spray_anchor_start = start
            player.spray_anchor_target = target
            player.spray_last_broadcast = now
            player.spray_pending = None
            delivered = await self.broadcast_fun(
                ["spray", player.id, player.name, True, start, target], room_id=player.room_id
            )
            log("spray start %s (%s)", player.name, player.id)
            return {"delivered": delivered, "broadcast": True}

        # 与上次广播的起点/落点比较：变化不超过 0.1 米就不广播。
        if not self._spray_moved(start, target, player.spray_anchor_start, player.spray_anchor_target):
            player.spray_pending = None
            return {"delivered": 0, "broadcast": False}

        elapsed = now - player.spray_last_broadcast
        if elapsed >= SPRAY_BROADCAST_INTERVAL_S:
            player.spray_anchor_start = start
            player.spray_anchor_target = target
            player.spray_last_broadcast = now
            player.spray_pending = None
            delivered = await self.broadcast_fun(
                ["spray", player.id, player.name, True, start, target], room_id=player.room_id
            )
            return {"delivered": delivered, "broadcast": True}

        # 限频：先记下最新状态，等间隔到了再补发一次最新状态。
        player.spray_pending = (start, target)
        task = player.spray_broadcast_task
        if task is None or task.done():
            delay = max(0.01, SPRAY_BROADCAST_INTERVAL_S - elapsed)
            player.spray_broadcast_task = asyncio.create_task(
                self._flush_spray_later(player, delay)
            )
        return {"delivered": 0, "broadcast": False, "queued": True}

    async def _flush_spray_later(self, player: Player, delay: float) -> None:
        try:
            await asyncio.sleep(delay)
        except asyncio.CancelledError:
            return
        async with self.lock:
            player.spray_broadcast_task = None
            if player.spray_start is None or player.spray_pending is None:
                return
            start, target = player.spray_pending
            player.spray_pending = None
            if not self._spray_moved(
                start, target, player.spray_anchor_start, player.spray_anchor_target
            ):
                return
            now = time.monotonic()
            elapsed = now - player.spray_last_broadcast
            if elapsed < SPRAY_BROADCAST_INTERVAL_S - 0.005:
                player.spray_pending = (start, target)
                player.spray_broadcast_task = asyncio.create_task(
                    self._flush_spray_later(player, max(0.01, SPRAY_BROADCAST_INTERVAL_S - elapsed))
                )
                return
            player.spray_anchor_start = start
            player.spray_anchor_target = target
            player.spray_last_broadcast = now
            await self.broadcast_fun(
                ["spray", player.id, player.name, True, start, target], room_id=player.room_id
            )

    async def _leave_live_locked(self, player: Player) -> None:
        # Keep a live socket registered in the lobby. It may join another room
        # using the same ID, which must not be reallocated to a new connection.
        if player.joined:
            log("live leave id=%s name=%s", player.id, player.name)
            rid = player.room_id
            room = self.rooms.get(rid) or self._room0
            mode = self._mode_of_room(room)
            player.joined = False
            had_spray = self._reset_spray(player)
            player.x = None
            player.y = None
            player.z = None
            player.yaw = 0
            player.air = 0
            player.gas_active = False
            player.gas_last_emit_at = 0.0
            player.car_mode = False
            was_in_team = self._team_of(player) is not None
            await self._team_player_offline_locked(player)
            if was_in_team:
                await self._send_text(player.ws, compact_json(["team_state", None]))
            if had_spray:
                await self.broadcast_fun(["spray", player.id, player.name, False], room_id=rid)
            await mode.on_leave(self, room, player)
            # 同一连接可先离开再加入别的房间。各房间敌人 ID 有重叠，先移除旧模型。
            if mode.id == DefenseMode.id:
                await self._send_text(player.ws, compact_json(["list", [], 0]))
            await self.broadcast_roster(rid)
            player.room_id = ROOM_DEFAULT_ID

    async def handle_ws(self, request: web.Request) -> web.WebSocketResponse:
        """Unified single WebSocket: live player state + weapon/fun events."""
        return await self.handle_live(request, unified=True)

    async def handle_live(self, request: web.Request, unified: bool = False) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=20, max_msg_size=8192)
        guest = _defense_guest(request, ws)
        await ws.prepare(request)

        async with self.lock:
            joined_count = len(self._joined_players(self))
            # 所有现有房间满座时，仍需允许在尚未加入的连接上新建守晶房。
            if (joined_count >= sum(r.max_players for r in self.rooms.values())
                    and sum(r.mode_id == DefenseMode.id for r in self.rooms.values()) >= self._defense_max_rooms()):
                await ws.close(code=4013, message=b"full")
                return ws
            if unified:
                self.fun_listeners.add(ws)
            player = Player(ws=ws, id=self._new_id(), guest=guest)
            self.clients[ws] = player
            await self._send_text(ws, compact_json(["self", player.id]))
        log("live connected (pending) id=%s from=%s", player.id, request.remote)

        try:
            async for message in ws:
                if message.type == WSMsgType.TEXT:
                    await self.handle_live_message(player, message.data)
                elif message.type in (WSMsgType.ERROR, WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED):
                    break
        finally:
            async with self.lock:
                self.fun_listeners.discard(ws)
                self._cancel_reservation_locked(ws)
                removed = self.clients.pop(ws, None)
                if removed and removed.joined:
                    log("live disconnected id=%s name=%s", removed.id, removed.name)
                    rid = removed.room_id
                    room = self.rooms.get(rid) or self._room0
                    mode = self._mode_of_room(room)
                    had_spray = self._reset_spray(removed)
                    removed.joined = False
                    removed.gas_active = False
                    removed.gas_last_emit_at = 0.0
                    removed.car_mode = False
                    await self._team_player_offline_locked(removed)
                    if had_spray:
                        await self.broadcast_fun(["spray", removed.id, removed.name, False], room_id=rid)
                    await mode.on_leave(self, room, removed)
                    await self.broadcast_roster(rid)
                    removed.room_id = ROOM_DEFAULT_ID
            if not ws.closed:
                await ws.close()
        return ws

    async def handle_live_message(self, player: Player, raw: str) -> None:
        try:
            data = json.loads(raw)
        except (TypeError, ValueError):
            return
        if not isinstance(data, list) or not data or not isinstance(data[0], str):
            return
        command = data[0]

        # 僵尸模式只保留 鞭炮(throw) / 未名气体(gas) / 挥剑(sword)：水枪/篮球/火箭/冰盾/激光直接拒绝
        if command in ("spray", "basketball", "rocket", "shield", "laser"):
            room_early = self._room_of(player)
            if player.joined and room_early.mode_id in ("jiangshi", "defense"):
                err_name = {
                    "spray": "", "basketball": "basketball_error",
                    "rocket": "rocket_error", "shield": "shield_error", "laser": "laser_error",
                }[command]
                if err_name:
                    await self._send_text(player.ws, compact_json([err_name, "disabled"]))
                return

        if command == "ping":
            if len(data) < 2:
                return
            token = data[1]
            if isinstance(token, bool) or not isinstance(token, (int, float)):
                return
            await self._send_text(player.ws, compact_json(["pong", token]))
            return

        if command == "room_list":
            async with self.lock:
                await self._send_text(player.ws, compact_json(["room_list", self._rooms_list_payload(player.guest)]))
            return

        if command in ("room_visibility", "room_kick"):
            async with self.lock:
                await self._manage_defense_locked(player, data)
            return

        if command in ("room_create", "room_join", "room_leave"):
            async with self.lock:
                if await self._defense_lobby_locked(player, data):
                    return
            if not USER_ROOMS_ENABLED:
                await self._send_text(player.ws, compact_json(["room_error", "disabled"]))
                return
            await self._handle_room_command(player, data)
            return

        if command == "leave":
            async with self.lock:
                await self._leave_live_locked(player)
            return

        if command == "join":
            requested = data[1] if len(data) > 1 else ""
            color, uniform = self._valid_appearance(
                data[2] if len(data) > 2 else 0, data[4] if len(data) > 4 else ""
            )
            room_id = ROOM_DEFAULT_ID
            if len(data) > 3:
                try:
                    room_id = int(data[3])
                except (TypeError, ValueError, OverflowError):
                    room_id = -1
            async with self.lock:
                if player.ws.closed or player.joined:
                    return
                self._expire_defense_rooms_locked(time.monotonic())
                room = self.rooms.get(room_id)
                if room is None:
                    await self._send_text(player.ws, compact_json(["error", "bad_room"]))
                    return
                error = self._join_error(room, player)
                if error:
                    await self._send_text(player.ws, compact_json(["error", error]))
                    return
                self._cancel_reservation_locked(player.ws)
                room.empty_since = None
                if self.clients.get(player.ws) is not player:
                    self.clients[player.ws] = player
                mode = self._mode_of_room(room)
                player.name = self._unique_name(requested, player)
                player.color, player.uniform = color, uniform
                player.room_id = room_id
                player.hp = 100
                player.weapon = "empty" if mode.id == "defense" else "sword"
                player.charge_start = None
                player.mode_stats = {}
                player.joined = True
                player.gas_active = False
                player.gas_last_emit_at = 0.0
                player.car_mode = False
                player.team_id = None
                if mode.allow_teams:
                    await self._team_restore_on_join_locked(player)
                log("live join id=%s name=%s room=%s(%s)", player.id, player.name, room_id, mode.id)
                # 统一 WS 下同一条连接可能多次 join/leave，每次 join 都回传 self。
                await self._send_text(player.ws, compact_json(["self", player.id]))
                info = ["room_info", room.id, mode.id, mode.name, room.max_players]
                if mode.id == DefenseMode.id:
                    self._update_owner(room, self._room_players(room.id))
                    info.extend([room.name, room.visibility, room.owner_id])
                await self._send_text(player.ws, compact_json(info))
                if self.restart_at is not None and mode.id == DefenseMode.id:
                    await self._send_defense_restart(player)
                if self._coin_sync_name_locked(player):
                    await self.broadcast_fun(["coin_board", self._coin_leaderboard()], room_id=None)
                if mode.allow_coins and player.coin_player_id:
                    await self._send_text(player.ws, compact_json(self._coin_state_event(player)))
                # 守晶中途加入时必须在实体名单之前发路线和敌人模型配置。
                if mode.id == DefenseMode.id:
                    await mode.on_join(self, room, player)
                await self.broadcast_roster(room_id)
                await self.send_snapshots(player)
                await self._send_text(
                    player.ws, compact_json(self._gas_state_event_locked(time.monotonic(), room_id))
                )
                if mode.id != DefenseMode.id:
                    await mode.on_join(self, room, player)
            return

        if command == "coin_who":
            player_id = data[1] if len(data) > 1 else ""
            if not isinstance(player_id, str) or not COIN_PLAYER_ID_PATTERN.fullmatch(player_id):
                return
            async with self.lock:
                player.coin_player_id = player_id
                team = self._team_of(player)
                if team:
                    m = self._team_member_by_name(team, player.name)
                    if m:
                        m["coin_id"] = player_id
                if self._coin_sync_name_locked(player):
                    await self.broadcast_fun(["coin_board", self._coin_leaderboard()], room_id=None)
                if self._mode_of_room(self._room_of(player)).allow_coins:
                    await self._send_text(player.ws, compact_json(self._coin_state_event(player)))
            return

        if command == "spray":
            if not player.joined:
                return
            if not self._mode_of_room(self._room_of(player)).allow_items:
                return
            if len(data) < 2 or not isinstance(data[1], bool):
                return
            active = data[1]
            if active:
                if len(data) < 4:
                    return
                start = finite_point(data[2])
                target = finite_point(data[3])
                if start is None or target is None:
                    return
            else:
                start = None
                target = None
            async with self.lock:
                await self._apply_spray_locked(player, active, start, target, via_ws=True)
            return

        if command == "throw":
            if player.joined and self._room_of(player).mode_id == "defense":
                return
            if not player.joined:
                await self._send_text(player.ws, compact_json(["throw_error", "not_joined"]))
                return
            if len(data) < 4:
                return
            start = finite_point(data[1])
            target = finite_point(data[2])
            try:
                duration = float(data[3])
            except (TypeError, ValueError):
                return
            if start is None or target is None or not math.isfinite(duration):
                await self._send_text(player.ws, compact_json(["throw_error", "bad_trajectory"]))
                return
            duration = max(0.35, min(3.0, duration))
            async with self.lock:
                now = time.monotonic()
                if now - player.last_fire < THROW_COOLDOWN_S:
                    retry = round(THROW_COOLDOWN_S - (now - player.last_fire), 2)
                    await self._send_text(
                        player.ws, compact_json(["throw_error", "cooldown", retry])
                    )
                    return
                player.last_fire = now
                variant = secrets.randbelow(4)
                event = ["throw", player.id, player.name, start, target, duration, variant]
                delivered = await self.broadcast_fun(event, room_id=player.room_id)
                self.last_event = {
                    "kind": "throw",
                    "at": time.time(),
                    "id": player.id,
                    "name": player.name,
                    "start": start,
                    "target": target,
                    "duration": duration,
                    "variant": variant,
                    "delivered": delivered,
                }
                log("throw %s (%s) -> %s listener(s), %.2fs", player.name, player.id, delivered, duration)
                self.schedule_blast(player.id, target, duration)
            return

        if command == "basketball":
            if not player.joined:
                await self._send_text(player.ws, compact_json(["basketball_error", "not_joined"]))
                return
            if len(data) < 4:
                return
            start = finite_point(data[1])
            target = finite_point(data[2])
            try:
                duration = float(data[3])
            except (TypeError, ValueError):
                return
            if start is None or target is None or not math.isfinite(duration):
                await self._send_text(player.ws, compact_json(["basketball_error", "bad_trajectory"]))
                return
            duration = max(0.4, min(3.0, duration))
            token = 0
            if len(data) > 4:
                try:
                    token = int(data[4])
                except (TypeError, ValueError):
                    token = 0
                token = max(0, min(2147483647, token))
            async with self.lock:
                now = time.monotonic()
                if now - player.last_basketball < BASKETBALL_COOLDOWN_S:
                    retry = round(BASKETBALL_COOLDOWN_S - (now - player.last_basketball), 2)
                    await self._send_text(
                        player.ws, compact_json(["basketball_error", "cooldown", retry])
                    )
                    return
                player.last_basketball = now
                self._schedule_basketball_task(start, target, duration, player.name, player.room_id)
                event = ["basketball", player.id, player.name, start, target, duration, token]
                delivered = await self.broadcast_fun(event, room_id=player.room_id)
                self.last_event = {
                    "kind": "basketball",
                    "at": time.time(),
                    "id": player.id,
                    "name": player.name,
                    "start": start,
                    "target": target,
                    "duration": duration,
                    "token": token,
                    "delivered": delivered,
                }
                log(
                    "basketball %s (%s) -> %s listener(s), %.2fs",
                    player.name,
                    player.id,
                    delivered,
                    duration,
                )
            return

        if command == "rocket":
            if not player.joined:
                await self._send_text(player.ws, compact_json(["rocket_error", "not_joined"]))
                return
            if len(data) < 4:
                return
            point = finite_point(data[1:4])
            if point is None:
                return
            async with self.lock:
                now = time.monotonic()
                if now - player.last_rocket < 0.15:
                    await self._send_text(player.ws, compact_json(["rocket_error", "cooldown"]))
                    return
                player.last_rocket = now
                variant = secrets.randbelow(4)
                event = ["rocket", player.id, player.name, point[0], point[1], point[2], variant]
                delivered = await self.broadcast_fun(event, room_id=player.room_id)
                self._schedule_rocket_blast(player.room_id, point, player.name)
                self.last_event = {
                    "kind": "rocket",
                    "at": time.time(),
                    "id": player.id,
                    "name": player.name,
                    "position": point,
                    "variant": variant,
                    "delivered": delivered,
                }
                log("rocket %s (%s) at (%.1f, %.1f, %.1f) -> %s listener(s)", player.name, player.id, point[0], point[1], point[2], delivered)
            return

        if command == "coin_collect" and not player.joined:
            try:
                coin_id = int(data[1]) if len(data) > 1 else 0
            except (TypeError, ValueError):
                return
            await self._send_text(player.ws, compact_json(["coin_error", "not_joined", coin_id]))
            return

        if not player.joined:
            return

        room_ctx = self._room_of(player)
        mode_ctx = self._mode_of_room(room_ctx)
        if await mode_ctx.handle_command(self, room_ctx, player, data):
            return
        if not mode_ctx.allow_items and command in ("throw", "basketball", "rocket", "gas"):
            err_name = {
                "throw": "throw_error", "basketball": "basketball_error",
                "rocket": "rocket_error", "gas": "gas_error",
            }[command]
            await self._send_text(player.ws, compact_json([err_name, "disabled"]))
            return
        if command.startswith("team_") and not mode_ctx.allow_teams:
            await self._send_text(player.ws, compact_json(["team_error", "disabled"]))
            return

        if command == "equip":
            if len(data) != 2 or data[1] not in ("sword", "firecracker", "empty"):
                return
            async with self.lock:
                if player.weapon != data[1]:
                    player.weapon = data[1]
                    player.charge_start = None
                    await self.broadcast_fun(["equip", player.id, player.weapon],
                                             exclude=player.ws, room_id=player.room_id)
            return

        if command == "wave":
            async with self.lock:
                now = time.monotonic()
                pos = player.position()
                if (not pos or player.hp <= 0 or player.car_mode or player.weapon != "sword"
                        or now - player.last_wave < WAVE_COOLDOWN_S):
                    return
                player.last_wave = now
                player.charge_start = None
                room = self._room_of(player)
                yaw = player.yaw
                await self.broadcast_fun(["wave", player.id, yaw, pos], exclude=player.ws, room_id=room.id)
                task = asyncio.create_task(self._wave_push(player, room, pos, yaw / 1000))
                self.blast_tasks.add(task)
                task.add_done_callback(self.blast_tasks.discard)
            return

        if command == "sword_charge":
            async with self.lock:
                if (len(data) == 2 and data[1] is True and player.weapon == "sword"
                        and player.hp > 0 and not player.car_mode):
                    # 允许在上一剑的收势期间预按，不能同时蓄两剑。
                    player.charge_start = max(time.monotonic(), player.last_sword + 0.34)
                else:
                    player.charge_start = None
            return

        if command == "sword":
            async with self.lock:
                now = time.monotonic()
                # 僵尸连击允许少量网络抖动，提前量计入下次冷却，不能累计加速。
                jiangshi = room_ctx.mode_id == "jiangshi"
                interval = JIANGSHI_SWORD_COOLDOWN_S if jiangshi else SWORD_COOLDOWN_S
                ready = max(player.last_sword + interval, player.sword_ready)
                started, player.charge_start = player.charge_start, None
                if (now < ready - (0.065 if jiangshi else 0) or player.hp <= 0
                        or player.car_mode or player.weapon != "sword"):
                    return
                pos = player.position()
                if pos is None:
                    return
                move = data[2] if len(data) > 2 and type(data[2]) is int and 0 <= data[2] <= 3 else 0
                # 以服务器收到的按下和松开计时。网络抖动留 80ms 余量，未蓄满按普通剑处理。
                if move == 3 and (started is None or now - started < HEAVY_HOLD_S - 0.08):
                    move = 0
                player.last_sword = max(now, ready)
                if move == 3:
                    player.sword_ready = player.last_sword + HEAVY_RECOVERY_S
                yaw_rad = player.yaw / 1000.0
                fx = math.sin(yaw_rad)
                fz = math.cos(yaw_rad)
                await self.broadcast_fun(
                    ["sword", player.id, player.name, player.yaw, move],
                    exclude=player.ws,
                    room_id=player.room_id,
                )
                strike = data[1] if len(data) > 1 and type(data[1]) is int and 0 < data[1] <= 65535 else 0
                await self._apply_sword_hits_locked(player, pos, fx, fz, strike, heavy=move == 3)
            return

        if command == "gas":
            if len(data) < 2 or not isinstance(data[1], bool):
                return
            active = data[1]
            async with self.lock:
                now = time.monotonic()
                if not active:
                    player.gas_active = False
                    player.gas_last_emit_at = 0.0
                    return
                if player.gas_active:
                    return
                player.gas_active = True
                player.gas_last_emit_at = 0.0
                pos = player.position()
                if pos is not None:
                    seg = self._create_gas_segment_locked(player, pos, now)
                    await self.broadcast_fun(
                        [
                            "gas_seg",
                            seg.id,
                            seg.owner_id,
                            seg.owner_name,
                            seg.x,
                            seg.y,
                            seg.z,
                            round(GAS_TTL_S * 1000),
                            seg.seq,
                        ],
                        room_id=player.room_id,
                    )
            return

        if command == "car":
            if len(data) < 2 or not isinstance(data[1], bool):
                return
            car_on = data[1]
            async with self.lock:
                if player.car_mode == car_on:
                    return
                player.car_mode = car_on
                player.charge_start = None
                await self.broadcast_fun(["car", player.id, 1 if car_on else 0], room_id=player.room_id)
            return

        if command in ("shield", "laser"):
            if not player.joined:
                return
            on = bool(data[1]) if len(data) > 1 else True
            async with self.lock:
                pos = player.position()
                yaw = player.yaw
                await self.broadcast_fun([command, player.id, player.name, on, pos, yaw], exclude=player.ws, room_id=player.room_id)
            return

        if command == "hp":
            if not player.joined:
                return
            if len(data) < 2:
                return
            try:
                hpval = int(round(float(data[1])))
            except (TypeError, ValueError):
                return
            hpval = max(0, min(100, hpval))
            async with self.lock:
                player.hp = hpval
                if not hpval:
                    player.charge_start = None
                await self.broadcast_fun(["hp", player.id, player.name, hpval], exclude=player.ws, room_id=player.room_id)
            return

        if command == "kill":
            if not player.joined:
                return
            if len(data) < 2 or not isinstance(data[1], str):
                return
            killer = data[1].strip()[:24]
            if not killer:
                return
            async with self.lock:
                now = time.monotonic()
                if now - getattr(player, "last_kill_report", 0.0) < 0.5:
                    return
                player.last_kill_report = now
                text = f"{killer} 击败了 {player.name}"
                self._record_chat("system", "", text)
                payload = compact_json(["system_say", text])
                for recipient in self._joined_players(self, player.room_id):
                    await self._send_text(recipient.ws, payload)
            return

        if command == "move":
            if len(data) < 6:
                return
            try:
                x, y, z, yaw, air = (int(value) for value in data[1:6])
            except (TypeError, ValueError):
                return
            if not 0 <= air <= 255 or not all(-32768 <= value <= 32767 for value in (x, y, z, yaw)):
                return
            async with self.lock:
                changed = (player.x, player.y, player.z, player.yaw, player.air) != (
                    x, y, z, yaw, air
                )
                player.x, player.y, player.z = x, y, z
                player.yaw = yaw
                player.air = air
                if changed:
                    await self.broadcast_movement(player)
                if player.gas_active:
                    pos = player.position()
                    now = time.monotonic()
                    if (
                        pos is not None
                        and now - player.gas_last_emit_at >= GAS_MIN_INTERVAL_S
                        and math.hypot(pos[0] - player.gas_last_x, pos[2] - player.gas_last_z)
                        >= GAS_MIN_DIST_M
                    ):
                        seg = self._create_gas_segment_locked(player, pos, now)
                        await self.broadcast_fun(
                            [
                                "gas_seg",
                                seg.id,
                                seg.owner_id,
                                seg.owner_name,
                                seg.x,
                                seg.y,
                                seg.z,
                                round(GAS_TTL_S * 1000),
                                seg.seq,
                            ],
                            room_id=player.room_id,
                        )
            return

        if command == "look":
            async with self.lock:
                if len(data) > 1 and self._valid_name(data[1]):
                    player.name = self._unique_name(data[1], player)
                if len(data) > 2:
                    player.color, player.uniform = self._valid_appearance(
                        data[2], data[3] if len(data) > 3 else ""
                    )
                if self._coin_sync_name_locked(player):
                    await self.broadcast_fun(["coin_board", self._coin_leaderboard()], room_id=None)
                await self.broadcast_roster(player.room_id)
            return

        if command == "coin_collect":
            if len(data) < 2:
                return
            try:
                coin_id = int(data[1])
            except (TypeError, ValueError):
                return
            if not self._mode_of_room(self._room_of(player)).allow_coins:
                await self._send_text(player.ws, compact_json(["coin_error", "disabled", coin_id]))
                return
            async with self.lock:
                player_id = player.coin_player_id
                if not player_id:
                    await self._send_text(player.ws, compact_json(["coin_error", "no_player_id", coin_id]))
                    return
                coin = self.coins.get(coin_id)
                if coin is None:
                    await self._send_text(player.ws, compact_json(["coin_error", "gone", coin_id]))
                    return
                now = time.monotonic()
                if now >= coin.expires_at:
                    self.coins.pop(coin_id, None)
                    await self.broadcast_fun(["coin_remove", coin_id, "", "", 0, ""])
                    await self._send_text(player.ws, compact_json(["coin_error", "gone", coin_id]))
                    return
                pos = player.position()
                if pos is None:
                    await self._send_text(player.ws, compact_json(["coin_error", "no_position", coin_id]))
                    return
                distance = math.hypot(pos[0] - coin.x, pos[2] - coin.z)
                vertical = abs(pos[1] - coin.y)
                if distance > COIN_PICKUP_RADIUS_M + COIN_PICKUP_LAG_M or vertical > 6.0:
                    await self._send_text(
                        player.ws,
                        compact_json(["coin_error", "too_far", coin_id, round(distance, 2)]),
                    )
                    return
                self.coins.pop(coin_id, None)
                record = self.coin_scores.get(player_id)
                if record is None:
                    record = {"name": player.name or "玩家", "score": 0}
                    self.coin_scores[player_id] = record
                elif player.name:
                    record["name"] = player.name
                record["score"] += COIN_POINTS
                total = record["score"]
                self._save_coin_scores()
                await self.broadcast_fun(
                    ["coin_remove", coin_id, player_id, record["name"], total, coin.area]
                )
                await self.broadcast_fun(["coin_board", self._coin_leaderboard()])
                log(
                    "coin collect id=%s buyer=%s (%s) area=%s total=%s",
                    coin_id,
                    record["name"],
                    player.id,
                    coin.area,
                    total,
                )
            return

        if command == "say":
            if len(data) < 3:
                return
            scope = "all" if data[1] in ("near", "all") else None
            text = data[2] if isinstance(data[2], str) else ""
            text = text.strip()[:80]
            if scope is None or not text:
                return
            now = time.monotonic()
            async with self.lock:
                if now - player.last_say < 2.0:
                    await self._send_text(player.ws, compact_json(["slow"]))
                    return
                player.last_say = now
                self._record_chat("say", player.name, text, scope)
                payload = compact_json(["say", player.id, scope, text])
                for recipient in self._joined_players(self, player.room_id):
                    if scope == "all" or self.is_near(player, recipient):
                        await self._send_text(recipient.ws, payload)
            return

        if command == "team_create":
            if not player.joined:
                return
            if len(data) < 2 or not isinstance(data[1], str):
                return
            name = data[1].strip()
            async with self.lock:
                now = time.monotonic()
                if now - player.last_team < TEAM_ACTION_COOLDOWN_S:
                    return
                player.last_team = now
                if player.team_id:
                    await self._send_text(player.ws, compact_json(["team_error", "already_in_team"]))
                    return
                if not TEAM_NAME_PATTERN.fullmatch(name):
                    await self._send_text(player.ws, compact_json(["team_error", "invalid_name"]))
                    return
                if self._team_by_name(name, player.room_id):
                    await self._send_text(player.ws, compact_json(["team_error", "name_taken"]))
                    return
                tid = self.next_team_id
                self.next_team_id += 1
                member = {"name": player.name, "id": player.id, "online": True, "offline_since": None}
                if player.coin_player_id:
                    member["coin_id"] = player.coin_player_id
                team = {
                    "id": tid,
                    "name": name,
                    "roomId": player.room_id,
                    "leaderName": player.name,
                    "members": [member],
                    "joinApproval": False,
                    "pending": [],
                    "base": None,
                    "baseSetAt": 0.0,
                    "createdAt": now,
                }
                self.teams[tid] = team
                player.team_id = tid
                await self._team_clear_pending_locked(player.name)
                log("team created id=%s name=%s leader=%s", tid, name, player.name)
                await self.broadcast_roster()
                await self._broadcast_team_state_locked(team)
            return

        if command == "team_join":
            if not player.joined:
                return
            if len(data) < 2:
                return
            try:
                tid = int(data[1])
            except (TypeError, ValueError):
                return
            async with self.lock:
                now = time.monotonic()
                if now - player.last_team < TEAM_ACTION_COOLDOWN_S:
                    return
                player.last_team = now
                if player.team_id:
                    await self._send_text(player.ws, compact_json(["team_error", "already_in_team"]))
                    return
                team = self.teams.get(tid)
                if not team or int(team.get("roomId", 0)) != player.room_id:
                    await self._send_text(player.ws, compact_json(["team_error", "not_found"]))
                    return
                if len(team["members"]) >= self._team_max():
                    await self._send_text(player.ws, compact_json(["team_error", "full"]))
                    return
                if team.get("joinApproval"):
                    pend = team.setdefault("pending", [])
                    if player.name not in pend:
                        pend.append(player.name)
                    await self._send_text(player.ws, compact_json(["team_notice", "pending", team["name"]]))
                    await self._broadcast_team_state_locked(team)
                    return
                member = {"name": player.name, "id": player.id, "online": True, "offline_since": None}
                if player.coin_player_id:
                    member["coin_id"] = player.coin_player_id
                team["members"].append(member)
                pending = team.get("pending")
                if pending and player.name in pending:
                    pending.remove(player.name)
                player.team_id = tid
                await self._team_clear_pending_locked(player.name)
                log("team join id=%s player=%s", tid, player.name)
                await self.broadcast_roster()
                await self._broadcast_team_state_locked(team)
            return

        if command == "team_leave":
            if not player.joined:
                return
            async with self.lock:
                now = time.monotonic()
                if now - player.last_team < TEAM_ACTION_COOLDOWN_S:
                    return
                player.last_team = now
                team = self._team_of(player)
                if not team:
                    player.team_id = None
                    return
                name = player.name
                idx = next((i for i, m in enumerate(team["members"]) if m["name"] == name), -1)
                player.team_id = None
                if idx >= 0:
                    team["members"].pop(idx)
                    if team.get("leaderName") == name and team["members"]:
                        team["leaderName"] = team["members"][idx % len(team["members"])]["name"]
                await self._send_text(player.ws, compact_json(["team_state", None]))
                if not team["members"]:
                    self.teams.pop(team["id"], None)
                    log("team dissolved id=%s name=%s", team["id"], team["name"])
                    self._save_teams_locked()
                else:
                    await self._broadcast_team_state_locked(team)
                await self.broadcast_roster()
            return

        if command == "team_kick":
            if not player.joined:
                return
            if len(data) < 2 or not isinstance(data[1], str):
                return
            target_name = data[1].strip()[:24]
            async with self.lock:
                team = self._team_of(player)
                if not team or team.get("leaderName") != player.name:
                    await self._send_text(player.ws, compact_json(["team_error", "not_leader"]))
                    return
                if not target_name or target_name == player.name:
                    return
                idx = next((i for i, m in enumerate(team["members"]) if m["name"] == target_name), -1)
                if idx < 0:
                    await self._send_text(player.ws, compact_json(["team_error", "member_not_found"]))
                    return
                team["members"].pop(idx)
                target = next((p for p in self._joined_players(self, player.room_id) if p.name == target_name), None)
                if target:
                    target.team_id = None
                    await self._send_text(target.ws, compact_json(["team_state", None]))
                    await self._send_text(target.ws, compact_json(["team_error", "kicked"]))
                log("team kick id=%s leader=%s target=%s", team["id"], player.name, target_name)
                await self._broadcast_team_state_locked(team)
                await self.broadcast_roster()
            return

        if command in ("team_approve", "team_reject"):
            if not player.joined:
                return
            if len(data) < 2 or not isinstance(data[1], str):
                return
            target_name = data[1].strip()[:24]
            async with self.lock:
                team = self._team_of(player)
                if not team or team.get("leaderName") != player.name:
                    await self._send_text(player.ws, compact_json(["team_error", "not_leader"]))
                    return
                pend = team.setdefault("pending", [])
                if target_name not in pend:
                    await self._send_text(player.ws, compact_json(["team_error", "member_not_found"]))
                    return
                if command == "team_reject":
                    pend.remove(target_name)
                    target = next((p for p in self._joined_players(self, player.room_id) if p.name == target_name), None)
                    if target:
                        await self._send_text(target.ws, compact_json(["team_error", "rejected"]))
                    await self._broadcast_team_state_locked(team)
                    return
                if len(team["members"]) >= self._team_max():
                    await self._send_text(player.ws, compact_json(["team_error", "full"]))
                    return
                target = next((p for p in self._joined_players(self, player.room_id) if p.name == target_name and not p.team_id), None)
                pend.remove(target_name)
                if not target:
                    await self._send_text(player.ws, compact_json(["team_error", "member_not_found"]))
                    await self._broadcast_team_state_locked(team)
                    return
                member = {"name": target.name, "id": target.id, "online": True, "offline_since": None}
                if target.coin_player_id:
                    member["coin_id"] = target.coin_player_id
                team["members"].append(member)
                target.team_id = team["id"]
                log("team approve id=%s leader=%s target=%s", team["id"], player.name, target.name)
                await self.broadcast_roster()
                await self._broadcast_team_state_locked(team)
            return

        if command == "team_join_approval":
            if not player.joined:
                return
            if len(data) < 2 or not isinstance(data[1], bool):
                return
            async with self.lock:
                team = self._team_of(player)
                if not team or team.get("leaderName") != player.name:
                    await self._send_text(player.ws, compact_json(["team_error", "not_leader"]))
                    return
                team["joinApproval"] = bool(data[1])
                if not team["joinApproval"]:
                    team["pending"] = []
                await self._broadcast_team_state_locked(team)
            return

        if command == "team_rename":
            if not player.joined:
                return
            if len(data) < 2 or not isinstance(data[1], str):
                return
            new_name = data[1].strip()
            async with self.lock:
                team = self._team_of(player)
                if not team or team.get("leaderName") != player.name:
                    await self._send_text(player.ws, compact_json(["team_error", "not_leader"]))
                    return
                if not TEAM_NAME_PATTERN.fullmatch(new_name):
                    await self._send_text(player.ws, compact_json(["team_error", "invalid_name"]))
                    return
                existing = self._team_by_name(new_name, int(team.get("roomId", 0)))
                if existing and existing["id"] != team["id"]:
                    await self._send_text(player.ws, compact_json(["team_error", "name_taken"]))
                    return
                if new_name != team["name"]:
                    old_name = team["name"]
                    team["name"] = new_name
                    log("team renamed id=%s %s -> %s by %s", team["id"], old_name, new_name, player.name)
                    await self.broadcast_roster()
                    await self._broadcast_team_state_locked(team)
                else:
                    await self._broadcast_team_state_locked(team)
            return

        if command == "team_base_set":
            if not player.joined:
                return
            async with self.lock:
                team = self._team_of(player)
                if not team or team.get("leaderName") != player.name:
                    await self._send_text(player.ws, compact_json(["team_error", "not_leader"]))
                    return
                now_epoch = time.time()
                last_set = float(team.get("baseSetAt") or 0.0)
                if last_set:
                    remain = TEAM_BASE_MOVE_COOLDOWN_S - (now_epoch - last_set)
                    if remain > 0:
                        await self._send_text(player.ws, compact_json(["team_error", "base_cooldown", int(math.ceil(remain))]))
                        return
                pos = player.position()
                if pos is None:
                    await self._send_text(player.ws, compact_json(["team_error", "no_position"]))
                    return
                team["base"] = {
                    "x": round(pos[0], 2),
                    "y": round(pos[1], 2),
                    "z": round(pos[2], 2),
                    "r": TEAM_BASE_RADIUS,
                }
                team["baseSetAt"] = now_epoch
                log("team base set id=%s at (%.1f, %.1f) by %s", team["id"], pos[0], pos[2], player.name)
                await self._broadcast_team_state_locked(team)
            return

        if command == "team_base_clear":
            if not player.joined:
                return
            async with self.lock:
                team = self._team_of(player)
                if not team or team.get("leaderName") != player.name:
                    await self._send_text(player.ws, compact_json(["team_error", "not_leader"]))
                    return
                if team.get("base") is not None:
                    team["base"] = None
                    log("team base cleared id=%s by %s", team["id"], player.name)
                    await self._broadcast_team_state_locked(team)
            return

        if command == "emote":
            if len(data) < 2:
                return
            try:
                emoji = int(data[1])
            except (TypeError, ValueError):
                return
            if emoji < 0 or emoji >= 4:
                return
            payload = compact_json(["emote", player.id, emoji])
            async with self.lock:
                for recipient in self._joined_players(self, player.room_id):
                    await self._send_text(recipient.ws, payload)
            return

    def _in_sword_cone(self, pos: list[float], fx: float, fz: float, tx: float, ty: float, tz: float,
                       radius: float = 0.45, *, heavy: bool = False) -> bool:
        dx = tx - pos[0]
        dz = tz - pos[2]
        dist = math.hypot(dx, dz)
        if dist > (HEAVY_RANGE_M if heavy else SWORD_RANGE_M) + radius:
            return False
        if abs(ty - pos[1]) > 2.6:
            return False
        # 贴身也要在前方，重叠、侧面和背后的目标均不命中。
        forward = dx * fx + dz * fz
        return forward > 0 and forward >= dist * ((HEAVY_COS if heavy else SWORD_COS) - 1e-12)

    async def _apply_sword_hits_locked(self, player: Player, pos: list[float], fx: float, fz: float,
                                       strike: int = 0, *, heavy: bool = False) -> None:
        """挥剑命中判定：同房间前方扇形的僵尸 / NPC / 其他玩家。"""
        rid = player.room_id
        room = self.rooms.get(rid) or self._room0
        hit_count = 0
        contacts = []
        # 僵尸（僵尸模式）
        for z in list(room.zombies):
            if z.get("dead") or z.get("hidden"):
                continue
            if not self._in_sword_cone(pos, fx, fz, z["x"], z["y"] + 0.7, z["z"], heavy=heavy):
                continue
            hit_count += 1
            before = z["hp"]
            await self._apply_zombie_damage_locked(room, z, SWORD_DAMAGE_ZOMBIE * (2 if heavy else 1), player.name)
            contacts.append([z["id"], before - z["hp"], z["hp"]])
            # 近身命中打断普通追击，保持下剑可及。重型、蓄力、腾空和冲刺有霸体。
            now = time.monotonic()
            if (z.get("dead") or z.get("type") == "tank" or z.get("leap_phase")
                    or z.get("dash_until", 0) > now or z.get("_stagger_ready", 0) > now):
                continue
            z["_stagger_until"] = now + (0.32 if heavy else 0.15)
            z["_stagger_ready"] = now + 0.72
            dx, dz = z["x"] - pos[0], z["z"] - pos[2]
            dist = math.hypot(dx, dz)
            push = min(0.38, 2.75 - dist)
            if push > 0 and dist > 0.001 and "_stairs" not in z:
                nx, nz = z["x"] + dx * push / dist, z["z"] + dz * push / dist
                if _nav_step_ok(z["x"], z["z"], nx, nz):
                    z["x"], z["z"] = nx, nz
        # 散步 NPC（自由漫游）
        if rid == ROOM_DEFAULT_ID:
            for n in list(self.npcs):
                if n.get("dead"):
                    continue
                if not self._in_sword_cone(pos, fx, fz, n["x"], n["y"] + 0.8, n["z"], heavy=heavy):
                    continue
                hit_count += 1
                await self._apply_npc_damage_locked(n, SWORD_DAMAGE_NPC * (2 if heavy else 1), player.name)
        # 其他玩家（同队豁免）
        for target in self._joined_players(self, rid):
            if target is player or target.hp <= 0:
                continue
            tpos = target.position()
            if tpos is None:
                continue
            if not self._in_sword_cone(pos, fx, fz, tpos[0], tpos[1] + 0.8, tpos[2], 0.35, heavy=heavy):
                continue
            if player.team_id and target.team_id == player.team_id:
                continue
            hit_count += 1
            payload = compact_json([
                "sword_hit", player.id, player.name, target.id, target.name, SWORD_DAMAGE_PLAYER * 3 // 2 if heavy else SWORD_DAMAGE_PLAYER,
            ])
            for q in self._joined_players(self, rid):
                await self._send_text(q.ws, payload)
            # 被砍的玩家立刻把仇恨/受击反馈同步到服务端血量
            log("sword hit %s -> %s", player.name, target.name)
        if hit_count:
            log("sword %s hit %s target(s) in room %s", player.name, hit_count, rid)
            await self._send_text(player.ws, compact_json(["sword_fx", "hit", hit_count, contacts, strike]))

    @staticmethod
    def _step_wave(entity: dict[str, Any], now: float) -> bool:
        motion = entity.get("_wave")
        if not motion:
            return False
        start, x, z, dx, dz = motion
        t = min(1.0, (now - start) / 0.30)
        if t >= 1:
            del entity["_wave"]
        if now - start > 0.65:  # 房间冻结或实体已经重生
            return False
        ease = t * (2 - t)
        entity["x"], entity["z"] = x + dx * ease, z + dz * ease
        entity["cur_speed"] = 0.0
        return True

    async def _wave_push(self, caster: Player, room: Room, origin: list[float], yaw: float) -> None:
        """起手后按出招点结算一次。击退不触发爆炸伤害。"""
        await asyncio.sleep(0.22)
        fx, fz = math.sin(yaw), math.cos(yaw)

        def impulse(x: float, y: float, z: float, power: float):
            dx, dz = x - origin[0], z - origin[2]
            dist = math.hypot(dx, dz)
            if (not 0.01 < dist <= WAVE_RANGE_M or abs(y - origin[1]) > 2.2
                    or dx * fx + dz * fz < dist * WAVE_COS):
                return None
            if _nav_line_walkable(origin[0], origin[2], x, z) < dist - 0.001:
                return None
            ux, uz = dx / dist, dz / dist
            length = power * (1 - 0.4 * dist / WAVE_RANGE_M)
            push = _nav_line_walkable(x, z, x + ux * length, z + uz * length)
            return (ux, uz, push) if push > 0.05 else None

        async with self.lock:
            if not caster.joined or self._room_of(caster) is not room or caster.hp <= 0:
                return
            now = time.monotonic()
            for mob in room.zombies + room.npcs:
                if mob.get("dead") or mob.get("hidden") or mob.get("leap_phase") == "leap":
                    continue
                hit = impulse(mob["x"], mob["y"], mob["z"], 1.25 if mob.get("type") == "tank" else 3.6)
                if not hit:
                    continue
                dx, dz, length = hit
                if "_stairs" in mob:
                    mob["_stagger_until"] = now + .6
                    continue
                mob["_wave"] = (now, mob["x"], mob["z"], dx * length, dz * length)
                mob["dash_until"] = 0
                mob["leap_phase"] = ""
            for other in self._joined_players(self, room.id):
                if (other is caster or other.hp <= 0 or other.car_mode
                        or (caster.team_id and other.team_id == caster.team_id)
                        or now - other.last_knockback < BLAST_KNOCKBACK_COOLDOWN_S):
                    continue
                pos = other.position()
                hit = impulse(*pos, 2.4) if pos else None
                if hit:
                    other.last_knockback = now
                    await self._send_text(other.ws, compact_json(["wave_push", *hit, 0.34]))

    async def _explode_later(self, thrower_id: int, target: list[float], duration: float) -> None:
        """鞭炮飞行结束后在爆炸点触发范围击退，向受影响玩家发送 knockback（不影响投掷者自己）。"""
        await asyncio.sleep(max(0.05, duration))
        async with self.lock:
            affected: list[str] = []
            thrower = next((p for p in self._joined_players(self) if p.id == thrower_id), None)
            thrower_name = thrower.name if thrower else ""
            blast_room = thrower.room_id if thrower else ROOM_DEFAULT_ID
            now = time.monotonic()
            for player in self._joined_players(self, blast_room):
                if player.id == thrower_id:
                    continue
                pos = player.position()
                if pos is None or player.ws.closed:
                    continue
                # 同一玩家 1 秒内只会被爆炸击退影响一次
                if now - player.last_knockback < BLAST_KNOCKBACK_COOLDOWN_S:
                    continue
                distance = math.dist(pos, target)
                if distance >= BLAST_RADIUS_M:
                    continue
                dx = pos[0] - target[0]
                dz = pos[2] - target[2]
                horizontal = math.hypot(dx, dz)
                if horizontal < 1e-3:
                    angle = secrets.randbelow(360) * math.pi / 180.0
                    dx, dz = math.cos(angle), math.sin(angle)
                else:
                    dx /= horizontal
                    dz /= horizontal
                push = BLAST_MAX_PUSH_M * (1.0 - distance / BLAST_RADIUS_M)
                if push < 0.05:
                    continue
                player.last_knockback = now
                await self._send_text(
                    player.ws,
                    compact_json(["knockback", round(dx, 4), round(dz, 4), round(push, 3), BLAST_PUSH_DURATION_S, thrower_name]),
                )
                affected.append(player.name)
            if blast_room == ROOM_DEFAULT_ID:
                for npc in self.npcs:
                    if npc.get("dead"):
                        continue
                    if math.dist((npc["x"], npc["y"], npc["z"]), target) >= BLAST_RADIUS_M:
                        continue
                    await self._apply_npc_damage_locked(npc, 25, thrower_name)
            await self._blast_room_entities_locked(blast_room, target, 25, thrower_name)
            if affected:
                log("blast at (%.1f, %.1f, %.1f) knocked: %s", target[0], target[1], target[2], ", ".join(affected))

    def schedule_blast(self, thrower_id: int, target: list[float], duration: float) -> None:
        task = asyncio.create_task(self._explode_later(thrower_id, target, duration))
        self.blast_tasks.add(task)
        task.add_done_callback(self.blast_tasks.discard)

    async def _send_defense_restart(self, player: Player) -> None:
        remaining = max(0, math.ceil((self.restart_at - time.monotonic()) * 1000))
        await self._send_text(player.ws, compact_json(["df_restart", remaining]))

    async def announce_restart(self, grace_ms: int = 120, announce_lead_ms: int | None = None,
                               *, site: web.TCPSite | None = None) -> None:
        """Keep the service available during the warning, then drain sockets with 1012."""
        players = self._joined_players(self)
        defenders = [p for p in players if self.rooms[p.room_id].mode_id == DefenseMode.id]
        if announce_lead_ms is None:
            announce_lead_ms = 10000 if defenders else 1200
        self.restart_at = time.monotonic() + announce_lead_ms / 1000
        if defenders:
            await asyncio.gather(*(self._send_defense_restart(player) for player in defenders))
        await asyncio.sleep(max(0, self.restart_at - time.monotonic() - 1.2))
        # Ordinary rooms keep their existing short service message.
        others = [p for p in self._joined_players(self) if self.rooms[p.room_id].mode_id != DefenseMode.id]
        if others:
            text = "即将更新，短时断连，请刷新或重启页面。"
            self._record_chat("system", "", text)
            notice = compact_json(["system_say", text])
            await asyncio.gather(*(self._send_text(p.ws, notice) for p in others))
        await asyncio.sleep(max(0, self.restart_at - time.monotonic()))
        if site is not None:
            await site.stop()
        payload = compact_json(["restart", grace_ms])
        targets = set(self.clients.keys()) | set(self.fun_listeners)
        for ws in list(targets):
            if not ws.closed:
                await self._send_text(ws, payload)
        if grace_ms > 0:
            await asyncio.sleep(grace_ms / 1000.0)
        for ws in list(targets):
            if not ws.closed:
                try:
                    await ws.close(code=1012, message=b"restart")
                except (ConnectionError, RuntimeError):
                    pass

    async def handle_fun(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=20)
        await ws.prepare(request)
        async with self.lock:
            self.fun_listeners.add(ws)
            await self._send_text(ws, compact_json(["hello", len(self._joined_players(self))]))
            log("fun listener connected from=%s total=%s", request.remote, len(self.fun_listeners))
        try:
            async for message in ws:
                if message.type in (WSMsgType.ERROR, WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED):
                    break
                # Listeners do not need to send anything.
        finally:
            async with self.lock:
                self.fun_listeners.discard(ws)
            if not ws.closed:
                await ws.close()
        return ws

    async def api_firecracker(self, request: web.Request) -> web.Response:
        try:
            body = await request.json()
            name = str(body.get("name", "")).strip()
        except (ValueError, AttributeError, TypeError):
            return web.json_response({"ok": False, "error": "bad_json"}, status=400)

        async with self.lock:
            player = self.find_by_name(name)
            if player is None:
                return web.json_response({"ok": False, "error": "not_joined"}, status=404)
            now = time.monotonic()
            if now - player.last_fire < 1.2:
                return web.json_response(
                    {"ok": False, "error": "cooldown", "retry_after": round(1.2 - (now - player.last_fire), 2)},
                    status=429,
                )
            player.last_fire = now
            variant = secrets.randbelow(4)
            position = player.position() or [None, None, None]
            event = ["firecracker", player.id, player.name, *position, variant]
            delivered = await self.broadcast_fun(event)
            self.last_event = {
                "at": time.time(),
                "id": player.id,
                "name": player.name,
                "variant": variant,
                "delivered": delivered,
            }
            log("firecracker %s (%s) -> %s listener(s)", player.name, player.id, delivered)
            return web.json_response({"ok": True, "delivered": delivered, "variant": variant, "id": player.id})

    async def api_throw(self, request: web.Request) -> web.Response:
        """Broadcast a thrown firecracker with its start/landing points and flight time."""
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise AttributeError
            name = str(body.get("name", "")).strip()
            start = finite_point(body.get("start"))
            target = finite_point(body.get("target"))
            duration = float(body.get("duration", 1.2))
        except (ValueError, TypeError, AttributeError):
            return web.json_response({"ok": False, "error": "bad_json"}, status=400)

        if start is None or target is None or not math.isfinite(duration):
            return web.json_response({"ok": False, "error": "bad_trajectory"}, status=400)
        duration = max(0.35, min(3.0, duration))

        async with self.lock:
            player = self.find_by_name(name)
            if player is None:
                return web.json_response({"ok": False, "error": "not_joined"}, status=404)
            if self._room_of(player).mode_id == "defense":
                return web.json_response({"ok": False, "error": "disabled"}, status=400)
            # 鞭炮限流：0.5 秒一个，避免瞬间大量事件导致卡顿。
            now = time.monotonic()
            if now - player.last_fire < THROW_COOLDOWN_S:
                return web.json_response(
                    {
                        "ok": False,
                        "error": "cooldown",
                        "retry_after": round(THROW_COOLDOWN_S - (now - player.last_fire), 2),
                    },
                    status=429,
                )
            player.last_fire = now
            variant = secrets.randbelow(4)
            event = ["throw", player.id, player.name, start, target, duration, variant]
            delivered = await self.broadcast_fun(event)
            self.last_event = {
                "kind": "throw",
                "at": time.time(),
                "id": player.id,
                "name": player.name,
                "start": start,
                "target": target,
                "duration": duration,
                "variant": variant,
                "delivered": delivered,
            }
            log("throw %s (%s) -> %s listener(s), %.2fs", player.name, player.id, delivered, duration)
            self.schedule_blast(player.id, target, duration)
            return web.json_response(
                {"ok": True, "delivered": delivered, "variant": variant, "id": player.id, "duration": duration}
            )

    async def api_spray(self, request: web.Request) -> web.Response:
        """Start, update or stop a player's continuous water-gun stream."""
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise AttributeError
            name = str(body.get("name", "")).strip()
            active = body.get("active")
            if not isinstance(active, bool):
                raise ValueError
            start = finite_point(body.get("start")) if active else None
            target = finite_point(body.get("target")) if active else None
        except (ValueError, TypeError, AttributeError):
            return web.json_response({"ok": False, "error": "bad_json"}, status=400)

        if active and (start is None or target is None):
            return web.json_response({"ok": False, "error": "bad_spray"}, status=400)

        async with self.lock:
            player = self.find_by_name(name)
            if player is None:
                return web.json_response({"ok": False, "error": "not_joined"}, status=404)
            result = await self._apply_spray_locked(player, active, start, target, via_ws=False)
            return web.json_response(
                {
                    "ok": True,
                    "delivered": result.get("delivered", 0),
                    "broadcast": result.get("broadcast", False),
                    "id": player.id,
                }
            )

    async def spray_watchdog(self) -> None:
        """Stop legacy HTTP streams whose client stopped heartbeating; WS streams
        are cleaned up when the player stops, leaves or disconnects."""
        while True:
            await asyncio.sleep(0.5)
            async with self.lock:
                now = time.monotonic()
                for player in self._joined_players(self):
                    if (
                        player.spray_start is not None
                        and not player.spray_ws
                        and now - player.spray_seen > 1.8
                    ):
                        self._reset_spray(player)
                        await self.broadcast_fun(["spray", player.id, player.name, False], room_id=player.room_id)
                        log("spray timeout %s (%s)", player.name, player.id)

    async def api_coin_status(self, request: web.Request) -> web.Response:
        async with self.lock:
            now = time.monotonic()
            return web.json_response(
                {
                    "ok": True,
                    "config": {
                        "maxActive": COIN_MAX_ACTIVE,
                        "spawnCycleSeconds": COIN_SPAWN_CYCLE_S,
                        "spawnRule": "max(1, floor(onlinePlayers / 3)) per 60s cycle",
                        "onlinePlayers": len(self._joined_players(self)),
                        "cycleQuota": self.coin_cycle_quota,
                        "cycleSpawned": self.coin_cycle_spawned,
                        "lifetimeMs": round(COIN_LIFETIME_S * 1000),
                        "pickupRadiusM": COIN_PICKUP_RADIUS_M,
                        "points": COIN_POINTS,
                        "anchorCount": len(COIN_ANCHORS),
                    },
                    "coins": [
                        {
                            "id": coin.id,
                            "x": coin.x,
                            "y": coin.y,
                            "z": coin.z,
                            "area": coin.area,
                            "remainingMs": max(0, round((coin.expires_at - now) * 1000)),
                        }
                        for coin in self.coins.values()
                    ],
                    "leaderboard": self._coin_leaderboard(),
                    "scores": [
                        {"name": record["name"], "score": record["score"]}
                        for record in self.coin_scores.values()
                    ],
                }
            )

    def _expire_defense_rooms_locked(self, now: float) -> None:
        for room in list(self.rooms.values()):
            if room.mode_id != DefenseMode.id:
                continue
            for ws, deadline in list(room.reservations.items()):
                if ws.closed or deadline <= now:
                    del room.reservations[ws]
                    player = self.clients.get(ws)
                    if player and room.owner_id == player.id:
                        room.owner_id = None
            for guest, deadline in list(room.kicked_until.items()):
                if deadline <= now:
                    del room.kicked_until[guest]
            if (room.empty_since is not None and not room.reservations
                    and now - room.empty_since >= ROOM_IDLE_DESTROY_S):
                del self.rooms[room.id]
                log("empty defense room removed id=%s", room.id)

    def _cancel_reservation_locked(self, ws: web.WebSocketResponse) -> None:
        for room in self.rooms.values():
            if room.reservations.pop(ws, None) is None:
                continue
            player = self.clients.get(ws)
            if player and room.owner_id == player.id and room.owner_guest == player.guest:
                # The original host abandoned map loading. A new connection
                # from the same browser can reclaim the room during the grace.
                room.owner_id = None
                room.owner_deadline = time.monotonic() + DEFENSE_OWNER_GRACE_S

    @staticmethod
    def _update_owner(room: Room, players: list[Player]) -> None:
        if not players:
            return
        owner = next((p for p in players if p.guest == room.owner_guest and p.id == room.owner_id), None)
        if owner is None:
            owner = next((p for p in players if p.guest == room.owner_guest), None)
        if owner is None:
            if room.owner_deadline is None or time.monotonic() < room.owner_deadline:
                return
            owner = players[0]
        room.owner_id, room.owner_name = owner.id, owner.name
        room.owner_guest = owner.guest
        room.owner_deadline = None

    async def _defense_members_locked(self, room: Room, players: list[Player] | None = None) -> None:
        if players is None:
            players = self._room_players(room.id)
        self._update_owner(room, players)
        # Entity spawns also refresh the roster. Do not send member controls
        # again unless the people, owner, names or visibility really changed.
        members = [(p.id, p.name) for p in players]
        state = (room.visibility, room.owner_id, members)
        if state == room.last_members:
            return
        room.last_members = state
        event = compact_json(["room_members", room.id, *state])
        for member in players:
            await self._send_text(member.ws, event)

    async def _manage_defense_locked(self, player: Player, data: list[Any]) -> None:
        room = self._room_of(player)
        if (not player.joined or room.mode_id != DefenseMode.id
                or room.owner_id != player.id or room.owner_guest != player.guest):
            await self._send_text(player.ws, compact_json(["room_error", "not_owner"]))
            return
        value = data[1] if len(data) == 2 else None
        if data[0] == "room_visibility":
            if type(value) is not bool:
                await self._send_text(player.ws, compact_json(["room_error", "invalid_visibility"]))
                return
            room.visibility = "public" if value else "private"
            room.last_members = None
            if not value:
                # Existing members may keep playing, but stale reservations
                # cannot admit anyone through a previously public listing.
                room.reservations.clear()
            await self._defense_members_locked(room)
            return
        target = next((p for p in self._room_players(room.id) if p.id == value), None)
        if type(value) is not int or target is None or target is player:
            await self._send_text(player.ws, compact_json(["room_error", "invalid_target"]))
            return
        # Suppress immediate automatic reconnection to this room only.
        if target.guest != room.owner_guest:
            room.kicked_until[target.guest] = time.monotonic() + 30
        await self._leave_live_locked(target)
        await self._send_text(target.ws, compact_json(["room_kicked", room.id]))

    def _join_error(self, room: Room, player: Player) -> str | None:
        if player.joined and player.room_id == room.id:
            return None
        # Admission and direct join must agree, even if privacy changed while
        # downloading the world. Hold a disconnected host's seat for reconnect.
        held = 0
        if room.mode_id == DefenseMode.id:
            owner = room.owner_guest == player.guest
            if room.kicked_until.get(player.guest, 0) > time.monotonic():
                return "kicked"
            if not owner and room.visibility != "public":
                return "private"
            if not owner and room.owner_id is None and (room.owner_deadline or 0) > time.monotonic():
                held = 1
        taken = len(self._room_players(room.id)) + len(room.reservations) - int(player.ws in room.reservations)
        return "full" if taken + held >= room.max_players else None

    async def _defense_lobby_locked(self, player: Player, data: list[Any]) -> bool:
        """守晶独立建房。预留席位仅绑定当前连接，不会提前让角色入场或推进波次。"""
        now = time.monotonic()
        command = data[0]
        self._expire_defense_rooms_locked(now)
        if command == "room_create" and len(data) >= 3 and data[2] == DefenseMode.id:
            if len(data) > 4 or (len(data) == 4 and type(data[3]) is not bool):
                await self._send_text(player.ws, compact_json(["room_error", "invalid_visibility"]))
                return True
            name = data[1].strip() if isinstance(data[1], str) else None
            if name is None or (name and not self._valid_name(name)):
                await self._send_text(player.ws, compact_json(["room_error", "invalid_name"]))
                return True
            if now - player.last_room_create < 2:
                await self._send_text(player.ws, compact_json(["room_error", "slow"]))
                return True
            if sum(r.mode_id == DefenseMode.id for r in self.rooms.values()) >= self._defense_max_rooms():
                await self._send_text(player.ws, compact_json(["room_error", "limit"]))
                return True
            rid = 100000 + secrets.randbelow(900000)
            while rid in self.rooms:
                rid = 100000 + secrets.randbelow(900000)
            room = Room(rid, name or f"守护高三楼 {rid}", DefenseMode.id, system=False,
                        owner_id=player.id, owner_name=player.name)
            room.owner_guest = player.guest
            room.owner_deadline = now + DEFENSE_SEAT_S
            if len(data) == 4 and not data[3]:
                room.visibility = "private"
            room.max_players = DEFENSE_CAPACITY
            room.unlimited = True  # Playtest economy for newly created defense rooms.
            room.empty_since = now
            self.rooms[rid] = room
            player.last_room_create = now
            event = ["room_created", rid, room.name]
            log("defense room created id=%s", rid)
        elif command == "room_join" and len(data) == 2 and type(data[1]) is int and data[1] >= 100000:
            room = self.rooms.get(data[1])
            if room is None or room.mode_id != DefenseMode.id:
                await self._send_text(player.ws, compact_json(["room_error", "not_found"]))
                return True
            error = self._join_error(room, player)
            if error:
                await self._send_text(player.ws, compact_json(["room_error", error]))
                return True
            event = ["room_hint", room.id]
        else:
            return False
        self._cancel_reservation_locked(player.ws)
        if not player.joined or player.room_id != room.id:
            room.reservations[player.ws] = now + DEFENSE_SEAT_S
            if room.owner_guest == player.guest and room.owner_deadline is not None:
                # The returning host may still need time to download the world.
                room.owner_id = player.id
                room.owner_deadline = room.reservations[player.ws]
        await self._send_text(player.ws, compact_json(event))
        return True

    def _room_info_payload(self, room: Room, guest: str = "") -> dict[str, Any]:
        mode = self._mode_of_room(room)
        return {
            "id": room.id,
            "name": room.name,
            "modeId": mode.id,
            "modeName": mode.name,
            # 在线数量 = 玩家 + 存活 NPC（不含僵尸）
            "online": len(self._joined_players(self, room.id)) + sum(1 for n in room.npcs if not n.get("dead")),
            "max": room.max_players,
            "loading": len(room.reservations),
            "system": room.system,
            "visibility": room.visibility,
            "owner": room.owner_name,
            "ownerId": room.owner_id,
            "isOwner": bool(guest and guest == room.owner_guest),
            "info": mode.info(self, room),
        }

    def _rooms_list_payload(self, guest: str = "") -> list[dict[str, Any]]:
        return [self._room_info_payload(room, guest) for room in self.rooms.values()]

    async def api_rooms(self, request: web.Request) -> web.Response:
        async with self.lock:
            return web.json_response({
                "ok": True,
                "roomsEnabled": USER_ROOMS_ENABLED,
                "defenseRoomsEnabled": True,
                "defenseMaxRooms": self._defense_max_rooms(),
                "rooms": self._rooms_list_payload(_defense_guest(request)),
            }, headers={"Cache-Control": "private, no-store"})

    async def _handle_room_command(self, player: Player, data: list[Any]) -> None:
        """用户自建房指令（架构预留，受 USER_ROOMS_ENABLED 开关控制）。"""
        command = data[0]
        async with self.lock:
            if command == "room_create":
                if not USER_ROOMS_ENABLED:
                    await self._send_text(player.ws, compact_json(["room_error", "disabled"]))
                    return
                name = data[1].strip()[:16] if len(data) > 1 and isinstance(data[1], str) else ""
                if not name:
                    await self._send_text(player.ws, compact_json(["room_error", "invalid_name"]))
                    return
                rid = max(self.rooms.keys()) + 1
                room = Room(rid, name, "free", system=False, owner_id=player.id, owner_name=player.name)
                self.rooms[rid] = room
                log("room created id=%s name=%s owner=%s", rid, name, player.name)
                await self._send_text(player.ws, compact_json(["room_created", rid, name]))
                return
            if command == "room_join":
                try:
                    rid = int(data[1])
                except (TypeError, ValueError, IndexError):
                    return
                if rid not in self.rooms:
                    await self._send_text(player.ws, compact_json(["room_error", "not_found"]))
                    return
                # 客户端收到 room_hint 后自行 leave + join(roomId) 完成切换
                await self._send_text(player.ws, compact_json(["room_hint", rid]))
                return
            if command == "room_leave":
                await self._send_text(player.ws, compact_json(["room_hint", ROOM_DEFAULT_ID]))
                return

    async def api_status(self, request: web.Request) -> web.Response:
        async with self.lock:
            return web.json_response(
                {
                    "ok": True,
                    "players": [
                        {
                            "id": player.id,
                            "name": player.name,
                            "color": player.color,
                            "uniform": player.uniform,
                            "room": player.room_id,
                            "position": player.position(),
                        }
                        for player in self._joined_players(self)
                    ],
                    "rooms": self._rooms_list_payload(),
                    "sprays": [
                        player.name for player in self._joined_players(self) if player.spray_start is not None
                    ],
                    "fun_listeners": len(self.fun_listeners),
                    "gas_segments": len(self.gas_segments),
                    "last_event": self.last_event,
                }
            )


async def index(request: web.Request) -> web.StreamResponse:
    response = web.FileResponse(SITE_DIR / "index.html", headers={"Cache-Control": "no-store"})
    _defense_guest(request, response)
    return response


async def admin_page(_: web.Request) -> web.StreamResponse:
    return web.FileResponse(SITE_DIR / "admin.html", headers={"Cache-Control": "no-store"})


def _server_env() -> str:
    """服务器环境：test（测试服）/ prod（正式服）。优先级：环境变量 CAMPUS_ENV > 标记文件 TEST_SERVER。"""
    env = os.environ.get("CAMPUS_ENV", "").strip().lower()
    if env in ("test", "prod"):
        return env
    try:
        if TEST_SERVER_MARKER.exists():
            return "test"
    except OSError:
        pass
    return "prod"


# Classic scripts in dependency order. One request makes a failed download
# retryable without registering a second set of controls or socket handlers.
DEFENSE_MODULES = (
    "audio", "dial", "cast", "brief", "creatures", "view", "art", "map", "rifts",
    "intel", "recoil", "ui", "store", "platforms", "interact", "decals",
    "defense", "menu", "restart",
)


@lru_cache(maxsize=1)
def defense_bundle():
    files = [SITE_DIR / ("defense.js" if name == "defense" else f"defense-{name}.js")
             for name in DEFENSE_MODULES]
    return b"\n;\n".join(path.read_bytes() for path in files)


@lru_cache(maxsize=1)
def game_assets():
    # Count published file sizes, including the already compressed campus,
    # excluding historical recordings, admin, support and runtime API data.
    entry = (SITE_DIR / "index.html").read_text(encoding="utf-8")
    shared = {"index.html", "mode-cover.webp", "mob-marker.svg"}
    shared.update(re.findall(r'"/?([a-z0-9-]+\.js)"', entry))
    shared.discard("deploy-config.js")  # Runtime configuration, not a static asset.
    models = {"large/" + name for name in re.findall(r'/local-assets/([a-z0-9-]+\.glb)', entry)}
    shared.update(models)
    bell = (SITE_DIR / "school-bell.js").read_text(encoding="utf-8")
    shared.update(re.findall(r'/(audio/[a-z0-9-]+\.m4a)', bell))
    shared.update(re.findall(r'/(audio/[a-z0-9-]+\.wav)', entry))
    bundle = defense_bundle()
    extra = set(re.findall(r'/(audio/[a-z0-9-]+\.(?:wav|m4a))', bundle.decode("utf-8")))
    extra.add("defense-portraits.webp")
    return {
        "base": sum((SITE_DIR / name).stat().st_size for name in shared),
        "models": {Path(name).stem.split("-")[0]: (SITE_DIR / name).stat().st_size for name in models},
        "extra": len(bundle) + sum((SITE_DIR / name).stat().st_size for name in extra),
        "digest": hashlib.sha256(bundle).hexdigest()[:16],
    }


async def defense_script(request: web.Request) -> web.Response:
    if request.query.get("v") != game_assets()["digest"]:
        raise web.HTTPNotFound()
    response = web.Response(body=defense_bundle(), content_type="application/javascript",
                            headers={"Cache-Control": "public, max-age=31536000, immutable",
                                     "Vary": "Accept-Encoding"})
    response.enable_compression()
    return response


async def deploy_config(_: web.Request) -> web.Response:
    """运行期本地配置（OSS 签名地址等），不进 Git 仓库。"""
    payload = {"ossUrls": PUBLIC_ASSET_URLS, "version": _game_version(), "env": _server_env(),
               "assets": game_assets()}
    return web.Response(
        text="window.__DEPLOY_CONFIG__=" + json.dumps(payload, ensure_ascii=False) + ";",
        content_type="application/javascript",
        headers={"Cache-Control": "no-store"},
    )


async def campus_model(_: web.Request) -> web.StreamResponse:
    """site/campus-*.glb is stored gzip-compressed; tell the browser to decode it."""
    return web.FileResponse(
        SITE_DIR / "large" / "campus-29745ccb16c05480.glb",
        headers={
            "Content-Type": "application/octet-stream",
            "Content-Encoding": "gzip",
            "Vary": "Accept-Encoding",
        },
    )


async def car_model(_: web.Request) -> web.StreamResponse:
    return web.FileResponse(
        SITE_DIR / "large" / "car-benchi.glb",
        headers={
            "Content-Type": "model/gltf-binary",
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    )


async def ice_shield_model(_: web.Request) -> web.StreamResponse:
    return web.FileResponse(
        SITE_DIR / "large" / "ice-shield.glb",
        headers={
            "Content-Type": "model/gltf-binary",
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    )


async def action_audio(_: web.Request) -> web.StreamResponse:
    return web.FileResponse(
        SITE_DIR / "audio" / "action-c93247f6d3a11eb3.wav",
        headers={"Content-Type": "audio/wav", "Cache-Control": "public, max-age=31536000, immutable"},
    )


async def school_bell_audio(_: web.Request) -> web.StreamResponse:
    return web.FileResponse(
        SITE_DIR / "audio" / "jianyue-march-15s.m4a",
        headers={
            "Content-Type": "audio/mp4",
            "Cache-Control": "public, max-age=86400",
        },
    )


def make_app() -> web.Application:
    hub = CampusHub()

    @web.middleware
    async def big_assets_via_oss(request: web.Request, handler: Any) -> web.StreamResponse:
        if request.method in ("GET", "HEAD"):
            target = PUBLIC_ASSET_URLS.get(request.path)
            if target is None and TOUR_ASSET_URL and TOUR_ASSET_PATTERN.match(request.path):
                target = TOUR_ASSET_URL
            if target and not is_local_or_lan_client(request):
                raise web.HTTPFound(target)
        return await handler(request)

    @web.middleware
    async def no_cache_for_code(request: web.Request, handler: Any) -> web.StreamResponse:
        response = await handler(request)
        if request.path == "/" or request.path.endswith((".html", ".js")):
            response.headers["Cache-Control"] = "no-cache"
        return response

    app = web.Application(middlewares=[big_assets_via_oss, no_cache_for_code])
    app["hub"] = hub
    app.router.add_get("/", index)
    app.router.add_get("/deploy-config.js", deploy_config)
    app.router.add_get("/defense-pack.js", defense_script)
    app.router.add_get("/campus/ws", hub.handle_ws)
    app.router.add_get("/campus/live", hub.handle_live)
    app.router.add_get("/campus/fun", hub.handle_fun)
    app.router.add_post("/api/firecracker", hub.api_firecracker)
    app.router.add_post("/api/throw", hub.api_throw)
    app.router.add_post("/api/spray", hub.api_spray)
    app.router.add_get("/api/fun/status", hub.api_status)
    app.router.add_get("/api/coin/status", hub.api_coin_status)
    app.router.add_get("/api/schedule", hub.api_schedule)
    app.router.add_get("/api/teams", hub.api_teams)
    app.router.add_get("/api/rooms", hub.api_rooms)
    app.router.add_get("/admin", admin_page)
    app.router.add_get("/admin/", admin_page)
    app.router.add_get("/api/admin/status", hub.api_admin_status)
    app.router.add_post("/api/admin/login", hub.api_admin_login)
    app.router.add_post("/api/admin/change-password", hub.api_admin_change_password)
    app.router.add_post("/api/admin/logout", hub.api_admin_logout)
    app.router.add_get("/api/admin/online-history", hub.api_admin_online_history)
    app.router.add_get("/api/admin/players", hub.api_admin_players)
    app.router.add_get("/api/admin/chat", hub.api_admin_chat)
    app.router.add_post("/api/admin/kick", hub.api_admin_kick)
    app.router.add_post("/api/admin/announce", hub.api_admin_announce)
    app.router.add_post("/api/admin/npc", hub.api_admin_npc)
    app.router.add_post("/api/admin/npc-weights", hub.api_admin_npc_weights)
    app.router.add_post("/api/admin/team-max", hub.api_admin_team_max)
    app.router.add_post("/api/admin/defense-max-rooms", hub.api_admin_defense_max_rooms)
    app.router.add_post("/api/admin/zombie-config", hub.api_admin_zombie_config)
    app.router.add_get("/local-assets/campus-29745ccb16c05480.glb", campus_model)
    app.router.add_get("/local-assets/car-benchi.glb", car_model)
    app.router.add_get("/local-assets/ice-shield.glb", ice_shield_model)
    app.router.add_get("/local-assets/action-c93247f6d3a11eb3.wav", action_audio)
    app.router.add_get("/audio/jianyue-march-15s.m4a", school_bell_audio)

    async def start_background_tasks(application: web.Application) -> None:
        application["spray_watchdog"] = asyncio.create_task(hub.spray_watchdog())
        application["coin_loop"] = asyncio.create_task(hub.coin_loop())
        application["gas_loop"] = asyncio.create_task(hub.gas_loop())
        application["schedule_loop"] = asyncio.create_task(hub.schedule_loop())
        application["npc_loop"] = asyncio.create_task(hub.npc_loop())
        application["team_loop"] = asyncio.create_task(hub._team_loop())
        application["mode_loop"] = asyncio.create_task(hub.mode_loop())
        application["online_history"] = asyncio.create_task(hub.online_history_loop())

    async def stop_background_tasks(application: web.Application) -> None:
        for key in ("spray_watchdog", "coin_loop", "gas_loop", "schedule_loop", "npc_loop", "team_loop", "mode_loop", "online_history"):
            task = application.get(key)
            if task is not None:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass

    app.on_startup.append(start_background_tasks)
    app.on_cleanup.append(stop_background_tasks)
    app.router.add_static("/", SITE_DIR)
    return app


async def serve(host: str, port: int) -> None:
    app = make_app()
    hub: CampusHub = app["hub"]
    runner = web.AppRunner(app, access_log=None, shutdown_timeout=2.0)
    await runner.setup()
    site = web.TCPSite(runner, host, port)
    await site.start()
    log("Serving %s at http://%s:%s/", SITE_DIR, host, port)

    loop = asyncio.get_running_loop()
    stop_event = asyncio.Event()
    restarting = False

    async def graceful_restart() -> None:
        nonlocal restarting
        if restarting:
            return
        restarting = True
        log("graceful restart requested; notifying clients")
        try:
            await hub.announce_restart(120, site=site)
        except Exception as exc:
            log("announce_restart error: %r", exc)
        stop_event.set()

    def request_restart(*_args: Any) -> None:
        if not stop_event.is_set():
            loop.create_task(graceful_restart())

    for sig in (getattr(signal, "SIGTERM", None), getattr(signal, "SIGINT", None)):
        if sig is None:
            continue
        try:
            loop.add_signal_handler(sig, request_restart)
        except (NotImplementedError, RuntimeError, ValueError):
            try:
                signal.signal(sig, lambda *_args: loop.call_soon_threadsafe(request_restart))
            except (ValueError, OSError):
                pass

    await stop_event.wait()
    try:
        await asyncio.wait_for(runner.cleanup(), timeout=3.0)
    except Exception:
        pass
    log("myschool stopped gracefully")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0", help="Listen address (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=4173, help="Listen port (default: 4173)")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(serve(args.host, args.port))


if __name__ == "__main__":
    main()
