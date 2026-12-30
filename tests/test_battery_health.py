"""Battery health: the verdict on synthetic packs, the anonymized export,
its login, the dashboard card, and weather for days without a drive."""
from contextlib import closing, redirect_stdout
import csv
from datetime import date, datetime, timedelta, timezone
import io
import json
import math
import os
from pathlib import Path
import random
import re
import sqlite3
import tempfile
import unittest
from unittest import mock
import urllib.error
from zoneinfo import ZoneInfo

import api
import battery_health as bh
import db
import report
import weather
from config import LOCAL_TZ
from dashboard_auth import DashboardAuth
from studio import export as studio_export
from tools import battery_health_sim as sim

START = date(2026, 10, 9)
KWH = 90.4


def season(day, warm=80.0, cold=40.0):
    """Outside temperature: coldest around January 20."""
    turn = math.cos(2 * math.pi * (day.timetuple().tm_yday - 20) / 365)
    return (warm + cold) / 2 - (warm - cold) / 2 * turn


def pack_days(n, loss_pct=0.0, cold_kwh=0.0, lag_days=0, range_loss_pct=0.0,
              temps=season, seed=1):
    """Daily medians of a pack losing loss_pct a year, that also reads
    cold_kwh lower per degree below 70, trailing the weather by lag_days."""
    rng, felt, weather_noise, out = random.Random(seed), None, 0.0, []
    for i in range(n):
        day = START + timedelta(days=i)
        weather_noise = 0.8 * weather_noise + rng.gauss(0, 3)
        temp = temps(day) + weather_noise
        felt = temp if felt is None or not lag_days else (
            felt + (temp - felt) / lag_days)
        cap = (KWH * (1 - loss_pct / 100 * i / 365)
               - cold_kwh * (70 - felt) + rng.gauss(0, 0.3))
        out.append({"day": day, "capacity": cap,
                    "range": cap * 3.6 * (1 - range_loss_pct / 100 * i / 365),
                    "temp_f": temp, "odo_mi": 100.0 + 35 * i, "n": 20})
    return out


def updated(days, on, kwh=0.0, reads=None):
    """days with a software update on day `on`, and a kwh jump in the
    estimate on day `reads` (the same day unless given)."""
    for i, d in enumerate(days):
        d["sw"] = "2026.47.0" if i >= on else "2026.40.1"
        d["capacity"] += kwh if i >= (on if reads is None else reads) else 0
    return days


def snap(ts, **over):
    return {"ts": ts, "soc": 60.0, "capacity_kwh": KWH, "range_mi": 195.0,
            "charger_state": None, "odometer": None, "cloud_online": 1,
            "cloud_sync_ts": ts, **over}


class VerdictTests(unittest.TestCase):
    def test_known_trend_with_missing_weeks_uses_elapsed_years(self):
        days = []
        for i in range(60):
            if 10 <= i < 20:
                continue
            temp = 40 + 10 * (i % 4)
            days.append(dict(day=START + timedelta(weeks=i), temp_f=temp,
                             capacity=95 - 2 * i * 7 / 365.25 + 0.06 * temp,
                             range=None, odo_mi=None, n=1))
        r = bh.analyze_days(days)
        self.assertAlmostEqual(r["temp_effect"][0], 0.06)
        self.assertAlmostEqual(r["adjusted"]["kwh"][0], -2)
        self.assertAlmostEqual(r["adjusted"]["pct"][0], -200 / r["baseline_kwh"])

    def test_raw_decline_alone_cannot_establish_loss_even_after_a_year(self):
        days = pack_days(400, loss_pct=8)
        for d in days:
            d["temp_f"] = 60
        r = bh.analyze_days(days)
        self.assertLess(r["raw"]["pct"][2], 0)
        self.assertEqual(r["verdict"], "inconclusive")

    def test_missing_recent_weather_cannot_count_as_recovery_or_a_full_year(self):
        for n in (300, 400):
            days = pack_days(n, loss_pct=8)
            for d in days[250:]:
                d["temp_f"] = None
            r = bh.analyze_days(days)
            self.assertTrue(r["forms_agree"])
            self.assertEqual((r["verdict"], r["reason"]), ("inconclusive", "unmatched"))

    def test_temperature_history_needs_90_calendar_days(self):
        days = pack_days(100, temps=lambda d: 40 + 30 * (d.isocalendar().week % 2))
        for d in days[89:]:
            d["temp_f"] = None
        self.assertEqual(bh.analyze_days(days)["reason"], "short_temps")
        days[89]["temp_f"] = 45
        self.assertIsNotNone(bh.analyze_days(days)["adjusted"])

    def test_lag_does_not_bridge_a_season_without_readings(self):
        weeks = [{"week": START + timedelta(weeks=i), "temp_f": t}
                 for i, t in [(0, 80), (5, 40), (6, 50)]]
        self.assertEqual(bh.temp_forms(weeks)["lagged"], [80, 40, 45])

    def test_cold_dip_that_recovers_is_seasonal(self):
        r = bh.analyze_days(pack_days(300, cold_kwh=0.06))
        self.assertEqual(r["verdict"], "seasonal")
        self.assertGreater(r["temp_effect"][1], 0)
        self.assertEqual(r["confidence"], "medium")
        self.assertIn("spring", " ".join(bh.explain(r)))

    def test_steady_decline_across_temperatures_is_a_loss(self):
        r = bh.analyze_days(pack_days(400, loss_pct=4, cold_kwh=0.03))
        self.assertEqual(r["verdict"], "loss")
        self.assertEqual(bh.headline(r), "Estimate trending down")
        self.assertIn("could reflect wear", bh.explain(r)[0])
        value, low, high = r["adjusted"]["pct"]
        self.assertTrue(low < -4 < high, (low, high))
        self.assertAlmostEqual(r["adjusted"]["kwh"][0],
                               value * r["baseline_kwh"] / 100)
        self.assertLess(r["per_10k_mi"]["pct"][2], 0)
        self.assertNotIn("spring", " ".join(bh.explain(r)))

    def test_quiet_loss_is_not_vetoed_by_a_model_that_fits_badly(self):
        # With little noise, the seasons that a wrong model of cold leaves
        # over stand out, and widen its interval across zero.
        def reports(days=400, **pack):
            return [bh.analyze_days(sim.pack(seed, days, **sim.QUIET | pack))
                    for seed in range(20)]
        losing = reports(loss=3)
        self.assertEqual({r["verdict"] for r in losing}, {"loss"})
        self.assertIn(False, {r["forms_clear"] for r in losing})
        for r in losing:
            level = "high" if r["forms_clear"] else "medium"
            self.assertIn(f"Estimate trending down ({level} confidence)",
                          bh.text_report(r))
        self.assertNotIn("loss", {r["verdict"] for r in reports()})
        # Before a full year, a model that fits badly still counts.
        self.assertTrue(all(r["forms_clear"] for r in reports(300, loss=3)
                            if r["verdict"] == "loss"))

    def test_steady_pack_is_stable(self):
        self.assertEqual(bh.analyze_days(pack_days(400))["verdict"], "stable")

    def test_under_90_days_is_insufficient_and_hides_yearly_rates(self):
        r = bh.analyze_days(pack_days(82, loss_pct=10))
        self.assertEqual((r["verdict"], r["reason"]), ("insufficient", "short"))
        self.assertIsNone(r["confidence"])
        self.assertNotIn("a year", bh.text_report(r))

    def test_no_temperature_spread_or_no_temperatures_is_insufficient(self):
        flat = pack_days(150, loss_pct=5)
        for d in flat:
            d["temp_f"] = 70.0
        self.assertEqual(bh.analyze_days(flat)["reason"], "no_spread")
        for d in flat:
            d["temp_f"] = None
        self.assertEqual(bh.analyze_days(flat)["reason"], "no_temps")

    def test_autumn_only_decline_cannot_be_blamed_on_either(self):
        r = bh.analyze_days(pack_days(
            100, loss_pct=8, temps=lambda d: 80 - (d - START).days * 0.5))
        self.assertEqual((r["verdict"], r["reason"]),
                         ("inconclusive", "confounded"))

    def test_loss_is_not_claimed_while_it_is_still_colder_than_the_start(self):
        # Falls faster than its cold response, but spring has not come yet.
        def temps(day):
            i = (day - START).days
            return 80 - 40 * math.sin(math.pi * min(i, 110) / 160)
        r = bh.analyze_days(pack_days(130, loss_pct=12, temps=temps))
        self.assertNotEqual(r["verdict"], "loss")
        self.assertFalse(r["warm_again"])

    def test_pack_that_trails_the_weather_is_rarely_called_a_loss(self):
        # Two weeks behind the season looks like a leftover slope. A single
        # same-week temperature model gets about half of these wrong.
        for n in (180, 240, 300):
            wrong = sum(bh.analyze_days(pack_days(
                n, cold_kwh=0.06, lag_days=14, seed=s))["verdict"] == "loss"
                for s in range(40))
            self.assertLessEqual(wrong, 4, f"{n} days")

    def test_range_falling_alone_is_not_the_pack(self):
        r = bh.analyze_days(pack_days(400, range_loss_pct=6))
        self.assertEqual(r["pattern"], "range_only")
        self.assertEqual(r["verdict"], "stable")
        self.assertIn("may have changed", " ".join(bh.explain(r)))

    def test_unequal_gains_are_not_described_as_declines(self):
        r = bh.analyze_days(pack_days(400, loss_pct=-5, range_loss_pct=3))
        self.assertGreater(r["range_change_pct"], 0)
        self.assertNotIn("fell", " ".join(bh.explain(r)))

    def test_range_that_mirrors_capacity_does_not_confirm_a_loss(self):
        r = bh.analyze_days(pack_days(400, loss_pct=4))
        self.assertEqual(r["pattern"], "together")
        self.assertIn("does not confirm", " ".join(bh.explain(r)))


