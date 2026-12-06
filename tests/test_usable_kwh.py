import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import config


class UsableKwhTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db_path = Path(temp.name) / "tracker.db"
        con = sqlite3.connect(self.db_path)
        con.execute("CREATE TABLE snapshots (ts INTEGER, capacity_kwh REAL)")
        con.executemany("INSERT INTO snapshots VALUES (?, ?)", [(1, 128.0), (2, 131.5), (3, None)])
        con.commit()
        con.close()
        for target, value in [("config.DB_PATH", self.db_path), ("config.VEHICLE_MODEL", "")]:
            patcher = mock.patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def usable(self, env=None, model=""):
        with mock.patch.dict("os.environ", env or {}, clear=False), \
                mock.patch("config.VEHICLE_MODEL", model):
            if not env:
                import os
                os.environ.pop("RIVIAN_USABLE_KWH", None)
            return config._usable_kwh()

    def test_r2_uses_the_rated_figure(self):
        self.assertEqual(self.usable(), config.R2_USABLE_KWH)
        self.assertEqual(self.usable(model="R2"), config.R2_USABLE_KWH)

    def test_r1_estimates_from_the_latest_reported_capacity(self):
        expected = round(131.5 * config.REPORTED_TO_USABLE, 1)
        self.assertEqual(expected, 126.5)
        self.assertEqual(self.usable(model="R1T"), expected)
        self.assertEqual(self.usable(model="Rivian r1s"), expected)

    def test_setting_wins(self):
        self.assertEqual(self.usable({"RIVIAN_USABLE_KWH": "105"}, model="R1S"), 105.0)

    def test_r1_without_a_database_falls_back(self):
        with mock.patch("config.DB_PATH", self.db_path.with_name("missing.db")):
            self.assertEqual(self.usable(model="R1T"), config.R2_USABLE_KWH)



class VehicleModelTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db_path = Path(temp.name) / "tracker.db"
        patcher = mock.patch("config.DB_PATH", self.db_path)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_model_names(self):
        for text, model in [("R1T", "R1T"), ("Rivian r1s", "R1S"), ("r2", "R2"),
                            ("R1", ""), ("R1T Quad", "R1T"), ("", ""), (None, ""),
                            ("R2D2", "")]:
            self.assertEqual(config.model_id(text), model, text)

    def test_saved_model_round_trip(self):
        import db
        self.assertEqual(config._saved_model(), "")
        with mock.patch("db.DB_PATH", self.db_path):
            self.assertTrue(db.save_vehicle_model("R1S"))
            self.assertFalse(db.save_vehicle_model("R1S"))
            self.assertFalse(db.save_vehicle_model(""))
        self.assertEqual(config._saved_model(), "R1S")

    def test_warnings(self):
        self.assertIsNone(config.model_warning("", ""))
        self.assertIsNone(config.model_warning("R1T", "R1"))
        self.assertIsNone(config.model_warning("", "R1S"))
        self.assertIn("ignored", config.model_warning("R3", "R1S"))
        self.assertIn("'R1'", config.model_warning("", "R1"))
        self.assertIn("ignored", config.model_warning("truck", "R1"))

    def tire_target(self, model, env=None):
        import os
        with mock.patch.dict("os.environ", env or {}, clear=False), \
                mock.patch("config.VEHICLE_MODEL", model):
            if not env:
                os.environ.pop("RIVIAN_TIRE_TARGET_PSI", None)
            return config._tire_target_psi()

    def test_tire_target_follows_the_model(self):
        self.assertEqual(self.tire_target(""), 42.0)
        self.assertEqual(self.tire_target("R2"), 42.0)
        self.assertEqual(self.tire_target("R1T"), 48.0)
        self.assertEqual(self.tire_target("R1S"), 48.0)
        self.assertEqual(self.tire_target("R1S", {"RIVIAN_TIRE_TARGET_PSI": "50"}), 50.0)


if __name__ == "__main__":
    unittest.main()
