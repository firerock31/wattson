"""Shared configuration for Wattson, the open-source Rivian tracker."""
import os
import re
from pathlib import Path
from zoneinfo import ZoneInfo

BASE = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("RIVIAN_DB_PATH", BASE / "rivian.db"))
TOKENS_PATH = Path(os.environ.get("RIVIAN_TOKENS_PATH", BASE / "tokens.enc"))
_key_path = os.environ.get("RIVIAN_TOKEN_KEY_PATH")
KEY_PATH = Path(_key_path) if _key_path else None
STATE_PATH = BASE / "poller_state.json"
FLAG_REAUTH = BASE / "NEEDS_REAUTH"
# When a drive is expected, a watch file with an "until" epoch can be
# written here; poller.py captures at 1-min resolution until then,
# regardless of the cloud tier (which can lag and still say "asleep").
WATCH_PATH = BASE / "drive_watch.json"
# Burst-mode heartbeat: poller.py --burst touches this file on every poll.
# The overlap guard checks it (not the snapshots table), so a lone single
# poll can never false-positive as "previous burst still running".
BURST_HEARTBEAT_PATH = BASE / "burst_heartbeat"
BURST_PID_PATH = BASE / "burst.pid"
# Where the generated dashboard HTML goes. Override with RIVIAN_REPORT_PATH
# (the Docker setup points it at the served www/ directory).
REPORT_PATH = Path(os.environ.get(
    "RIVIAN_REPORT_PATH", BASE / "www" / "rivian-dashboard.html"))

# Home coordinates live in the environment (see .env.example), never in
# source. Needed to detect home charging sessions and compute home cost.
HOME_LAT = float(os.environ.get("RIVIAN_HOME_LAT", "nan"))
HOME_LON = float(os.environ.get("RIVIAN_HOME_LON", "nan"))
# Home charging cost in $/kWh, all-in for your utility rate. Used for the
# cost shown on home charging sessions.
HOME_KWH_RATE = float(os.environ.get("RIVIAN_HOME_KWH_RATE", "0.30"))
# Display name for the dashboard hero. Falls back to the vehicle name on
# your Rivian account, then to a generic label.
VEHICLE_NAME = os.environ.get("RIVIAN_VEHICLE_NAME", "")


def model_id(text) -> str:
    """"R2", "R1T" or "R1S" when the text names one (Rivian's "R1T", a
    setting like "Rivian r1s"), else ""."""
    found = re.search(r"\b(r1t|r1s|r2)\b", str(text or "").lower())
    return found.group(1).upper() if found else ""


def _saved_model() -> str:
    """The model Rivian reported when the car was linked, as saved in the
    database (meta key vehicle_model), or "" before the first link."""
    import sqlite3
    try:
        con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=2)
        try:
            row = con.execute(
                "SELECT value FROM meta WHERE key = 'vehicle_model'").fetchone()
        finally:
            con.close()
    except sqlite3.Error:
        return ""
    return (row[0] or "") if row else ""


# The car's model, used for its battery size, tire pressure target, the
# Classic header and the 3D model Studio opens on. RIVIAN_VEHICLE_MODEL
# wins; otherwise the model saved when linking. "" means unknown, which
# everything treats as an R2.
_MODEL_SETTING = os.environ.get("RIVIAN_VEHICLE_MODEL", "").strip()
SAVED_MODEL = _saved_model()
VEHICLE_MODEL = model_id(_MODEL_SETTING) or model_id(SAVED_MODEL)


def _gas_car():
    """The gas vehicle savings are measured against: (MPG, kind).

    A gas car of the same kind: a 25 MPG SUV for the R2 (and an unknown
    model), a 20 MPG pickup for the R1T (full-size gas pickups average about
    20 combined) and a 20 MPG SUV for the R1S (three-row gas SUVs, about
    18-22). WATTSON_GAS_COMPARISON_MPG (or the older RIVIAN_GAS_MPG)
    overrides the MPG; the kind stays the model's.
    """
    mpg, kind = {"R1T": (20.0, "pickup"), "R1S": (20.0, "SUV")}.get(VEHICLE_MODEL, (25.0, "SUV"))
    setting = (os.environ.get("WATTSON_GAS_COMPARISON_MPG", "").strip()
               or os.environ.get("RIVIAN_GAS_MPG", "").strip())
    return (float(setting) if setting else mpg), kind


