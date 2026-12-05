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

    def test_r1_uses_the_latest_reported_capacity(self):
        self.assertEqual(self.usable(model="R1T"), 131.5)
        self.assertEqual(self.usable(model="Rivian r1s"), 131.5)

    def test_setting_wins(self):
        self.assertEqual(self.usable({"RIVIAN_USABLE_KWH": "105"}, model="R1S"), 105.0)

    def test_r1_without_a_database_falls_back(self):
        with mock.patch("config.DB_PATH", self.db_path.with_name("missing.db")):
            self.assertEqual(self.usable(model="R1T"), config.R2_USABLE_KWH)


if __name__ == "__main__":
    unittest.main()
