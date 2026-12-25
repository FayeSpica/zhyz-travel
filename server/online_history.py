"""Aggregate player counts only. Run SQLite work off the simulation loop."""
from contextlib import closing
from pathlib import Path
import sqlite3

FILE = Path(__file__).with_name("online.sqlite3")
PERIOD = 30
RETENTION = 30 * 86400
RANGES = {"1h": 3600, "6h": 21600, "24h": 86400, "7d": 604800, "30d": RETENTION}


def _open():
    db = sqlite3.connect(FILE, timeout=2)
    db.execute("CREATE TABLE IF NOT EXISTS counts (ts INTEGER PRIMARY KEY, free INTEGER, "
               "jiangshi INTEGER, defense INTEGER)")
    return db


def record(now, counts):
    with closing(_open()) as db, db:
        db.execute("INSERT OR REPLACE INTO counts VALUES (?, ?, ?, ?)", (now, *counts))
        db.execute("DELETE FROM counts WHERE ts < ?", (now - RETENTION,))


def query(start, end):
    # Bound chart size. For each interval pick all three counts from the same
    # peak sample, resolving ties in favour of the most recent sample.
    interval = next(i for i in (30, 60, 300, 1800, 7200) if end - start <= i * 480)
    with closing(_open()) as db:
        rows = db.execute("""
            WITH samples AS (
                SELECT ts, free, jiangshi, defense,
                    ROW_NUMBER() OVER (PARTITION BY ts / ? ORDER BY free+jiangshi+defense DESC, ts DESC) AS rank
                FROM counts WHERE ts BETWEEN ? AND ?
            )
            SELECT ts,free,jiangshi,defense FROM samples WHERE rank=1 ORDER BY ts
        """, (interval, start, end)).fetchall()
    return {"start": start, "end": end, "interval": interval, "points": rows}
