"""Migration ``0002_intelligence`` is additive, idempotent and lossless.

These tests always work on a **copy** of the live database. The original file is opened
read-only and never written to.
"""

import hashlib
import json
import shutil
import sqlite3
from pathlib import Path

import pytest

from Siddharth.app import db as appdb
from Siddharth.app import migrations
from Siddharth.domain import validate

ROOT = Path(__file__).resolve().parents[1]
LIVE = ROOT / "Siddharth" / "briefready.sqlite3"
FIXTURES = Path(__file__).resolve().parent / "fixtures" / "projects"

CORE = ("projects", "entities", "events", "snapshots")


def connect(path):
    conn = sqlite3.connect(f"{Path(path).resolve().as_uri()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def fingerprint(path):
    """Canonical hash over stored entities: the thing a migration must never move."""
    conn = connect(path)
    try:
        digest = hashlib.sha256()
        for row in conn.execute(
            "SELECT project, kind, id, body FROM entities ORDER BY project, kind, id"
        ):
            digest.update(
                "\x1f".join(
                    (
                        row["project"],
                        row["kind"],
                        row["id"],
                        json.dumps(
                            json.loads(row["body"]),
                            ensure_ascii=False,
                            sort_keys=True,
                            separators=(",", ":"),
                        ),
                    )
                ).encode("utf-8")
            )
            digest.update(b"\x1e")
        return digest.hexdigest()
    finally:
        conn.close()


def counts(path):
    conn = connect(path)
    try:
        return {
            name: conn.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
            for name in CORE
        }
    finally:
        conn.close()


def version(path):
    conn = connect(path)
    try:
        return conn.execute("PRAGMA user_version").fetchone()[0]
    finally:
        conn.close()


def schema(path):
    conn = connect(path)
    try:
        return {
            row["name"]: row["sql"]
            for row in conn.execute(
                "SELECT name, sql FROM sqlite_master WHERE type='table' AND name IN "
                "('projects','entities','events','snapshots')"
            )
        }
    finally:
        conn.close()


@pytest.fixture()
def live_copy(tmp_path):
    if not LIVE.is_file():
        pytest.skip("live database not present on this machine")
    target = tmp_path / "copy.sqlite3"
    shutil.copy2(LIVE, target)
    return target


def test_copy_starts_at_version_1(live_copy):
    assert version(live_copy) == 1
    assert counts(live_copy)["projects"] == 12


def test_migration_preserves_data(live_copy):
    before_fingerprint = fingerprint(live_copy)
    before_counts = counts(live_copy)
    before_schema = schema(live_copy)

    with appdb.db(live_copy) as conn:
        # 0002 is applied and the registry continues to the Phase 2A migration.
        assert migrations.version(conn) == migrations.LATEST >= 2

    assert version(live_copy) == migrations.LATEST
    assert fingerprint(live_copy) == before_fingerprint
    assert counts(live_copy) == before_counts
    # The legacy tables were not altered by an additive migration.
    assert schema(live_copy) == before_schema

    conn = connect(live_copy)
    try:
        tables = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
    finally:
        conn.close()
    assert {"analysis_runs", "findings"} <= tables


def test_migration_is_idempotent(live_copy):
    with appdb.db(live_copy):
        pass
    after_first = fingerprint(live_copy)
    with appdb.db(live_copy) as conn:
        assert migrations.version(conn) == migrations.LATEST
    with appdb.db(live_copy) as conn:
        assert migrations.version(conn) == migrations.LATEST
    assert fingerprint(live_copy) == after_first


def test_unique_fingerprint_constraint(live_copy):
    with appdb.db(live_copy) as conn:
        token = conn.execute("SELECT token FROM projects ORDER BY rowid").fetchone()[0]
        conn.execute(
            "INSERT INTO analysis_runs VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            ("run-1", token, 1, "1.0.0", None, "succeeded", "deterministic", "{}", None,
             "2026-01-01T00:00:00Z", "2026-01-01T00:00:01Z"),
        )
        row = ("f-1", token, "run-1", "risk", "abc", "Low", None, "open", None, "{}", "[]",
               "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z")
        conn.execute(
            "INSERT INTO findings VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", row
        )
    with pytest.raises(sqlite3.IntegrityError):
        with appdb.db(live_copy) as conn:
            conn.execute(
                "INSERT INTO findings VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                ("f-2", token, "run-1", "risk", "abc", "Low", None, "open", None, "{}",
                 "[]", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
            )


def test_cascade_deletes_findings(live_copy):
    with appdb.db(live_copy) as conn:
        token = conn.execute("SELECT token FROM projects ORDER BY rowid").fetchone()[0]
        conn.execute(
            "INSERT INTO analysis_runs VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            ("run-c", token, 1, "1.0.0", None, "succeeded", "deterministic", "{}", None,
             "2026-01-01T00:00:00Z", "2026-01-01T00:00:01Z"),
        )
        conn.execute(
            "INSERT INTO findings VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            ("f-c", token, "run-c", "quality", "fp", "Low", 50, "open", None, "{}", "[]",
             "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
        )
    with appdb.db(live_copy) as conn:
        conn.execute("DELETE FROM analysis_runs WHERE id='run-c'")
    with appdb.db(live_copy) as conn:
        assert conn.execute("SELECT COUNT(*) FROM findings").fetchone()[0] == 0


def test_fresh_database_reaches_latest():
    from tempfile import TemporaryDirectory

    with TemporaryDirectory() as folder:
        path = Path(folder) / "fresh.sqlite3"
        with appdb.db(path) as conn:
            assert migrations.version(conn) == migrations.LATEST
            names = {
                row[0]
                for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
        assert {"projects", "entities", "events", "snapshots"} <= names
        assert {"analysis_runs", "findings"} <= names


def test_refuses_newer_database(tmp_path):
    path = tmp_path / "future.sqlite3"
    with appdb.db(path):
        pass
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA user_version=99")
    conn.commit()
    conn.close()
    with pytest.raises(RuntimeError):
        with appdb.db(path):
            pass


def test_refuses_to_skip_a_version(tmp_path, live_copy):
    """A gapped registry (2 then 4) must stop rather than silently skip version 3."""
    original = migrations.MIGRATIONS
    migrations.MIGRATIONS = (
        (2, "0002_intelligence.sql"),
        (4, "0002_intelligence.sql"),
    )
    try:
        with pytest.raises(RuntimeError):
            with appdb.db(live_copy):
                pass
    finally:
        migrations.MIGRATIONS = original
    # Version 2 landed; version 4 was refused, so the file is not left half-migrated.
    assert version(live_copy) == 2


def test_fixtures_are_valid_projects():
    """Every sanitised copy still satisfies the domain invariants it shipped with."""
    files = sorted(FIXTURES.glob("fixture-*.json"))
    if not files:
        pytest.skip("fixtures not exported yet")
    assert len(files) == 12
    for path in files:
        saved = json.loads(path.read_text(encoding="utf-8"))
        project = saved["project"]
        validate(project)
        assert project["token"] == path.stem
        assert project["token"].startswith("fixture-")
        # Every quotation still resolves inside the preserved source text.
        for row in project["rows"]:
            for ref in row["refs"]:
                if ref["source"] == "original":
                    assert project["source"][ref["start"] : ref["end"]] == ref["quote"]
        for snapshot in saved["snapshots"]:
            body = json.loads(snapshot["body"])
            assert body["token"] == project["token"]
            validate(body)