class SoftwareShiftTests(unittest.TestCase):
    def test_drop_at_an_update_is_reported_and_kept_out_of_the_trend(self):
        self.assertLess(bh.analyze_days(updated(pack_days(300), 900, -2.5))
                        ["change_pct"], 1)
        r = bh.analyze_days(updated(pack_days(300), 100, -2.5))
        shift, = r["shifts"]
        self.assertAlmostEqual(shift["kwh"], -2.5, delta=0.3)
        self.assertEqual(shift["changed"], START + timedelta(days=100))
        self.assertEqual((r["verdict"], r["confidence"]), ("stable", "low"))
        self.assertAlmostEqual(r["adjusted"]["pct"][0], 0, delta=0.5)
        self.assertLess(r["change_pct"], -2)  # still what the car reports
        text = bh.text_report(r)
        self.assertIn("Software changed to 2026.47.0 around Jan 17, 2027; capacity"
                      " estimate shifted by -2.", text)
        self.assertIn("may be a BMS recalibration, not wear.", text)

    def test_drop_without_a_version_change_is_not_put_down_to_software(self):
        for on in (0, 60, 900):  # one version throughout, or changed 40 days off
            r = bh.analyze_days(updated(pack_days(300), on, -2.5, reads=100))
            self.assertEqual(r["shifts"], [], on)
            self.assertNotIn("recalibration", bh.text_report(r))

    def test_drop_a_few_days_after_the_update_still_counts(self):
        shift, = bh.analyze_days(updated(pack_days(300), 100, -2.5, reads=105))["shifts"]
        self.assertEqual(shift["day"], START + timedelta(days=105))
        self.assertEqual(shift["changed"], START + timedelta(days=100))

    def test_cold_snap_at_an_update_is_not_put_down_to_software(self):
        days = pack_days(300, temps=lambda d: 75 if d < START + timedelta(days=100)
                         else 40, cold_kwh=0.06)
        self.assertEqual(bh.analyze_days(updated(days, 100))["shifts"], [])

    def test_a_jump_like_others_without_an_update_is_not_put_down_to_software(self):
        days = updated(pack_days(300), 200, -1.8)
        self.assertEqual(len(bh.software_shifts(days)), 1)
        for d in days[80:120]:
            d["capacity"] -= 1.8  # down, and back up, with no update
        self.assertEqual(bh.software_shifts(days), [])

    def test_steady_loss_is_still_found_across_regular_updates(self):
        days = pack_days(400, loss_pct=4, cold_kwh=0.03)
        for i, d in enumerate(days):
            d["sw"] = f"2026.{i // 28}.0"
        r = bh.analyze_days(days)
        self.assertEqual((r["verdict"], len(r["software_changes"])), ("loss", 14))
        self.assertEqual(r["shifts"], [])

    def test_loss_hidden_by_a_rise_at_an_update_is_not_claimed(self):
        r = bh.analyze_days(updated(pack_days(400, loss_pct=4), 180, 4))
        self.assertGreater(r["shifts"][0]["kwh"], 3)
        self.assertEqual((r["verdict"], r["reason"], r["confidence"]),
                         ("inconclusive", "software", None))
        self.assertIn("not a real gain", " ".join(bh.explain(r)))


