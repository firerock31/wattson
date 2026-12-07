"""Charging prices in Wattson Studio's published telemetry.

Studio takes each away session's price from charge_prices, as Classic
does. The old per-charge column must not bring back a price someone has
cleared. All data here is synthetic.
"""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import db
from studio import export

NOW = 1_800_000_000


class StudioPriceTests(unittest.TestCase):
    def setUp(self):
        self.database = Path(self.enterContext(
            tempfile.TemporaryDirectory())) / "tracker.db"
        patcher = mock.patch("db.DB_PATH", self.database)
        patcher.start()
        self.addCleanup(patcher.stop)
        db.init()

    def charge(self, start, kind, label, legacy=None, price=None):
        with db.connect() as con:
            con.execute(
                "INSERT INTO charges (start_ts, end_ts, minutes, soc_start,"
                " soc_end, kwh_added, charge_type, label, user_cost_per_kwh)"
                " VALUES (?, ?, 30, 20, 60, 20, ?, ?, ?)",
                (start, start + 1800, kind, label, legacy))
            if price is not None:
                con.execute(
                    "INSERT INTO charge_prices (start_ts, user_cost_per_kwh,"
                    " updated_ts) VALUES (?, ?, ?)", (start, price, NOW))

    def rates(self):
        with mock.patch("studio.export.write_maps", lambda *args: None):
            state = export.read_tracker(self.database, NOW)[0]
        return {c["start_ts"]: (c["rate"], c["home"]) for c in state["charges"]}

    def test_cleared_price_stays_cleared_despite_old_column(self):
        self.charge(NOW - 9000, "DC fast", "Fast charger", legacy=0.40)
        self.assertEqual(self.rates()[NOW - 9000], (None, False))

    def test_entered_price_wins_and_zero_means_free(self):
        self.charge(NOW - 9000, "DC fast", "Fast charger", legacy=0.40, price=0.55)
        self.charge(NOW - 5000, "AC", "Hotel", price=0.0)
        rates = self.rates()
        self.assertEqual(rates[NOW - 9000], (0.55, False))
        self.assertEqual(rates[NOW - 5000], (0.0, False))

    def test_home_uses_home_rate(self):
        self.charge(NOW - 9000, "AC", "Home", price=0.99)
        with mock.patch("report.HOME_KWH_RATE", 0.30):
            self.assertEqual(self.rates()[NOW - 9000], (0.30, True))


if __name__ == "__main__":
    unittest.main()