GAS_COMPARISON_MPG, GAS_COMPARISON_KIND = _gas_car()


def model_warning(setting: str = None, saved: str = None) -> str | None:
    """A plain message when the model setting or the saved model can't be
    read, else None."""
    setting = _MODEL_SETTING if setting is None else setting
    saved = SAVED_MODEL if saved is None else saved
    if setting and not model_id(setting):
        return (f"RIVIAN_VEHICLE_MODEL={setting!r} is not R2, R1T or R1S, so "
                "it is ignored.")
    if not model_id(setting) and saved and not model_id(saved):
        return (f"Rivian reports this car's model as {saved!r}, which Wattson "
                "does not recognize, so it is treated as an R2. Set "
                "RIVIAN_VEHICLE_MODEL to R2, R1T or R1S in .env.")
    return None


# Target cold tire pressure in PSI, from the tire and loading placard on
# the driver's door jamb. The dashboard Tires tile warns relative to this
# target: yellow at 10% below it, red at 20% below it, yellow at 15%
# above it (over-inflation). Unset, an R1T or R1S uses 48 PSI and an R2
# (or an unknown model) 42 PSI; tire options vary, so check your placard.
R1_TIRE_TARGET_PSI = 48.0
R2_TIRE_TARGET_PSI = 42.0


def _tire_target_psi() -> float:
    setting = os.environ.get("RIVIAN_TIRE_TARGET_PSI", "").strip()
    if setting:
        return float(setting)
    return R1_TIRE_TARGET_PSI if VEHICLE_MODEL.startswith("R1") else R2_TIRE_TARGET_PSI


TIRE_TARGET_PSI = _tire_target_psi()
# Local timezone for dashboard dates/times (IANA name).
LOCAL_TZ = ZoneInfo(os.environ.get("WATTSON_TIMEZONE",
                                  "America/Los_Angeles"))
# Canonical public origin for CSRF origin checks (e.g.
# "https://dashboard.example.com"). When set, it is authoritative: the
# check compares against it, not against the request's Host, so the
# public scheme never needs to be reconstructed from proxy headers.
# Leave unset for local-only use, where the request itself is the origin.
PUBLIC_ORIGIN = os.environ.get("WATTSON_PUBLIC_ORIGIN", "").strip() or None

# Historical weather (Open-Meteo) gives trips and parked days their outside
# temperature. At most this many requests per local day, for both together;
# 0 stops them all. Open-Meteo's free limit is 10,000 a day.
WEATHER_DAILY_REQUESTS = max(0, int(
    os.environ.get("WATTSON_WEATHER_DAILY_REQUESTS", "").strip() or 100))
# Days without a drive are looked up too, for Battery health. Set to 0 to
# look up trips only.
PARKED_DAY_WEATHER = (
    os.environ.get("WATTSON_PARKED_DAY_WEATHER", "").strip().lower()
    not in ("0", "false", "no", "off"))

# Subset of GraphQL vehicle-state properties we poll (keeps payloads small).
# NOTE: "powerKW" is NOT a valid vehicleState field (Rivian returns
# GRAPHQL_VALIDATION_FAILED for it), so charge power is derived from the
# SoC curve instead of read live. Kept as a tuple for deterministic query
# order (a set randomizes field order per process via hash randomization,
# which made API errors harder to diagnose).
PROPS = (
    "batteryLevel",
    "batteryCapacity",
    "distanceToEmpty",
    "chargerState",
    "chargerStatus",
    "chargePortState",
    "powerState",
    "gearStatus",
    "gnssLocation",
    "geoLocation",
    "gnssSpeed",
    "vehicleMileage",
    "cloudConnection",
    "cabinPreconditioningStatus",
    "driveMode",
)
# Properties worth having but not worth losing a poll over: Rivian fails the
# whole request when it rejects one field, so riv.py asks again without these
# and leaves them out for a while. otaCurrentVersion is the installed
# software version; its year, week and number come separately too, but only
# repeat what the version string says.
OPTIONAL_PROPS = ("otaCurrentVersion",)

