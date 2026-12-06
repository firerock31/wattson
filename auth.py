"""One-time interactive linker: exchange Rivian credentials for session tokens.

Usage:  .venv/bin/python auth.py
Prompts for email/password (and OTP code if Rivian requires it), then stores
ONLY the encrypted session tokens. The password is never written to disk.

Run this with the account owner present - it needs the password and possibly
an OTP code from their email.
"""
import argparse
import asyncio
import getpass
from pathlib import Path

import aiohttp
from rivian import Rivian
from rivian.exceptions import (
    RivianApiException,
    RivianApiRateLimitError,
    RivianInvalidCredentials,
    RivianInvalidOTP,
    RivianTemporarilyLockedError,
    RivianUnauthenticated,
)

from config import FLAG_REAUTH
from crypto import (
    TokenStorageError,
    check_token_storage,
    legacy_key_path,
    migrate_key,
    save_tokens,
)


LOCKED_MESSAGE = (
    "Rivian reported a temporary lock on this account. Stop retrying "
    "for now and wait before trying again; repeated attempts may "
    "keep the lock in place."
)

RATE_LIMIT_MESSAGE = (
    "Rivian is rate limiting requests right now. "
    "Wait a while before trying again."
)


async def authenticate(client, email: str, password: str) -> None:
    """Authenticate without exposing request details from client exceptions."""
    try:
        await client.authenticate(email, password)
    except (RivianInvalidCredentials, RivianUnauthenticated):
        raise SystemExit(
            "Rivian rejected the login. The email or password was not "
            "accepted; verify both and try again."
        ) from None
    except RivianTemporarilyLockedError:
        raise SystemExit(LOCKED_MESSAGE) from None
    except RivianApiRateLimitError:
        raise SystemExit(RATE_LIMIT_MESSAGE) from None
    except RivianApiException:
        raise SystemExit(
            "Rivian rejected the login. Verify the email and password, "
            "then try again."
        ) from None


async def validate_otp(client, email: str, code: str) -> None:
    """Validate an OTP without exposing the code or request payload."""
    try:
        await client.validate_otp(email, code)
    except RivianInvalidOTP:
        raise SystemExit(
            "Rivian rejected the OTP. Request a new code and try again."
        ) from None
    except RivianUnauthenticated:
        raise SystemExit(
            "Rivian could not validate the OTP; the sign-in session "
            "may have expired. Run the linker again to request a "
            "fresh code."
        ) from None
    except RivianTemporarilyLockedError:
        raise SystemExit(LOCKED_MESSAGE) from None
    except RivianApiRateLimitError:
        raise SystemExit(RATE_LIMIT_MESSAGE) from None
    except RivianApiException:
        raise SystemExit(
            "Rivian could not validate the OTP. Try again later."
        ) from None


async def get_current_user(client) -> dict:
    """Parse the current rivian-python-client response shape."""
    response = await client.get_user_information()
    payload = await response.json()
    return payload.get("data", {}).get("currentUser", {})


def build_tokens(email: str, user_session_token: str, vehicle: dict) -> dict:
    """Build the encrypted token payload for the selected vehicle."""
    return {
        "email": email,
        "user_session_token": user_session_token,
        "vehicle_id": vehicle["id"],
        "vin": vehicle["vin"],
        "vehicle_name": vehicle.get("name"),
        "model": (vehicle.get("vehicle") or {}).get("model"),
    }


async def main() -> None:
    check_token_storage()
    email = input("Rivian account email: ").strip()
    password = getpass.getpass("Rivian password (used once, never stored): ")

    # trust_env=True so standard HTTPS_PROXY environment variables are honored.
    async with aiohttp.ClientSession(trust_env=True) as session:
        client = Rivian(session=session)
        await client.create_csrf_token()
        await authenticate(client, email, password)
        # Drop the password from memory as early as possible.
        del password

        if client._otp_needed:
            print("Rivian sent an OTP code to your email.")
            code = input("OTP code: ").strip()
            await validate_otp(client, email, code)
            del code

        info = await get_current_user(client)
        vehicles = info.get("vehicles", [])
        if not vehicles:
            raise SystemExit("No vehicles found on this Rivian account.")

        if len(vehicles) == 1:
            vehicle = vehicles[0]
        else:
            print("Vehicles on this account:")
            for i, v in enumerate(vehicles):
                print(f"  [{i}] {v.get('name')} ({v.get('vin')})")
            vehicle = vehicles[int(input("Which vehicle to track? [0] ") or "0")]

        tokens = build_tokens(email, client._user_session_token, vehicle)

    save_tokens(tokens)
    FLAG_REAUTH.unlink(missing_ok=True)   # resume polling after a successful re-link
    print("Vehicle linked. Encrypted tokens saved.")
    save_model(tokens.get("model"))


def save_model(model) -> None:
    """Keep the linked model beside the data, for battery size, tire
    target and the dashboards. Linking never fails because of it."""
    import config
    import db
    try:
        db.save_vehicle_model(model)
    except Exception:
        print("Could not save the vehicle model; set RIVIAN_VEHICLE_MODEL "
              "in .env instead.")
        return
    warning = config.model_warning(saved=str(model or ""))
    if warning:
        print(warning)


def cli() -> None:
    parser = argparse.ArgumentParser(description="Link Wattson to a Rivian account.")
    parser.add_argument(
        "--migrate-key", nargs="?", type=Path, const=legacy_key_path(),
        metavar="OLD_KEY_PATH",
        help="move an existing key out of the token directory without signing in again",
    )
    args = parser.parse_args()
    try:
        if args.migrate_key is None:
            asyncio.run(main())
        else:
            migrate_key(args.migrate_key)
            print("Wattson key moved. The existing Rivian session was preserved.")
    except (RivianApiException, aiohttp.ClientError):
        raise SystemExit("Could not finish linking with Rivian. Try again later.") from None
    except (TokenStorageError, OSError) as exc:
        raise SystemExit(str(exc)) from None


if __name__ == "__main__":
    cli()
