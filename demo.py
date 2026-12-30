#!/usr/bin/env python3
"""Generate fictional demo data for Wattson.

Usage:
    python demo.py [--out demo-data] [--days 30]

Builds a 30-day fictional driving history for a Demo R2 based in Santa
Monica, Los Angeles (Santa Monica City Hall as home base), runs the real derive +
report pipeline on it, and writes both dashboards stamped as demos:
Wattson Studio at demo-data/www/ and Wattson Classic at
demo-data/www/classic/. The folder is a static site; preview it with
python -m http.server --directory demo-data/www 8000.

Drives follow real road routes (demo_routes.json, fetched once from the
public OSRM router) on a weekday-commute itinerary with Westside outings,
a Thanksgiving drive to Pasadena, home charging, workplace AC charging
and one DC fast charge. All data is synthetic. No Rivian account needed.
Place names are real; the driver and the history are fictional.
"""

import argparse
import json
import math
import os
import random
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

# ---------------------------------------------------------------------------
# Fictional setting
# ---------------------------------------------------------------------------
TZ = ZoneInfo("America/Los_Angeles")
VEHICLE = "Demo"
HERE = Path(__file__).resolve().parent
_routes_doc = json.loads((HERE / "demo_routes.json").read_text())
PLACES = {k: tuple(v) for k, v in _routes_doc["places"].items()}
ROUTES = _routes_doc["routes"]

# 30-day itinerary: each day is a list of (departure "HH:MM", route key).
# Day 1 is a Monday; plan_day() repeats it by weekday past day 30, so the
# history can run right up to yesterday.
COMMUTE = [("08:3{}", "home-work"), ("17:5{}", "work-home")]
GROCERY_COMMUTE = [("08:3{}", "home-work"), ("17:4{}", "work-tj"), ("18:2{}", "tj-home")]
PLAN = [
    GROCERY_COMMUTE,                                            # Mon
    COMMUTE,
    [("07:10", "home-steps"), ("08:25", "steps-home")],
    COMMUTE + [("19:30", "home-steps"), ("21:40", "steps-home")],
    [("08:28", "home-work"), ("16:50", "work-home")],
    [("10:15", "home-pier"), ("13:20", "pier-abbot"), ("15:40", "abbot-home")],  # Sat
    [("11:05", "home-costco"), ("12:20", "costco-home")],       # Sun
    GROCERY_COMMUTE,
    COMMUTE,
    [],                                                         # holiday, parked
    COMMUTE,
    COMMUTE + [("19:05", "home-century"), ("22:10", "century-home")],
    [("10:30", "home-getty"), ("14:45", "getty-home")],
    [],                                                         # Sun, parked
    COMMUTE,
    [("06:10", "home-lax"), ("06:58", "lax-home")]
    + [("08:4{}", "home-work"), ("18:1{}", "work-home")],
    [("07:30", "home-hahn"), ("08:40", "hahn-home")],
    COMMUTE + [("19:20", "home-steps"), ("21:15", "steps-home")],
    [("08:25", "home-work"), ("16:40", "work-home")],
    [("16:10", "home-griffith"), ("19:30", "griffith-home")],   # Sat
    [("11:00", "home-mall"), ("12:40", "mall-home")],   # Sun
    GROCERY_COMMUTE,
    COMMUTE,
    [("10:00", "home-costco"), ("11:15", "costco-home")],
    [("13:30", "home-pasadena"), ("20:45", "pasadena-home")],   # Thanksgiving
    [],                                                         # day after, parked
    [("12:10", "home-sofi"), ("16:30", "sofi-home")],           # Sat
    [("08:00", "home-hahn"), ("09:20", "hahn-home")],         # Sun
    COMMUTE,
    GROCERY_COMMUTE,
]
# Destinations offered by the demo's simulated Send destination panel.
DEMO_DESTINATIONS = [
    ("Home", "Santa Monica, CA"),
    ("Work", "Playa Vista, Los Angeles, CA"),
    ("Santa Monica Pier", "Santa Monica, CA"),
    ("Getty Center", "Brentwood, Los Angeles, CA"),
    ("Griffith Observatory", "Los Feliz, Los Angeles, CA"),
    ("Old Pasadena", "Pasadena, CA"),
]
# Demo-only fields for Studio; they also switch it into demo mode.
STUDIO_DEMO = dict(
    # Sample destinations for the simulated Send destination panel.
    places=[{"name": name, "address": address} for name, address in DEMO_DESTINATIONS],
    # The "Preview active charge" example on the Energy panel.
    example_charge=dict(soc=64, kw=10.8, target=90, minutes=127),
)
# Short hops (coffee, pharmacy) on these day indexes: (drives, total miles).
ERRANDS = {2: (2, 1.4), 16: (1, 0.8), 23: (3, 2.1), 27: (1, 0.6)}
# Nights to skip home charging on (day indexes), so the next day's away
# charge is a real top-up instead of a no-op: after the Griffith day the
# driver forgets to plug in, then DC fast charges at the mall on Sunday.
SKIP_HOME_CHARGE_NIGHTS = {19}
# Away-from-home charging: (day index, place key, start "HH:MM", kW, target %, $/kWh).
AWAY_CHARGES = [
    (10, "work", "09:05", 7.2, 85, 0.25),
    (20, "mall", "11:12", 105.0, 80, 0.48),
    (22, "work", "09:02", 7.2, 85, 0.25),
]

