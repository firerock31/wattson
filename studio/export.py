"""Wattson Studio: publish the interactive dashboard beside Wattson Classic.

report.generate() calls publish() after every dashboard build, so Studio
shows the same data as Classic. publish() copies the files in studio/web
into the dashboard folder (index.html and its scripts), writes
telemetry.json from the tracker database, and makes sure every day in the
activity window has its map. The database is opened read-only.

telemetry.json holds trip and charging history, so it must be served behind
the same login as the rest of the dashboard (web/nginx.conf does this).
"""
from __future__ import annotations

from collections import defaultdict
from contextlib import closing
from datetime import datetime
import json
import math
import os
from pathlib import Path
import sqlite3
import tempfile

HERE = Path(__file__).resolve().parent
WEB = HERE / "web"
CORNERS = ("fl", "fr", "rl", "rr")
# Drives, daily totals and charging span the whole history; the battery
# chart and route maps (most of telemetry.json's size, and the day map
# images) keep to the last WINDOW_DAYS.
WINDOW_DAYS = 30
# Readings this long before the chart window are read too, so the first
# reading in it can be checked against its neighbour (readings.py).
GLITCH_MARGIN_S = 30 * 60


def empty_state():
    return dict(mode="live", snapshot={}, tires={}, tire_ts=None, flags={},
                series=[], trips=[], charges=[], drain=None, route=None,
                efficiency=None, maps={}, errands=[], battery_health=None)


def map_days(trips, tz, since=None):
    """Project each day's routes onto the same canvas as its day map.

    Uses the Mercator extent and pixel padding of report._trip_map_parts,
    so the routes Studio draws line up with the map image underneath.
    Drives that start before `since` keep their day but lose their path:
    route maps (and day map images) cover only the recent window.
    Returns ({day: [width, height]}, {day: [trips with a path]}).
    """
    groups = defaultdict(list)
    raw_days = defaultdict(list)
    for trip in trips:
        day = datetime.fromtimestamp(trip["start_ts"], tz).date().isoformat()
        trip["day"] = day
        raw = trip.pop("path", None)
        if since is not None and trip["start_ts"] < since:
            continue
        try:
            points = json.loads(raw) if raw else []
        except (ValueError, TypeError):
            continue
        if not isinstance(points, list):
            continue
        projected = []
        for point in points:
            if not isinstance(point, list) or len(point) < 2:
                continue
            lat, lon = point[:2]
            if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (lat, lon)):
                continue
            if abs(lat) > 90 or abs(lon) > 180:
                continue
            radians = math.radians(max(-85.0511, min(85.0511, lat)))
            projected.append(((lon + 180) / 360, (1 - math.asinh(math.tan(radians)) / math.pi) / 2))
        if len(projected) >= 2:
            groups[day].append((trip, projected))
            raw_days[day].append(dict(trip, path=raw))
    maps = {}
    for day, routes in groups.items():
        xs, ys = zip(*(pt for _, pts in routes for pt in pts))
        dx, dy = max(xs) - min(xs), max(ys) - min(ys)
        scale = 256
        for zoom in range(16, -1, -1):
            scale = 256 * 2 ** zoom
            if dx * scale <= 784 and dy * scale <= 344:
                break
        px, py = max(48, (620 - dx * scale) / 2), max(48, (420 - dy * scale) / 2)
        left, top = math.floor(min(xs) * scale - px), math.floor(min(ys) * scale - py)
        maps[day] = [math.ceil(max(xs) * scale + px) - left, math.ceil(max(ys) * scale + py) - top]
        for trip, pts in routes:
            trip["trace"] = [[round(x * scale - left, 1), round(y * scale - top, 1)] for x, y in pts]
    return maps, raw_days


def gas_prices(fallback):
    """A day's gas price from what Wattson has saved, never the network:
    gasprice.saved_price (the day's entry, else its EIA week, else the
    latest saved price), as Classic prices the same day."""
    try:
        import gasprice
        hist, weeks = gasprice._load_history(), gasprice._load_eia().get("weeks")
        return lambda day: round(gasprice.saved_price(day, fallback, hist, weeks), 3)
    except Exception:
        return lambda day: fallback


_NOT_COMPUTED = object()


def battery_verdict(db, result):
    """Classic's Battery health verdict, or None when it has nothing to say."""
    import battery_health
    if result is _NOT_COMPUTED:
        try:
            result = battery_health.analyze(battery_health.load(db))
        except sqlite3.Error:  # a database from before the columns it needs
            return None
    return result and dict(verdict=battery_health.headline(result),
                           confidence=result["confidence"],
                           change_pct=round(result["change_pct"], 1),
                           note=battery_health.explain(result)[0],
                           software=battery_health.software_note(result),
                           shifts=battery_health.shift_notes(result))


