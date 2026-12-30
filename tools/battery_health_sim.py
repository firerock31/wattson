#!/usr/bin/env python3
"""How often is the battery health verdict wrong? Tries it on made-up packs.

Prints the two tables in docs/battery-health-spec.md. Every pack has a fixed
seed, so the same code always prints the same tables. Run it again, and
update the spec, after changing a rule in battery_health.py.

Usage:
    python tools/battery_health_sim.py            # the spec tables, a few minutes
    python tools/battery_health_sim.py --runs 20  # a quick look

The packs are assumptions, not measurements:
- 90 kWh new; weather swings 20°F either side of 60°F over the year, with
  noise of 5°F that lasts a few days.
- A steady estimate scatters by 0.3 kWh from day to day. A wandering one
  also drifts by 0.6 kWh, for about three weeks at a time.
- Packs that react to cold read 0.06 kWh lower per degree.
- Quiet packs scatter by 0.15 kWh in calmer weather, and read 0.09 kWh lower
  per degree. The less noise, the more plainly a wrong guess about cold shows.
"""
import argparse
from datetime import date, timedelta
import math
from pathlib import Path
import random
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import battery_health as bh  # noqa: E402

# Tracking that starts in October cools down first; in April it warms up.
STARTS = (date(2026, 10, 9), date(2027, 4, 9))
SPANS = (120, 210, 300, 400)
QUIET = {"below": 55, "cold": 0.09, "scatter": 0.15, "gusts": 1.0}
HEALTHY = {
    "Healthy, no reaction to cold": {"cold": 0},
    "Healthy, reacts to cold at once": {},
    "Healthy, reacts only below 55°F": {"below": 55},
    "Healthy, trails the weather by two weeks": {"lag": 14},
    "Healthy and quiet, reacts only below 55°F": QUIET,
}
LOSING = {
    "Losing 3% a year, reacts to cold at once": {"loss": 3},
    "Losing 3% a year, quiet, reacts only below 55°F": {"loss": 3} | QUIET,
}


def pack(seed, days, start=STARTS[0], loss=0.0, cold=0.06, below=70, lag=0,
         wander=False, updates=(), jump=0.0, scatter=0.3, gusts=3.0):
    """Daily figures as battery_health.daily() returns them. The estimate
    jumps by `jump` kWh at the first update. scatter is its noise from day to
    day in kWh, gusts the weather's in °F."""
    rng = random.Random(seed)
    weather, drift, felt, out = 0.0, rng.gauss(0, 0.6), None, []
    for i in range(days):
        day = start + timedelta(days=i)
        season = 60 - 20 * math.cos(2 * math.pi * (day.timetuple().tm_yday - 20) / 365)
        weather = 0.8 * weather + rng.gauss(0, gusts)
        drift = 0.95 * drift + rng.gauss(0, 0.6 * math.sqrt(1 - 0.95 ** 2))
        temp = season + weather
        felt = temp if felt is None or not lag else felt + (temp - felt) / lag
        capacity = (90 * (1 - loss / 100 * i / 365.25) - cold * max(0, below - felt)
                    + rng.gauss(0, scatter) + (drift if wander else 0)
                    + (jump if updates and i >= updates[0] else 0))
        out.append({"day": day, "capacity": capacity, "range": None, "temp_f": temp,
                    "odo_mi": 35.0 * i, "n": 20,
                    "sw": f"1.{sum(i >= u for u in updates)}.0"})
    return out


def reports(name, runs, **kind):
    return [bh.analyze_days(pack(f"{name}/{run}", **kind)) for run in range(runs)]


def percent(results, test):
    return round(100 * sum(map(bool, map(test, results))) / len(results))


def between(values):
    low, high = min(values), max(values)
    return f"{low}%" if low == high else f"{low}-{high}%"


def verdict_table(runs):
    """Share of packs called a loss; ranges cover both starting seasons."""
    yield "| Simulated pack | Days | Called a loss: steady estimate | wandering estimate |"
    yield "| --- | ---: | ---: | ---: |"
    for name, kind in (HEALTHY | LOSING).items():
        for days in SPANS:
            cells = [between([percent(
                reports(f"{name}/{days}/{start}/{wander}", runs, days=days,
                        start=start, wander=wander, **kind),
                lambda r: r["verdict"] == "loss") for start in STARTS])
                for wander in (False, True)]
            yield f"| {name} | {days} | {cells[0]} | {cells[1]} |"


def software_table(runs):
    """Healthy packs over 300 days, and what is made of their updates."""
    monthly = tuple(range(30, 300, 30))
    yield ("| Healthy pack, 300 days | Shift reported: steady estimate | wandering estimate"
           " | Called a loss: steady | wandering |")
    yield "| --- | ---: | ---: | ---: | ---: |"
    for name, kind in {
            "One update, no jump": {"updates": (150,)},
            "Monthly updates, no jump": {"updates": monthly},
            "One update, estimate drops 1.0 kWh": {"updates": (150,), "jump": -1.0},
            "One update, estimate drops 1.5 kWh": {"updates": (150,), "jump": -1.5},
            "One update, estimate drops 2.5 kWh": {"updates": (150,), "jump": -2.5}}.items():
        found = [[reports(f"{name}/{start}/{wander}", runs, days=300, start=start,
                          wander=wander, **kind) for start in STARTS]
                 for wander in (False, True)]
        cells = [between([percent(results, test) for results in both])
                 for test in (lambda r: r["shifts"], lambda r: r["verdict"] == "loss")
                 for both in found]
        yield f"| {name} | {' | '.join(cells)} |"


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--runs", type=int, default=300, help="packs per case and season")
    args = p.parse_args(argv)
    for table in (verdict_table, software_table):
        for line in table(args.runs):
            print(line, flush=True)
        print()


if __name__ == "__main__":
    main()
