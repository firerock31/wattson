"""Ambient temperature for trips via Open-Meteo (free, no API key).

The R2's unofficial API reports no usable temperature fields (cabin temps
are null), so trip temps come from historical weather at the trip's start
location and hour. Results are cached in the weather_cache table: one API
call covers a whole (day, ~11 km cell), so ongoing cost is ~1 call per
driving day, and failed cells back off for an hour. fill_days() adds the
days without a drive, which Battery health needs: capacity follows the
weather whether or not the car moves.
"""
import json
import math
import random
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

from config import LOCAL_TZ

_API = "https://api.open-meteo.com/v1/forecast"
# The forecast API only reaches back about three months.
_ARCHIVE_API = "https://archive-api.open-meteo.com/v1/archive"
_ARCHIVE_AFTER_DAYS = 85
_NEG_TTL = 3600  # seconds to wait before retrying a failed (day, cell)
_neg = {}  # (day, lat_r, lon_r) -> timestamp of last failure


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

    `con` is an open db connection (used for the cache); the caller owns
    the commit.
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
    temps = _cache_day(con, day, lat_r, lon_r)
    return temps.get(hour) if temps else None


def _cache_day(con, day, lat_r, lon_r):
    """Fetch and cache one (day, cell). None on failure or while backing off."""
    key = (day, lat_r, lon_r)
    if _neg.get(key, 0) > time.time() - _NEG_TTL:
        return None
    try:
        temps = _fetch_day(day, lat_r, lon_r)
    except Exception:
        _neg[key] = time.time()
        return None
    if not temps:
        _neg[key] = time.time()
        return None
    con.executemany(
        "INSERT OR REPLACE INTO weather_cache"
        " (day, hour, lat_r, lon_r, temp_f) VALUES (?,?,?,?,?)",
        [(day, h, lat_r, lon_r, v) for h, v in temps.items()])
    return temps


def fill_days(con, limit=5):
    """Cache weather for past days that have readings but no weather yet.

    At most `limit` days per call, so a long history fills in over many
    polls. Stops at the first failure and backs off within this process;
    the random order keeps one bad day from blocking the
    others. Commits after each day: no write lock is held while fetching.
    """
    if _neg.get("fill", 0) > time.time() - _NEG_TTL:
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
        if not _cache_day(con, day.isoformat(), round(spot[0], 1), round(spot[1], 1)):
            _neg["fill"] = time.time()
            break
        con.commit()
        filled += 1
    return filled