def read_tracker(path, now, health=_NOT_COMPUTED):
    """Read Studio's data in one consistent, read-only transaction.

    Returns (state, day_paths). Optional columns read as null, so older
    Wattson databases still load.
    """
    from config import LOCAL_TZ
    from readings import drop_glitches, latest_reading
    from report import (CHARGE_TARGET_PCT, GAS_COMPARISON_KIND, GAS_COMPARISON_MPG, GAS_PRICE_FALLBACK,
                        HOME_KWH_RATE, _is_home, _live_charge, _session_miles)

    state = empty_state()
    day_paths = {}
    with closing(sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}

        def rows(table, columns, tail, params=()):
            if table not in tables:
                return []
            schema = {r[1] for r in db.execute(f"PRAGMA table_info({table})")}
            fields = ", ".join(c if c in schema else f"NULL AS {c}" for c in columns.split())
            return [dict(r) for r in db.execute(f"SELECT {fields} FROM {table} {tail}", params)]

        snapshots = rows("snapshots", "ts soc range_mi odometer cloud_online charger_state gear drive_mode",
                         "ORDER BY ts DESC LIMIT 6")
        # The newest believable reading: a bad reply from Rivian's cloud
        # (readings.py) must not show as 0% for a minute.
        state["snapshot"] = latest_reading(snapshots) or {}
        if "snapshots" in tables:
            # One real reading per fifteen-minute bucket, keeping its own
            # timestamp, after leaving out impossible readings.
            start = now - WINDOW_DAYS * 86400
            readings = drop_glitches([dict(r) for r in db.execute(
                "SELECT ts, soc, range_mi FROM snapshots WHERE ts >= ? AND soc IS NOT NULL ORDER BY ts",
                (start - GLITCH_MARGIN_S,))])
            buckets = {}
            for r in readings:
                if r["ts"] >= start:
                    buckets[int(r["ts"] // 900)] = [r["ts"], r["soc"]]
            state["series"] = sorted(buckets.values())
        tires = rows("tire_readings", "ts fl fr rl rr", "ORDER BY ts DESC LIMIT 1")
        if tires:
            state["tire_ts"] = tires[0]["ts"]
            state["tires"] = {k: round(tires[0][k] * 14.5038, 1) for k in CORNERS if tires[0][k] is not None}
        state["flags"] = {r["tire"]: r["low"] for r in rows("tire_alert_state", "tire low", "")}
        first_day = datetime.fromtimestamp(now - WINDOW_DAYS * 86400, LOCAL_TZ).replace(
            hour=0, minute=0, second=0, microsecond=0)
        # Every drive and daily total, so "All" in the activity list means all
        # time; only the last WINDOW_DAYS (from midnight) carry route maps.
        state["trips"] = rows("trips", "start_ts end_ts start_label end_label miles kwh_used wh_per_mi "
                              "bracketed avg_mph temp_f path", "ORDER BY start_ts DESC")
        state["maps"], day_paths = map_days(state["trips"], LOCAL_TZ, first_day.timestamp())
        state["errands"] = rows("errands", "day drives miles kwh_used", "ORDER BY day DESC")
        # The charging ledger spans the full history, including sessions before the trip window.
        prices = {r["start_ts"]: r["user_cost_per_kwh"]
                  for r in rows("charge_prices", "start_ts user_cost_per_kwh", "")}
        state["charges"] = rows("charges", "start_ts end_ts label lat lon kwh_added miles_added charge_type "
                                "soc_start soc_end user_cost_per_kwh", "ORDER BY start_ts DESC")
        # Classic's lifetime efficiency turns a charge into miles; 3.0 mi/kWh
        # until there are trips.
        efficiency = (db.execute("SELECT SUM(miles) / NULLIF(SUM(kwh_used), 0) FROM trips").fetchone()[0]
                      if "trips" in tables else None) or 3.0
        # The gas car follows the model: a 25 MPG SUV for the R2, a 20 MPG
        # pickup for the R1T, a 20 MPG SUV for the R1S (config._gas_car).
        state["gas_mpg"], state["gas_vehicle"] = GAS_COMPARISON_MPG, GAS_COMPARISON_KIND
        gas_price = gas_prices(GAS_PRICE_FALLBACK)
        for charge in state["charges"]:
            home = (_is_home(charge["label"], charge.pop("lat"), charge.pop("lon"))
                    and "dc" not in (charge["charge_type"] or "").lower())
            # charge_prices is the record, as in Classic: the old per-charge
            # column would bring back a price someone has cleared.
            charge.pop("user_cost_per_kwh")
            charge["rate"] = HOME_KWH_RATE if home else prices.get(charge["start_ts"])
            charge["home"] = home
            # Savings vs gas, worked out as Classic does: the miles this
            # charge bought, at that day's gas price. The page subtracts the
            # session's cost, so a price entered there counts at once.
            day = datetime.fromtimestamp(charge["start_ts"], LOCAL_TZ).date().isoformat()
            charge["gas_price"] = gas_price(day)
            charge["gas_miles"] = round(_session_miles(charge, efficiency), 1) if (charge["kwh_added"] or 0) > 0 else None
            charge.pop("miles_added")
        if state["snapshot"].get("charger_state") == "charging_active":
            session = rows("snapshots", "ts soc range_mi charger_state power_kw",
                           "WHERE ts > COALESCE((SELECT MAX(ts) FROM snapshots "
                           "WHERE charger_state IS NOT 'charging_active'), 0) ORDER BY ts")
            session = drop_glitches(session) or session
            reading = session[-1]
            active = _live_charge(session, reading["ts"]) or {}
            state["active_charge"] = dict(target=CHARGE_TARGET_PCT, kw=reading["power_kw"] or active.get("kw"),
                                          end=active.get("end_txt"), soc=reading["soc"])
            state["charges"] = [c for c in state["charges"] if c["end_ts"] < session[0]["ts"]]
        if "drains" in tables:
            columns = {r[1] for r in db.execute("PRAGMA table_info(drains)")}
            if {"measured", "plugged_in", "open_span", "watts_avg"} <= columns:
                drains = rows("drains", "sleep_ts wake_ts hours kwh_lost watts_avg",
                              "WHERE measured = 1 AND plugged_in = 0 AND open_span = 0 "
                              "AND watts_avg IS NOT NULL ORDER BY wake_ts DESC LIMIT 1")
                state["drain"] = next(iter(drains), None)
        if "trips" in tables:
            state["efficiency"] = db.execute(
                "SELECT SUM(miles) / NULLIF(SUM(kwh_used), 0) FROM trips "
                "WHERE miles IS NOT NULL AND kwh_used > 0").fetchone()[0]
        state["battery_health"] = battery_verdict(db, health)
    state["timezone"] = LOCAL_TZ.key
    return state, day_paths


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
        temp = Path(tmp.name)
    try:
        temp.chmod(0o644)
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


# Files earlier releases copied and Studio no longer uses (0.12.0 split the
# R2's drawing and photo per model). Removed on upgrade.
RETIRED = ("wireframe.svg", "car-photo.webp")


def copy_web(target):
    """Copy Studio's files into the dashboard folder, skipping unchanged ones."""
    for name in RETIRED:
        (target / name).unlink(missing_ok=True)
    for asset in WEB.rglob("*"):
        if not asset.is_file() or asset.name.startswith("."):
            continue
        dst = target / asset.relative_to(WEB)
        data = asset.read_bytes()
        if dst.is_file() and dst.read_bytes() == data:
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        atomic_write(dst, data)


def write_maps(target, day_paths, today):
    """Write any missing day map (and always today's), as Classic does.

    Map tiles come from the same cached Esri source as Classic. A day whose
    tiles cannot be fetched keeps no image: Studio still draws its routes.
    """
    from report import _trip_map_parts

    maps_dir = target / "maps"
    for day, trips in day_paths.items():
        image = maps_dir / f"day-{day}.jpg"
        if image.exists() and day != today:
            continue
        try:
            parts = _trip_map_parts(trips)
        except Exception:
            continue
        if parts is None or parts[0] is None:
            continue
        maps_dir.mkdir(parents=True, exist_ok=True)
        atomic_write(image, parts[0])


def publish(target, db_path, vehicle_name, now, demo=None, vehicle_model=None,
            health=_NOT_COMPUTED):
    """Write Studio into the dashboard folder `target`.

    vehicle_model ("R2", "R1T" or "R1S") opens Studio on the matching 3D
    model; it defaults to config.VEHICLE_MODEL (the setting, else the model
    saved when linking). The picker is visual only.

    demo, when given, is a dict of extra demo-only fields (sample places,
    the example charging session); it also switches Studio into demo mode,
    where sends are simulated.
    """
    from config import LOCAL_TZ, VEHICLE_MODEL, model_id

    target = Path(target)
    state, day_paths = read_tracker(db_path, now, health)
    state["vehicle_name"] = vehicle_name
    model = model_id(vehicle_model) or VEHICLE_MODEL
    if model:
        state["vehicle_model"] = model
    if demo is not None:
        state["mode"] = "demo"
        state.update(demo)
    target.mkdir(parents=True, exist_ok=True)
    copy_web(target)
    write_maps(target, day_paths, datetime.fromtimestamp(now, LOCAL_TZ).date().isoformat())
    atomic_write(target / "telemetry.json", json.dumps(state, allow_nan=False).encode())
    return state