# Physics (plausible R2 figures)
USABLE_KWH = 87.9
HOME_KW = 11.0
CHARGE_TARGET = 90.0
HOME_BELOW = 66.0  # plug in overnight when the evening level is under this
RATED_RANGE_MI = 336.0
MI_PER_PCT = 3.36
START_SOC = 65.4
START_ODO_MI = 6480.0

# Battery health needs months of readings and a change of season, far more
# than the drives on show. So the demo also gets parked readings and outside
# temperatures from before the first drive, which only Battery health uses.
BATTERY_HISTORY_DAYS = 365  # a full year, so any build date works
HISTORY_MI_PER_DAY = 17.0
# (days before now, version) of the fictional software updates, oldest first.
SOFTWARE_UPDATES = [(500, "3.2.0"), (150, "3.4.0"), (45, "3.6.0")]


def haversine_mi(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = (math.sin(dlat / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2)
    return 2 * 3958.8 * math.asin(math.sqrt(h))


def plan_day(d):
    """The PLAN index for simulated day d (day 0 is a Monday).

    Past the end of PLAN, repeat its first four weeks, so every day keeps
    its weekday: commutes still land on weekdays.
    """
    return d if d < len(PLAN) else d % 28


def demo_window(days, now):
    """(first Monday, number of days) for a history that ends just before now.

    Each simulated day runs from 07:00 to 07:00 the next morning, so the
    last one is yesterday, or the day before when it is not yet 07:00.
    """
    last = now.date() - timedelta(days=1 if now.hour >= 7 else 2)
    first = last - timedelta(days=days - 1)
    first -= timedelta(days=first.weekday())
    return first, (last - first).days + 1


def planned_miles(days):
    total = 0.0
    for d in range(days):
        for _, key in PLAN[plan_day(d)]:
            total += ROUTES[key]["miles"] * 1.02
        total += ERRANDS.get(plan_day(d), (0, 0.0))[1]
    return total


def outside_temp(ts):
    """Fictional outside temperature in F: cool in January, warm in July."""
    dt = datetime.fromtimestamp(ts, tz=TZ)
    season = -math.cos(2 * math.pi * (dt.timetuple().tm_yday - 20) / 365)
    daily = math.sin(math.pi * (dt.hour - 9) / 12)
    wobble = random.Random(dt.toordinal()).uniform(-3, 3)
    return 63 + 11 * season + 6 * daily + wobble


def weather_key(snap):
    """(day, hour, rounded lat, rounded lon), as weather_cache stores it."""
    dt = datetime.fromtimestamp(snap["ts"], tz=TZ)
    return dt.strftime("%Y-%m-%d"), dt.hour, round(snap["lat"], 1), round(snap["lon"], 1)


def capacity_kwh(ts, now_ts):
    """The car's capacity estimate: a little lower when it is cold, with
    very slight wear (about half a percent a year)."""
    years = (ts - now_ts) / (365 * 86400)
    day = datetime.fromtimestamp(ts, tz=TZ).toordinal()
    noise = random.Random(day * 7).uniform(-0.12, 0.12)
    # The pack follows the average of the last few days, not the hour.
    temp = sum(outside_temp(ts - d * 86400) for d in range(5)) / 5
    return 91.4 - 0.45 * years - 0.09 * max(0.0, 70 - temp) + noise


def software_version(ts, now_ts):
    version = SOFTWARE_UPDATES[0][1]
    for days_ago, name in SOFTWARE_UPDATES:
        if ts >= now_ts - days_ago * 86400:
            version = name
    return version


def battery_history(first_ts, first_odo_m, now_ts):
    """Parked readings at home, two a day, for the months before first_ts."""
    snaps = []
    for d in range(BATTERY_HISTORY_DAYS, 0, -1):
        for hours in (0, 9):
            ts = int(first_ts - d * 86400 + hours * 3600)
            soc = 58 + (d * 11 + hours) % 30
            capacity = capacity_kwh(ts, now_ts)
            snaps.append({
                "ts": ts, "soc": float(soc),
                "capacity_kwh": round(capacity, 2),
                "range_mi": round(soc / 100 * RATED_RANGE_MI * capacity / 91.4, 1),
                "charger_state": None, "charge_port": None, "power_kw": None,
                "power_state": None, "gear": "P",
                "lat": round(PLACES["home"][1], 5),
                "lon": round(PLACES["home"][2], 5),
                "speed": None, "geo_label": "Home",
                "odometer": round(first_odo_m - d * HISTORY_MI_PER_DAY * 1609.344, 1),
                "cloud_online": 1, "cloud_sync_ts": ts,
                "drive_mode": "everyday",
                "sw_version": software_version(ts, now_ts),
            })
    return snaps


def insert_snapshots(con, snaps):
    con.executemany(
        """INSERT INTO snapshots (ts, soc, capacity_kwh, range_mi,
           charger_state, charge_port, power_kw, power_state, gear,
           lat, lon, speed, geo_label, odometer, cloud_online,
           cloud_sync_ts, drive_mode, sw_version)
           VALUES (:ts, :soc, :capacity_kwh, :range_mi, :charger_state,
           :charge_port, :power_kw, :power_state, :gear, :lat, :lon,
           :speed, :geo_label, :odometer, :cloud_online, :cloud_sync_ts,
           :drive_mode, :sw_version)""", snaps)


class Sim:
    """Generates synthetic snapshots, tracking SoC/odometer/time."""

    def __init__(self, start_ts, now_ts):
        self.ts = start_ts
        self.now_ts = now_ts
        self.soc = START_SOC
        self.odo_m = START_ODO_MI * 1609.344
        self.lat, self.lon = PLACES["home"][1], PLACES["home"][2]
        self.place = "home"
        self.snaps = []
        self.rng = random.Random(2026)
        self.day_index = 0
        # Drive mode persists like the real car; trips aggregate every
        # distinct mode seen, so a mid-drive switch shows as "Everyday + X".
        self.drive_mode = "everyday"

    def cap_kwh(self):
        return capacity_kwh(self.ts, self.now_ts)

    def emit(self, gear, speed=None, charger_state=None, power_kw=None,
             geo_label=None, cloud_online=1):
        self.snaps.append({
            "ts": int(self.ts),
            "soc": round(self.soc, 2),
            "capacity_kwh": round(self.cap_kwh(), 2),
            "range_mi": round(self.soc / 100 * RATED_RANGE_MI
                              * self.cap_kwh() / 91.4, 1),
            "charger_state": charger_state,
            "charge_port": None,
            "power_kw": power_kw,
            "power_state": None,
            "gear": gear,
            "lat": round(self.lat, 5),
            "lon": round(self.lon, 5),
            "speed": round(speed, 1) if speed is not None else None,
            "geo_label": geo_label,
            "odometer": round(self.odo_m, 1),
            "cloud_online": cloud_online,
            "cloud_sync_ts": int(self.ts),
            "drive_mode": self.drive_mode,
            "sw_version": software_version(self.ts, self.now_ts),
        })

    def label(self):
        return PLACES[self.place][0]

    def drive_route(self, key):
        """Drive a road route, emitting snapshots about every 2 minutes."""
        route = ROUTES[key]
        path = route["path"]
        dest = key.split("-")[1]
        start_dt = datetime.fromtimestamp(self.ts, tz=TZ)
        hour = start_dt.hour
        rush = 1.45 if (7 <= hour <= 9 or 16 <= hour <= 19) else 1.15
        duration = route["seconds"] * rush * self.rng.uniform(0.95, 1.12)
        miles = route["miles"] * self.rng.uniform(1.0, 1.04)
        temp = (57 + 14 * math.sin(math.pi * (hour - 7) / 13)
                - (4 if self.day_index >= 22 else 0) + self.rng.uniform(-2, 2))
        wh = (self.rng.uniform(300, 335) + (18 if miles > 6 else 0)
              + max(0.0, 60 - temp) * 1.5)
        # Cumulative distance along the path, scaled to the drive's miles.
        cum = [0.0]
        for i in range(1, len(path)):
            cum.append(cum[-1] + haversine_mi(path[i - 1], path[i]))
        total = cum[-1] or miles
        scale = miles / total
        steps = max(2, int(duration / 120))
        prev_mi = 0.0
        for s in range(1, steps + 1):
            f = s / steps
            if key == "home-griffith" and f >= 0.5:
                # Showcase: switch to Offroad halfway up to the
                # observatory, so one trip card reads "Everyday + Offroad".
                self.drive_mode = "offroad"
            target = f * total
            j = next(i for i in range(1, len(cum)) if cum[i] >= target)
            seg = (target - cum[j - 1]) / max(cum[j] - cum[j - 1], 1e-9)
            self.lat = path[j - 1][0] + (path[j][0] - path[j - 1][0]) * seg
            self.lon = path[j - 1][1] + (path[j][1] - path[j - 1][1]) * seg
            mi_now = target * scale
            mi_step = mi_now - prev_mi
            prev_mi = mi_now
            self.odo_m += mi_step * 1609.344
            self.soc -= mi_step * wh / 1000 / USABLE_KWH * 100
            self.ts += duration / steps
            speed = miles / (duration / 3600) * self.rng.uniform(0.85, 1.1)
            self.emit(gear="D", speed=speed)
        self.lat, self.lon = PLACES[dest][1], PLACES[dest][2]
        self.place = dest
        self.drive_mode = "everyday"
        # Parked arrival snapshot
        self.emit(gear="P", geo_label=self.label())

    def dwell_until(self, ts):
        """Parked heartbeats (asleep) until ts, then a departure snapshot."""
        while self.ts + 600 < ts:
            self.ts += 600
            self.soc -= 0.012  # vampire drain while parked
            self.emit(gear="P", geo_label=self.label(), cloud_online=0)
        if ts > self.ts:
            self.ts = ts
        self.emit(gear="P", geo_label=self.label(), cloud_online=1)

    def errand_hops(self, drives, total_miles):
        """Short hops near home; each bracket stays under the trip gate."""
        per = total_miles / drives
        # A point about `per` miles northeast of home.
        dlat = per / 69.0 * 0.7
        dlon = per / 55.0 * 0.7
        out_lat = PLACES["home"][1] + dlat
        out_lon = PLACES["home"][2] + dlon
        for n in range(drives):
            loop = (n == drives - 1 and drives % 2 == 1 and n > 0) or drives == 1
            dur = per / 18 * 3600  # ~18 mph around town
            steps = 3
            for s in range(1, steps + 1):
                f = s / steps
                if loop:
                    # Out and back without parking: a small loop.
                    ang = f * math.pi
                    self.lat = PLACES["home"][1] + dlat * math.sin(ang)
                    self.lon = PLACES["home"][2] + dlon * f
                elif n % 2 == 0:
                    self.lat = PLACES["home"][1] + dlat * f
                    self.lon = PLACES["home"][2] + dlon * f
                else:
                    self.lat = out_lat - dlat * f
                    self.lon = out_lon - dlon * f
                self.odo_m += per / steps * 1609.344
                self.soc -= per / steps * 330 / 1000 / USABLE_KWH * 100
                self.ts += dur / steps
                self.emit(gear="D", speed=18 * self.rng.uniform(0.85, 1.1))
            if loop or n % 2 == 1:
                self.lat, self.lon = PLACES["home"][1], PLACES["home"][2]
                self.place = "home"
            else:
                self.lat, self.lon = out_lat, out_lon
            self.emit(gear="P", geo_label=self.label())
            if n < drives - 1:
                # A few minutes parked (coffee stop), then the next hop.
                self.ts += 360
                self.emit(gear="P", geo_label=self.label(), cloud_online=1)

    def charge(self, kw, target, label, taper=False):
        """Charge at the current place. Returns kWh added (wall side)."""
        need = target - self.soc
        if need < 3.0:
            return 0.0  # skip trivial top-ups; they make silly ledger rows
        # Pre-charge dip so the session splits cleanly from the parked tail.
        self.soc -= 0.08
        self.emit(gear="P", geo_label=label, cloud_online=0)
        need = target - self.soc
        kwh = need / 100 * USABLE_KWH
        hours = kwh / kw * (1.35 if taper else 1.03)
        dur_s = hours * 3600
        steps = max(2, int(dur_s / (120 if taper else 300)))
        soc_start = self.soc
        for i in range(1, steps + 1):
            f = i / steps
            self.soc = min(soc_start + need * f, target)
            self.ts += dur_s / steps
            done = (i == steps) or self.soc >= target
            power = kw * (1 - 0.45 * f) if taper else kw
            self.emit(gear="P",
                      charger_state="charging_complete" if done else "charging",
                      power_kw=round(power if not done else 0, 1),
                      geo_label=label)
            if done:
                break
        return kwh * (1.03 if taper else 1.07)

    def overnight(self, charge):
        # Park until 11pm, optionally charge, then sleep till 7am.
        dt = datetime.fromtimestamp(self.ts, tz=TZ)
        bed = dt.replace(hour=23, minute=0, second=0)
        if bed < dt:
            bed += timedelta(days=1)
        first = True
        while self.ts < bed.timestamp():
            self.ts = min(self.ts + 600, bed.timestamp())
            if not first:
                self.soc -= 0.012
            self.emit(gear="P", geo_label="Home",
                      cloud_online=1 if first else 0)
            first = False
        kwh = 0.0
        if charge:
            kwh = self.charge(HOME_KW, CHARGE_TARGET, "Home")
        wake = (bed + timedelta(hours=8)).timestamp()
        while self.ts < wake:
            self.ts = min(self.ts + 600, wake)
            self.soc -= 0.012
            self.emit(gear="P", geo_label="Home", cloud_online=0)
        return kwh


def at(day_start_ts, hhmm):
    dt = datetime.fromtimestamp(day_start_ts, tz=TZ)
    h, m = map(int, hhmm.split(":"))
    return dt.replace(hour=h, minute=m, second=0).timestamp()


def build(start_day, days, now):
    # Day 1 is a Monday so commutes land on weekdays. After the last
    # simulated night the car stays parked at home until now, so the
    # battery chart runs right up to the latest reading.
    sim = Sim(datetime(start_day.year, start_day.month, start_day.day, 7, 0,
                       tzinfo=TZ).timestamp(), now.timestamp())
    sim.emit(gear="P", geo_label="Home", cloud_online=0)

    total_kwh_home = 0.0
    total_kwh_away = 0.0
    for d in range(days):
        sim.day_index = d
        plan = PLAN[plan_day(d)]
        day_start = sim.ts
        away = {place: (hhmm, kw, target, rate)
                for (dd, place, hhmm, kw, target, rate) in AWAY_CHARGES
                if dd == plan_day(d)}
        for hhmm, key in plan:
            depart = at(day_start, hhmm.format(sim.rng.randint(0, 9)))
            depart += sim.rng.randint(0, 50)
            sim.dwell_until(depart)
            sim.drive_route(key)
            place = key.split("-")[1]
            if place in away:
                start_hhmm, kw, target, rate = away.pop(place)
                sim.dwell_until(max(sim.ts + 180, at(day_start, start_hhmm)))
                total_kwh_away += sim.charge(
                    kw, target, PLACES[place][0], taper=kw >= 50)
        errand = ERRANDS.get(plan_day(d))
        if errand and sim.place == "home":
            sim.dwell_until(at(day_start, "15:10"))
            sim.errand_hops(*errand)
        # Evening: plug in when the level is low or tomorrow needs it.
        tomorrow_miles = sum(ROUTES[k]["miles"]
                             for _, k in PLAN[plan_day(d + 1)])
        charge = (sim.soc < HOME_BELOW or sim.soc - tomorrow_miles / MI_PER_PCT < 40) \
            and plan_day(d) not in SKIP_HOME_CHARGE_NIGHTS
        total_kwh_home += sim.overnight(charge=charge)
        print(f"day {d + 1}: {len(sim.snaps)} snaps, soc={sim.soc:.1f}%")

    # The latest reading is three minutes old, like a recent poll.
    sim.dwell_until(now.timestamp() - 180)
    return sim, total_kwh_home, total_kwh_away


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="demo-data")
    ap.add_argument("--days", type=int, default=30)
    args = ap.parse_args()
    now = datetime.now(tz=TZ)
    start_day, days = demo_window(args.days, now)

    out = Path(args.out)
    (out / "www").mkdir(parents=True, exist_ok=True)

    # Environment BEFORE importing wattson modules (config reads at import).
    os.environ["RIVIAN_DB_PATH"] = str(out / "rivian.db")
    os.environ["RIVIAN_TOKENS_PATH"] = str(out / "tokens.enc")
    os.environ["RIVIAN_HOME_LAT"] = str(PLACES["home"][1])
    os.environ["RIVIAN_HOME_LON"] = str(PLACES["home"][2])
    os.environ["RIVIAN_HOME_KWH_RATE"] = "0.30"
    os.environ["RIVIAN_VEHICLE_NAME"] = VEHICLE
    os.environ["RIVIAN_VEHICLE_MODEL"] = "R2"
    os.environ["WATTSON_TIMEZONE"] = "America/Los_Angeles"
    os.environ["WATTSON_DEMO"] = "1"
    os.environ["WATTSON_DEMO_LIFETIME_MI"] = str(
        round(START_ODO_MI + planned_miles(days)))
    # Pinned demo gas price: no network scraping during demo generation.
    os.environ["WATTSON_GAS_PRICE"] = "4.89"
    # Classic lives at classic/ in the static demo; Studio is the home page.
    os.environ["RIVIAN_REPORT_PATH"] = str(out / "www" / "classic" / "index.html")

    # Fresh DB
    for f in [out / "rivian.db", out / "rivian.db-wal", out / "rivian.db-shm"]:
        if f.exists():
            f.unlink()

    sim, kwh_home, kwh_away = build(start_day, days, now)

    from db import connect, init
    init()
    with connect() as con:
        insert_snapshots(con, sim.snaps)
        # Fictional weather for every reading, so no lookup is needed.
        history = battery_history(sim.snaps[0]["ts"], sim.snaps[0]["odometer"],
                                  now.timestamp())
        con.executemany(
            "INSERT OR IGNORE INTO weather_cache (day, hour, lat_r, lon_r, temp_f)"
            " VALUES (?,?,?,?,?)",
            [(*key, round(outside_temp(ts), 1)) for key, ts in
             {weather_key(s): s["ts"] for s in history + sim.snaps}.items()])
    print(f"inserted {len(sim.snaps)} snapshots")

    from analyze import derive
    trips, drains, charges, errands = derive()
    print(f"derived: {len(trips)} trips, {len(drains)} drains, "
          f"{len(charges)} charges, {len(errands)} errand days")

    # Demo away-charge costs, so the fuel-savings card shows priced
    # sessions alongside the home sessions. Prices live in the
    # annotation table, not on the derived charge rows.
    with connect() as con:
        import time as _time
        con.execute(
            "INSERT OR IGNORE INTO charge_prices (start_ts,"
            " user_cost_per_kwh, updated_ts)"
            " SELECT start_ts, 0.48, ? FROM charges"
            " WHERE charge_type = 'DC fast'",
            (int(_time.time()),))
        con.execute(
            "INSERT OR IGNORE INTO charge_prices (start_ts,"
            " user_cost_per_kwh, updated_ts)"
            " SELECT start_ts, 0.25, ? FROM charges"
            " WHERE label = 'Work'",
            (int(_time.time()),))

    # Synthetic tire readings (bar, as the car reports it), so the demo
    # dashboard's Tires tile is populated: all four in the normal range,
    # all statuses OK, with a little day-to-day variation.
    import tires as _tires
    readings = [
        (4, {"tirePressureFrontLeft": 2.88, "tirePressureFrontRight": 2.86,
             "tirePressureRearLeft": 2.93, "tirePressureRearRight": 2.85}),
        (17, {"tirePressureFrontLeft": 2.91, "tirePressureFrontRight": 2.87,
              "tirePressureRearLeft": 2.94, "tirePressureRearRight": 2.88}),
        (None, {"tirePressureFrontLeft": 2.90, "tirePressureFrontRight": 2.88,
                "tirePressureRearLeft": 2.95, "tirePressureRearRight": 2.86}),
    ]
    first_ts = sim.snaps[0]["ts"]
    with connect() as con:
        for day, pressures in readings:
            payload = {}
            for k, v in pressures.items():
                payload[k] = v
                payload[k.replace("tirePressure", "tirePressureStatus")] = "OK"
            reading_ts = (int(now.timestamp()) - 180 if day is None
                          else first_ts + day * 86400 + 3600)
            _tires.store_and_evaluate(con, payload, now=reading_ts)

    # After derive(), so these months add no parked days to the activity list.
    with connect() as con:
        insert_snapshots(con, history)

    # Writes Wattson Studio too, from the same analysis.
    from report import generate
    generate()

    miles = sum(t["miles"] or 0 for t in trips)
    print(f"\ndemo complete: {miles:.0f} miles, {len(trips)} trips, "
          f"{len(charges)} charges "
          f"(home {kwh_home:.0f} kWh, away {kwh_away:.0f} kWh)")
    print(f"Wattson Studio: {out / 'www' / 'index.html'}")
    print(f"Wattson Classic: {out / 'www' / 'classic' / 'index.html'}")
    print(f"Preview: python -m http.server --directory {out / 'www'} 8000")


if __name__ == "__main__":
    main()
