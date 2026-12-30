"""The car's software version: asking for it can never cost a poll, and it
is stored with each snapshot."""
import asyncio
from contextlib import redirect_stdout
import io
from pathlib import Path
import sqlite3
import tempfile
import time
import unittest
from unittest import mock

import aiohttp

import config
import db
import governor
import riv

STATE = {"batteryLevel": {"value": 61.0}, "batteryCapacity": {"value": 90.1}}
VERSION = {"otaCurrentVersion": {"timeStamp": "2026-11-20T08:00:00Z",
                                 "value": "2026.47.0"}}


def reply(state):
    return {"data": {"vehicleState": state}}


def error(code, message="", **extra):
    return {"errors": [{"message": message, "extensions": {"code": code}, **extra}]}


REJECTED = error("GRAPHQL_VALIDATION_FAILED",
                 'Cannot query field "otaCurrentVersion" on type "VehicleState".')


class FakeRivian:
    """Answers the client library's HTTP requests; `answer(query)` gives the
    reply to each vehicle state query."""

    def __init__(self, answer):
        self.answer, self.queries = answer, []

    async def request(self, method, url, json=None, headers=None, **kwargs):
        body = {"data": {"createCsrfToken": {"csrfToken": "c", "appSessionToken": "a"}}}
        if json["operationName"] == "GetVehicleState":
            self.queries.append(json["query"])
            body = self.answer(json["query"])
            if isinstance(body, Exception):
                raise body
        response = mock.Mock(status=200)
        response.json = mock.AsyncMock(return_value=body)
        return response


class SoftwareVersionCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.database = root / "tracker.db"
        for patcher in (
                mock.patch("db.DB_PATH", self.database),
                mock.patch("governor.DB_PATH", self.database),
                mock.patch("governor.STATE_PATH", root / "governor.json"),
                mock.patch("governor.LOCK_PATH", root / "governor.lock"),
                mock.patch("governor._sleep")):
            patcher.start()
            self.addCleanup(patcher.stop)


class OptionalFieldTests(SoftwareVersionCase):
    def setUp(self):
        super().setUp()
        db.init()

    def poll(self, answer):
        fake = FakeRivian(answer)
        with mock.patch.object(aiohttp.ClientSession, "request",
                               lambda _, *a, **k: fake.request(*a, **k)), \
                redirect_stdout(io.StringIO()):
            try:
                return asyncio.run(riv._fetch("id", "session")), fake.queries
            except Exception as exc:
                return exc, fake.queries

    @staticmethod
    def unless_asked(failure):
        return lambda q: failure if "otaCurrentVersion" in q else reply(STATE)

    def held_hours(self):
        return round((float(db.get_meta(riv._HOLD_KEY)) - time.time()) / 3600)

    def test_version_comes_with_the_same_single_request(self):
        state, queries = self.poll(lambda q: reply(STATE | VERSION))
        self.assertEqual(state, STATE | VERSION)
        self.assertEqual(len(queries), 1)

    def test_rejected_field_is_dropped_at_once_and_remembered(self):
        state, queries = self.poll(self.unless_asked(REJECTED))
        self.assertEqual(state, STATE)
        self.assertEqual(["otaCurrentVersion" in q for q in queries], [True, False])
        self.assertEqual(self.held_hours(), 7 * 24)
        # Kept in the database, so a restarted poller does not ask again.
        state, queries = self.poll(self.unless_asked(REJECTED))
        self.assertEqual((state, len(queries)), (STATE, 1))
        self.assertIsNone(governor.cooldown_until())
        db.set_meta(riv._HOLD_KEY, str(time.time() - 1))
        self.assertEqual(self.poll(lambda q: reply(STATE | VERSION))[0],
                         STATE | VERSION)

    def test_error_on_the_field_itself_counts_as_a_rejection(self):
        self.poll(self.unless_asked(error("INTERNAL_SERVER_ERROR", "oops",
                                          path=["vehicleState", "otaCurrentVersion"])))
        self.assertEqual(self.held_hours(), 7 * 24)

    def test_unexplained_error_only_drops_the_field_for_an_hour(self):
        state, _ = self.poll(self.unless_asked(error("INTERNAL_SERVER_ERROR")))
        self.assertEqual(state, STATE)
        self.assertEqual(self.held_hours(), 1)

    def test_optional_resolver_error_keeps_partial_data_without_retry(self):
        failure = error("INTERNAL_SERVER_ERROR", path=["vehicleState", "otaCurrentVersion"])
        partial = STATE | {"otaCurrentVersion": None}
        state, queries = self.poll(lambda q: reply(partial) | failure)
        self.assertEqual((state, len(queries)), (partial, 1))
        self.assertEqual(self.held_hours(), 7 * 24)

    def test_rejection_survives_failed_fallback(self):
        result, queries = self.poll(lambda q: REJECTED if "otaCurrentVersion" in q
                                    else aiohttp.ClientError())
        self.assertIsInstance(result, Exception)
        self.assertEqual(len(queries), 2)
        self.assertEqual(self.held_hours(), 7 * 24)

    def test_rate_limit_on_optional_path_still_starts_cooldown(self):
        result, queries = self.poll(lambda q: error(
            "RATE_LIMIT", path=["vehicleState", "otaCurrentVersion"]))
        self.assertIsInstance(result, riv.RivianApiRateLimitError)
        self.assertEqual(len(queries), 1)
        self.assertIsNotNone(governor.cooldown_until())

    def test_other_failures_are_not_blamed_on_the_field(self):
        for failure, requests in ((error("INTERNAL_SERVER_ERROR"), 2),
                                  (error("RATE_LIMIT"), 1),
                                  (error("UNAUTHENTICATED"), 1),
                                  (aiohttp.ClientError(), 1)):
            with self.subTest(failure=failure):
                governor.STATE_PATH.unlink(missing_ok=True)
                result, queries = self.poll(lambda q: failure)
                self.assertIsInstance(result, Exception)
                self.assertEqual(len(queries), requests)
                self.assertIsNone(db.get_meta(riv._HOLD_KEY))
        self.assertIsInstance(self.poll(lambda q: error("UNAUTHENTICATED"))[0],
                              riv.NeedsReauth)


