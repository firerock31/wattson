"""History window in Wattson Studio's published telemetry.

Drives, daily totals and charging span the whole history, so the activity
list's "All" means all time. Route maps and the battery chart keep to the
last 30 days. Run from the repository root:
All data here is synthetic.
"""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import db
from studio import export

NOW = 1765000000  # Dec 5 2025, midday Pacific
DAY = 86400
PATH = json.dumps([[34.0, -118.40], [34.01, -118.39], [34.02, -118.38]])


class StudioHistoryTests(unittest.TestCase):
    def setUp(self):
        self.database = Path(self.enterContext(
            tempfile.TemporaryDirectory())) / "tracker.db"
        patcher = mock.patch("db.DB_PATH", self.database)
        patcher.start()
        self.addCleanup(patcher.stop)
        db.init()
        with db.connect() as con:
            for age in (2, 45, 90):
                start = NOW - age * DAY
                con.execute(
                    "INSERT INTO trips (start_ts, end_ts, miles, kwh_used, path)"
                    " VALUES (?, ?, 10, 3, ?)", (start, start + 1200, PATH))
                con.execute(
                    "INSERT INTO charges (start_ts, end_ts, minutes, soc_start,"
                    " soc_end, kwh_added, charge_type, label)"
                    " VALUES (?, ?, 60, 40, 80, 35, 'AC', 'Somewhere')",
                    (start + 3600, start + 7200))
            con.execute("INSERT INTO errands (day, drives, miles, kwh_used)"
                        " VALUES ('2025-08-01', 3, 4, 1.2)")
        self.state, self.day_paths = export.read_tracker(self.database, NOW)

    def test_drives_charges_and_errands_span_all_history(self):
        self.assertEqual(len(self.state["trips"]), 3)
        self.assertEqual(len(self.state["charges"]), 3)
        self.assertEqual([e["day"] for e in self.state["errands"]], ["2025-08-01"])

    def test_only_recent_drives_carry_maps(self):
        recent, *older = self.state["trips"]
        self.assertIn("trace", recent)
        self.assertEqual(list(self.state["maps"]), [recent["day"]])
        # Day map images are drawn only for the recent window too.
        self.assertEqual(list(self.day_paths), [recent["day"]])
        for trip in older:
            self.assertNotIn("trace", trip)
            self.assertNotIn("path", trip)
            self.assertIn("day", trip)


if __name__ == "__main__":
    unittest.main()
