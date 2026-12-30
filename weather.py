"""Ambient temperature for trips via Open-Meteo (free, no API key).

The R2's unofficial API reports no usable temperature fields (cabin temps
are null), so trip temps come from historical weather at the trip's start
location and hour. Results are cached in the weather_cache table: one API
call covers a whole (day, ~11 km cell), so ongoing cost is ~1 call per
driving day. fill_days() adds the days without a drive, which Battery
health needs: capacity follows the weather whether or not the car moves.

Both share one daily request limit (WATTSON_WEATHER_DAILY_REQUESTS) and
one backoff, kept in the database's meta table so that a restart, or
another process, does not start over:
- When Open-Meteo is unreachable, overloaded or refuses us, everything
  waits: an hour, then two, up to a day, or as long as it asks us to.
- When only one place and day has no answer, only that one waits.
"""
import json
import math
import random
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

from config import LOCAL_TZ, PARKED_DAY_WEATHER, WEATHER_DAILY_REQUESTS

_API = "https://api.open-meteo.com/v1/forecast"
# The forecast API only reaches back about three months.
_ARCHIVE_API = "https://archive-api.open-meteo.com/v1/archive"
_ARCHIVE_AFTER_DAYS = 85
_RETRY_S = 3600         # wait after a first failure; doubles each time
_RETRY_MAX_S = 86400
_STATE = "weather_requests"  # meta key


def _state(con) -> dict:
    """Requests made today and what is waiting, from the meta table."""
    row = con.execute("SELECT value FROM meta WHERE key = ?", (_STATE,)).fetchone()
    try:
        saved = json.loads(row[0]) if row else {}
        state = {"day": str(saved.get("day", "")), "used": int(saved.get("used", 0)),
                 "failures": int(saved.get("failures", 0)),
                 "retry_at": float(saved.get("retry_at", 0)),
                 # "day lat lon": [failures, retry_at]
                 "cells": {k: [int(n), float(at)]
                           for k, (n, at) in dict(saved.get("cells", {})).items()}}
    except (ValueError, TypeError, AttributeError):
        state = {"day": "", "used": 0, "failures": 0, "retry_at": 0, "cells": {}}
    today = datetime.now(LOCAL_TZ).date().isoformat()
    if state["day"] != today:
        state["day"], state["used"] = today, 0
    return state


def _save(con, state):
    now = time.time()
    state["cells"] = {k: v for k, v in state["cells"].items()
                      if v[1] > now - 2 * _RETRY_MAX_S}
    con.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?,?)",
                (_STATE, json.dumps(state)))


def _waiting(retry_at) -> bool:
    # A time further off than any wait was saved with a wrong clock.
    return 0 < retry_at - time.time() <= _RETRY_MAX_S


