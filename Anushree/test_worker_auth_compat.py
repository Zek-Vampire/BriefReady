"""Worker and Python account records must remain interoperable."""

import hashlib
import secrets

from starlette.requests import Request
from starlette.responses import Response

from Siddharth.app.db import db
from Siddharth.app.identity import Credentials, FAILED_SIGNINS, FAILED_SIGNINS_IP, signin


def _request():
    scope = {
        "type": "http",
        "method": "POST",
        "scheme": "http",
        "path": "/api/v1/account/signin",
        "query_string": b"",
        "headers": [],
        "client": ("127.0.0.1", 12345),
        "server": ("127.0.0.1", 8000),
        "root_path": "",
    }
    return Request(scope)


def test_previous_worker_pbkdf2_record_is_upgraded_and_scrypt_stays_shared():
    FAILED_SIGNINS.clear()
    FAILED_SIGNINS_IP.clear()
    secret = "Local-Test-Password-2026!"
    legacy_salt = bytes(range(16))
    legacy_hash = hashlib.pbkdf2_hmac(
        "sha256", secret.encode(), legacy_salt, 100_000, dklen=32
    ).hex()
    shared_salt = secrets.token_bytes(16)
    shared_hash = hashlib.scrypt(
        secret.encode(), salt=shared_salt, n=2**15, r=8, p=1,
        maxmem=64 * 1024 * 1024,
    ).hex()

    with db() as conn:
        conn.execute(
            "INSERT INTO users VALUES(?,?,?,?)",
            ("legacy-worker-user", "legacy-worker-user", legacy_salt.hex() + ":" + legacy_hash, "2026-01-01T00:00:00Z"),
        )
        conn.execute(
            "INSERT INTO users VALUES(?,?,?,?)",
            ("shared-scrypt-user", "shared-scrypt-user", shared_salt.hex() + ":" + shared_hash, "2026-01-01T00:00:00Z"),
        )

    for handle in ("legacy-worker-user", "shared-scrypt-user"):
        response = Response()
        result = signin(Credentials(handle=handle, password=secret), response, _request())
        assert result["handle"] == handle
        assert "br_session=" in response.headers["set-cookie"]

    with db() as conn:
        upgraded = conn.execute(
            "SELECT password_hash FROM users WHERE handle=?", ("legacy-worker-user",)
        ).fetchone()[0]
        assert upgraded.startswith("scrypt$v1$32768$8$1$")
        assert len(upgraded.split("$")[-1]) == 128
        assert conn.execute("SELECT count(*) FROM sessions").fetchone()[0] == 2