class SimulationTests(unittest.TestCase):
    def test_simulation_behind_the_spec_tables_runs_and_repeats(self):
        with mock.patch.object(sim, "SPANS", (120, 400)):
            tables = [list(t(2)) for t in (sim.verdict_table, sim.software_table)]
            self.assertEqual(list(sim.verdict_table(2)), tables[0])
        losing = next(row for row in tables[0] if "Losing" in row and "| 400 |" in row)
        self.assertIn("| 100% |", losing)
        self.assertEqual([len(t) for t in tables], [2 + 7 * 2, 2 + 5])


class AggregationTests(unittest.TestCase):
    T0 = int(datetime(2026, 11, 2, 12, tzinfo=LOCAL_TZ).timestamp())

    def test_week_boundary_is_local_midnight_after_fall_back(self):
        monday = datetime(2026, 11, 2, 8, tzinfo=timezone.utc).timestamp()
        samples = bh.usable_samples([snap(monday - 60), snap(monday)])
        weeks = bh.weekly(bh.daily(samples, ZoneInfo("America/Los_Angeles")))
        self.assertEqual([w["week"] for w in weeks],
                         [date(2026, 10, 26), date(2026, 11, 2)])

    def test_bad_capacity_and_repeated_cached_readings_are_dropped(self):
        T0 = self.T0
        rows = [snap(T0), snap(T0 + 60, cloud_sync_ts=T0),
                snap(T0 + 120, capacity_kwh=0), snap(T0 + 180, capacity_kwh=None),
                snap(T0 + 240)]
        self.assertEqual([s["ts"] for s in bh.usable_samples(rows)],
                         [T0, T0 + 240])

    def test_update_while_asleep_is_kept_but_a_missing_version_is_not_news(self):
        rows = [snap(self.T0 + 60 * i, cloud_sync_ts=self.T0, sw_version=v)
                for i, v in enumerate(("1.0", None, "1.0", "2.0", None))]
        self.assertEqual([s["sw"] for s in bh.usable_samples(rows)], ["1.0", "2.0"])
        days = [{"day": START + timedelta(days=7 * i), "sw": v}
                for i, v in enumerate((None, "1.0", None, "1.0", "2.0", None, "1.0"))]
        self.assertEqual(bh.software_changes(days),
                         [(START + timedelta(days=28), "2.0"),
                          (START + timedelta(days=42), "1.0")])

    def test_low_battery_gives_no_implied_range(self):
        low, ok = bh.usable_samples([snap(self.T0, soc=19.9),
                                     snap(self.T0 + 60, soc=20.0)])
        self.assertIsNone(low["range"])
        self.assertAlmostEqual(ok["range"], 975)

    def test_settled_readings_win_over_charging_and_just_woken(self):
        T0 = self.T0
        rows = [snap(T0, cloud_online=0),
                snap(T0 + 60, capacity_kwh=80.0),                 # just woke
                snap(T0 + 900, capacity_kwh=90.0),
                snap(T0 + 1000, capacity_kwh=99.0, charger_state="charging_active"),
                snap(T0 + 1100, capacity_kwh=99.0, charger_state="charging_active")]
        day, = bh.daily(bh.usable_samples(rows[1:]))
        self.assertEqual(day["capacity"], 85.0)  # no wake seen: both count
        samples = bh.usable_samples(rows)
        self.assertEqual([s["settled"] for s in samples],
                         [True, False, True, False, False])
        only_charging, = bh.daily(bh.usable_samples(rows[3:]))
        self.assertEqual(only_charging["capacity"], 99.0)

    def test_a_busy_day_does_not_outweigh_the_rest_of_the_week(self):
        monday = date(2026, 11, 2)
        days = [{"day": monday + timedelta(days=i), "capacity": c, "range": None,
                 "temp_f": None, "odo_mi": None, "n": n}
                for i, (c, n) in enumerate([(80.0, 500), (90.0, 2), (90.2, 2)])]
        week, = bh.weekly(days)
        self.assertEqual((week["week"], week["capacity"], week["n"]),
                         (monday, 90.0, 504))


class DatabaseCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.database = self.root / "tracker.db"
        self.page = self.root / "www" / "rivian-dashboard.html"
        for target, value in [
            ("db.DB_PATH", self.database),
            ("api.DB_PATH", self.database),
            ("battery_health.DB_PATH", self.database),
            ("api.VEHICLE_MODEL", "R2"),
            ("api.auth", DashboardAuth(None, lambda: 1700000000)),
            ("report.REPORT_PATH", self.page),
            ("report.TOKENS_PATH", self.root / "missing-tokens"),
            ("studio.export.write_maps", lambda *args: None),
        ]:
            patcher = mock.patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        env = mock.patch.dict("os.environ", {"WATTSON_GAS_PRICE": "4.50"})
        env.start()
        self.addCleanup(env.stop)
        db.init()
        self.client = api.app.test_client()

    def install(self, version, day):
        """Snapshots from this day of the pack on have this software version."""
        start = datetime.combine(START + timedelta(days=day), datetime.min.time(),
                                 LOCAL_TZ)
        with db.connect() as con:
            con.execute("UPDATE snapshots SET sw_version=? WHERE ts >= ?",
                        (version, start.timestamp()))

    def seed(self, n, weather_cached=True, **pack):
        """Four readings a day of a synthetic pack, with private-looking
        values in every column that could leak."""
        with db.connect() as con:
            for d in pack_days(n, **pack):
                day = d["day"]
                for hour in (3, 9, 15, 21):
                    ts = int(datetime(day.year, day.month, day.day, hour, 17,
                                      tzinfo=LOCAL_TZ).timestamp())
                    con.execute(
                        "INSERT INTO snapshots (ts, soc, capacity_kwh, range_mi,"
                        " odometer, cloud_online, cloud_sync_ts, lat, lon,"
                        " geo_label) VALUES (?,60,?,?,?,1,?,41.23456,-98.76543,"
                        " 'SECRETPLACE')",
                        (ts, d["capacity"], d["range"] * 0.6,
                         d["odo_mi"] * 1609.344 / bh.ODOMETER_METERS_PER_UNIT, ts))
                    if weather_cached:
                        con.execute(
                            "INSERT INTO weather_cache VALUES (?,?,41.2,-98.8,?)",
                            (day.isoformat(), hour, d["temp_f"]))


