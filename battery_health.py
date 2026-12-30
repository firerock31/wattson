#!/usr/bin/env python3
"""Battery health: is the pack losing capacity, or is it cold weather?

The car reports its own estimate of pack capacity with every poll. This
module boils those readings down to weekly medians, joins them to outside
temperature, and separates the part of any drift that follows temperature
from the part that follows time. docs/battery-health-spec.md explains the
method and what it cannot tell.

Everything above the "database" section is a pure function, so it can be
tested without one.

Usage:
    python battery_health.py                          # print the report
    python battery_health.py --export csv             # anonymized weekly data
    python battery_health.py --export json --out FILE
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
import re
import sqlite3
import sys
from bisect import bisect_left
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path
from statistics import mean, median, pstdev

from config import DB_PATH, LOCAL_TZ, ODOMETER_METERS_PER_UNIT, VEHICLE_MODEL
from readings import drop_glitches

# Which readings count
MIN_RANGE_SOC = 20.0        # % below which range / battery % is mostly rounding
WAKE_SETTLE_S = 10 * 60     # estimates can still be moving this long after waking
CHARGING_STATES = ("charging_active", "charging_connecting", "charging")
CELL_REACH_DEG = 0.5        # a cached weather cell this close still counts
TRIP_TEMP_REACH_S = 12 * 3600
BASELINE_DAYS = 7           # days with data; the 100 on the Classic chart

# When a verdict is allowed
MIN_SPAN_DAYS = 90
MIN_WEEKS = 8
MIN_TEMP_COVERAGE = 0.6     # share of weeks with a known temperature
MIN_TEMP_SPREAD_F = 15.0
FULL_YEAR_DAYS = 365
MAX_TIME_TEMP_CORR = 0.8    # above this, cold and age cannot be told apart
MATERIAL_PCT = 1.0          # a change smaller than this is not worth a verdict
STABLE_CI_PCT = 3.0         # an interval inside +/- this is tight enough
WIDE_CI_PCT = 5.0           # a yearly interval this wide needs a word of context
MAX_UPDATES = 8             # earlier software updates listed on the dashboards
PATTERN_PCT = 1.5           # capacity and range differ when this far apart
MIN_ODO_SPAN_MI = 1000.0
LAG_WEEKS = 5               # window for a pack that follows the season slowly
WARM_AGAIN_F = 5.0          # how close to the first weeks counts as warm again
COLD_BELOW_F = 55.0         # threshold for a pack that only minds real cold
MISFIT = 2.0                # times the best form's squared error: clearly worse

# When a jump in the estimate is put down to a software update
SHIFT_REACH_DAYS = 7        # a jump this close to the update counts as its doing
SHIFT_WINDOW_DAYS = 28      # days compared on either side of the update
SHIFT_MIN_DAYS = 5          # days with readings needed on both sides of a jump
SHIFT_OVER_USUAL = 1.25     # times the biggest jump seen away from updates
SHIFT_TEMP_F = 8.0          # weather that turned this much may explain it instead

# Saved daily figures (the battery_days table)
DAYS_VERSION = 1            # raise when daily figures are worked out differently

EXPORT_SCHEMA = 1
EXPORT_FIELDS = ("week_start", "odometer_bucket_mi", "capacity_kwh_median",
                 "implied_range_mi_median", "ambient_temp_f_median",
                 "n_samples", "sw_version", "sw_changed")
MODELS = ("R1S", "R1T", "R2")

# Two-sided 95% Student t by degrees of freedom.
_T95 = (12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
        2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086)


# ------------------------------------------------------------- aggregation

def _positive(value) -> bool:
    return (isinstance(value, (int, float)) and math.isfinite(value)
            and value > 0)


def usable_samples(snaps: list[dict], temp_at=None) -> list[dict]:
    """Readings worth using, oldest first, each marked settled or not.

    Expects snaps without glitches (readings.drop_glitches). While the car
    sleeps, every poll returns the same cached reading; only the first counts.
    temp_at(snap) supplies the outside temperature of the ones that do.
    """
    out = []
    last_key = last_sw = online_before = woke = None
    for s in snaps:
        online = s.get("cloud_online")
        if online == 1 and online_before == 0:
            woke = s["ts"]
        elif online == 0:
            woke = None
        if online is not None:
            online_before = online
        if not _positive(s.get("capacity_kwh")):
            continue
        sync = s.get("cloud_sync_ts")
        key = (sync, s.get("soc"), s["capacity_kwh"], s.get("range_mi"))
        sw = s.get("sw_version")
        updated = bool(sw and last_sw and sw != last_sw)
        last_sw = sw or last_sw
        if sync is not None and key == last_key and not updated:
            continue
        last_key = key
        soc, rng, odo = s.get("soc"), s.get("range_mi"), s.get("odometer")
        temp = temp_at(s) if temp_at else s.get("temp_f")
        out.append({
            "ts": s["ts"],
            "capacity": s["capacity_kwh"],
            "range": (rng / soc * 100 if _positive(rng) and _positive(soc)
                      and soc >= MIN_RANGE_SOC else None),
            "odo_mi": (odo * ODOMETER_METERS_PER_UNIT / 1609.344
                       if _positive(odo) else None),
            "settled": (s.get("charger_state") not in CHARGING_STATES
                        and (woke is None or s["ts"] - woke >= WAKE_SETTLE_S)),
            "temp_f": (temp if isinstance(temp, (int, float)) and math.isfinite(temp)
                       else None),
            "sw": sw,
        })
    return out


def _median_of(rows, key):
    values = [r[key] for r in rows if r.get(key) is not None]
    return median(values) if values else None


def _last_of(rows, key):
    return next((r[key] for r in reversed(rows) if r.get(key) is not None),
                None)


def daily(samples: list[dict], tz=LOCAL_TZ) -> list[dict]:
    """Median per local day, from settled readings when the day has any."""
    by_day = defaultdict(list)
    for s in samples:
        by_day[datetime.fromtimestamp(s["ts"], tz).date()].append(s)
    out = []
    for day in sorted(by_day):
        rows = by_day[day]
        settled = [s for s in rows if s["settled"]]
        # Range and capacity fall back separately: a day's only settled
        # readings can all be below MIN_RANGE_SOC.
        rng = _median_of(settled, "range")
        out.append({
            "day": day,
            "capacity": _median_of(settled or rows, "capacity"),
            "range": rng if rng is not None else _median_of(rows, "range"),
            "temp_f": _median_of(settled or rows, "temp_f"),
            "odo_mi": _last_of(rows, "odo_mi"),
            "n": len(settled or rows),
            "sw": _last_of(rows, "sw"),
        })
    return out


def software_changes(days: list[dict]) -> list[tuple[date, str]]:
    """(first day seen, version) of every update after the first known version."""
    out, before = [], None
    for d in days:
        sw = d.get("sw")
        if sw and before and sw != before:
            out.append((d["day"], sw))
        before = sw or before
    return out


def weekly(days: list[dict]) -> list[dict]:
    """Median of the daily medians per week, keyed by its Monday.

    "sw" is the software version at the end of the week, and "sw_changed"
    whether it was first seen that week (None while no version is known).
    """
    def monday(day):
        return day - timedelta(days=day.weekday())

    by_week = defaultdict(list)
    for d in days:
        by_week[monday(d["day"])].append(d)
    changed = {monday(day) for day, _ in software_changes(days)}
    return [{
        "week": week,
        "capacity": _median_of(rows, "capacity"),
        "range": _median_of(rows, "range"),
        "temp_f": _median_of(rows, "temp_f"),
        "odo_mi": _last_of(rows, "odo_mi"),
        "n": sum(r["n"] for r in rows),
        "sw": _last_of(rows, "sw"),
        "sw_changed": int(week in changed) if _last_of(rows, "sw") else None,
    } for week, rows in sorted(by_week.items())]


# --------------------------------------------------------------- the model

def _t95(df: float) -> float:
    df = max(1, int(df))
    return _T95[df - 1] if df <= len(_T95) else 1.96 + 2.5 / df


def correlation(xs, ys) -> float:
    mx, my = mean(xs), mean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    if sxx <= 0 or syy <= 0:
        return 0.0
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / math.sqrt(sxx * syy)


def fit(xs, ys, temps=None) -> dict | None:
    """Least squares y = a + slope * x (+ temp * temperature).

    Returns {"slope": (value, low, high), "temp": the same or None}, with
    95% intervals, or None when the data cannot support the fit. Weekly
    values drift rather than scatter, so neighbours are not independent:
    the intervals are widened by the residuals' lag-1 autocorrelation.
    """
    n, k = len(xs), 2 if temps is None else 3
    if n < k + 2:
        return None
    mx, my = mean(xs), mean(ys)
    dx, dy = [x - mx for x in xs], [y - my for y in ys]
    sxx = sum(x * x for x in dx)
    sxy = sum(x * y for x, y in zip(dx, dy))
    if sxx <= 0:
        return None
    if temps is None:
        slope, coef = sxy / sxx, None
        resid = [y - slope * x for x, y in zip(dx, dy)]
        inverse = (1 / sxx, None)
    else:
        mt = mean(temps)
        dt = [t - mt for t in temps]
        stt = sum(t * t for t in dt)
        sxt = sum(x * t for x, t in zip(dx, dt))
        sty = sum(t * y for t, y in zip(dt, dy))
        det = sxx * stt - sxt * sxt
        if det <= 1e-9 * sxx * stt or stt <= 0:
            return None
        slope = (stt * sxy - sxt * sty) / det
        coef = (sxx * sty - sxt * sxy) / det
        resid = [y - slope * x - coef * t for x, t, y in zip(dx, dt, dy)]
        inverse = (stt / det, sxx / det)
    rss = sum(r * r for r in resid)
    rho = (sum(a * b for a, b in zip(resid, resid[1:])) / rss
           if rss > 1e-12 else 0.0)
    # Short series understate autocorrelation; the second term corrects it.
    rho = min(0.9, max(0.0, rho + (1 + 3 * rho) / n)) if rss > 1e-12 else 0.0
    widen = (1 + rho) / (1 - rho)
    margin = _t95(n / widen - k)

    def interval(value, inv):
        half = margin * math.sqrt(rss / (n - k) * inv * widen)
        return (value, value - half, value + half)

    return {"slope": interval(slope, inverse[0]),
            "temp": None if coef is None else interval(coef, inverse[1]),
            "rss": rss}


def _biggest_jump(days: list[dict]) -> tuple[int, tuple] | None:
    """(index of the first day after it, kWh as (value, low, high)) of the
    step that best explains these days on top of a straight line."""
    line = [(d["day"] - days[0]["day"]).days for d in days]
    caps = [d["capacity"] for d in days]
    best = None
    for i in range(SHIFT_MIN_DAYS, len(days) - SHIFT_MIN_DAYS + 1):
        found = fit([int(j >= i) for j in range(len(days))], caps, line)
        if found and (best is None or found["rss"] < best[1]["rss"]):
            best = i, found
    return best and (best[0], best[1]["slope"])


def _usual_jump(days: list[dict], changes) -> float:
    """The biggest jump (kWh) this estimate makes with no update near it."""
    window, biggest = timedelta(days=SHIFT_WINDOW_DAYS), 0.0
    middle = days[0]["day"] + window
    while middle + window <= days[-1]["day"]:
        near = [d for d in days if abs(d["day"] - middle) <= window]
        jump = _biggest_jump(near)
        if jump and all(abs((near[jump[0]]["day"] - changed).days) > SHIFT_REACH_DAYS
                        for changed, _ in changes):
            biggest = max(biggest, abs(jump[1][0]))
        middle += window / 2
    return biggest


def software_shifts(days: list[dict]) -> list[dict]:
    """Jumps in the capacity estimate that came with a software update.

    Around each update, find the biggest jump. It counts when it is within a
    week of the update, clearly not noise, at least MATERIAL_PCT, bigger than
    any jump this estimate makes without an update, and the weather did not
    turn the same way at the same time.
    """
    changes, shifts = software_changes(days), []
    if not changes:
        return shifts
    floor = MATERIAL_PCT / 100 * mean(d["capacity"] for d in days[:BASELINE_DAYS])
    window = timedelta(days=SHIFT_WINDOW_DAYS)
    usual = None
    # A jump hides a smaller one nearby, so look again after removing any.
    for _ in range(2):
        found = len(shifts)
        level = without_shifts(days, shifts)
        for changed, _version in changes:
            near = [d for d in level if abs(d["day"] - changed) <= window]
            jump = _biggest_jump(near)
            if not jump:
                continue
            i, (kwh, low, high) = jump
            day = near[i]["day"]
            if (abs((day - changed).days) > SHIFT_REACH_DAYS
                    or abs(kwh) < floor or low <= 0 <= high):
                continue
            warmer = [_median_of(part, "temp_f") for part in
                      (near[max(0, i - SHIFT_REACH_DAYS):i],
                       near[i:i + SHIFT_REACH_DAYS])]
            if None not in warmer:
                turned = warmer[1] - warmer[0]
                if turned * kwh > 0 and abs(turned) >= SHIFT_TEMP_F:
                    continue
            if usual is None:
                usual = _usual_jump(days, changes)
            if abs(kwh) <= SHIFT_OVER_USUAL * usual:
                continue
            at, version = min(changes, key=lambda c: abs(c[0] - day))
            shifts.append({"version": version, "changed": at, "day": day,
                           "kwh": kwh})
            level = without_shifts(days, shifts)
        if len(shifts) == found:
            break
    return sorted(shifts, key=lambda s: s["day"])


def without_shifts(days: list[dict], shifts: list[dict]) -> list[dict]:
    """days with the capacity estimate put back to its level before each shift."""
    return [d | {"capacity": d["capacity"] - sum(
        s["kwh"] for s in shifts if d["day"] >= s["day"])} for d in days]


def temp_forms(weeks: list[dict]) -> dict[str, list[float]]:
    """Reasonable ways cold could act on the estimate, week by week.

    "same_week" is the plain temperature. "lagged" averages the last few
    weeks, for an estimate that trails the season. "threshold" only counts
    degrees below COLD_BELOW_F. Assuming the wrong one leaves a leftover
    slope that looks just like wear, so a loss has to survive all of them
    (see _forms_agree()).
    """
    temps = [w["temp_f"] for w in weeks]
    window = timedelta(weeks=LAG_WEEKS)
    lagged = []
    for i, week in enumerate(weeks):
        recent = weeks[max(0, i + 1 - LAG_WEEKS):i + 1]
        lagged.append(mean(w["temp_f"] for w in recent
                           if week["week"] - w["week"] < window))
    return {
        "same_week": temps,
        "lagged": lagged,
        "threshold": [min(t, COLD_BELOW_F) for t in temps],
    }


def fit_forms(xs, ys, forms) -> tuple[str | None, dict[str, dict]]:
    """(best-fitting form, every form's fit) for temp_forms()."""
    fits = {}
    for name, values in forms.items():
        # A form that barely varies, or runs in step with time, says nothing.
        if (max(values) - min(values) < MIN_TEMP_SPREAD_F / 2
                or abs(correlation(xs, values)) > MAX_TIME_TEMP_CORR):
            continue
        model = fit(xs, ys, values)
        if model:
            fits[name] = model
    best = min(fits, key=lambda name: fits[name]["rss"]) if fits else None
    return best, fits


def _forms_agree(fits, best, baseline, full_year) -> bool:
    """True when every fitted form shows a loss.

    Each must estimate at least MATERIAL_PCT a year, with an interval below
    zero. The interval of a wrong form is wide because it leaves the seasons
    in its residuals, which says nothing about the pack. So once the data
    covers a full year, only forms that fit about as well as the best one
    need a clear interval.
    """
    return all(f["slope"][0] / baseline * 100 <= -MATERIAL_PCT
               and (f["slope"][2] < 0
                    or full_year and f["rss"] > MISFIT * fits[best]["rss"])
               for f in fits.values())


def _scaled(triple, factor):
    return tuple(v * factor for v in triple) if triple else None


def _rate(result, baseline):
    """A fitted slope as kWh and % of baseline: {"kwh": .., "pct": ..}."""
    if not result:
        return None
    return {"kwh": result["slope"],
            "pct": _scaled(result["slope"], 100 / baseline)}


# ----------------------------------------------------------------- verdict

def _compare(capacity_pct, range_pct) -> str | None:
    if range_pct is None:
        return None
    if range_pct <= -PATTERN_PCT and range_pct - capacity_pct <= -PATTERN_PCT:
        return "range_only" if capacity_pct > -PATTERN_PCT else "range_more"
    if capacity_pct <= -PATTERN_PCT and capacity_pct - range_pct <= -PATTERN_PCT:
        return "capacity_only" if range_pct > -PATTERN_PCT else "capacity_more"
    if capacity_pct <= -PATTERN_PCT and range_pct <= -PATTERN_PCT:
        return "together"
    return "steady"


def _coupled(weeks) -> bool:
    """True when range simply mirrors capacity, so it adds no evidence."""
    both = [w for w in weeks if w["range"] is not None]
    if len(both) < 4:
        return False
    caps = [w["capacity"] for w in both]
    ratios = [w["range"] / w["capacity"] for w in both]
    return (pstdev(ratios) / mean(ratios) < 0.005
            and pstdev(caps) / mean(caps) > 0.005)


def _judge(r: dict) -> tuple[str, str]:
    """(verdict, reason) from the figures analyze_days() has collected."""
    if r["span_days"] < MIN_SPAN_DAYS:
        return "insufficient", "short"
    if r["n_weeks"] < MIN_WEEKS:
        return "insufficient", "few_weeks"
    if r["temp_weeks"] < max(MIN_WEEKS, MIN_TEMP_COVERAGE * r["n_weeks"]):
        return "insufficient", "no_temps"
    if r["temp_span_days"] < MIN_SPAN_DAYS:
        return "insufficient", "short_temps"
    if r["temp_spread_f"] < MIN_TEMP_SPREAD_F:
        if r["span_days"] < FULL_YEAR_DAYS:
            return "insufficient", "no_spread"
        trend, temp = r["raw"], None
    elif not r["adjusted"]:
        return "inconclusive", "confounded"
    else:
        trend, temp = r["adjusted"], r["temp_effect"]
    if not trend:
        return "inconclusive", "wide"
    value, low, high = trend["pct"]
    if high < 0 and value <= -MATERIAL_PCT:
        if not temp:
            return "inconclusive", "no_spread"
        if r["temp_span_days"] < FULL_YEAR_DAYS and not r["warm_again"]:
            return "inconclusive", ("unmatched" if r["warm_again"] is None
                                    else "still_cold")
        if not r["forms_agree"]:
            return "inconclusive", "depends"
        return "loss", "adjusted"
    if (temp and temp[1] > 0 and value > -2 * MATERIAL_PCT
            and r["temp_swing_pct"] >= MATERIAL_PCT):
        return "seasonal", "tracks_temp"
    if value > -MATERIAL_PCT and low > -STABLE_CI_PCT and high < STABLE_CI_PCT:
        return "stable", "flat"
    return "inconclusive", "wide"


def _confidence(r: dict) -> str | None:
    if r["verdict"] in ("insufficient", "inconclusive"):
        return None
    span = r["temp_span_days"] if r["adjusted"] else r["span_days"]
    level = 0 if span < 180 else 1 if span < FULL_YEAR_DAYS else 2
    trend = r["trend"]
    if (trend["pct"][2] - trend["pct"][1] > 2 * STABLE_CI_PCT
            or r["temp_weeks"] < 0.8 * r["n_weeks"]):
        level -= 1
    if r["shifts"]:
        level -= 1
    if r["verdict"] == "loss" and not r["forms_clear"]:
        level -= 1
    return ("low", "medium", "high")[max(0, level)]


def analyze_days(days: list[dict]) -> dict:
    """The report from daily medians (see daily() for their shape).

    Wear is gradual, so a jump that came with a software update is taken out
    of the days before the trend is fitted. Current figures, the raw trend
    and the export stay as the car reported them.
    """
    shifts = software_shifts(days)
    r = _analyze_days(days, shifts)
    if shifts:
        level = _analyze_days(without_shifts(days, shifts), shifts)
        # Removing a rise can uncover a loss, but one that shows only after
        # our own correction is not enough to claim it.
        if level["verdict"] == "loss" != r["verdict"]:
            level |= {"verdict": "inconclusive", "reason": "software",
                      "confidence": None}
        r |= {key: level[key] for key in (
            "verdict", "reason", "confidence", "adjusted", "trend",
            "temp_effect", "temp_form", "forms_clear", "per_10k_mi")}
        r["level_weeks"] = level["weeks"]
    return r


def _analyze_days(days: list[dict], shifts: list[dict]) -> dict:
    weeks = weekly(days)
    first, last = days[:BASELINE_DAYS], days[-BASELINE_DAYS:]
    base = mean(d["capacity"] for d in first)
    now = _median_of(last, "capacity")
    base_ranges = [d["range"] for d in first if d["range"] is not None]
    base_range = mean(base_ranges) if base_ranges else None
    now_range = _median_of(last, "range")
    change = 100 * (now / base - 1)
    range_change = (100 * (now_range / base_range - 1)
                    if base_range and now_range else None)

    def years(w):
        return (w["week"] - weeks[0]["week"]).days / 365.25

    known = [w for w in weeks if w["temp_f"] is not None]
    temps = [w["temp_f"] for w in known]
    temp_days = [d["day"] for d in days if d["temp_f"] is not None]
    temp_span = (temp_days[-1] - temp_days[0]).days + 1 if temp_days else 0
    # Missing weeks must not turn last season into "recent" weather.
    window = timedelta(weeks=LAG_WEEKS)
    early = [w["temp_f"] for w in known if w["week"] - weeks[0]["week"] < window]
    recent = [w["temp_f"] for w in known if weeks[-1]["week"] - w["week"] < window]
    r = {
        "first_day": days[0]["day"], "last_day": days[-1]["day"],
        "span_days": (days[-1]["day"] - days[0]["day"]).days + 1,
        "n_days": len(days), "n_weeks": len(weeks),
        "baseline_kwh": base, "now_kwh": now, "change_pct": change,
        "baseline_range_mi": base_range, "now_range_mi": now_range,
        "range_change_pct": range_change,
        "pattern": _compare(change, range_change),
        "coupled": _coupled(weeks),
        "temp_weeks": len(known), "temp_span_days": temp_span,
        "temp_spread_f": max(temps) - min(temps) if temps else 0.0,
        "raw": _rate(fit([years(w) for w in weeks],
                         [w["capacity"] for w in weeks]), base),
        "adjusted": None, "temp_effect": None, "temp_form": None,
        "temp_swing_pct": 0.0, "forms_agree": False, "forms_clear": False,
        "per_10k_mi": None,
        # A loss only counts once it has been as warm as when tracking began:
        # capacity that is down in the cold may simply come back.
        "warm_again": (mean(recent) >= mean(early) - WARM_AGAIN_F
                       if len(early) == len(recent) == LAG_WEEKS else None),
        "days": days, "weeks": weeks, "level_weeks": weeks,
        "shifts": shifts,
        "software": _last_of(days, "sw"),
        "software_changes": software_changes(days),
    }
    # Temperature only enters the fit when it varied enough, over enough of
    # the weeks, to be measurable.
    use_temp = (temp_span >= MIN_SPAN_DAYS
                and len(known) >= max(MIN_WEEKS, MIN_TEMP_COVERAGE * len(weeks))
                and r["temp_spread_f"] >= MIN_TEMP_SPREAD_F)
    if use_temp:
        forms = temp_forms(known)
        best, fits = fit_forms([years(w) for w in known],
                               [w["capacity"] for w in known], forms)
        if best:
            values = forms[best]
            r["temp_form"] = best
            r["adjusted"] = _rate(fits[best], base)
            r["temp_effect"] = fits[best]["temp"]
            r["temp_swing_pct"] = (fits[best]["temp"][0] * 100 / base
                                   * (max(values) - min(values)))
            # Every form must be testable and still show the loss.
            r["forms_agree"] = (len(fits) == len(forms) and _forms_agree(
                fits, best, base, temp_span >= FULL_YEAR_DAYS))
            r["forms_clear"] = all(f["slope"][2] < 0 for f in fits.values())
    r["trend"] = r["adjusted"] or r["raw"]
    r["verdict"], r["reason"] = _judge(r)
    r["confidence"] = _confidence(r)
    if r["verdict"] != "insufficient":
        r["per_10k_mi"] = _mileage(weeks, base, use_temp)
    return r


def _mileage(weeks, base, use_temp):
    rows = [w for w in weeks if w["odo_mi"] is not None
            and (w["temp_f"] is not None or not use_temp)]
    if len(rows) < MIN_WEEKS:
        return None
    miles = [w["odo_mi"] / 10_000 for w in rows]
    if (max(miles) - min(miles)) * 10_000 < MIN_ODO_SPAN_MI:
        return None
    caps = [w["capacity"] for w in rows]
    if not use_temp:
        return _rate(fit(miles, caps), base)
    best, fits = fit_forms(miles, caps, temp_forms(rows))
    return _rate(fits[best], base) if best else None


def adjusted_series(r: dict) -> list[tuple[date, float, float]]:
    """(week, raw, adjusted) capacity, 100 = first-week baseline.

    Adjusted is what the car would have reported at the temperature of the
    first week, without the shifts that came with software updates. Empty
    unless temperature and time can be told apart.
    """
    if not r["temp_effect"]:
        return []
    known = [(w, level["capacity"]) for w, level in zip(r["weeks"], r["level_weeks"])
             if w["temp_f"] is not None]
    temps = temp_forms([w for w, _ in known])[r["temp_form"]]
    coef, scale = r["temp_effect"][0], 100 / r["baseline_kwh"]
    return [(w["week"], w["capacity"] * scale,
             (level - coef * (t - temps[0])) * scale)
            for (w, level), t in zip(known, temps)]


# ----------------------------------------------------------- plain English

def headline(r: dict) -> str:
    return {
        "insufficient": "Not enough data yet",
        "inconclusive": ("Too early to separate software from wear"
                         if r["reason"] == "software" else
                         "Too early to separate cold from wear"),
        "seasonal": "Consistent with cold weather",
        "loss": "Estimate trending down",
        "stable": "Capacity estimate is stable",
    }[r["verdict"]]


def show_rates(r: dict) -> bool:
    """Yearly rates from a few weeks are noise scaled up, so hide them."""
    return r["span_days"] >= MIN_SPAN_DAYS and r["n_weeks"] >= MIN_WEEKS


def signed(value: float, digits: int = 1) -> str:
    """"+1.2" or "-1.2", but "0.0" for anything that rounds to zero."""
    text = f"{value:+.{digits}f}"
    return text if float(text) else text[1:]


def fmt_rate(rate: dict | None) -> str:
    """"-1.2% (-2.0 to -0.4)", or "-" when there is no rate."""
    if not rate:
        return "-"
    value, low, high = rate["pct"]
    return f"{signed(value)}% ({signed(low)} to {signed(high)})"


def software_note(r: dict) -> str | None:
    """The installed software version and when it was first seen."""
    if not r["software"]:
        return None
    if not r["software_changes"]:
        return f"Software {r['software']}."
    day, version = r["software_changes"][-1]
    return f"Software {version}, first seen {day:%b} {day.day}, {day.year}."


def shift_notes(r: dict) -> list[str]:
    """One sentence for each jump that came with a software update."""
    return [f"Software changed to {s['version']} around {s['changed']:%b}"
            f" {s['changed'].day}, {s['changed'].year}; capacity estimate shifted by"
            f" {signed(s['kwh'])} kWh \u2014 may be a BMS recalibration, not "
            + ("wear." if s["kwh"] < 0 else "a real gain.") for s in r["shifts"]]


def explain(r: dict) -> list[str]:
    """The verdict in a few plain sentences."""
    reasons = {
        "short": (f"There are {r['span_days']} days of data so far. A trend "
                  f"needs at least {MIN_SPAN_DAYS}: over a few weeks, normal "
                  "movement in the car's estimate looks like loss."),
        "few_weeks": (f"Only {r['n_weeks']} weeks have usable readings; a "
                      f"trend needs at least {MIN_WEEKS}."),
        "short_temps": (f"Readings with outside temperature span only "
                        f"{r['temp_span_days']} days; at least {MIN_SPAN_DAYS} are needed."),
        "no_temps": (f"Outside temperature is known for {r['temp_weeks']} of "
                     f"{r['n_weeks']} weeks, too few to rule cold weather in "
                     "or out."),
        "no_spread": ("Weekly temperatures varied by only "
                      f"{r['temp_spread_f']:.0f}\u00b0F, too little to measure "
                      "what cold does to this pack."),
        "confounded": ("Temperature and time moved too closely together to "
                       "tell their effects apart."),
        "still_cold": ("The estimate has fallen by more than this simple model "
                       "puts down to cold, but recent weeks are still colder "
                       "than when tracking started. Check again after it warms up."),
        "depends": ("The estimate is falling, but whether cold explains it "
                    "depends on how quickly and how strongly cold acts on this "
                    "pack, which the data cannot settle yet."),
        "wide": ("The trend is still too uncertain to call either "
                 "way."),
        "tracks_temp": ("The car's capacity estimate falls when it is colder, "
                        "and after allowing for that there is no clear loss "
                        "over time."),
        "adjusted": ("The decline persists after adjusting for outside temperature. "
                     "It could reflect wear or a change in how the car estimates capacity."),
        "unmatched": ("Some temperatures are missing from the first or last "
                      "five weeks, so we cannot compare those periods yet."),
        "flat": "The car's capacity estimate shows no meaningful loss.",
        "software": ("Without the shift that came with a software update, the "
                     "estimate would be falling. That depends on how large the "
                     "shift was, which is too uncertain to call it a loss."),
    }
    out = [reasons[r["reason"]]] + shift_notes(r)
    if r["shifts"] and r["verdict"] != "insufficient":
        out.append("The adjusted trend leaves software shifts out, and "
                   "confidence is lower because their size is an estimate.")
    if r["verdict"] == "loss" and not r["forms_clear"]:
        out.append("Confidence is lower because the decline is only clear with "
                   "the best-fitting way of allowing for cold.")
    if r["verdict"] in ("seasonal", "stable"):
        low = r["trend"]["pct"][1]
        if low <= -MATERIAL_PCT:
            out.append(f"The trend interval includes a decline of {-low:.1f}% a year.")
    pattern = {
        "range_only": ("Implied range fell more than the capacity estimate. "
                       "The car's efficiency estimate may have changed."),
        "range_more": "Implied range fell more than the capacity estimate.",
        "capacity_only": "The capacity estimate fell more than implied range.",
        "capacity_more": "The capacity estimate fell more than implied range.",
    }.get(r["pattern"])
    if pattern:
        out.append(pattern)
    if r["coupled"]:
        out.append("Implied range mirrors capacity almost exactly, so the car "
                   "probably works it out from the same estimate. It does not "
                   "confirm a loss.")
    elif r["range_change_pct"] is not None:
        out.append("Implied range may use the same estimate, so it cannot independently confirm wear.")
    if r["span_days"] < FULL_YEAR_DAYS:
        out.append("Check again next spring: a cold-weather dip may reverse as it warms up.")
    return out


def _change(value: float | None) -> str | None:
    return None if value is None else f"{signed(value)}% vs first week"


def _raw_hint(r: dict) -> str | None:
    """Why the raw trend is so vague, when the adjusted one is much clearer."""
    if not r["raw"] or not r["adjusted"]:
        return None
    raw, adjusted = (t["pct"][2] - t["pct"][1] for t in (r["raw"], r["adjusted"]))
    if raw < WIDE_CI_PCT or raw < 2 * adjusted:
        return None
    return ("Wide because cold "
            + ("and software updates are" if r["shifts"] else "is")
            + " mixed in \u2014 see adjusted trend.")


def _earlier_updates(r: dict) -> str | None:
    """The updates before the one software_note() names, newest first."""
    earlier = r["software_changes"][-2::-1]
    if not earlier:
        return None
    shown = [f"{version} ({day:%b} {day.day}"
             + (f", {day.year})" if day.year != r["last_day"].year else ")")
             for day, version in earlier[:MAX_UPDATES]]
    more = len(earlier) - len(shown)
    return ("Earlier updates: " + ", ".join(shown)
            + (f", and {more} more" if more else "") + ".")


def chart_views(r: dict) -> list[dict]:
    """Capacity, implied range and adjusted capacity over 1M / 6M / 1Y / All.

    Every line uses the same FIXED baseline (first week of data = 100), so the
    chart, the figures above it and the verdict below it cannot disagree. The
    range only changes the window, never the meaning. Longer ranges average
    by week or month because capacity moves slowly; finer grain would only add
    noise.

    Each view has points of (label, capacity, range, adjusted), None where
    unknown; marks of (position between points, software version, date); and
    the axis from low to high. The axis is anchored at 100 on top and extends
    only downward (to 90, or lower if the data dips lower): headroom above 100
    would waste space and exaggerate noise. It extends up only if a reading
    lands above 100.
    """
    adjusted = {week: value for week, _, value in adjusted_series(r)}
    base_c, base_r = r["baseline_kwh"], r["baseline_range_mi"]
    points = [(d["day"], 100 * d["capacity"] / base_c,
               100 * d["range"] / base_r if d["range"] is not None and base_r else None,
               # Adjusted figures are weekly.
               adjusted.get(d["day"] - timedelta(days=d["day"].weekday())))
              for d in r["days"]]

    def downsample(pts, freq):
        """Average daily points per day ("D"), week ("W") or month ("M"), as
        (first day, last day, capacity, range, adjusted)."""
        buckets = {}
        for p in pts:
            key = (p[0] if freq == "D" else p[0].isocalendar()[:2]
                   if freq == "W" else (p[0].year, p[0].month))
            buckets.setdefault(key, []).append(p)
        out = []
        for rows in buckets.values():
            known = [[row[i] for row in rows if row[i] is not None] for i in (1, 2, 3)]
            out.append((rows[0][0], rows[-1][0],
                        *(round(mean(v), 2) if v else None for v in known)))
        return out

    span_days = (points[-1][0] - points[0][0]).days
    all_freq = "D" if span_days < 62 else "W" if span_days < 730 else "M"
    views = []
    for key, trailing, freq in (("1M", 30, "D"), ("6M", 182, "W"),
                                ("1Y", 365, "W"), ("All", None, all_freq)):
        window = ([p for p in points if (points[-1][0] - p[0]).days < trailing]
                  if trailing else points)
        shown = downsample(window, freq)
        if len(shown) < 2:
            # Too little data to average; stay daily.
            freq, shown = "D", downsample(window, "D")
        if len(shown) < (2 if key == "All" else 7):
            continue
        # Between the last point on the old version and the first on the new.
        marks = []
        for day, version in r["software_changes"]:
            i = sum(last < day for _, last, *_ in shown)
            if 0 < i < len(shown):
                marks.append((i - 0.5, version, f"{day:%b} {day.day}, {day.year}"))
        values = [v for p in shown for v in p[2:] if v is not None]
        views.append({
            "key": key,
            "points": [(first.strftime("%b '%y" if freq == "M" else "%b %d"), *lines)
                       for first, _, *lines in shown],
            "marks": marks,
            "low": min(90, math.floor(min(values) - 1)),
            "high": 100 if max(values) <= 100 else math.ceil(max(values) + 0.5),
        })
    return views


def summary(r: dict | None) -> dict | None:
    """Everything the dashboards show, already worded and formatted.

    Classic and Studio only lay this out, so they cannot differ.
    """
    if r is None:
        return None
    too_short = f"needs {MIN_SPAN_DAYS} days and {MIN_WEEKS} weeks with readings"
    ready = show_rates(r)

    def trend(rate, missing):
        if not ready or not rate:
            return {"value": None, "note": missing}
        value, low, high = rate["pct"]
        return {"value": signed(value),
                "note": f"{signed(low)} to {signed(high)}% likely range",
                "kwh": f"{signed(rate['kwh'][0])} kWh / year"}

    n0 = min(r["n_days"], BASELINE_DAYS)
    has_range = r["range_change_pct"] is not None
    changes = r["software_changes"]
    adjusted = bool(r["temp_effect"])
    return {
        "verdict": headline(r),
        "confidence": r["confidence"],
        "note": explain(r)[0],
        "shifts": shift_notes(r),
        "details": explain(r)[1 + len(r["shifts"]):],
        "capacity": {"value": f"{r['now_kwh']:.1f}",
                     "change": _change(r["change_pct"]),
                     "baseline": f"{r['baseline_kwh']:.1f}"},
        "range": {"value": f"{r['now_range_mi']:.0f}",
                  "change": _change(r["range_change_pct"]),
                  "baseline": f"{r['baseline_range_mi']:.0f}"} if has_range else None,
        "no_range": f"no reading above {MIN_RANGE_SOC:.0f}% battery",
        "baseline": f"100 = {r['baseline_kwh']:.1f} kWh, first "
                    + ("week" if n0 == BASELINE_DAYS else f"{n0} days"),
        "adjusted_name": (None if not adjusted else
                          "Capacity, adjusted for temperature and software shifts"
                          if r["shifts"] else "Capacity, adjusted for temperature"),
        "raw": trend(r["raw"], too_short) | {"hint": _raw_hint(r) if ready else None},
        "adjusted": trend(r["adjusted"], "cannot be separated yet" if ready else too_short),
        "per_10k_mi": fmt_rate(r["per_10k_mi"]) if r["per_10k_mi"] else None,
        "coverage": f"Temperature known for {r['temp_weeks']} of {r['n_weeks']} weeks.",
        "software": software_note(r),
        "software_version": r["software"],
        "software_since": (f"since {changes[-1][0]:%b} {changes[-1][0].day},"
                           f" {changes[-1][0].year}" if changes else None),
        "earlier_updates": _earlier_updates(r),
        "views": chart_views(r),
    }


def text_report(r: dict | None) -> str:
    if r is None:
        return "Battery health: no capacity readings yet."
    lines = [f"Battery health: {headline(r)}"
             + (f" ({r['confidence']} confidence)" if r["confidence"] else ""),
             f"Data: {r['first_day']} to {r['last_day']}, {r['n_days']} days "
             f"with readings, temperature for {r['temp_weeks']} of "
             f"{r['n_weeks']} weeks",
             f"Estimated capacity: {r['now_kwh']:.1f} kWh over the last seven days with readings, "
             f"{signed(r['change_pct'])}% vs {r['baseline_kwh']:.1f} at the start"]
    if r["range_change_pct"] is not None:
        lines.append(f"Implied full range: {r['now_range_mi']:.0f} mi, "
                     f"{signed(r['range_change_pct'])}% vs "
                     f"{r['baseline_range_mi']:.0f} at the start")
    if show_rates(r):
        for label, rate in (("Raw trend", r["raw"]),
                            ("Temperature-adjusted", r["adjusted"])):
            if rate:
                value, low, high = rate["kwh"]
                lines.append(f"{label}: {fmt_rate(rate)} a year; "
                             f"{signed(value, 2)} kWh ({signed(low, 2)} to {signed(high, 2)})")
        if r["per_10k_mi"]:
            lines.append(f"Per 10,000 miles: {fmt_rate(r['per_10k_mi'])}")
    software = software_note(r)
    return "\n".join(lines + [software] * bool(software) + [""] + explain(r))


# ------------------------------------------------------------------ export

def export_data(weeks: list[dict], model: str = "") -> dict:
    """Anonymized weekly data, built from an explicit list of fields so
    nothing else about the car or its owner can slip in."""
    def rounded(value, digits):
        return None if value is None else round(value, digits)

    def version(value):
        return value if value and re.fullmatch(r"\d+(\.\d+)+", value) else None

    return {
        "schema": EXPORT_SCHEMA,
        "model": model if model in MODELS else "unknown",
        "pack": None,
        "trim": None,
        "weeks": [dict(zip(EXPORT_FIELDS, (
            w["week"].isoformat(),
            None if w["odo_mi"] is None else int(w["odo_mi"] // 1000) * 1000,
            rounded(w["capacity"], 1),
            rounded(w["range"], 0),
            None if w["temp_f"] is None else 5 * round(w["temp_f"] / 5),
            w["n"], version(w["sw"]), w["sw_changed"]))) for w in weeks],
    }


def export_csv(data: dict) -> str:
    out = io.StringIO(newline="")
    writer = csv.writer(out)
    writer.writerow(("model", "pack", "trim") + EXPORT_FIELDS)
    for w in data["weeks"]:
        writer.writerow([data["model"], data["pack"], data["trim"]]
                        + [w[f] for f in EXPORT_FIELDS])
    return out.getvalue()


# ---------------------------------------------------------------- database

SNAPSHOT_COLUMNS = ("ts, soc, capacity_kwh, range_mi, charger_state, odometer,"
                    " cloud_online, cloud_sync_ts, lat, lon, sw_version")


def _midnight(day: date) -> float:
    return datetime(day.year, day.month, day.day, tzinfo=LOCAL_TZ).timestamp()


def _local_day(ts) -> date:
    return datetime.fromtimestamp(ts, LOCAL_TZ).date()


# A reading that settles whether zeroed ones next to it are glitches.
NOT_ZEROED = "(soc > 0 OR (soc = 0 AND range_mi > 0))"


def _snapshots(con, start: date | None, end: date | None) -> list[dict]:
    """Snapshots from the start through the end day, without glitches, plus
    what usable_samples() needs to judge the first of them."""
    names = [c.strip() for c in SNAPSHOT_COLUMNS.split(",")]
    have = {row[1] for row in con.execute("PRAGMA table_info(snapshots)")}
    # A database the poller has not upgraded yet has no sw_version.
    columns = ", ".join(c if c != "sw_version" or c in have else f"NULL AS {c}"
                        for c in names)

    def rows(where, params=()):
        return [dict(zip(names, row)) for row in con.execute(
            f"SELECT {columns} FROM snapshots {where} ORDER BY ts", params)]

    def clean(first, last):
        """The believable readings with first <= ts <= last. A glitch is
        judged by the nearest readings around it, so read out to those."""
        before = con.execute(f"SELECT MAX(ts) FROM snapshots WHERE ts < ? AND {NOT_ZEROED}",
                             (first,)).fetchone()[0]
        after = con.execute(f"SELECT MIN(ts) FROM snapshots WHERE ts > ? AND {NOT_ZEROED}",
                            (last,)).fetchone()[0]
        return [s for s in drop_glitches(rows(
                    "WHERE ts >= ? AND ts <= ?",
                    (-math.inf if before is None else before,
                     math.inf if after is None else after)))
                if first <= s["ts"] <= last]

    if start is None:
        return drop_glitches(rows(""))
    # A day earlier, so that a wake shortly before the first day counts.
    since = _midnight(start - timedelta(days=1))
    # The last reading, connection and version can be older than that.
    context = {}
    for known in ("capacity_kwh > 0", "cloud_online IS NOT NULL",
                  "sw_version IS NOT NULL AND capacity_kwh > 0"):
        if "sw_version" in known and "sw_version" not in have:
            continue
        ts, found = since, []
        while ts is not None and not found:
            ts = con.execute(f"SELECT MAX(ts) FROM snapshots WHERE ts < ? AND {known}",
                             (ts,)).fetchone()[0]
            found = clean(ts, ts) if ts is not None else []
        context.update((s["ts"], s) for s in found)
    return ([context[ts] for ts in sorted(context)]
            + clean(since, _midnight(end + timedelta(days=1))))


def load(con, start: date | None = None, end: date | None = None) -> list[dict]:
    """usable_samples() from the database, with temperatures joined.

    Reads everything, or just the local days from start through end.
    """
    snapshots = _snapshots(con, start, end)
    if start is None:
        low, high, first, last = "", "~", -math.inf, math.inf
    else:
        low, high = start.isoformat(), end.isoformat()
        first, last = _midnight(start), _midnight(end + timedelta(days=1))
    cells = defaultdict(list)
    for day, hour, lat, lon, temp in con.execute(
            "SELECT day, hour, lat_r, lon_r, temp_f FROM weather_cache"
            " WHERE temp_f IS NOT NULL AND day BETWEEN ? AND ?", (low, high)):
        cells[day, hour].append((lat, lon, temp))
    trips = [tuple(row) for row in con.execute(
        "SELECT start_ts, temp_f FROM trips WHERE temp_f IS NOT NULL"
        " AND start_ts BETWEEN ? AND ? ORDER BY start_ts",
        (first - TRIP_TEMP_REACH_S, last + TRIP_TEMP_REACH_S))]
    starts = [t[0] for t in trips]
    return [s for s in usable_samples(
                snapshots, lambda s: _temp_at(s, cells, trips, starts)
                if first <= s["ts"] < last else None)
            if first <= s["ts"] < last]


DAY_FIELDS = ("day", "capacity", "range", "temp_f", "odo_mi", "n", "sw")


def _weather_stamps(con) -> dict[date, str]:
    """Per day, a mark that changes when temperatures for it arrive.

    Weather is often filled in long after the day itself. Trips count for
    the days around them too, because their temperature reaches 12 hours.
    """
    # Counts and sums miss corrections that move a temperature to a
    # different hour or cell, or swap the temperatures of two trips.
    found = defaultdict(hashlib.sha256)
    for day, hour, lat, lon, temp in con.execute(
            "SELECT day, hour, lat_r, lon_r, temp_f FROM weather_cache"
            " WHERE temp_f IS NOT NULL ORDER BY day, hour, lat_r, lon_r"):
        found[date.fromisoformat(day)].update(repr((hour, lat, lon, temp)).encode())
    for ts, temp in con.execute(
            "SELECT start_ts, temp_f FROM trips WHERE temp_f IS NOT NULL ORDER BY start_ts"):
        day = _local_day(ts)
        for d in (day - timedelta(days=1), day, day + timedelta(days=1)):
            found[d].update(repr((ts, temp)).encode())
    return defaultdict(str, {day: mark.hexdigest() for day, mark in found.items()})


def load_days(con, save: bool = False) -> list[dict]:
    """daily() for the whole history, reading only what changed.

    The battery_days table keeps finished days, so a poll costs the last two
    or three days rather than years of snapshots. A day is worked out again
    when readings arrive for it or shortly after it, or its temperatures
    change. With save, the result is stored; without, the database is only
    read, so an export works on a read-only connection.
    """
    if con.in_transaction:
        return _load_days(con, save)
    # Pin one WAL snapshot for the marker, cached rows and source data.
    # If another writer commits first, SQLite rejects our stale cache save.
    with con:
        con.execute("BEGIN")
        return _load_days(con, save)


def _load_days(con, save):
    settings = f"{DAYS_VERSION} {LOCAL_TZ.key} {ODOMETER_METERS_PER_UNIT}"
    newest = con.execute("SELECT MAX(id) FROM snapshots").fetchone()[0]
    if newest is None:
        return []
    stamps = _weather_stamps(con)
    usable, kept, dirty = False, {}, None
    try:
        row = con.execute("SELECT value FROM meta WHERE key = 'battery_days'").fetchone()
        saved = json.loads(row[0]) if row else {}
        if saved.get("settings") == settings and saved["last_id"] <= newest:
            kept = {date.fromisoformat(r[0]): r for r in con.execute(
                f"SELECT {', '.join(DAY_FIELDS)}, stamp FROM battery_days")}
            usable = True
            first = con.execute("SELECT MIN(ts) FROM snapshots WHERE id > ?",
                                (saved["last_id"],)).fetchone()[0]
            if first is not None:
                # A new reading can show that the last one before it, and
                # any zeroed ones in between, were glitches.
                before = con.execute(
                    f"SELECT MAX(ts) FROM snapshots WHERE ts < ? AND {NOT_ZEROED}",
                    (first,)).fetchone()[0]
                dirty = _local_day(first if before is None else before)
    except (sqlite3.OperationalError, ValueError, KeyError):
        pass  # no table yet, or a marker we cannot read

    if usable:
        redo = [d for d, r in kept.items()
                if (dirty is None or d < dirty) and r[-1] != stamps[d]]
        ranges = _runs(redo)
        if dirty is not None:
            newest_ts = con.execute("SELECT MAX(ts) FROM snapshots").fetchone()[0]
            ranges.append((dirty, _local_day(newest_ts)))
    else:
        kept, ranges = {}, [(None, None)]
    fresh, gone = [], set()
    for start, end in ranges:
        gone |= {d for d in kept if start <= d <= end} if start else set()
        fresh += daily(load(con, start, end), LOCAL_TZ)
    if save and ranges:
        _save_days(con, fresh, gone if usable else None, stamps,
                   {"settings": settings, "last_id": newest})
    days = {d: dict(zip(DAY_FIELDS, (d,) + tuple(r)[1:-1]))
            for d, r in kept.items() if d not in gone}
    days |= {d["day"]: d for d in fresh}
    return [days[d] for d in sorted(days)]


def _runs(days) -> list[tuple[date, date]]:
    """Days grouped into (first, last) runs of consecutive days."""
    out = []
    for day in sorted(days):
        if out and day - out[-1][1] == timedelta(days=1):
            out[-1] = (out[-1][0], day)
        else:
            out.append((day, day))
    return out


def _save_days(con, fresh, gone, stamps, marker):
    """Replace the `gone` days (None: all) with the fresh ones."""
    try:
        if gone is None:
            con.execute("DELETE FROM battery_days")
        else:
            con.executemany("DELETE FROM battery_days WHERE day = ?",
                            [(d.isoformat(),) for d in gone])
        con.executemany(
            f"INSERT OR REPLACE INTO battery_days ({', '.join(DAY_FIELDS)}, stamp)"
            " VALUES (?,?,?,?,?,?,?,?)",
            [(d["day"].isoformat(), *(d[f] for f in DAY_FIELDS[1:]), stamps[d["day"]])
             for d in fresh])
        con.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('battery_days', ?)",
                    (json.dumps(marker),))
        con.commit()
    except sqlite3.OperationalError as exc:
        con.rollback()  # busy or missing table: the next publish tries again
        print(f"Battery health could not save its daily figures: {exc}")


def analyze_db(con, save: bool = False) -> dict | None:
    """The full report from the database, or None without any readings."""
    days = load_days(con, save)
    return analyze_days(days) if days else None


def _temp_at(s, cells, trips, starts):
    if s.get("lat") is not None and s.get("lon") is not None:
        local = datetime.fromtimestamp(s["ts"], LOCAL_TZ)
        near = min(((max(abs(lat - s["lat"]), abs(lon - s["lon"])), temp)
                    for lat, lon, temp in
                    cells.get((local.strftime("%Y-%m-%d"), local.hour), ())),
                   default=None)
        if near and near[0] <= CELL_REACH_DEG:
            return near[1]
    i = bisect_left(starts, s["ts"])
    near = min(((abs(ts - s["ts"]), temp) for ts, temp in trips[max(0, i - 1):i + 1]),
               default=None)
    return near[1] if near and near[0] <= TRIP_TEMP_REACH_S else None


def _read_only(path):
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro",
                           uri=True, timeout=30)


def export_from_db(path, model: str = VEHICLE_MODEL) -> dict:
    with closing(_read_only(path)) as con:
        return export_data(weekly(load_days(con)), model)


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="Battery health report")
    p.add_argument("--export", choices=("csv", "json"),
                   help="print anonymized weekly data instead of the report")
    p.add_argument("--out", type=Path, help="write to this file")
    args = p.parse_args(argv)
    try:
        if args.export:
            data = export_from_db(DB_PATH)
            text = (export_csv(data) if args.export == "csv"
                    else json.dumps(data, indent=2) + "\n")
        else:
            with closing(_read_only(DB_PATH)) as con:
                text = text_report(analyze_db(con)) + "\n"
    except sqlite3.Error as exc:
        print(f"Could not read the Wattson database: {exc}", file=sys.stderr)
        return 1
    if args.out:
        with args.out.open("w", encoding="utf-8", newline="") as f:
            f.write(text)
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
