"""The gas side of savings: EIA prices for the area nearest home, and the gas car.

gasprice.py prices gas from EIA's weekly data for the area nearest home,
found once and saved; config picks the comparison car by model. No network:
EIA and Nominatim are stubbed. All data here is synthetic, including the
page, the places and the prices.
"""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import config
import gasprice


def row(month, *weeks):
    cells = "".join(" <td class='B5'>%s&nbsp;</td>\n <td class='B3'>%s&nbsp;&nbsp;&nbsp;</td>\n" % w for w in weeks)
    return "<tr>\n <td class='B6'>&nbsp;&nbsp;%s</td>\n%s <td class='B5'>&nbsp;</td>\n <td class='B3'>&nbsp;&nbsp;&nbsp;</td>\n </tr>\n" % (month, cells)


# Shaped like an EIA weekly history page.
PAGE = ("<table><thead><tr><th class='G2'>Year-Month</th></tr></thead><tbody>\n" +
        row("2026-Nov", ("11/23", "5.000"), ("11/30", "4.900")) +
        row("2026-Dec", ("12/07", "4.800")) + "</tbody></table>")
WEEKS = {"2026-11-23": 5.0, "2026-11-30": 4.9, "2026-12-07": 4.8}
LA, SACRAMENTO, PHOENIX, ATLANTA, ALBANY, NEWARK = (
    (34.1, -118.3), (38.58, -121.49), (33.45, -112.07), (33.75, -84.39), (42.65, -73.75), (40.73, -74.17))


class AreaTests(unittest.TestCase):
    def test_reads_weekly_prices(self):
        self.assertEqual(gasprice.parse_weeks(PAGE), WEEKS)
        self.assertEqual(gasprice.parse_weeks("<html>no table</html>"), {})

    def test_nearest_city_then_state_then_region(self):
        choose = gasprice.choose_area
        self.assertEqual(choose(LA, "CA"), "Y05LA")
        self.assertEqual(choose(NEWARK, "NJ"), "Y35NY")      # within 50 mi of NYC
        self.assertEqual(choose(SACRAMENTO, "CA"), "SCA")
        self.assertEqual(choose(ALBANY, "NY"), "SNY")
        self.assertEqual(choose(PHOENIX, "AZ"), "R5XCA")
        self.assertEqual(choose(ATLANTA, "GA"), "R1Z")
        self.assertEqual(choose(PHOENIX, None), "NUS")
        self.assertEqual(choose(None, None), "NUS")

    def test_week_for_a_day(self):
        self.assertEqual(gasprice.week_price(WEEKS, "2026-12-01"), 4.9)
        self.assertEqual(gasprice.week_price(WEEKS, "2026-11-30"), 4.9)
        self.assertEqual(gasprice.week_price(WEEKS, "2026-11-01"), 5.0)  # before the data
        self.assertIsNone(gasprice.week_price({}, "2026-12-01"))