class TemperatureJoinTests(DatabaseCase):
    def temps(self):
        with db.connect() as con:
            return {s["temp_f"] for s in bh.load(con)}

    def test_nearest_cached_cell_then_nearest_trip_then_nothing(self):
        self.seed(1, weather_cached=False)
        self.assertEqual(self.temps(), {None})
        with db.connect() as con:
            con.execute(
                "INSERT INTO trips (start_ts, end_ts, temp_f)"
                " SELECT MIN(ts) + 60, MIN(ts) + 600, 51.0 FROM snapshots")
        self.assertEqual(self.temps(), {51.0, None})  # 9 PM is too far off
        with db.connect() as con:
            for hour in range(24):
                con.execute("INSERT INTO weather_cache VALUES (?,?,41.3,-98.8,44)",
                            (START.isoformat(), hour))
                con.execute("INSERT INTO weather_cache VALUES (?,?,30.0,-98.8,90)",
                            (START.isoformat(), hour))
        self.assertEqual(self.temps(), {44.0})


class DailyFiguresTests(DatabaseCase):
    """The saved daily figures always equal a full recomputation."""

    def check(self, con, save=True):
        self.assertEqual(bh.load_days(con, save), bh.daily(bh.load(con)))

    def rows_read(self, con):
        with mock.patch.object(bh, "usable_samples", wraps=bh.usable_samples) as used:
            bh.load_days(con, save=True)
        return sum(len(c.args[0]) for c in used.call_args_list)

    def add(self, con, ts, **over):
        row = snap(int(ts), lat=41.2, lon=-98.8, **over)
        con.execute(f"INSERT INTO snapshots ({', '.join(row)})"
                    f" VALUES ({','.join('?' * len(row))})", tuple(row.values()))

    def test_equal_to_a_full_read_after_every_poll(self):
        for seed in range(4):
            with self.subTest(seed=seed), db.connect() as con:
                for table in ("snapshots", "trips", "weather_cache", "battery_days", "meta"):
                    con.execute(f"DELETE FROM {table}")
                self.poll_at_random(con, random.Random(seed))

    def poll_at_random(self, con, rng):
        ts, sync, online, soc, bad = self.noon(0), 0, 1, 60.0, False
        for i in range(250):
            # Mostly minutes apart, sometimes days or weeks without polls.
            ts += rng.choice([120, 600, 1500, 3600, 9000] * 8 + [86400 * 2, 86400 * 40])
            online = rng.choice([online, online, online, 0, 1, None])
            sync = ts if online else sync
            soc = max(5.0, min(90.0, soc + rng.choice([0, 0, -1, 2])))
            # Impossible readings, now and then for hours or days on end.
            bad = rng.random() < (0.8 if bad else 0.1)
            self.add(con, ts, soc=0 if bad else soc, range_mi=0 if bad else soc * 3,
                     capacity_kwh=rng.choice([90.1, 90.2, 90.2, 0, None]),
                     cloud_online=online, cloud_sync_ts=sync,
                     charger_state=rng.choice([None, None, "charging_active"]),
                     sw_version=rng.choice([None, f"1.{i // 50}"]))
            if rng.random() < 0.1:
                con.execute("INSERT INTO trips (start_ts, end_ts, temp_f) VALUES (?,?,?)",
                            (ts - rng.randrange(90000), ts, rng.uniform(20, 90)))
            if rng.random() < 0.1:
                day = bh._local_day(ts - rng.randrange(86400 * 60))
                con.executemany("INSERT OR REPLACE INTO weather_cache VALUES (?,?,?,-98.8,?)",
                                [(day.isoformat(), h, rng.choice([41.2, 41.4]), 40 + h)
                                 for h in range(24)])
            self.check(con, save=rng.random() < 0.7)

    @staticmethod
    def noon(day):
        return datetime.combine(START + timedelta(days=day), datetime.min.time(),
                                LOCAL_TZ).timestamp() + 43200

    def test_a_poll_costs_days_and_late_weather_reaches_old_days(self):
        self.seed(200)
        with db.connect() as con:
            self.assertEqual(self.rows_read(con), 800)
            self.assertEqual(self.rows_read(con), 0)
            self.add(con, self.noon(199) + 43000)
            self.assertLess(self.rows_read(con), 20)
            con.execute("UPDATE weather_cache SET temp_f = temp_f + 9 WHERE day = ?",
                        ((START + timedelta(days=50)).isoformat(),))
            self.check(con, save=False)
            self.assertLess(self.rows_read(con), 20)
            self.add(con, self.noon(20))  # an old reading turns up
            self.check(con)

    def test_equal_weather_totals_do_not_hide_a_changed_cell(self):
        self.seed(2)
        with db.connect() as con:
            self.check(con)
            con.execute("UPDATE weather_cache SET lat_r = 45")
            self.check(con)

    def test_concurrent_correction_cannot_be_overwritten_by_a_stale_save(self):
        self.seed(2)
        save_days = bh._save_days

        def correct_then_save(*args):
            with db.connect() as other:
                other.execute("UPDATE snapshots SET capacity_kwh = 72")
            save_days(*args)

        with db.connect() as con:
            with mock.patch.object(bh, "_save_days", side_effect=correct_then_save):
                bh.load_days(con, save=True)
            self.check(con, save=False)

    def test_restored_database_and_changed_settings_start_over(self):
        self.seed(20)
        with db.connect() as con:
            bh.load_days(con, save=True)
            con.execute("DELETE FROM snapshots WHERE id > 40")
            self.check(con)
            with mock.patch.object(bh, "LOCAL_TZ", ZoneInfo("Asia/Tokyo")):
                self.assertEqual(bh.load_days(con, save=True),
                                 bh.daily(bh.load(con), ZoneInfo("Asia/Tokyo")))
            self.check(con)

    def test_versions_added_to_saved_days_reveal_a_software_shift(self):
        self.seed(400, cold_kwh=0.06)
        with db.connect() as con:
            con.execute("UPDATE snapshots SET capacity_kwh = capacity_kwh - 2 WHERE ts >= ?",
                        (self.noon(250) - 43200,))
            self.assertEqual(bh.analyze_db(con, save=True)["shifts"], [])
        for i, day in enumerate((0, 40, 95, 150, 200, 250, 310, 360)):
            self.install(f"2026.{i}.0", day)
        with db.connect() as con:
            r = bh.analyze_db(con)
        shift, = r["shifts"]
        self.assertEqual((shift["version"], shift["changed"]),
                         ("2026.5.0", START + timedelta(days=250)))
        self.assertAlmostEqual(shift["kwh"], -2, delta=0.4)
        self.assertIn(r["verdict"], ("stable", "seasonal"))
        self.assertEqual(r["confidence"], "medium")
        self.assertIn("may be a BMS recalibration", bh.text_report(r))

    def test_a_corrected_or_removed_reading_is_noticed(self):
        self.seed(20)
        with db.connect() as con:
            for change in ("UPDATE snapshots SET capacity_kwh = 80 WHERE id = 30",
                           "DELETE FROM snapshots WHERE id BETWEEN 9 AND 12"):
                bh.load_days(con, save=True)
                con.execute(change)
                self.check(con)

    def test_export_only_reads_and_works_before_an_upgrade(self):
        self.seed(30)
        expected = bh.export_from_db(self.database)
        with db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM battery_days")
                             .fetchone()[0], 0)
            con.execute("DROP TABLE battery_days")
            con.execute("DROP INDEX idx_snap_sw")
            con.execute("ALTER TABLE snapshots DROP COLUMN sw_version")
        self.assertEqual(bh.export_from_db(self.database), expected)


