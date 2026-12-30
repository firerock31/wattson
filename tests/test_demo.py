"""The demo's fictional battery history gives Battery health a real verdict."""
import time
import unittest

import battery_health
import demo


class DemoBatteryHistoryTest(unittest.TestCase):
    def setUp(self):
        self.now = time.time()
        self.snaps = demo.battery_history(
            self.now - 30 * 86400, demo.START_ODO_MI * 1609.344, self.now)

    def test_history_is_a_year_at_the_fictional_home(self):
        span = self.snaps[-1]["ts"] - self.snaps[0]["ts"]
        self.assertGreater(span, 360 * 86400)
        home = demo.PLACES["home"]
        self.assertEqual({(s["lat"], s["lon"]) for s in self.snaps},
                         {(round(home[1], 5), round(home[2], 5))})
        odometers = [s["odometer"] for s in self.snaps]
        self.assertEqual(odometers, sorted(odometers))
        self.assertGreater(odometers[0], 0)

    def test_covers_enough_time_and_weather_for_a_verdict(self):
        temps = [demo.outside_temp(s["ts"]) for s in self.snaps]
        self.assertGreater(max(temps) - min(temps),
                           battery_health.MIN_TEMP_SPREAD_F)
        self.assertGreater(demo.BATTERY_HISTORY_DAYS,
                           battery_health.MIN_SPAN_DAYS)

    def test_software_updates_show_in_order(self):
        versions = list(dict.fromkeys(s["sw_version"] for s in self.snaps))
        self.assertEqual(versions, [name for _, name in demo.SOFTWARE_UPDATES])


if __name__ == "__main__":
    unittest.main()