class StoredVersionTests(SoftwareVersionCase):
    def snapshot(self, **state):
        with mock.patch.object(riv, "TOKENS_PATH"), mock.patch.object(
                riv, "unseal", return_value={"vehicle_id": "id",
                                             "user_session_token": "session"}), \
                mock.patch.object(riv, "_fetch", mock.AsyncMock(return_value=STATE | state)):
            return riv.fetch_state()[0]

    def test_absent_null_and_odd_versions_do_not_break_a_poll(self):
        for node, expected in (({}, None),
                               ({"otaCurrentVersion": None}, None),
                               ({"otaCurrentVersion": {"value": None}}, None),
                               ({"otaCurrentVersion": {"value": 7}}, None),
                               ({"otaCurrentVersion": {"value": "0.0.0"}}, None),
                               ({"otaCurrentVersion": {"value": "2026.47.0-3fa9c1d"}},
                                "2026.47.0"),
                               (VERSION, "2026.47.0")):
            with self.subTest(node=node):
                self.assertEqual(self.snapshot(**node)["sw_version"], expected)

    def test_database_from_before_the_column_is_upgraded_in_place(self):
        with sqlite3.connect(self.database) as con:
            con.execute("CREATE TABLE snapshots(id INTEGER PRIMARY KEY, ts INTEGER"
                        " NOT NULL, soc REAL, capacity_kwh REAL, range_mi REAL,"
                        " charger_state TEXT, charge_port TEXT, power_kw REAL,"
                        " power_state TEXT, gear TEXT, lat REAL, lon REAL,"
                        " geo_label TEXT, odometer REAL)")
            con.execute("INSERT INTO snapshots (ts, soc) VALUES (1, 50)")
        con.close()
        db.init()
        db.init()
        db.insert_snapshot(self.snapshot(**VERSION))
        with db.connect() as con:
            self.assertEqual([tuple(r) for r in con.execute(
                "SELECT soc, sw_version FROM snapshots ORDER BY ts")],
                [(50.0, None), (61.0, "2026.47.0")])

    def test_git_hash_is_never_requested(self):
        self.assertFalse([p for p in config.PROPS + config.OPTIONAL_PROPS
                          if "GitHash" in p])


if __name__ == "__main__":
    unittest.main()