class ExportTests(DatabaseCase):
    def test_nonfinite_weather_is_missing_not_an_export_error(self):
        self.seed(1)
        with db.connect() as con:
            con.execute("UPDATE weather_cache SET temp_f=?", (math.inf,))
        data = self.client.get("/api/battery-health.json").get_json()
        self.assertIsNone(data["weeks"][0]["ambient_temp_f_median"])

    def test_export_holds_only_coarse_anonymous_weekly_values(self):
        self.seed(60)
        data = self.client.get("/api/battery-health.json").get_json()
        self.assertEqual(set(data), {"schema", "model", "pack", "trim", "weeks"})
        self.assertEqual((data["schema"], data["model"]), (1, "R2"))
        fields = ["week_start", "odometer_bucket_mi", "capacity_kwh_median",
                  "implied_range_mi_median", "ambient_temp_f_median", "n_samples",
                  "sw_version", "sw_changed"]
        for week in data["weeks"]:
            self.assertEqual(set(week), set(fields))
            self.assertEqual(date.fromisoformat(week["week_start"]).weekday(), 0)
            self.assertEqual(week["odometer_bucket_mi"] % 1000, 0)
            self.assertEqual(week["ambient_temp_f_median"] % 5, 0)
        self.assertEqual(data["weeks"][-1]["odometer_bucket_mi"], 2000)
        self.assertEqual(sum(w["n_samples"] for w in data["weeks"]), 240)

        response = self.client.get("/api/battery-health.csv")
        text = response.get_data(as_text=True)
        for private in ("SECRETPLACE", "41.2", "98.7", "98.8", ":"):
            self.assertNotIn(private, text)
        reader = csv.DictReader(io.StringIO(text))
        self.assertEqual(reader.fieldnames, ["model", "pack", "trim"] + fields)
        rows = list(reader)
        self.assertEqual(len(rows), len(data["weeks"]))
        self.assertEqual(rows[0]["model"], "R2")
        self.assertIn("attachment", response.headers["Content-Disposition"])
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_an_unexpected_model_or_version_is_not_passed_through(self):
        self.assertEqual(bh.export_data([], "7FCTGAAA1NN000001")["model"], "unknown")
        weeks = bh.weekly([d | {"sw": "2026.47.0-3fa9c1d"} for d in pack_days(1)])
        self.assertIsNone(bh.export_data(weeks)["weeks"][0]["sw_version"])

    def test_software_version_and_the_week_it_changed(self):
        self.seed(28)  # from a Friday, so the weeks have 3, 7, 7, 7 and 4 days
        self.install("2026.40.1", 3)
        self.install("2026.47.0", 12)
        expected = [(None, None), ("2026.40.1", 0), ("2026.47.0", 1),
                    ("2026.47.0", 0), ("2026.47.0", 0)]
        weeks = self.client.get("/api/battery-health.json").get_json()["weeks"]
        self.assertEqual([(w["sw_version"], w["sw_changed"]) for w in weeks], expected)
        out = self.root / "weekly.csv"
        bh.main(["--export", "csv", "--out", str(out)])
        text = self.client.get("/api/battery-health.csv").get_data(as_text=True)
        self.assertEqual(out.read_bytes().decode().replace("unknown", "R2"), text)
        self.assertEqual([(r["sw_version"], r["sw_changed"])
                          for r in csv.DictReader(io.StringIO(text))],
                         [(v or "", "" if c is None else str(c)) for v, c in expected])

    def test_configured_login_is_required(self):
        token = "synthetic-battery-token-0123456789"
        api.auth = DashboardAuth(token, lambda: 1700000000)
        for kind in ("csv", "json"):
            url = f"/api/battery-health.{kind}"
            client = api.app.test_client()
            self.assertEqual(client.get(url).status_code, 401)
            self.assertEqual(client.get(url, headers={
                "Authorization": "Bearer wrong"}).status_code, 401)
            self.assertEqual(client.get(url, headers={
                "Authorization": f"Bearer {token}"}).status_code, 200)
            client.post("/login", data={"password": token})
            self.assertEqual(client.get(url).status_code, 200)

    def test_missing_database_is_an_error(self):
        missing = self.root / "missing.db"
        with mock.patch("api.DB_PATH", missing), self.assertLogs(
                api.app.logger, level="ERROR"):
            response = self.client.get("/api/battery-health.csv")
        self.assertEqual(response.status_code, 503)
        self.assertFalse(missing.exists())

    def test_command_line_export_and_report(self):
        self.seed(30)
        out = self.root / "weekly.json"
        self.assertEqual(bh.main(["--export", "json", "--out", str(out)]), 0)
        self.assertEqual(len(json.loads(out.read_text())["weeks"]), 5)
        printed = io.StringIO()
        with redirect_stdout(printed):
            self.assertEqual(bh.main([]), 0)
        self.assertIn("Not enough data yet", printed.getvalue())


