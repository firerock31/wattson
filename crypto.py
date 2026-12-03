"""Store Fernet-encrypted Rivian sessions separately from their key."""
import fcntl
import json
import os
import stat
import sys
import tempfile
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

from config import BASE, KEY_PATH, TOKENS_PATH

KEYRING_SERVICE = "Wattson Rivian session"
KEYRING_ERROR = (
    "Cannot access the OS credential store. Unlock it for the Wattson user, "
    "or configure RIVIAN_TOKEN_KEY_PATH for a headless install."
)


class TokenStorageError(RuntimeError):
    """A credential storage error safe to report in logs."""


def legacy_key_path() -> Path:
    sibling = TOKENS_PATH.with_name(".token_key")
    original_default = BASE / ".token_key"
    if not sibling.exists() and original_default.exists():
        return original_default
    return sibling


def _key_file() -> Path | None:
    if KEY_PATH is None:
        return None
    resolved = KEY_PATH.resolve()
    if resolved.is_relative_to(BASE.resolve()) or resolved.is_relative_to(
        TOKENS_PATH.parent.resolve()
    ):
        raise TokenStorageError(
            "RIVIAN_TOKEN_KEY_PATH must be outside the Wattson checkout "
            "and token directory. See the credential upgrade steps in the README."
        )
    return KEY_PATH


def _keyring():
    # Choose the OS backend explicitly so plugins and keyring configuration
    # cannot silently select a plaintext file backend.
    if sys.platform == "darwin":
        from keyring.backends.macOS import Keyring
    elif sys.platform == "linux":
        from keyring.backends.SecretService import Keyring
    else:
        raise TokenStorageError(KEYRING_ERROR)
    return Keyring()


def _keyring_account() -> str:
    path = TOKENS_PATH.parent.resolve() / TOKENS_PATH.name
    return sha256(os.fsencode(path)).hexdigest()


def _read_key_file(path: Path, *, private: bool) -> bytes:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise TokenStorageError("The Wattson key must be a regular file.")
        if private and (info.st_uid != os.geteuid()
                        or stat.S_IMODE(info.st_mode) not in (0o600, 0o400)):
            raise TokenStorageError(
                "The Wattson key file must be owned by the Wattson user "
                "and accessible only to that user (mode 0600 or 0400)."
            )
        return file.read()


def _read_key() -> bytes | None:
    path = _key_file()
    if path is not None:
        try:
            return _read_key_file(path, private=True)
        except FileNotFoundError:
            return None
    try:
        key = _keyring().get_password(KEYRING_SERVICE, _keyring_account())
        return None if key is None else key.encode("ascii")
    except Exception:
        raise TokenStorageError(KEYRING_ERROR) from None


def _write_private(path: Path, data: bytes) -> None:
    # mkstemp creates an owner-only file. Replacing it atomically lets readers
    # see a complete credential even when the linker and tracker overlap.
    fd, name = tempfile.mkstemp(prefix=".wattson-secret-", dir=path.parent)
    temp = Path(name)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def _store_key(key: bytes) -> None:
    path = _key_file()
    if path is not None:
        _write_private(path, key)
        # Persist the new directory entry before migration can remove the old one.
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    else:
        try:
            _keyring().set_password(KEYRING_SERVICE, _keyring_account(), key.decode("ascii"))
        except Exception:
            raise TokenStorageError(KEYRING_ERROR) from None

    if _read_key() != key:
        raise TokenStorageError("Could not verify the stored Wattson key.")


@contextmanager
def _lock_token_writes():
    # Serialize linking and migration for this token file across processes.
    path = TOKENS_PATH.with_name(f".{TOKENS_PATH.name}.lock")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, "wb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def _cipher(key: bytes) -> Fernet:
    try:
        return Fernet(key)
    except ValueError:
        raise TokenStorageError("The stored Wattson key is invalid.") from None


def _decrypt(blob: bytes, key: bytes) -> dict:
    try:
        return json.loads(_cipher(key).decrypt(blob))
    except (InvalidToken, ValueError):
        raise TokenStorageError("Could not decrypt the stored Rivian session.") from None


def _require_migration() -> None:
    if TOKENS_PATH.exists() and legacy_key_path().exists():
        raise TokenStorageError("Move the legacy Wattson key with auth.py --migrate-key first.")


def check_token_storage() -> None:
    """Check access before the linker asks for a password or OTP."""
    _require_migration()
    _read_key()


def save_tokens(tokens: dict) -> None:
    with _lock_token_writes():
        _require_migration()
        key = _read_key()
        if key is None:
            key = Fernet.generate_key()
            _store_key(key)
        _write_private(TOKENS_PATH, _cipher(key).encrypt(json.dumps(tokens).encode()))


def unseal(blob: bytes) -> dict:
    key = _read_key()
    if key is None:
        _require_migration()
        raise TokenStorageError("Wattson's key is missing. Run auth.py to re-link your account.")
    return _decrypt(blob, key)


def migrate_key(old_path: Path) -> None:
    """Move a verified legacy key without replacing the Rivian session."""
    with _lock_token_writes():
        destination = _key_file()
        if destination is not None and old_path.resolve() == destination.resolve():
            raise TokenStorageError("Configure a different key location before migration.")
        blob = TOKENS_PATH.read_bytes()
        key = _read_key_file(old_path, private=False)
        _decrypt(blob, key)

        current = _read_key()
        if current is not None and current != key:
            raise TokenStorageError("The destination already holds a different Wattson key.")
        _store_key(key)
        old_path.unlink()
