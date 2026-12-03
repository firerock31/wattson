import json
import shutil
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from cryptography.fernet import Fernet

import crypto


class TokenStorageTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.checkout = self.root / "wattson"
        self.checkout.mkdir()
        self.tokens = self.checkout / "tokens.enc"
        self.legacy = self.checkout / ".token_key"
        self.key_file = self.root / "private" / "token_key"
        self.key_file.parent.mkdir(mode=0o700)
        self.credentials = {"user_session_token": "synthetic-session"}
        self.enterContext(mock.patch.multiple(
            crypto, BASE=self.checkout, TOKENS_PATH=self.tokens, KEY_PATH=None,
        ))

    def mock_keyring(self):
        store = {}
        backend = self.enterContext(mock.patch.object(crypto, "_keyring")).return_value
        backend.get_password.side_effect = lambda service, account: store.get((service, account))

        def set_password(service, account, key):
            store[service, account] = key

        backend.set_password.side_effect = set_password
        return backend

    def write_legacy_credentials(self):
        key = Fernet.generate_key()
        self.legacy.write_bytes(key)
        self.tokens.write_bytes(Fernet(key).encrypt(json.dumps(self.credentials).encode()))
        return key

    def test_native_writes_ciphertext_and_uses_keyring_for_the_key(self):
        backend = self.mock_keyring()
        crypto.save_tokens(self.credentials)

        blob = self.tokens.read_bytes()
        self.assertNotIn(b"synthetic-session", blob)
        self.assertEqual(stat.S_IMODE(self.tokens.stat().st_mode), 0o600)
        self.assertEqual(crypto.unseal(blob), self.credentials)
        self.assertFalse(self.legacy.exists())
        backend.set_password.assert_called_once()

        copied_checkout = self.root / "copy"
        shutil.copytree(self.checkout, copied_checkout)
        with mock.patch.object(crypto, "TOKENS_PATH", copied_checkout / self.tokens.name):
            with self.assertRaisesRegex(crypto.TokenStorageError, "key is missing"):
                crypto.unseal(blob)
        backend.set_password.assert_called_once()

    def test_keyring_failure_does_not_fall_back_to_a_key_file(self):
        backend = self.mock_keyring()
        backend.set_password.side_effect = RuntimeError("sensitive backend error")

        with self.assertRaisesRegex(crypto.TokenStorageError, "OS credential store") as error:
            crypto.save_tokens(self.credentials)

        self.assertNotIn("sensitive backend error", str(error.exception))
        self.assertFalse(self.tokens.exists())
        self.assertFalse(self.legacy.exists())

    def test_headless_key_is_reused_and_private(self):
        with mock.patch.object(crypto, "KEY_PATH", self.key_file):
            crypto.save_tokens(self.credentials)
            key = self.key_file.read_bytes()
            updated = {"user_session_token": "updated-synthetic-session"}
            crypto.save_tokens(updated)

            self.assertEqual(self.key_file.read_bytes(), key)
            self.assertEqual(stat.S_IMODE(self.key_file.stat().st_mode), 0o600)
            self.assertEqual(crypto.unseal(self.tokens.read_bytes()), updated)
            self.key_file.chmod(0o644)

            with self.assertRaisesRegex(crypto.TokenStorageError, "accessible only"):
                crypto.unseal(self.tokens.read_bytes())

    def test_configured_key_cannot_be_saved_in_checkout_or_token_directory(self):
        data = self.root / "data"
        data.mkdir()
        with mock.patch.object(crypto, "TOKENS_PATH", data / self.tokens.name):
            for path in (self.legacy, data / "token_key"):
                with self.subTest(path=path), mock.patch.object(crypto, "KEY_PATH", path):
                    with self.assertRaisesRegex(crypto.TokenStorageError, "must be outside"):
                        crypto.save_tokens(self.credentials)
                    self.assertFalse(path.exists())

    def test_old_credentials_require_explicit_migration(self):
        backend = self.mock_keyring()
        key = self.write_legacy_credentials()
        blob = self.tokens.read_bytes()

        with self.assertRaisesRegex(crypto.TokenStorageError, "--migrate-key"):
            crypto.unseal(blob)
        with self.assertRaisesRegex(crypto.TokenStorageError, "--migrate-key"):
            crypto.save_tokens(self.credentials)

        self.assertEqual(self.legacy.read_bytes(), key)
        self.assertEqual(self.tokens.read_bytes(), blob)
        backend.set_password.assert_not_called()

    def test_migration_preserves_ciphertext_and_removes_the_legacy_key(self):
        self.mock_keyring()
        for destination in (None, self.key_file):
            with self.subTest(destination=destination), mock.patch.object(
                crypto, "KEY_PATH", destination,
            ):
                key = self.write_legacy_credentials()
                blob = self.tokens.read_bytes()

                crypto.migrate_key(self.legacy)

                self.assertFalse(self.legacy.exists())
                self.assertEqual(self.tokens.read_bytes(), blob)
                self.assertEqual(crypto.unseal(blob), self.credentials)
                if destination is not None:
                    self.assertEqual(destination.read_bytes(), key)

    def test_migration_keeps_legacy_key_when_destination_cannot_be_verified(self):
        backend = self.mock_keyring()
        backend.set_password.side_effect = None
        key = self.write_legacy_credentials()
        blob = self.tokens.read_bytes()

        with self.assertRaisesRegex(crypto.TokenStorageError, "verify the stored"):
            crypto.migrate_key(self.legacy)

        self.assertEqual(self.legacy.read_bytes(), key)
        self.assertEqual(self.tokens.read_bytes(), blob)

    def test_migration_does_not_overwrite_a_different_destination_key(self):
        key = self.write_legacy_credentials()
        existing = Fernet.generate_key()
        self.key_file.write_bytes(existing)
        self.key_file.chmod(0o600)

        with mock.patch.object(crypto, "KEY_PATH", self.key_file):
            with self.assertRaisesRegex(crypto.TokenStorageError, "different Wattson key"):
                crypto.migrate_key(self.legacy)

        self.assertEqual(self.legacy.read_bytes(), key)
        self.assertEqual(self.key_file.read_bytes(), existing)
