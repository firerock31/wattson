"""Gas prices for savings vs gas, from the U.S. Energy Information Administration.

EIA publishes weekly Regular retail prices for 10 cities, 9 states, the
PADD regions and the U.S. (eia.gov/petroleum/gasdiesel). They are free
government data, need no key and carry the full history. Wattson used to
scrape AAA's site, but AAA's bot check now refuses scripts, so it is no
longer used.

The area is the one nearest home (RIVIAN_HOME_LAT / RIVIAN_HOME_LON): an
EIA city within 50 miles, else home's state if EIA covers it, else its
region, else the U.S. Home's state comes from OpenStreetMap's Nominatim
once (home rounded to about 1 km). The choice and the area's weekly prices
are kept in gas_eia.json beside the price history; prices are fetched at
most once a day. Settings:

  WATTSON_GAS_AREA   pin an EIA area by its code (for example SCA for
                     California, Y05LA for Los Angeles, NUS for the U.S.)
  WATTSON_GAS_PRICE  pin a price in $/gal: no network at all (the demo
                     sets this)

Without home the U.S. average is used. A day's price is the latest EIA week
on or before it. gas_price_history.json keeps one entry per day: days saved
from AAA keep their price; a day saved as the fallback is replaced once EIA
prices are in.
"""
import html as htmlib
import json
import math
import os
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

CACHE_PATH = Path(os.environ.get(
    "WATTSON_GAS_CACHE",
    str(Path(__file__).parent / "gas_price_history.json")))
# Beside the price history, so Docker keeps it in /data too.
EIA_PATH = Path(os.environ.get("WATTSON_GAS_EIA_CACHE", str(CACHE_PATH.parent / "gas_eia.json")))

EIA_URL = "https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=EMM_EPMR_PTE_{code}_DPG&f=W"
DEFAULT_GAS_PRICE = 4.50
DEFAULT_AREA = "NUS"
CITY_RADIUS_MI = 50
RETRY_STATE_AFTER = 86400  # seconds before retrying a failed state lookup

# EIA areas with weekly Regular prices: code -> name.
CITIES = {  # with a point near the centre of each
    "Y05LA": ("Los Angeles", (34.05, -118.24)),
    "Y05SF": ("San Francisco", (37.77, -122.42)),
    "Y48SE": ("Seattle", (47.61, -122.33)),
    "YDEN": ("Denver", (39.74, -104.99)),
    "Y44HO": ("Houston", (29.76, -95.37)),
    "YORD": ("Chicago", (41.88, -87.63)),
    "YCLE": ("Cleveland", (41.50, -81.69)),
    "YMIA": ("Miami", (25.76, -80.19)),
    "Y35NY": ("New York City", (40.71, -74.01)),
    "YBOS": ("Boston", (42.36, -71.06)),
}
STATES = {"CA": "SCA", "CO": "SCO", "FL": "SFL", "MA": "SMA", "MN": "SMN",
          "NY": "SNY", "OH": "SOH", "TX": "STX", "WA": "SWA"}
STATE_NAMES = {"SCA": "California", "SCO": "Colorado", "SFL": "Florida",
               "SMA": "Massachusetts", "SMN": "Minnesota", "SNY": "New York",
               "SOH": "Ohio", "STX": "Texas", "SWA": "Washington"}
REGIONS = {  # PADD regions; the West Coast series without California
    "R1X": ("New England", "CT ME MA NH RI VT"),
    "R1Y": ("Central Atlantic", "DE DC MD NJ NY PA"),
    "R1Z": ("Lower Atlantic", "FL GA NC SC VA WV"),
    "R20": ("Midwest", "IL IN IA KS KY MI MN MO NE ND SD OH OK TN WI"),
    "R30": ("Gulf Coast", "AL AR LA MS NM TX"),
    "R40": ("Rocky Mountain", "CO ID MT UT WY"),
    "R5XCA": ("West Coast", "AK AZ HI NV OR WA"),
}
NAMES = {"NUS": "U.S.", **{c: n for c, (n, _) in CITIES.items()}, **STATE_NAMES,
         **{c: n for c, (n, _) in REGIONS.items()}}