# Adaptive polling tiers (seconds). Reads hit Rivian's cloud cache, not the
# car, so fast polling while driving costs no extra battery: the car is
# already awake. We back off hard once it looks asleep.
POLL_INTERVAL_DRIVING = 30    # moving (odo/GPS): 30s trip resolution, car awake
POLL_INTERVAL_PARKED = 300    # parked but awake: catch drive starts quickly
POLL_INTERVAL_ASLEEP = 1800  # asleep: heartbeat only, don't delay deep sleep

# Trips shorter than this are noise (SoC resolution makes their Wh/mi junk);
# they roll into the daily "errands" aggregate instead of individual rows.
TRIP_MIN_SECONDS = 3 * 60

# gnssSpeed above this means the car is moving. Unit unconfirmed (m/s? mph?);
# kept small.
SPEED_DRIVE_EPS = 0.5

# Peak charge power at or above this means DC fast charging; below is AC
# (home wall chargers top out well under this on the R2).
DC_FAST_MIN_KW = 20.0

# Usable battery capacity (kWh) for energy math, for the R2. Rivian rates the R2 at
# 87.9 kWh usable (their support page); the API's batteryCapacity=91.4 sits
# between usable and the ~94 kWh gross, so all SoC-derived kWh figures use
# 87.9. Cross-checked against the car's own trip meter (a 1.3% SoC
# drop read ~1.1 kWh, implying ~88 kWh usable, not 91.4).
R2_USABLE_KWH = 87.9
R2_REPORTED_KWH = 91.4
# An R1's reported batteryCapacity is scaled by the R2's usable/reported
# ratio (about 0.96) to estimate its usable size. This assumes the R1
# reports the same kind of figure as the R2, which has not been checked
# on an R1; RIVIAN_USABLE_KWH gives exact numbers.
REPORTED_TO_USABLE = R2_USABLE_KWH / R2_REPORTED_KWH


def _reported_kwh() -> float | None:
    """The pack capacity the car last reported (batteryCapacity), if any."""
    import sqlite3
    try:
        con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=2)
        try:
            row = con.execute(
                "SELECT capacity_kwh FROM snapshots WHERE capacity_kwh > 0"
                " ORDER BY ts DESC LIMIT 1").fetchone()
        finally:
            con.close()
    except sqlite3.Error:
        return None
    return float(row[0]) if row else None


def _usable_kwh() -> float:
    """Usable capacity for SoC-to-kWh figures, worked out once at start.

    RIVIAN_USABLE_KWH wins when set (Rivian's usable figure for your pack).
    Otherwise an R2 uses Rivian's rated 87.9 kWh. An R1T or R1S comes in
    several pack sizes, so it estimates from the capacity the car itself
    reports with each poll, scaled by REPORTED_TO_USABLE; set
    RIVIAN_USABLE_KWH for exact numbers.
    """
    setting = os.environ.get("RIVIAN_USABLE_KWH", "").strip()
    if setting:
        return float(setting)
    if model_id(VEHICLE_MODEL).startswith("R1"):
        reported = _reported_kwh()
        if reported:
            return round(reported * REPORTED_TO_USABLE, 1)
    return R2_USABLE_KWH


USABLE_KWH = _usable_kwh()

# Stale-charging fix: the API's "charging" state goes stale when the car
# sleeps mid-session. SoC is ground truth: if SoC stays flat for this many
# minutes inside a charge segment, the session is over; analyze.py ends it
# at the last snapshot where SoC genuinely increased.
CHARGE_STALE_SOC_MINUTES = 30

# Skip the stale check at or above this SoC: near full, cell balancing and
# trickle charging can hold SoC flat while the charger is genuinely active.
CHARGE_STALE_SKIP_SOC = 90.0

# vehicleMileage unit: the API reports a raw number; a reading in the
# hundreds of thousands on a new vehicle is consistent with meters.
# Confirm against the in-app odometer.
ODOMETER_METERS_PER_UNIT = 1.0

