import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import db
import report
from studio import export

NOW = 1_800_000_000


class StudioExportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db_path = self.root / "tracker.db"
        self.www = self.root / "www"
        for target, value in [
            ("db.DB_PATH", self.db_path),
            ("report.REPORT_PATH", self.www / "rivian-dashboard.html"),
            ("report.TOKENS_PATH", self.root / "missing-tokens"),
            # No network in tests: day maps are covered by the demo build.
            ("studio.export.write_maps", lambda *args: None),
        ]:
            patcher = mock.patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        # Pinned gas price: no scraping, no cache file in the checkout.
        env = mock.patch.dict("os.environ", {"WATTSON_GAS_PRICE": "4.50"})
        env.start()
        self.addCleanup(env.stop)
        db.init()
        with db.connect() as con:
            con.executemany(
                "INSERT INTO snapshots (ts, soc, range_mi, odometer, gear) VALUES (?, ?, ?, ?, ?)",
                [(NOW - 3600, 70.0, 230.0, 1_000_000, "P"),
                 (NOW - 600, 71.5, 234.0, 1_000_000, "P")])
            con.execute(
                "INSERT INTO trips (start_ts, end_ts, start_label, end_label, miles, kwh_used, path)"
                " VALUES (?, ?, 'Home', 'Park', 4.2, 1.4, ?)",
                (NOW - 7200, NOW - 6600, json.dumps([[10.0, 20.0], [10.01, 20.02]])))
            con.execute(
                "INSERT INTO charges (start_ts, end_ts, label, kwh_added, charge_type, soc_start, soc_end,"
                " minutes) VALUES (?, ?, 'Downtown', 30.0, 'DC fast', 40.0, 75.0, 33)",
                (NOW - 90_000, NOW - 88_000))

    def read(self, name="telemetry.json"):
        return json.loads((self.www / name).read_text())

    def test_publish_writes_studio_and_live_telemetry(self):
        export.publish(self.www, self.db_path, "Test Car", NOW)
        self.assertTrue((self.www / "index.html").is_file())
        self.assertTrue((self.www / "studio.js").is_file())
        data = self.read()
        self.assertEqual(data["mode"], "live")
        self.assertEqual(data["vehicle_name"], "Test Car")
        self.assertTrue(data["timezone"])
        self.assertEqual(data["snapshot"]["soc"], 71.5)
        self.assertEqual(len(data["charges"]), 1)
        trip = data["trips"][0]
        self.assertNotIn("path", trip)          # raw GPS never ships
        self.assertEqual(len(trip["trace"]), 2)  # projected onto the day map
        self.assertIn(trip["day"], data["maps"])

    def test_demo_fields_switch_studio_to_demo_mode(self):
        export.publish(self.www, self.db_path, "Demo", NOW,
                       demo=dict(places=[{"name": "Pier", "address": "Somewhere"}]))
        data = self.read()
        self.assertEqual(data["mode"], "demo")
        self.assertEqual(data["places"][0]["name"], "Pier")

    def test_report_build_publishes_studio_beside_classic(self):
        report.generate()
        self.assertTrue((self.www / "rivian-dashboard.html").is_file())
        self.assertEqual(self.read()["snapshot"]["range_mi"], 234.0)

    def test_report_build_survives_a_failed_studio_export(self):
        with mock.patch("studio.export.publish", side_effect=RuntimeError("boom")):
            report.generate()
        self.assertTrue((self.www / "rivian-dashboard.html").is_file())

    def test_unchanged_files_are_not_rewritten(self):
        export.publish(self.www, self.db_path, "Test Car", NOW)
        before = (self.www / "studio.js").stat().st_mtime_ns
        export.publish(self.www, self.db_path, "Test Car", NOW)
        self.assertEqual((self.www / "studio.js").stat().st_mtime_ns, before)


if __name__ == "__main__":
    unittest.main()