def area_name(code):
    return NAMES.get(code, code)


def parse_weeks(page):
    """{"YYYY-MM-DD": price} from an EIA weekly history page."""
    weeks = {}
    for row in re.findall(r"<tr>(.*?)</tr>", page, re.DOTALL):
        month = re.search(r"class='B6'>[^<]*?(\d{4})-[A-Za-z]{3}", row)
        if not month:
            continue
        cells = re.findall(r"class='B5'>\s*(\d{2})/(\d{2})[^<]*</td>\s*<td class='B3'>\s*([0-9.]+)", row)
        for mm, dd, value in cells:
            try:
                price = float(value)
            except ValueError:
                continue
            if math.isfinite(price) and price > 0:
                weeks[f"{month.group(1)}-{mm}-{dd}"] = price
    return weeks


def _fetch_weeks(code):
    req = urllib.request.Request(EIA_URL.format(code=urllib.parse.quote(code)),
                                 headers={"User-Agent": "Wattson/1.0 (https://github.com/firerock31/wattson)"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        weeks = parse_weeks(resp.read().decode("utf-8", errors="ignore"))
    if not weeks:
        raise ValueError("no weekly prices on the EIA page")
    return weeks


def _miles(a, b):
    (lat1, lon1), (lat2, lon2) = (map(math.radians, p) for p in (a, b))
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 3958.8 * 2 * math.asin(math.sqrt(h))


def _home():
    from config import HOME_LAT, HOME_LON
    if math.isnan(HOME_LAT) or math.isnan(HOME_LON):
        return None
    return HOME_LAT, HOME_LON


def _home_state(lat, lon):
    """Home's US state code from Nominatim, home rounded to about 1 km."""
    from geocode import _UA, _throttle
    _throttle()
    params = urllib.parse.urlencode({"lat": round(lat, 2), "lon": round(lon, 2),
                                     "format": "jsonv2", "zoom": 5, "addressdetails": 1})
    req = urllib.request.Request(f"https://nominatim.openstreetmap.org/reverse?{params}",
                                 headers={"User-Agent": _UA})
    with urllib.request.urlopen(req, timeout=10) as resp:
        code = (json.loads(resp.read().decode("utf-8")).get("address") or {}).get("ISO3166-2-lvl4", "")
    return code[3:] if code.startswith("US-") else None


def choose_area(home, state):
    """The EIA area for a home point and state (either may be None)."""
    if home:
        code, (_, spot) = min(CITIES.items(), key=lambda c: _miles(home, c[1][1]))
        if _miles(home, spot) <= CITY_RADIUS_MI:
            return code
    if state in STATES:
        return STATES[state]
    for code, (_, members) in REGIONS.items():
        if state and state in members.split():
            return code
    return "NUS"


def _load_eia():
    try:
        return json.loads(EIA_PATH.read_text())
    except Exception:
        return {}


def _save_eia(data):
    try:
        EIA_PATH.write_text(json.dumps(data, separators=(",", ":")))
    except Exception:
        pass


def resolve_area(data, now):
    """Pick the area (and remember home's state) in data; return its code."""
    pinned = os.environ.get("WATTSON_GAS_AREA", "").strip().upper()
    if pinned:
        return pinned
    home = _home()
    if home is None:
        return DEFAULT_AREA
    key = [round(home[0], 2), round(home[1], 2)]
    if data.get("home") != key:
        data.clear()
        data["home"] = key
    if "state" not in data and now - data.get("state_tried", 0) >= RETRY_STATE_AFTER:
        try:
            data["state"] = _home_state(*home)
        except Exception:
            data["state_tried"] = int(now)
    return choose_area(home, data.get("state"))


def _today():
    return datetime.now(ZoneInfo(os.environ.get("WATTSON_TIMEZONE", "America/Los_Angeles"))).date().isoformat()


def week_price(weeks, day):
    """The latest weekly price on or before day, else the earliest one."""
    if not weeks:
        return None
    earlier = [d for d in weeks if d <= day]
    return weeks[max(earlier)] if earlier else weeks[min(weeks)]


_refreshed = set()  # days this process has already tried EIA


def refresh(now=None):
    """Fetch the area's weekly prices at most once a day, then fill today's
    history entry and any day saved as the fallback. Returns the saved data."""
    now = time.time() if now is None else now
    today = _today()
    data = _load_eia()
    if today in _refreshed:
        return data
    _refreshed.add(today)
    code = resolve_area(data, now)
    # Once a day per area, across polls: a failed fetch waits for tomorrow.
    if (data.get("fetched"), data.get("code")) == (today, code) or data.get("tried") == [today, code]:
        _save_eia(data)
        return data
    try:
        data.update(code=code, name=area_name(code), weeks=_fetch_weeks(code), fetched=today)
        data.pop("tried", None)
    except Exception:
        data["tried"] = [today, code]
        _save_eia(data)
        return data
    _save_eia(data)
    hist = _load_history()
    source = "EIA " + data["name"]
    changed = False
    for day in [today, *[d for d, e in hist.items() if e.get("source") == "fallback"]]:
        entry = hist.get(day)
        if entry is None or entry.get("source") in ("fallback", source):
            price = week_price(data["weeks"], day)
            if entry != {"price": price, "source": source}:
                hist[day] = {"price": price, "source": source}
                changed = True
    if changed:
        _save_history(hist)
    _mem_cache.clear()
    return data


def _load_history():
    if CACHE_PATH.exists():
        try:
            return json.loads(CACHE_PATH.read_text())
        except Exception:
            pass
    return {}


def _save_history(hist):
    try:
        CACHE_PATH.write_text(json.dumps(hist))
    except Exception:
        pass


def _pinned():
    """WATTSON_GAS_PRICE, when set to a number: every day's price."""
    try:
        return float(os.environ.get("WATTSON_GAS_PRICE", ""))
    except ValueError:
        return None


def _fallback():
    pinned = _pinned()
    return pinned if pinned is not None else float(os.environ.get("RIVIAN_GAS_PRICE", DEFAULT_GAS_PRICE))


def saved_price(day, fallback=None, hist=None, weeks=None):
    """A day's price from what is saved, never the network: the day's
    history entry (not a fallback), else its EIA week, else the latest saved
    price, else the fallback."""
    if _pinned() is not None:
        return _pinned()
    hist = _load_history() if hist is None else hist
    entry = hist.get(day)
    if entry and entry.get("source") != "fallback":
        try:
            return float(entry["price"])
        except (KeyError, TypeError, ValueError):
            pass
    weeks = _load_eia().get("weeks") if weeks is None else weeks
    price = week_price(weeks, day)
    if price is not None:
        return price
    known = [d for d, e in hist.items() if e.get("source") != "fallback"]
    if known:
        return float(hist[max(known)]["price"])
    return _fallback() if fallback is None else fallback


# Process-local cache, cleared when new EIA prices arrive.
_mem_cache = {}


def get_gas_price(for_date=None):
    """Gas price for a date (YYYY-MM-DD), defaulting to today. Fetches EIA
    at most once a day; a day's price is its EIA week's."""
    if _pinned() is not None:
        return _pinned()  # no network at all
    for_date = for_date or _today()
    if for_date in _mem_cache:
        return _mem_cache[for_date]
    data = refresh()
    price = saved_price(for_date, hist=_load_history(), weeks=data.get("weeks"))
    _mem_cache[for_date] = price
    return price


if __name__ == "__main__":
    # Check the area and today's price (fetches once, like a poll):
    #   python gasprice.py
    data = refresh()
    weeks = data.get("weeks") or {}
    print(f"Area: {data.get('name', '?')} ({data.get('code', '?')})  "
          f"State: {data.get('state') or '?'}  Weeks: {len(weeks)}  "
          f"Latest: {max(weeks) if weeks else '-'} ${week_price(weeks, _today()) if weeks else '-'}")
    if not weeks:
        print("EIA prices could not be fetched; the latest saved price is used. Retried tomorrow.")
