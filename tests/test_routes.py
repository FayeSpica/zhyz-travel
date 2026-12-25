"""Static navigation and wave routing contracts for the defense map."""

import hashlib
import json
import math
from pathlib import Path
import re
import unittest

from server import app, defense as df
from server.defense_routes import ROADS, active_routes


class RouteTests(unittest.TestCase):
    def test_defense_pack_is_optional_and_sizes_match_published_files(self):
        site = app.SITE_DIR
        entry = (site / "index.html").read_text(encoding="utf-8")
        self.assertNotRegex(entry, r'(?:src=|url\()["\']/?defense')
        self.assertNotIn("loadGuns", (site / "action-audio.js").read_text(encoding="utf-8"))
        bundle = app.defense_bundle()
        files = list(site.glob("defense*.js"))
        self.assertEqual(len(files), len(app.DEFENSE_MODULES))
        for path in files:
            self.assertEqual(bundle.count(path.read_bytes()), 1, path.name)
        assets = app.game_assets()
        self.assertEqual(assets["digest"], hashlib.sha256(bundle).hexdigest()[:16])
        audio = site / "audio"
        extra = [site / "defense-portraits.webp", *audio.glob("turrets-*.wav"),
                 *audio.glob("defense-*.wav"), audio / "dispatch-c60579e60bd16928.m4a"]
        self.assertEqual(assets["extra"], len(bundle) + sum(p.stat().st_size for p in extra))
        shared = [site / "index.html", site / "mode-cover.webp", site / "mob-marker.svg",
                  *site.glob("large/*.glb"), *audio.glob("action-*.wav"), *audio.glob("jianyue-*.m4a")]
        shared.extend(p for p in site.glob("*.js") if not p.name.startswith("defense"))
        self.assertEqual(assets["base"], sum(p.stat().st_size for p in shared))

    def test_radio_covers_wave_plans_and_countdown(self):
        site = Path(__file__).resolve().parents[1] / "site"
        script = (site / "defense-brief.js").read_text(encoding="utf-8")
        cues = json.loads(re.search(r"const regions\s*=\s*(\{.*?\});", script, re.S)[1])
        filename = re.search(r"/audio/(dispatch-([0-9a-f]{16})\.m4a)", script)
        audio = (site / "audio" / filename[1]).read_bytes()
        self.assertEqual(hashlib.sha256(audio).hexdigest()[:16], filename[2])

        plans = {"".join(map(str, active_routes(wave))) for wave in range(1, 102)}
        digits = {f"count{n}" for n in range(1, 11)}
        self.assertEqual(set(cues), plans | digits | {"brief"})
        end = 0
        for key, (offset, duration) in sorted(cues.items(), key=lambda item: item[1][0]):
            self.assertGreaterEqual(offset, end, key)
            self.assertGreater(duration, 0, key)
            if key != "brief":
                # Leave headroom before the next second or the ten-second countdown.
                self.assertLess(duration, 0.85 if key in digits else 4.55, key)
            end = offset + duration

    def test_nav_clearance(self):
        self.assertIsNotNone(app._NAV_GRID)
        self.assertEqual(len(ROADS), 6)
        for lane, road in enumerate(ROADS):
            self.assertEqual(road[0], ROADS[lane % 3][0])
            self.assertEqual(road[-3:], ROADS[0][-3:])
            # The baked nav grid is outdoors only, ending at the foot of the arch steps.
            radius = 0.45 if lane < 3 else 0.8
            for a, b in zip(road, road[1:-2]):
                steps = math.ceil(math.dist(a, b) * 10)
                self.assertGreater(steps, 0)
                for j in range(steps + 1):
                    x, _, z = (round(u + (v - u) * j / steps, 2) for u, v in zip(a, b))
                    for dx, dz in ((0, 0), (radius, 0), (-radius, 0), (0, radius), (0, -radius)):
                        self.assertTrue(app._nav_walkable(x + dx, z + dz), (lane, x + dx, z + dz))

    def test_wave_preview_matches_spawn(self):
        self.assertEqual(active_routes(0), (0, 1, 2))
        self.assertEqual(active_routes(1), (0, 1, 2))
        self.assertEqual(df.WAVES, (18, 24, 30, 36, 44))
        previous = set()
        for wave in range(1, 32):
            count = df.wave_size(wave)
            seen = set()
            for i in range(count):
                boss = not wave % 5 and i == count - 1
                if boss or i < 3:
                    gate = 0
                elif i >= count // 2 and i % 3 == 0:
                    gate = 1
                else:
                    gate = 2 if i % 2 else 0
                kind, lane = df.wave_entry(wave, i, i)
                self.assertEqual(kind == "brood", boss)
                if i in df.rift_schedule(wave):
                    self.assertIn(lane, active_routes(wave))
                    continue
                self.assertEqual(lane % 3, gate)
                if wave == 1 and i < 3:
                    self.assertEqual(lane, 0)
                if boss:
                    self.assertEqual(lane, active_routes(wave)[0])
                seen.add(lane)
            self.assertEqual(seen, set(active_routes(wave)))
            self.assertNotEqual(seen, previous)
            previous = seen
