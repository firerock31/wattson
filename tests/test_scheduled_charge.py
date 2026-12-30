"""A charging session starts when charging starts, not at plug-in.

All data here is synthetic.
"""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import analyze
import db

T0 = 1764900000
STEP = 600


def readings(parts):
    """[(charger state, [soc, ...]), ...] as parked readings STEP apart."""
    flat = [(state, soc) for state, socs in parts for soc in socs]
    return [{"ts": T0 + i * STEP, "soc": soc, "range_mi": soc * 3,
             "charger_state": state, "lat": 40.0, "lon": -100.0}
            for i, (state, soc) in enumerate(flat)]


def charges_in(run):
    out = []
    with mock.patch.object(analyze, "_endpoint_label", return_value="Home"):
        analyze._charges_from_run(run, out)
    return out


CHARGE = [50.0 + i for i in range(1, 25)]  # 1% each 10 minutes, 4 hours
SCHEDULED = [("charging_ready", [50.0] * 6),
             ("charging_scheduled", [50.0] * 24),
             ("charging_active", CHARGE)]


class ScheduledChargeTests(unittest.TestCase):
    def test_waiting_for_the_schedule_is_not_charging(self):
        (c,) = charges_in(readings(SCHEDULED))
        self.assertEqual(c["minutes"], 240)
        self.assertEqual(c["start_ts"], T0 + 29 * STEP)
        self.assertEqual((c["soc_start"], c["soc_end"]), (50.0, 74.0))

    def test_charge_that_starts_at_once_is_unchanged(self):
        (c,) = charges_in(readings([("charging_active", [50.0] + CHARGE)]))
        self.assertEqual((c["start_ts"], c["minutes"]), (T0, 240))

    def test_gauge_flicker_while_waiting_is_still_waiting(self):
        (c,) = charges_in(readings([("charging_scheduled", [50.0, 50.04, 50.0]),
                                    ("charging_active", CHARGE)]))
        self.assertEqual(c["minutes"], 240)

    def test_smallest_top_off_in_small_steps_still_counts(self):
        run = readings([("charging_active", [89.7, 89.8, 89.9, 90.1])])
        self.assertEqual(len(charges_in(run)), 1)


class PriceFollowsSessionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        patch = mock.patch.object(db, "DB_PATH", Path(tmp.name) / "t.db")
        patch.start()
        self.addCleanup(patch.stop)
        db.init()
        self.charges = charges_in(readings(SCHEDULED))
        self.start = self.charges[0]["start_ts"]

    def prices(self):
        with db.connect() as con:
            return {r[0]: r[1] for r in con.execute(
                "SELECT start_ts, user_cost_per_kwh FROM charge_prices")}

    def save(self, *rows):
        with db.connect() as con:
            con.executemany("INSERT INTO charge_prices VALUES (?,?,1)", rows)

    def test_price_saved_under_the_old_start_moves(self):
        self.save((T0, 0.31))
        for _ in range(2):
            db.rebuild_derived([], [], self.charges, [])
            self.assertEqual(self.prices(), {self.start: 0.31})

    def test_price_already_on_the_session_wins(self):
        self.save((T0, 0.31), (self.start, 0.42))
        db.rebuild_derived([], [], self.charges, [])
        self.assertEqual(self.prices(), {T0: 0.31, self.start: 0.42})

    def test_unrelated_price_is_left_alone(self):
        self.save((T0 - 86400, 0.31))
        db.rebuild_derived([], [], self.charges, [])
        self.assertEqual(self.prices(), {T0 - 86400: 0.31})


if __name__ == "__main__":
    unittest.main()
