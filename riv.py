"""Thin wrapper around rivian-python-client: token persistence + state fetch.

Session tokens are stored encrypted (see crypto.py). The Rivian password is
NEVER stored - it is used once during `auth.py` and discarded.
"""
import asyncio
import re
import time
from contextlib import contextmanager
from datetime import datetime

import aiohttp
import rivian.rivian as _rivmod
from rivian import Rivian
from rivian.exceptions import (RivianApiException, RivianApiRateLimitError,
                               RivianTemporarilyLockedError,
                               RivianUnauthenticated)

import db
import governor
from config import OPTIONAL_PROPS, PROPS, TOKENS_PATH
from crypto import unseal

# The bundled client's gnssLocation template includes an `isAuthorized`
# subfield that Rivian's current schema rejects. Patch it once at import.
_rivmod.TEMPLATE_MAP["gnssLocation"] = "{ latitude longitude timeStamp }"

# How long to leave OPTIONAL_PROPS out after a poll only worked without them.
# A clear rejection holds until Rivian's schema may have changed; any other
# error could have been a passing fault, so those are tried again soon.
REJECTED_HOLD_S = 7 * 86400
UNSURE_HOLD_S = 3600
_HOLD_KEY = "optional_props_off_until"


class NeedsReauth(Exception):
    """Raised when Rivian rejects our session tokens."""


@contextmanager
def redact_rivian_errors(message: str):
    """Keep request headers and payloads out of logs and dashboard errors."""
    try:
        yield
    except (RivianApiException, aiohttp.ClientError):
        raise RuntimeError(message) from None


def _val(state: dict, name: str):
    node = state.get(name)
    if isinstance(node, dict):
        return node.get("value")
    return node


def _is_unauthenticated(exc: BaseException) -> bool:
    if isinstance(exc, RivianUnauthenticated):
        return True
    blob = repr(exc)
    for attr in ("args",):
        try:
            blob += repr(getattr(exc, attr, ""))
        except Exception:
            pass
    return "UNAUTHENTICATED" in blob or "UNAUTHORIZED" in blob


def software_version(value) -> str | None:
    """The dotted number in Rivian's version string ("2026.47.0"), or None
    when there is none or it is all zeros, a placeholder. Anything around it,
    such as a build hash, stays only in raw_snapshots."""
    found = re.search(r"\d+(?:\.\d+)+", value) if isinstance(value, str) else None
    return found.group() if found and found.group().strip("0.") else None


def _optional_props() -> tuple[str, ...]:
    """OPTIONAL_PROPS, or () while they are on hold. Never raises."""
    try:
        held = float(db.get_meta(_HOLD_KEY) or 0) - time.time()
    except Exception:
        held = 0
    # A hold longer than we ever set means the clock was wrong: ignore it.
    return () if 0 < held <= REJECTED_HOLD_S else OPTIONAL_PROPS


def _hold_optional_props(seconds: float) -> None:
    print("Rivian did not accept " + ", ".join(OPTIONAL_PROPS)
          + f"; polling without for {seconds / 3600:.0f} h.")
    try:
        db.set_meta(_HOLD_KEY, str(int(time.time() + seconds)))
    except Exception:
        pass  # the next poll finds out again


def _errors(exc: RivianApiException) -> list[dict]:
    """The GraphQL errors in the client's (message, status, reply, ...).

    Only the reply is read: the request, in the same args, always names
    the optional fields."""
    for arg in exc.args:
        if isinstance(arg, dict) and isinstance(arg.get("errors"), list):
            return [e for e in arg["errors"] if isinstance(e, dict)]
    return []


def _rejected(exc: RivianApiException) -> bool:
    """True when Rivian's schema refused the query or named an optional field."""
    for error in _errors(exc):
        if (error.get("extensions") or {}).get("code") == "GRAPHQL_VALIDATION_FAILED":
            return True
        said = f"{error.get('message')} {error.get('path')}"
        if any(name in said for name in OPTIONAL_PROPS):
            return True
    return False


async def _query_state(client: Rivian, vehicle_id: str, props) -> dict:
    rejection = None
    try:
        with governor.slot("riv", "vehicleState"):
            try:
                resp = await client.get_vehicle_state(vehicle_id, props)
            except (RivianApiRateLimitError, RivianTemporarilyLockedError):
                raise
            except RivianApiException as exc:
                if (props == PROPS or 429 in exc.args or _is_unauthenticated(exc)
                        or not _rejected(exc)):
                    raise
                # Rivian answered, so this is no reason for the governor to
                # slow down: take it out of the slot before raising it.
                rejection = exc
    except Exception as exc:
        if _is_unauthenticated(exc):
            raise NeedsReauth() from None
        raise
    if rejection:
        raise rejection
    if getattr(resp, "status", None) == 429:
        retry = None
        try:
            retry = float(resp.headers.get("Retry-After"))
        except Exception:
            pass
        governor.note_rate_limit(retry, source="riv")
        raise RuntimeError("Rivian rate limited the state fetch (429)")
    data = await resp.json()
    return data["data"]["vehicleState"]