def _allowed(state, parked) -> bool:
    """Parked days leave a quarter of the day's requests to trips."""
    limit = WEATHER_DAILY_REQUESTS - (WEATHER_DAILY_REQUESTS // 4 if parked else 0)
    return state["used"] < limit and not _waiting(state["retry_at"])


def _backoff(failures) -> float:
    return min(_RETRY_MAX_S, _RETRY_S * 2 ** min(failures - 1, 10))


def _asked_wait(exc) -> float:
    """Seconds from a Retry-After header, 0 without a usable one."""
    headers = getattr(exc, "headers", None)
    try:
        return min(_RETRY_MAX_S, max(0.0, float(headers["Retry-After"])))
    except (TypeError, ValueError, KeyError):
        return 0.0


def _fetch_day(day, lat, lon):
    """Hour -> temp (°F) for one local day at one rounded location."""
    age = datetime.now(LOCAL_TZ).date() - datetime.strptime(day, "%Y-%m-%d").date()
    api = _ARCHIVE_API if age.days > _ARCHIVE_AFTER_DAYS else _API
    q = urllib.parse.urlencode({
        "latitude": lat,
        "longitude": lon,
        "start_date": day,
        "end_date": day,
        "hourly": "temperature_2m",
        "temperature_unit": "fahrenheit",
        "timezone": LOCAL_TZ.key,
    })
    req = urllib.request.Request(
        api + "?" + q, headers={"User-Agent": "Wattson/1.0 (https://github.com/firerock31/wattson)"})
    with urllib.request.urlopen(req, timeout=20) as r:
        data = json.load(r)
    hourly = data.get("hourly") or {}
    out = {}
    for t, v in zip(hourly.get("time") or [], hourly.get("temperature_2m") or []):
        if v is not None and math.isfinite(float(v)):
            out[int(t[11:13])] = float(v)  # t like "2026-09-27T14:00"
    return out


def temp_for_trip(con, start_ts, lat, lon):
    """Ambient °F at the trip's start hour. None when unknown.

    `con` is an open db connection. A lookup commits on it, so that no
    write lock is held while waiting for the answer.
    """
    if lat is None or lon is None:
        return None
    local = datetime.fromtimestamp(start_ts, LOCAL_TZ)
    day = local.strftime("%Y-%m-%d")
    hour = local.hour
    lat_r = round(lat, 1)
    lon_r = round(lon, 1)
    row = con.execute(
        "SELECT temp_f FROM weather_cache"
        " WHERE day=? AND hour=? AND lat_r=? AND lon_r=?",
        (day, hour, lat_r, lon_r)).fetchone()
    if row:
        return row["temp_f"]
    temps = _cache_day(con, day, lat_r, lon_r, required_hour=hour)
    return temps.get(hour) if temps else None


def _cell(day, lat_r, lon_r) -> str:
    return f"{day} {lat_r} {lon_r}"


def _cache_day(con, day, lat_r, lon_r, parked=False, required_hour=None):
    """Fetch and cache one (day, cell). None on failure, while backing off
    or once today's requests are used up."""
    cell = _cell(day, lat_r, lon_r)

    def blocked(state):
        return (not _allowed(state, parked)
                or _waiting(state["cells"].get(cell, (0, 0))[1]))

    if blocked(_state(con)):
        return None
    try:
        # Count the request before making it, under a write lock, so that two
        # processes cannot both take the last one.
        con.commit()
        con.execute("BEGIN IMMEDIATE")
        state = _state(con)
        if blocked(state):
            con.rollback()
            return None
        state["used"] += 1
        _save(con, state)
        con.commit()
    except sqlite3.OperationalError:
        con.rollback()  # the database is busy: the next poll tries again
        return None

    temps, failure = {}, None
    try:
        temps = _fetch_day(day, lat_r, lon_r)
    except urllib.error.HTTPError as exc:
        if exc.code not in (400, 404, 422):
            failure = exc
    except Exception as exc:
        failure = exc

    try:
        con.execute("BEGIN IMMEDIATE")
        state = _state(con)
        if failure is not None:
            state["failures"] += 1
            wait = max(_backoff(state["failures"]), _asked_wait(failure))
            if _waiting(state["retry_at"]):
                wait = max(wait, state["retry_at"] - time.time())
            state["retry_at"] = time.time() + wait
            print(f"weather: lookup failed ({type(failure).__name__}), "
                  f"next try in {wait / 3600:.0f} h", flush=True)
        else:
            # A different process may have received a Retry-After while
            # this request was in flight.
            if not _waiting(state["retry_at"]):
                state["failures"], state["retry_at"] = 0, 0
            if temps and (required_hour is None or required_hour in temps):
                state["cells"].pop(cell, None)
            else:
                failures = state["cells"].get(cell, (0, 0))[0] + 1
                state["cells"][cell] = [failures, time.time() + _backoff(failures)]
        _save(con, state)
        con.executemany(
            "INSERT OR REPLACE INTO weather_cache"
            " (day, hour, lat_r, lon_r, temp_f) VALUES (?,?,?,?,?)",
            [(day, h, lat_r, lon_r, v) for h, v in temps.items()])
        con.commit()
    except sqlite3.OperationalError:
        con.rollback()  # busy: the request is counted, the answer is lost
    return temps or None


def fill_days(con, limit=5):
    """Cache weather for past days that have readings but no weather yet.

    At most `limit` days per call, so a long history fills in over many
    polls. Stops at the first failure; the random order keeps one bad day
    from blocking the others. Does nothing with WATTSON_PARKED_DAY_WEATHER=0.
    """
    if not PARKED_DAY_WEATHER:
        return 0
    state = _state(con)
    if not _allowed(state, parked=True):
        return 0
    first = con.execute("SELECT MIN(ts) FROM snapshots").fetchone()[0]
    if first is None:
        return 0
    cached = {r[0] for r in con.execute("SELECT DISTINCT day FROM weather_cache")}
    day = datetime.fromtimestamp(first, LOCAL_TZ).date()
    today = datetime.now(LOCAL_TZ).date()
    missing = []
    while day < today:
        if day.isoformat() not in cached:
            missing.append(day)
        day += timedelta(days=1)
    random.shuffle(missing)
    filled = 0
    for day in missing:
        if filled >= limit:
            break
        start, end = (datetime(d.year, d.month, d.day, tzinfo=LOCAL_TZ).timestamp()
                      for d in (day, day + timedelta(days=1)))
        spot = con.execute(
            "SELECT lat, lon FROM snapshots WHERE ts >= ? AND ts < ?"
            " AND capacity_kwh > 0 AND lat BETWEEN -90 AND 90"
            " AND lon BETWEEN -180 AND 180 ORDER BY ts DESC LIMIT 1",
            (start, end)).fetchone()
        if spot is None:
            continue
        at = day.isoformat(), round(spot[0], 1), round(spot[1], 1)
        if _waiting(state["cells"].get(_cell(*at), (0, 0))[1]):
            continue
        if not _cache_day(con, *at, parked=True):
            break
        filled += 1
    return filled
