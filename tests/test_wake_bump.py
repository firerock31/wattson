"""A small battery rise on wake, with the car unplugged, is not a charge.

A car that sleeps overnight at 52.8% can wake for a drive reading 53.1%,
its charger reporting "ready" (not plugged in) the whole time. The charge
detector used to book that as a 2-minute Level 2 session at home and mark
the night's drain as plugged in. Run from the repository
root:
    PYTHONPATH=. .venv/bin/python -m unittest discover -s tests -v
All data here is synthetic.
"""
import unittest
from unittest import mock

import analyze

T0 = 1764900000  # an arbitrary start time
POLL = 130       # seconds between polls, like the poller's cadence


def parked(socs, states, start=T0, step=POLL):
    """Parked readings every `step` seconds with the given charger states."""
    if states is None or isinstance(states, str):
        states = [states] * len(socs)
    return [{"ts": start + i * step, "soc": soc, "range_mi": 175.0,
             "charger_state": st, "lat": 40.0, "lon": -100.0}
            for i, (soc, st) in enumerate(zip(socs, states))]


def charges_in(run):
    out = []
    # A session's place name comes from the places table; not needed here.
    with mock.patch.object(analyze, "_endpoint_label", return_value="Home"):
        analyze._charges_from_run(run, out)
    return out


class WakeBumpChargeTests(unittest.TestCase):
    def test_wake_bump_while_unplugged_is_not_a_charge(self):
        # Flat overnight, then +0.3% on the wake poll.
        run = parked([52.8] * 20 + [53.1], "charging_ready")
        self.assertEqual(charges_in(run), [])

    def test_bump_just_under_one_percent_unplugged_is_not_a_charge(self):
        run = parked([40.0] * 10 + [40.9], "charging_ready")
        self.assertEqual(charges_in(run), [])

    def test_small_rise_while_plugged_in_is_still_a_charge(self):
        # Topping off a nearly full battery: small, but the charger says so.
        run = parked([89.4, 89.6, 89.8, 90.0],
                     ["charging_ready", "charging_active",
                      "charging_active", "charging_complete"])
        found = charges_in(run)
        self.assertEqual(len(found), 1)
        self.assertAlmostEqual(found[0]["soc_end"] - found[0]["soc_start"], 0.6)

    def test_large_rise_with_no_plugged_state_seen_is_still_a_charge(self):
        # Charged between polls while the tracker only saw "ready".
        run = parked([30.0] * 5 + [62.0] * 5, "charging_ready")
        found = charges_in(run)
        self.assertEqual(len(found), 1)
        self.assertAlmostEqual(found[0]["soc_end"], 62.0)

    def test_small_rise_with_no_charger_state_keeps_the_old_rule(self):
        # No state reported at all: no evidence the car was unplugged.
        run = parked([50.0] * 5 + [50.4], None)
        self.assertEqual(len(charges_in(run)), 1)


class WakeBumpDrainTests(unittest.TestCase):
    def drain(self, socs, states):
        # Parked from T0 for 15 hours: one sync at parking, one on wake.
        t1 = T0 + 15 * 3600
        snaps = parked(socs[:1], states, start=T0) \
            + parked(socs[1:], states, start=t1 - 60)
        snaps[0]["cloud_sync_ts"] = T0
        for s in snaps[1:]:
            s["cloud_sync_ts"] = t1 - 60
        fresh, fresh_first = analyze._fresh_sync_points(snaps)
        out = []
        analyze._drain_span(T0, t1, snaps, fresh, fresh_first, False, out)
        return out[0]

    def test_wake_bump_while_unplugged_is_a_measured_night(self):
        row = self.drain([52.8, 53.1], "charging_ready")
        self.assertEqual(row["plugged_in"], 0)
        self.assertEqual(row["measured"], 1)
        self.assertEqual(row["kwh_lost"], 0.0)
        self.assertEqual(row["approx"], 1)

    def test_real_overnight_charge_is_still_plugged_in(self):
        row = self.drain([40.0, 80.0], "charging_ready")
        self.assertEqual(row["plugged_in"], 1)
        self.assertEqual(row["measured"], 0)

    def test_normal_drain_is_unchanged(self):
        row = self.drain([60.0, 59.5], "charging_ready")
        self.assertEqual(row["plugged_in"], 0)
        self.assertEqual(row["measured"], 1)
        self.assertGreater(row["kwh_lost"], 0)


if __name__ == "__main__":
    unittest.main()