class DashboardTests(DatabaseCase):
    def card(self):
        report.generate()
        page = self.page.read_text()
        self.assertNotIn("__BATTERYHEALTH__", page)
        start = page.find('id="battery-health"')
        return page[start:page.find('<h2 class="sec"', start)] if start > 0 else ""

    def test_card_shows_the_adjusted_trend_and_verdict(self):
        self.seed(300, cold_kwh=0.06)
        card = self.card()
        self.assertIn("Consistent with cold weather (medium confidence)", card)
        self.assertIn("% / year", card)
        self.assertIn("Capacity, adjusted for temperature<", card)
        self.assertLess(card.index("</svg>"), card.index("Consistent with cold"))
        self.assertIn('href="api/battery-health.csv"', card)

    def test_one_card_with_one_baseline(self):
        self.seed(300, cold_kwh=0.06)
        with db.connect() as con:  # charging only: left out of the daily figure
            con.execute("INSERT INTO snapshots (ts, soc, capacity_kwh, range_mi,"
                        " charger_state) SELECT MIN(ts) + 60, 60, 99, 200,"
                        " 'charging_active' FROM snapshots")
            base = bh.analyze_db(con)["baseline_kwh"]
        card = self.card()
        self.assertNotIn("Pack health", self.page.read_text())
        self.assertIn(f"vs first week ({base:.1f})", card)
        self.assertEqual(set(re.findall(r"100 = ([\d.]+) kWh", card)), {f"{base:.1f}"})
        for key in ("1M", "6M", "1Y", "All"):
            self.assertIn(f'<div id="pack{key}"', card)

    def test_adjusted_line_leaves_out_a_software_shift(self):
        self.seed(400, cold_kwh=0.06)
        self.install("1.0", 0)
        self.install("2.0", 250)
        with db.connect() as con:
            con.execute("UPDATE snapshots SET capacity_kwh = capacity_kwh - 4"
                        " WHERE sw_version = '2.0'")
            points = bh.chart_views(bh.analyze_db(con))[-1]["points"]
        self.assertIn("adjusted for temperature and software shifts", self.card())
        self.assertLess(points[-1][1], 96)
        self.assertGreater(min(p[3] for p in points), 97)

    def test_chart_periods_count_elapsed_days_not_readings(self):
        days = pack_days(400)[::2]
        views = {v["key"]: v for v in bh.chart_views(bh.analyze_days(days))}
        self.assertEqual(len(views["1M"]["points"]), 15)
        self.assertLessEqual(len(views["6M"]["points"]), 27)
        self.assertLess(len(views["1Y"]["points"]), len(views["All"]["points"]))

    def test_chart_leaves_a_gap_where_range_is_unknown(self):
        days = pack_days(30)
        for d in days[10:15]:
            d["range"] = None
        view = bh.chart_views(bh.analyze_days(days))[-1]
        self.assertEqual(report._pack_svg(view, None).count("<polyline"),
                         3)  # capacity, and range in two pieces
        for d in days:
            d["range"] = None
        self.assertIn("<polyline", report._battery_health_html(bh.analyze_days(days)))

    def test_card_marks_software_changes_on_the_chart(self):
        self.seed(300, cold_kwh=0.06)
        card = self.card()
        self.assertNotIn("Software", card)
        self.assertNotIn('class="mark"', card)
        for version, day in (("2026.40.1", 0), ("2026.47.0", 100),
                             ("2026.47.9", 108), ("2027.03.0", 200)):
            self.install(version, day)
        card = self.card()
        self.assertIn("Software 2027.03.0, first seen Apr 27, 2027.", card)
        self.assertIn("Earlier updates: 2026.47.9 (Jan 25), 2026.47.0 (Jan 17).", card)
        card = card[card.index('<div id="packAll"'):]
        card = card[:card.index("</svg>")]
        self.assertEqual(card.count('class="mark"'), 3)
        self.assertIn('class="axis">2026.47.0<', card)
        # Too close to the one before for its own label, so only a tooltip.
        self.assertNotIn('class="axis">2026.47.9<', card)
        self.assertIn("<title>Software 2026.47.9, Jan 25, 2027</title>", card)
        state = json.loads((self.page.parent / "telemetry.json").read_text())
        self.assertEqual(state["battery_health"]["software"],
                         "Software 2027.03.0, first seen Apr 27, 2027.")
        self.assertEqual(state["battery_health"]["shifts"], [])

    def test_chart_labels_stay_inside_and_apart_at_both_sizes(self):
        days = pack_days(400)
        for i, d in enumerate(days):
            d["sw"] = f"2026.{i // 40:02}.10"
        for view in bh.chart_views(bh.analyze_days(days)):
            for narrow in (False, True):
                svg = report._pack_svg(view, None, narrow)
                width = int(re.search(r'viewBox="0 0 (\d+)', svg)[1])
                rows = {}
                for x, y, text in re.findall(
                        r'<text x="([\d.]+)" y="([\d.]+)" text-anchor="middle"'
                        r' class="axis">([^<]+)<', svg):
                    # 6.4 is about as wide as the font draws one character.
                    half = 3.2 * len(text)
                    rows.setdefault(y, []).append((float(x) - half, float(x) + half))
                self.assertIn(f'class="axis">{view["points"][-1][0]}</text>', svg)
                for spans in rows.values():
                    spans.sort()
                    self.assertGreaterEqual(spans[0][0], 0)
                    self.assertLessEqual(spans[-1][1], width)
                    for (_, end), (start, _) in zip(spans, spans[1:]):
                        self.assertLess(end, start)

    def test_a_vague_raw_trend_points_to_the_clearer_adjusted_one(self):
        health = bh.analyze_days(pack_days(400, cold_kwh=0.06))
        health["raw"] = {"pct": (-2.4, -18.3, 13.5), "kwh": (-2.2, -17, 12)}
        health["adjusted"] = {"pct": (0, -0.3, 0.2), "kwh": (0, -0.3, 0.2)}
        hint = "Wide because cold is mixed in \u2014 see adjusted trend."
        self.assertEqual(bh.summary(health)["raw"]["hint"], hint)
        self.assertIn(hint, report._battery_health_html(health))
        health["shifts"] = [{"version": "2", "changed": health["last_day"],
                             "day": health["last_day"], "kwh": -2.0}]
        self.assertIn("cold and software updates are", bh.summary(health)["raw"]["hint"])
        health["raw"] = {"pct": (-0.4, -1.1, 0.3), "kwh": (-0.4, -1, 0.3)}
        self.assertIsNone(bh.summary(health)["raw"]["hint"])
        health["raw"] = {"pct": (-2.4, -18.3, 13.5), "kwh": (-2.2, -17, 12)}
        health["adjusted"] = None  # nothing clearer to point to
        self.assertIsNone(bh.summary(health)["raw"]["hint"])

    def test_short_history_shows_no_yearly_rate_or_adjusted_line(self):
        self.seed(30, loss_pct=20)
        card = self.card()
        self.assertIn("Not enough data yet", card)
        self.assertNotIn("% / year", card)
        self.assertIn("<svg", card)
        self.assertNotIn("adjusted for temperature", card)

    def test_a_change_that_rounds_to_zero_has_no_sign(self):
        self.assertEqual([bh.signed(v) for v in (-0.04, 0.04, 0, -0.06, 0.06)],
                         ["0.0", "0.0", "0.0", "-0.1", "+0.1"])
        self.assertEqual(bh.signed(-0.004, 2), "0.00")
        health = bh.analyze_days(pack_days(400))
        health["raw"] = health["adjusted"] = health["per_10k_mi"] = {
            "pct": (-0.01, -0.3, 0.02), "kwh": (-0.01, -0.3, 0.02)}
        health["change_pct"] = health["range_change_pct"] = -0.01
        for text in (report._battery_health_html(health), bh.text_report(health)):
            self.assertNotRegex(text, r"[-+]0\.0+(?!\d)")

    def test_no_capacity_readings_means_no_card(self):
        self.assertEqual(self.card(), "")

    def test_static_demo_does_not_link_to_a_missing_api(self):
        health = bh.analyze_days(pack_days(30))
        with mock.patch.dict(os.environ, {"WATTSON_DEMO": "1"}):
            self.assertNotIn("/api/", report._battery_health_html(health))

    def test_studio_always_shows_the_analysis_classic_was_built_from(self):
        self.seed(400, cold_kwh=0.06)
        self.install("step", 250)
        with db.connect() as con:
            con.execute("UPDATE snapshots SET capacity_kwh = capacity_kwh - 3"
                        " WHERE sw_version = 'step'")
        demo = self.root / "www" / "classic" / "index.html"
        for page, env in ((self.page, {}), (demo, {"WATTSON_DEMO": "1"})):
            self.page = page
            studio = page.parent.parent if env else page.parent
            with self.subTest(env=env), mock.patch.dict(os.environ, env), \
                    mock.patch("report.REPORT_PATH", page):
                with db.connect() as con:
                    con.execute("UPDATE snapshots SET sw_version = NULL")
                before = self.card()
                stale = json.loads((studio / "telemetry.json").read_text())["battery_health"]
                # Studio must follow every rebuild of Classic: here the versions
                # turn up later and change the verdict.
                self.install("2026.40.1", 0)
                self.install("2026.47.0", 250)
                with mock.patch.object(bh, "analyze_db", wraps=bh.analyze_db) as run:
                    card = self.card()
                run.assert_called_once()
                shown = json.loads((studio / "telemetry.json").read_text())["battery_health"]
                self.assertIn(stale["verdict"], before)
                self.assertNotEqual(stale["verdict"], shown["verdict"])
                self.assertIn(f"{shown['verdict']} ({shown['confidence']} confidence)", card)
                for line in (shown["note"], shown["software"], *shown["shifts"]):
                    self.assertIn(report._esc(line), card)

    def test_studio_and_classic_show_the_same_figures_and_words(self):
        self.seed(400, cold_kwh=0.06)
        for version, day in (("2026.40.1", 0), ("2026.47.0", 100), ("2027.03.0", 250)):
            self.install(version, day)
        with db.connect() as con:
            con.execute("UPDATE snapshots SET capacity_kwh = capacity_kwh - 3"
                        " WHERE sw_version = '2027.03.0'")
            expected = json.loads(json.dumps(bh.summary(bh.analyze_db(con))))
        card = self.card()
        shown = json.loads((self.page.parent / "telemetry.json").read_text())["battery_health"]
        self.assertEqual(shown, expected)
        self.assertEqual([v["key"] for v in shown["views"]], ["1M", "6M", "1Y", "All"])
        self.assertTrue(shown["shifts"] and shown["earlier_updates"])
        for text in (shown["capacity"]["change"], shown["range"]["change"],
                     shown["adjusted"]["value"], shown["adjusted"]["note"],
                     shown["raw"]["value"], shown["raw"]["note"], shown["baseline"],
                     shown["adjusted_name"], shown["coverage"], shown["earlier_updates"],
                     shown["note"], *shown["shifts"]):
            self.assertIn(report._esc(text), card)

    def test_studio_does_not_analyze_on_its_own(self):
        self.seed(300)
        with mock.patch.object(bh, "analyze_db") as run:
            state, _ = studio_export.read_tracker(self.database, 1_800_000_000)
        run.assert_not_called()
        self.assertIsNone(state["battery_health"])

    def test_publish_reuses_classic_analysis_even_without_data(self):
        for n in (0, 300):
            self.seed(n, cold_kwh=0.06)
            with mock.patch.object(bh, "load_days", wraps=bh.load_days) as load:
                report.generate()
                load.assert_called_once()
            state = json.loads((self.page.parent / "telemetry.json").read_text())
            self.assertEqual(bool(state["battery_health"]), bool(n))


