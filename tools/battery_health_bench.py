#!/usr/bin/env python3
"""How long do a dashboard publish and a battery export take on a big database?

Builds a synthetic tracker database in a temporary folder and times the parts
of Wattson that read it. Never opens the real database.

Usage:
    python tools/battery_health_bench.py               # 65,000 and 500,000 snapshots
    python tools/battery_health_bench.py --snapshots 20000

WATTSON_CODE=/path/to/another/checkout times that version instead.
"""
import argparse
from contextlib import redirect_stdout
from datetime import datetime, timedelta
import io
import math
import os
from pathlib import Path
import random
import statistics
import sys
import tempfile
import time

PER_DAY = 456  # a poll about every three minutes: 500,000 in three years


def build(db, tz, snapshots, seed=1):
    """Two half-hour drives a day, a nightly charge, naps between them."""
    rng = random.Random(seed)
    days = max(1, snapshots // PER_DAY)
    start = datetime.now(tz).replace(hour=0, minute=0, second=0, microsecond=0)
    start -= timedelta(days=days - 1)
    now = time.time()
    rows, weather, trips, drains = [], [], [], []
    soc, odometer, sync, last_end = 80.0, 1_000_000.0, 0, None
    for d in range(days):
        day = start + timedelta(days=d)
        temp = 60 - 20 * math.cos(2 * math.pi * (day.timetuple().tm_yday - 20) / 365)
        capacity = 90.4 - 0.04 * (70 - temp) - 0.002 * d + rng.gauss(0, 0.2)
        for hour in range(24):
            weather.append((day.date().isoformat(), hour, 41.2, -98.8, temp))
        for i in range(PER_DAY):
            ts = int(day.timestamp()) + i * 86400 // PER_DAY
            if ts > now:
                break
            hour = i * 24 / PER_DAY
            driving = 8 <= hour < 8.5 or 17 <= hour < 17.5
            charging = 1 <= hour < 4
            asleep = not (driving or charging) and int(hour) % 3 != 0
            if driving:
                soc, odometer = soc - 0.6, odometer + 1500
            if charging:
                soc = min(80.0, soc + 0.3)
            if not asleep:
                sync = ts
            rows.append((ts, soc, round(capacity, 2), round(soc * 3.2), odometer,
                         "D" if driving else "P", int(not asleep), sync,
                         "charging_active" if charging else "charging_ready",
                         41.23, -98.77, "Home"))
        for hour in (8, 17):
            begin = int(day.timestamp()) + hour * 3600
            if begin + 1800 > now:
                break
            trips.append((begin, begin + 1800, 9.3, 3.0, 320.0, temp))
            if last_end:
                drains.append((last_end, begin, (begin - last_end) / 3600, 80, 79.5,
                               0.4, 40, last_end, begin, 0.5, 0, 0, 1, 0))
            last_end = begin + 1800
    with db.connect() as con:
        con.executemany(
            "INSERT INTO snapshots (ts, soc, capacity_kwh, range_mi, odometer, gear,"
            " cloud_online, cloud_sync_ts, charger_state, lat, lon, geo_label)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", rows)
        con.executemany("INSERT INTO weather_cache VALUES (?,?,?,?,?)", weather)
        con.executemany("INSERT INTO trips (start_ts, end_ts, miles, kwh_used,"
                        " wh_per_mi, temp_f) VALUES (?,?,?,?,?,?)", trips)
        con.executemany(
            "INSERT INTO drains (sleep_ts, wake_ts, hours, soc_start, soc_end,"
            " kwh_lost, watts_avg, anchor_start_ts, anchor_end_ts, pct_per_day,"
            " plugged_in, approx, measured, open_span)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", drains)
    return len(rows), rows[-1]


def add_poll(db, last):
    """One more poll, as before every real publish."""
    row = (last[0] + 60,) + last[1:]
    with db.connect() as con:
        con.execute(
            "INSERT INTO snapshots (ts, soc, capacity_kwh, range_mi, odometer, gear,"
            " cloud_online, cloud_sync_ts, charger_state, lat, lon, geo_label)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", row)
    return row


def timed(task, runs, before=lambda: None):
    times = []
    for _ in range(runs):
        before()
        start = time.perf_counter()
        with redirect_stdout(io.StringIO()):
            task()
        times.append(time.perf_counter() - start)
    return statistics.median(times)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--snapshots", type=int, action="append")
    p.add_argument("--runs", type=int, default=3)
    args = p.parse_args(argv)
    sys.path.insert(0, os.environ.get("WATTSON_CODE")
                    or str(Path(__file__).resolve().parent.parent))
    # Set before anything imports config, so no real file is ever touched.
    os.environ["WATTSON_GAS_PRICE"] = "4"
    with tempfile.TemporaryDirectory() as root:
        for name in ("HOME", "WATTSON_DATA_DIR", "WATTSON_STATE_DIR"):
            os.environ[name] = root
        import battery_health
        import db
        import report
        from config import LOCAL_TZ
        from studio import export as studio_export
        root = Path(root)
        report.REPORT_PATH = root / "www" / "rivian-dashboard.html"
        report.TOKENS_PATH = root / "no-tokens"
        studio_export.write_maps = lambda *a: None
        print("| Snapshots | First publish | Publish after a poll | Export |")
        print("| ---: | ---: | ---: | ---: |")
        for n in args.snapshots or [65_000, 500_000]:
            path = root / f"{n}.db"
            db.DB_PATH = path
            db.init()
            rows, last = build(db, LOCAL_TZ, n)

            def poll():
                nonlocal last
                last = add_poll(db, last)

            first = timed(report.generate, 1)
            publish = timed(report.generate, args.runs, poll)
            export = timed(lambda: battery_health.export_from_db(path), args.runs)
            print(f"| {rows:,} | {first:.2f} s | {publish:.2f} s | {export:.3f} s |",
                  flush=True)


if __name__ == "__main__":
    main()
