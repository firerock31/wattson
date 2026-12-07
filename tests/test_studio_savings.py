"""Savings vs gas in Wattson Studio's published telemetry.

Each charging session carries the miles it bought and that day's gas price,
worked out as Classic does; the page subtracts the session's cost. Gas
prices come from what is saved, never the network. All data here is
synthetic.
"""
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import db
from studio import export

NOW = 1765000000  # Dec 5 2025, midday Pacific
HISTORY = {"2025-12-01": {"price": 4.25}, "2025-12-04": {"price": "4.80"},
           "2025-12-02": {"price": None}}


class StudioSavingsTests(unittest.TestCase):
    def setUp(self):
        self.database = Path(self.enterContext(
            tempfile.TemporaryDirectory())) / "tracker.db"
        patcher = mock.patch("db.DB_PATH", self.database)
        patcher.start()
        self.addCleanup(patcher.stop)
        db.init()
        self.enterContext(mock.patch.dict(os.environ))
        os.environ.pop("WATTSON_GAS_PRICE", None)

    def add(self, sql, *values):
        with db.connect() as con:
            con.execute(sql, values)

    def charge(self, start, kwh, miles_added=None):
        self.add("INSERT INTO charges (start_ts, end_ts, minutes, soc_start, soc_end,"
                 " kwh_added, miles_added, charge_type, label)"
                 " VALUES (?, ?, 60, 40, 80, ?, ?, 'AC', 'Somewhere')",
                 start, start + 3600, kwh, miles_added)

    def charges(self, history=HISTORY):
        with mock.patch("gasprice._load_history", return_value=history), \
             mock.patch("gasprice._load_eia", return_value={}), mock.patch("gasprice._fetch_weeks", side_effect=AssertionError("no network")):
            state = export.read_tracker(self.database, NOW)[0]
        return state, {c["start_ts"]: c for c in state["charges"]}

    def test_miles_and_gas_price_per_session(self):
        self.add("INSERT INTO trips (start_ts, end_ts, miles, kwh_used) VALUES (1, 2, 70, 20)")
        dec1, dec4, dec5 = 1764612000, 1764871200, 1764957600  # 10 AM Pacific
        self.charge(dec1, 30)                    # 30 kWh x 3.5 mi/kWh
        self.charge(dec4, 30, miles_added=88.0)  # the car's own miles win
        self.charge(dec5, 10)                    # no saved price: latest one
        state, by_ts = self.charges()
        self.assertEqual(state["gas_mpg"], 25.0)
        self.assertEqual((by_ts[dec1]["gas_miles"], by_ts[dec1]["gas_price"]), (105.0, 4.25))
        self.assertEqual((by_ts[dec4]["gas_miles"], by_ts[dec4]["gas_price"]), (88.0, 4.8))
        self.assertEqual(by_ts[dec5]["gas_price"], 4.8)
        self.assertNotIn("miles_added", by_ts[dec1])

    def test_without_trips_or_history(self):
        self.charge(1764612000, 10)
        with mock.patch("report.GAS_PRICE_FALLBACK", 4.5):
            _, by_ts = self.charges(history={})
        self.assertEqual((by_ts[1764612000]["gas_miles"], by_ts[1764612000]["gas_price"]), (30.0, 4.5))

    def test_empty_session_has_no_miles(self):
        self.charge(1764612000, 0)
        _, by_ts = self.charges()
        self.assertIsNone(by_ts[1764612000]["gas_miles"])


if __name__ == "__main__":
    unittest.main()
