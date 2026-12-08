"""The checked-in database must never be migrated by accident.

These tests exist because a silent migration of `Siddharth/briefready.sqlite3` would be the one
irreversible mistake this project can make without version control.
"""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from Siddharth.api import app
from Siddharth.app.db import db
from Siddharth.app.errors import ApiError

LIVE = Path(__file__).resolve().parents[1] / "Siddharth" / "briefready.sqlite3"


def test_checked_in_database_is_refused_with_an_actionable_code():
    with pytest.raises(ApiError) as raised:
        with db(LIVE):
            pass
    assert raised.value.status == 503
    assert raised.value.code == "database_not_configured"
    assert "BRIEFREADY_DB" in raised.value.message


def test_guard_answers_http_instead_of_a_bare_500(monkeypatch):
    monkeypatch.delenv("BRIEFREADY_DB", raising=False)
    client = TestClient(app, raise_server_exceptions=False)
    response = client.get("/api/v1/account/session")
    assert response.status_code == 503
    assert response.json()["code"] == "database_not_configured"


def test_an_explicit_database_is_accepted(tmp_path):
    with db(tmp_path / "fresh.sqlite3") as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 4