async def _fetch(vehicle_id: str, user_session_token: str) -> dict:
    # trust_env=True so standard HTTPS_PROXY environment variables are honored.
    async with aiohttp.ClientSession(trust_env=True) as session:
        client = Rivian(session=session)
        with governor.slot("riv", "csrf"):
            await client.create_csrf_token()
        # Rehydrate the persisted user session onto a fresh app session.
        client._user_session_token = user_session_token
        optional = _optional_props()
        if not optional:
            return await _query_state(client, vehicle_id, PROPS)
        try:
            return await _query_state(client, vehicle_id, PROPS + optional)
        except (RivianApiRateLimitError, RivianTemporarilyLockedError):
            raise
        except RivianApiException as exc:
            errors = _errors(exc)
            if 429 in exc.args or not errors:
                raise
            if _rejected(exc):
                _hold_optional_props(REJECTED_HOLD_S)
                # The client raises even when only the optional resolver
                # failed and GraphQL returned the rest of the snapshot.
                if all(isinstance(e.get("path"), list)
                       and e["path"][:2] == ["vehicleState", optional[0]] for e in errors):
                    for arg in exc.args:
                        if isinstance(arg, dict) and isinstance(arg.get("data"), dict):
                            state = arg["data"].get("vehicleState")
                            if isinstance(state, dict) and any(p in state for p in PROPS):
                                return state
                return await _query_state(client, vehicle_id, PROPS)
        state = await _query_state(client, vehicle_id, PROPS)
        _hold_optional_props(UNSURE_HOLD_S)
        return state


@redact_rivian_errors("Could not fetch vehicle state from Rivian.")
def fetch_state() -> tuple[dict, dict]:
    """Return (normalized snapshot, raw API payload) from the Rivian API."""
    tokens = unseal(TOKENS_PATH.read_bytes())
    vehicle_id = tokens.get("vehicle_id") or tokens["vin"]
    raw = asyncio.run(_fetch(vehicle_id, tokens["user_session_token"]))

    _locnode = raw.get("gnssLocation") or {}
    # gnssLocation is NOT wrapped in {value, timeStamp} like other fields;
    # latitude/longitude sit directly on the node. Handle both shapes.
    _locval = _locnode.get("value")
    loc = _locval if isinstance(_locval, dict) else _locnode
    geo = raw.get("geoLocation")
    geo_label = geo.get("value") if isinstance(geo, dict) else geo
    # distanceToEmpty is reported in kilometers; store miles.
    rng_km = _val(raw, "distanceToEmpty")
    # cloudConnection is the sleep signal: the API serves cached state, so a
    # poll succeeding while isOnline=false means the car itself is quiet.
    # powerState has been null on every poll so far, so this replaces it.
    cc = raw.get("cloudConnection") or {}
    cc_online = cc.get("isOnline")
    cc_sync = cc.get("lastSync")
    try:
        cc_sync_ts = int(datetime.fromisoformat(
            str(cc_sync).replace("Z", "+00:00")).timestamp()) \
            if cc_sync else None
    except Exception:
        cc_sync_ts = None

    snap = {
        "ts": int(time.time()),
        "soc": _val(raw, "batteryLevel"),
        "capacity_kwh": _val(raw, "batteryCapacity"),
        "range_mi": rng_km / 1.609344 if rng_km is not None else None,
        "charger_state": _val(raw, "chargerState"),
        "charge_port": _val(raw, "chargePortState"),
        # NOTE: no live power field; "powerKW" is rejected by the API schema.
        # Charge power is derived from the SoC curve in analyze.py instead.
        "power_state": _val(raw, "powerState"),
        "gear": _val(raw, "gearStatus"),
        "drive_mode": _val(raw, "driveMode"),
        "lat": loc.get("latitude"),
        "lon": loc.get("longitude"),
        "speed": _val(raw, "gnssSpeed"),  # unit TBD from diagnostic drive
        "geo_label": geo_label,
        "odometer": _val(raw, "vehicleMileage"),
        "cloud_online": (1 if cc_online else 0) if cc_online is not None else None,
        "cloud_sync_ts": cc_sync_ts,
        "sw_version": software_version(_val(raw, "otaCurrentVersion")),
    }
    return snap, raw