class RefreshTests(unittest.TestCase):
    TODAY = "2026-12-08"

    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name, value in (("EIA_PATH", folder / "gas_eia.json"),
                            ("CACHE_PATH", folder / "history.json"),
                            ("_today", lambda: self.TODAY)):
            self.enterContext(mock.patch.object(gasprice, name, value))
        self.enterContext(mock.patch.dict(os.environ, {"WATTSON_GAS_AREA": ""}))
        os.environ.pop("WATTSON_GAS_PRICE", None)
        gasprice._mem_cache.clear()
        gasprice._refreshed.clear()
        self.fetches = []
        self.home = self.enterContext(mock.patch.object(gasprice, "_home", return_value=LA))
        self.state = self.enterContext(mock.patch.object(gasprice, "_home_state", return_value="CA"))
        self.enterContext(mock.patch.object(gasprice, "_fetch_weeks", side_effect=self.fetch))

    def fetch(self, code):
        self.fetches.append(code)
        return dict(WEEKS)

    def history(self, entries=None):
        if entries is not None:
            gasprice.CACHE_PATH.write_text(json.dumps(entries))
        return json.loads(gasprice.CACHE_PATH.read_text())

    def new_poll(self):
        gasprice._refreshed.clear()
        gasprice._mem_cache.clear()

    def test_prices_today_and_replaces_fallback_days(self):
        self.history({"2026-12-01": {"price": 5.41, "source": "AAA LA metro"},
                      "2026-12-06": {"price": 4.5, "source": "fallback"}})
        self.assertEqual(gasprice.get_gas_price(), 4.8)
        self.assertEqual(self.history(), {
            "2026-12-01": {"price": 5.41, "source": "AAA LA metro"},    # AAA days stay
            "2026-12-06": {"price": 4.9, "source": "EIA Los Angeles"},
            "2026-12-08": {"price": 4.8, "source": "EIA Los Angeles"}})
        self.assertEqual(gasprice.get_gas_price("2026-12-01"), 5.41)
        self.assertEqual(gasprice.get_gas_price("2026-11-24"), 5.0)    # its EIA week
        self.assertEqual(self.fetches, ["Y05LA"])

    def test_fetches_once_a_day_across_polls(self):
        gasprice.get_gas_price()
        self.new_poll()
        gasprice.get_gas_price("2026-11-24")
        self.assertEqual(self.fetches, ["Y05LA"])
        self.assertEqual(self.state.call_count, 1)
        self.TODAY = "2026-12-09"
        self.new_poll()
        gasprice.get_gas_price()
        self.assertEqual(self.fetches, ["Y05LA", "Y05LA"])
        self.assertEqual(self.state.call_count, 1)

    def test_failed_fetch_uses_saved_prices_and_waits_a_day(self):
        self.history({"2026-12-01": {"price": 5.41, "source": "AAA LA metro"}})
        with mock.patch.object(gasprice, "_fetch_weeks", side_effect=OSError("403")) as failing:
            self.assertEqual(gasprice.get_gas_price(), 5.41)    # the latest saved price
            self.new_poll()
            gasprice.get_gas_price()
            self.assertEqual(failing.call_count, 1)
        self.assertNotIn(self.TODAY, self.history())             # no fallback saved

    def test_moving_home_picks_a_new_area(self):
        gasprice.get_gas_price()
        self.home.return_value = PHOENIX
        self.state.return_value = "AZ"
        self.new_poll()
        gasprice.get_gas_price()
        self.assertEqual(self.fetches, ["Y05LA", "R5XCA"])
        self.assertEqual(json.loads(gasprice.EIA_PATH.read_text())["name"], "West Coast")

    def test_pinned_area_and_no_home(self):
        with mock.patch.dict(os.environ, {"WATTSON_GAS_AREA": "sca"}):
            gasprice.get_gas_price()
        self.home.return_value = None
        self.new_poll()
        gasprice.get_gas_price()
        self.assertEqual(self.fetches, ["SCA", "NUS"])   # no home: the U.S.

    def test_pinned_price_skips_the_network(self):
        with mock.patch.dict(os.environ, {"WATTSON_GAS_PRICE": "4.89"}):
            self.assertEqual(gasprice.get_gas_price("2026-11-24"), 4.89)
            self.assertEqual(gasprice.saved_price("2026-11-24", 4.0, {}, WEEKS), 4.89)
        self.assertEqual(self.fetches, [])

    def test_saved_price_never_fetches(self):
        hist = {"2026-12-06": {"price": 4.5, "source": "fallback"},
                "2026-12-01": {"price": 5.41, "source": "AAA LA metro"}}
        self.assertEqual(gasprice.saved_price("2026-12-06", 4.0, hist, WEEKS), 4.9)
        self.assertEqual(gasprice.saved_price("2026-12-06", 4.0, hist, {}), 5.41)
        self.assertEqual(gasprice.saved_price("2026-12-06", 4.0, {}, {}), 4.0)
        self.assertEqual(self.fetches, [])


class GasCarTests(unittest.TestCase):
    def car(self, model, mpg=""):
        with mock.patch("config.VEHICLE_MODEL", model), \
             mock.patch.dict(os.environ, {"WATTSON_GAS_COMPARISON_MPG": mpg, "RIVIAN_GAS_MPG": ""}):
            return config._gas_car()

    def test_model_defaults(self):
        self.assertEqual(self.car(""), (25.0, "SUV"))
        self.assertEqual(self.car("R2"), (25.0, "SUV"))
        self.assertEqual(self.car("R1T"), (20.0, "pickup"))
        self.assertEqual(self.car("R1S"), (20.0, "SUV"))

    def test_setting_overrides_mpg_only(self):
        self.assertEqual(self.car("R1T", "17.5"), (17.5, "pickup"))


if __name__ == "__main__":
    unittest.main()
