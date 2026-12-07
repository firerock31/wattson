"""Impossible battery readings are left out (readings.py).

Rivian's cloud can answer a poll with 0% and 0 mi between two normal
readings, which the charge detector would make into a large "DC fast"
session at home. Run from the repository root:
    python -m unittest discover -s tests -v
All data here is synthetic.
"""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import db
from readings import drop_glitches, glitch_indexes, latest_reading

T0 = 1764900000  # an arbitrary start time
POLL = 130       # seconds between polls, like the poller's cadence


def series(socs, start=T0, step=POLL, ranges=None):
    """Readings every `step` seconds; range follows battery % unless given."""
    return [{"ts": start + i * step, "soc": soc,
             "range_mi": (ranges[i] if ranges else round(soc * 3.3, 1))}
            for i, soc in enumerate(socs)]


class GlitchTests(unittest.TestCase):
    def test_zeroed_reading_between_normal_ones_is_dropped(self):
        snaps = series([76.4] * 5 + [0.0] + [75.8] * 5)
        self.assertEqual(glitch_indexes(snaps), {5})
        self.assertNotIn(0.0, [s["soc"] for s in drop_glitches(snaps)])

    def test_several_zeroed_polls_in_a_row_are_dropped(self):
        snaps = series([60.0, 60.0, 0.0, 0.0, 0.0, 59.8, 59.8])
        self.assertEqual(glitch_indexes(snaps), {2, 3, 4})

    def test_spike_up_or_down_is_dropped(self):
        self.assertEqual(glitch_indexes(series([40, 40, 95, 41, 41])), {2})
        self.assertEqual(glitch_indexes(series([70, 70, 35, 70, 70])), {2})

    def test_zeroed_latest_reading_waits_for_the_next_poll(self):
        snaps = series([76.4, 76.4, 0.0], ranges=[252, 252, 0])
        self.assertEqual(latest_reading(snaps)["soc"], 76.4)

    def test_battery_that_really_ran_down_is_believed(self):
        # Driving the last miles, then 0% for longer than GLITCH_TRAIL_S.
        snaps = series([14, 11, 8, 5, 2] + [0.0] * 8, ranges=[40, 31, 22, 13, 5] + [0] * 8)
        self.assertEqual(glitch_indexes(snaps), set())
        self.assertEqual(latest_reading(snaps)["soc"], 0.0)

    def test_real_charging_and_driving_are_kept(self):
        dc_fast = series([20 + 3.5 * i for i in range(18)])          # 20% -> 80%
        level2 = series([30 + 0.4 * i for i in range(60)])           # slow and steady
        drive = series([80 - 1.2 * i for i in range(25)])            # 80% -> 51%
        for snaps in (dc_fast, level2, drive):
            self.assertEqual(glitch_indexes(snaps), set())

    def test_change_across_a_polling_gap_is_kept(self):
        # Charged while the tracker was down: one step up, then steady.
        snaps = series([30, 30]) + series([80, 80, 80], start=T0 + 4 * 3600)
        self.assertEqual(glitch_indexes(snaps), set())

    def test_one_reading_between_far_apart_polls_is_kept(self):
        # Neighbours more than GLITCH_WINDOW_S away cannot vouch for it.
        snaps = series([60, 20, 60], step=3600)
        self.assertEqual(glitch_indexes(snaps), set())

    def test_missing_battery_values_are_ignored(self):
        snaps = series([50, 50, 50])
        snaps.insert(1, {"ts": T0 + 60, "soc": None, "range_mi": None})
        self.assertEqual(glitch_indexes(snaps), set())


class PhantomChargeTests(unittest.TestCase):
    """A zeroed poll between normal ones no longer becomes a charging session."""

    def setUp(self):
        self.database = Path(self.enterContext(
            tempfile.TemporaryDirectory())) / "tracker.db"
        for target in ("db.DB_PATH",):
            patcher = mock.patch(target, self.database)
            patcher.start()
            self.addCleanup(patcher.stop)
        db.init()

    def store(self, snaps):
        with db.connect() as con:
            for s in snaps:
                con.execute(
                    "INSERT INTO snapshots (ts, soc, capacity_kwh, range_mi,"
                    " charger_state, gear, lat, lon, speed, odometer,"
                    " cloud_online) VALUES (?, ?, 91.4, ?, 'charging_ready',"
                    " 'P', 10.0, 20.0, 0, 1000000, 1)",
                    (s["ts"], s["soc"], s["range_mi"]))

    def charges(self):
        import analyze
        with mock.patch("analyze.connect", db.connect):
            return analyze.derive()[2]

    def test_zeroed_poll_makes_no_charge(self):
        self.store(series([76.4] * 20 + [0.0] + [75.8] * 20,
                          ranges=[252.1] * 20 + [0.0] + [250.1] * 20))
        self.assertEqual(self.charges(), [])

    def test_real_charge_is_still_found(self):
        self.store(series([40.0] * 5 + [40 + 0.4 * i for i in range(1, 80)] + [71.6] * 5))
        found = self.charges()
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["charge_type"], "AC")


if __name__ == "__main__":
    unittest.main()