class WeatherFillTests(DatabaseCase):
    def setUp(self):
        super().setUp()
        clock = mock.patch("weather.datetime", wraps=datetime)
        clock.start().now.return_value = datetime(2026, 11, 1, tzinfo=LOCAL_TZ)
        self.addCleanup(clock.stop)

    def fill(self, fetch, **kwargs):
        with mock.patch("weather._fetch_day", side_effect=fetch) as fetched, \
                db.connect() as con:
            return weather.fill_days(con, **kwargs), fetched.call_args_list

    def test_fills_past_days_a_few_at_a_time_at_the_rounded_location(self):
        self.seed(7, weather_cached=False)
        ok = lambda day, lat, lon: {h: 50.0 for h in range(24)}
        filled, calls = self.fill(ok)
        self.assertEqual(filled, 5)
        self.assertEqual({c.args[1:] for c in calls}, {(41.2, -98.8)})
        self.assertEqual(self.fill(ok)[0], 2)
        self.assertEqual(self.fill(ok), (0, []))
        with db.connect() as con:
            self.assertEqual({s["temp_f"] for s in bh.load(con)}, {50.0})

    def trips(self, count, fetch):
        """Look up the weather of `count` drives, each in another place."""
        with mock.patch("weather._fetch_day", side_effect=fetch) as fetched, \
                db.connect() as con:
            for i in range(count):
                weather.temp_for_trip(con, self.noon, 41 + i, -98.8)
            return fetched.call_count

    noon = int(datetime(2026, 10, 30, 12, tzinfo=LOCAL_TZ).timestamp())

    @staticmethod
    def fine(day, lat, lon):
        return {h: 50.0 for h in range(24)}

    def test_an_outage_costs_one_request_and_stops_trips_too(self):
        self.seed(7, weather_cached=False)
        clock = mock.patch("weather.time.time", return_value=1e9).start()
        self.addCleanup(mock.patch.stopall)
        self.assertEqual(len(self.fill(OSError)[1]), 1)
        self.assertEqual(self.fill(OSError), (0, []))
        self.assertEqual(self.trips(3, OSError), 0)
        # The wait is in the database, not the process, and it doubles.
        clock.return_value += 3601
        self.assertEqual(self.trips(3, OSError), 1)
        clock.return_value += 3601
        self.assertEqual(self.fill(self.fine), (0, []))
        clock.return_value += 3600
        self.assertEqual(self.fill(self.fine)[0], 5)

    def test_retry_after_is_respected(self):
        refused = urllib.error.HTTPError("u", 429, "slow down", {"Retry-After": "7200"}, None)
        clock = mock.patch("weather.time.time", return_value=1e9).start()
        self.addCleanup(mock.patch.stopall)
        self.assertEqual(self.trips(1, refused), 1)
        clock.return_value += 7100
        self.assertEqual(self.trips(1, self.fine), 0)
        clock.return_value += 200
        self.assertEqual(self.trips(1, self.fine), 1)

    def test_late_success_cannot_cancel_another_process_backoff(self):
        def slow_success(*args):
            refused = urllib.error.HTTPError("u", 429, "busy", {"Retry-After": "7200"}, None)
            self.assertEqual(self.trips(1, refused), 1)
            return self.fine(*args)

        self.assertEqual(self.trips(1, slow_success), 1)
        self.assertEqual(self.trips(2, self.fine), 0)
        with db.connect() as con:
            self.assertEqual(weather._state(con)["used"], 2)
            self.assertEqual(weather.temp_for_trip(con, self.noon, 41, -98.8), 50)

    def test_missing_trip_hour_does_not_spend_the_day_budget(self):
        self.assertEqual(self.trips(1, lambda *args: {9: 50.0}), 1)
        self.assertEqual(self.trips(1, self.fine), 0)

    def test_a_place_without_weather_does_not_hold_up_the_others(self):
        bad = urllib.error.HTTPError("u", 400, "no data", {}, None)
        for nothing in (bad, lambda *a: {}):
            with db.connect() as con:
                con.execute("DELETE FROM meta")
            self.assertEqual(self.trips(2, nothing), 2)
            self.assertEqual(self.trips(2, nothing), 0)
        self.assertEqual(self.trips(3, self.fine), 1)

    def test_trips_and_parked_days_share_a_daily_limit(self):
        self.seed(14, weather_cached=False)
        with mock.patch("weather.WEATHER_DAILY_REQUESTS", 8):
            self.assertEqual(self.fill(self.fine)[0], 5)
            self.assertEqual(self.fill(self.fine)[0], 1)  # two are left to trips
            self.assertEqual(self.trips(5, self.fine), 2)
            weather.datetime.now.return_value += timedelta(days=1)
            self.assertEqual(self.trips(5, self.fine), 3)
        with mock.patch("weather.WEATHER_DAILY_REQUESTS", 0):
            self.assertEqual(self.fill(self.fine), (0, []))
            self.assertEqual(self.trips(9, self.fine), 0)

    def test_parked_days_can_be_turned_off(self):
        self.seed(7, weather_cached=False)
        with mock.patch("weather.PARKED_DAY_WEATHER", False):
            self.assertEqual(self.fill(self.fine), (0, []))
            self.assertEqual(self.trips(1, self.fine), 1)

    def test_a_damaged_or_future_state_does_not_stop_lookups(self):
        for value in ("{", "[]", '{"cells": 3}', '{"retry_at": 9e12}'):
            with db.connect() as con:
                con.execute("INSERT OR REPLACE INTO meta VALUES ('weather_requests', ?)",
                            (value,))
                con.execute("DELETE FROM weather_cache")
            self.assertEqual(self.trips(1, self.fine), 1, value)

    def test_today_is_left_until_it_is_over(self):
        now = weather.datetime.now(LOCAL_TZ)
        with db.connect() as con:
            con.execute("INSERT INTO snapshots (ts, lat, lon, capacity_kwh) VALUES (?, 1, 2, 90)",
                        (int(now.timestamp()),))
            con.execute("INSERT INTO snapshots (ts, lat, lon) VALUES (?, 1, 2)",
                        (int(now.timestamp()) - 86400,))
        self.assertEqual(self.fill(OSError), (0, []))

    def test_older_days_use_the_archive(self):
        urls = []

        def urlopen(request, timeout):
            urls.append(request.full_url)
            return closing(io.BytesIO(b"{}"))

        today = weather.datetime.now(LOCAL_TZ).date()
        with mock.patch("urllib.request.urlopen", urlopen):
            for age in (30, 200):
                weather._fetch_day((today - timedelta(days=age)).isoformat(), 1, 2)
        self.assertIn("//api.open-meteo", urls[0])
        self.assertIn("//archive-api.open-meteo", urls[1])


if __name__ == "__main__":
    unittest.main()
