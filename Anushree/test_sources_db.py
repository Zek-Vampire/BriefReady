"""Migration 0003 and the source schema.

The live database is only ever opened read-only as the source of a copy. Every test that migrates
does so on a temporary file.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
from pathlib import Path

import pytest

from Siddharth.app import db as appdb
from Siddharth.app import migrations
from Siddharth.app.db import SCHEMA_0001

ROOT = Path(__file__).resolve().parents[1]
LIVE = ROOT / "Siddharth" / "briefready.sqlite3"

SOURCE_TABLES = {
    "sources",
    "source_versions",
    "source_extractions",
    "source_segments",
    "source_events",
}


def tables(path) -> set[str]:
    conn = sqlite3.connect(path)
    try:
        return {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
    finally:
        conn.close()


def user_version(path) -> int:
    conn = sqlite3.connect(path)
    try:
        return conn.execute("PRAGMA user_version").fetchone()[0]
    finally:
        conn.close()


def make_v1(path: Path) -> None:
    conn = sqlite3.connect(path)
    try:
        conn.executescript(SCHEMA_0001)
        conn.execute(
            "INSERT INTO projects VALUES('tok','Legacy','website','An old brief.',0,'',1,"
            "'2026-01-01T00:00:00Z')"
        )
        conn.execute("PRAGMA user_version=1")
        conn.commit()
    finally:
        conn.close()


def make_v2(path: Path) -> None:
    make_v1(path)
    conn = sqlite3.connect(path)
    try:
        migrations.apply_one(conn, 2, "0002_intelligence.sql")
    finally:
        conn.close()


def fingerprint(path) -> str:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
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
                            json.loads(row["body"]), sort_keys=True, separators=(",", ":")
                        ),
                    )
                ).encode("utf-8")
            )
            digest.update(b"\x1e")
        return digest.hexdigest()
    finally:
        conn.close()


# ------------------------------------------------------------------ migration


def test_fresh_database_reaches_version_3():
    from tempfile import TemporaryDirectory

    with TemporaryDirectory() as folder:
        path = Path(folder) / "fresh.sqlite3"
        with appdb.db(path) as conn:
            assert migrations.version(conn) == migrations.LATEST
        assert SOURCE_TABLES <= tables(path)


def test_version_1_database_migrates_to_3_and_keeps_data(tmp_path):
    path = tmp_path / "v1.sqlite3"
    make_v1(path)
    assert user_version(path) == 1
    with appdb.db(path) as conn:
        assert migrations.version(conn) == migrations.LATEST
        name = conn.execute("SELECT name FROM projects WHERE token='tok'").fetchone()[0]
    assert name == "Legacy"
    assert user_version(path) == migrations.LATEST
    assert SOURCE_TABLES <= tables(path)


def test_version_2_database_migrates_to_3(tmp_path):
    path = tmp_path / "v2.sqlite3"
    make_v2(path)
    assert user_version(path) == 2
    with appdb.db(path) as conn:
        assert migrations.version(conn) == migrations.LATEST
        assert conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == 1


def test_migration_is_idempotent(tmp_path):
    path = tmp_path / "idem.sqlite3"
    make_v1(path)
    with appdb.db(path) as conn:
        first = migrations.version(conn)
    with appdb.db(path) as conn:
        second = migrations.version(conn)
    with appdb.db(path) as conn:
        third = migrations.version(conn)
    assert first == second == third == migrations.LATEST
    # Re-running never duplicates a table definition.
    conn = sqlite3.connect(path)
    try:
        count = conn.execute(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='sources'"
        ).fetchone()[0]
    finally:
        conn.close()
    assert count == 1


def test_live_copy_is_migrated_without_moving_entity_data(tmp_path):
    if not LIVE.is_file():
        pytest.skip("live database not present on this machine")
    copy = tmp_path / "live-copy.sqlite3"
    shutil.copy2(LIVE, copy)
    before = fingerprint(copy)
    before_projects = sqlite3.connect(copy).execute("SELECT COUNT(*) FROM projects").fetchone()[0]
    with appdb.db(copy) as conn:
        assert migrations.version(conn) == migrations.LATEST
    assert fingerprint(copy) == before
    conn = sqlite3.connect(copy)
    try:
        assert conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == before_projects
    finally:
        conn.close()
    assert SOURCE_TABLES <= tables(copy)


def test_legacy_tables_are_untouched_by_the_new_migration(tmp_path):
    path = tmp_path / "shape.sqlite3"
    make_v1(path)
    conn = sqlite3.connect(path)
    try:
        before = {
            row[0]: row[1]
            for row in conn.execute(
                "SELECT name, sql FROM sqlite_master WHERE type='table' "
                "AND name IN ('projects','entities','events','snapshots')"
            )
        }
    finally:
        conn.close()
    with appdb.db(path):
        pass
    conn = sqlite3.connect(path)
    try:
        after = {
            row[0]: row[1]
            for row in conn.execute(
                "SELECT name, sql FROM sqlite_master WHERE type='table' "
                "AND name IN ('projects','entities','events','snapshots')"
            )
        }
    finally:
        conn.close()
    assert before == after


# ------------------------------------------------------------------ integrity


@pytest.fixture()
def project_db(tmp_path):
    path = tmp_path / "integrity.sqlite3"
    make_v1(path)
    with appdb.db(path):
        pass
    return path


def test_foreign_keys_reject_a_version_without_a_source(project_db):
    with pytest.raises(sqlite3.IntegrityError):
        with appdb.db(project_db) as conn:
            conn.execute(
                "INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,"
                "sha256,stored_key,status,uploaded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                ("sv_x", "src_missing", "tok", 1, "a.txt", "txt", "text/plain", 1, "a" * 64,
                 "aa/bb/" + "a" * 64 + ".txt", "uploaded", "2026-01-01T00:00:00Z"),
            )


def test_unique_version_number_per_source(project_db):
    with appdb.db(project_db) as conn:
        conn.execute(
            "INSERT INTO sources(id,project,label,created,updated) VALUES('src_1','tok','A',"
            "'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')"
        )
        conn.execute(
            "INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,"
            "sha256,stored_key,status,uploaded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("sv_1", "src_1", "tok", 1, "a.txt", "txt", "text/plain", 1, "a" * 64,
             "aa/bb/" + "a" * 64 + ".txt", "uploaded", "2026-01-01T00:00:00Z"),
        )
    with pytest.raises(sqlite3.IntegrityError):
        with appdb.db(project_db) as conn:
            conn.execute(
                "INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,"
                "sha256,stored_key,status,uploaded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                ("sv_2", "src_1", "tok", 1, "b.txt", "txt", "text/plain", 1, "b" * 64,
                 "bb/bb/" + "b" * 64 + ".txt", "uploaded", "2026-01-02T00:00:00Z"),
            )


def test_same_checksum_cannot_become_two_versions_of_one_source(project_db):
    with appdb.db(project_db) as conn:
        conn.execute(
            "INSERT INTO sources(id,project,label,created,updated) VALUES('src_1','tok','A',"
            "'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')"
        )
        conn.execute(
            "INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,sha256,"
            "stored_key,status,uploaded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("sv_1", "src_1", "tok", 1, "a.txt", "txt", "text/plain", 3, "b" * 64,
             "bb/cc/" + "b" * 64 + ".txt", "extracted", "2026-01-01T00:00:00Z"),
        )
    with pytest.raises(sqlite3.IntegrityError):
        with appdb.db(project_db) as conn:
            conn.execute(
                "INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,"
                "sha256,stored_key,status,uploaded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                ("sv_2", "src_1", "tok", 2, "a.txt", "txt", "text/plain", 3, "b" * 64,
                 "bb/cc/" + "b" * 64 + ".txt", "extracted", "2026-01-02T00:00:00Z"),
            )


def test_deleting_a_project_removes_every_source_row(project_db):
    with appdb.db(project_db) as conn:
        conn.execute(
            "INSERT INTO sources(id,project,label,created,updated) VALUES('src_1','tok','A',"
            "'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')"
        )
        conn.execute(
            "INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,sha256,"
            "stored_key,status,uploaded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("sv_1", "src_1", "tok", 1, "a.txt", "txt", "text/plain", 3, "c" * 64,
             "cc/dd/" + "c" * 64 + ".txt", "extracted", "2026-01-01T00:00:00Z"),
        )
        conn.execute(
            "INSERT INTO source_extractions(id,version,extractor,extractor_version,status,text,"
            "char_count,meta,warnings,created) VALUES('sx_1','sv_1','text','1','ok','abc',3,"
            "'{}','[]','2026-01-01T00:00:00Z')"
        )
        conn.execute(
            "INSERT INTO source_segments(id,extraction,ordinal,kind,text,start,end,locator)"
            " VALUES('sg_1','sx_1',0,'section','abc',0,3,'{\"line\": 1}')"
        )
        conn.execute(
            "INSERT INTO source_events(project,source,version,label,detail,at)"
            " VALUES('tok','src_1','sv_1','source_uploaded','{}','2026-01-01T00:00:00Z')"
        )
    with appdb.db(project_db) as conn:
        conn.execute("DELETE FROM projects WHERE token='tok'")
    with appdb.db(project_db) as conn:
        # No orphans anywhere: the cascade is complete and foreign keys are satisfied.
        for table in ("sources", "source_versions", "source_extractions", "source_segments",
                      "source_events"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []


def test_deleting_a_version_removes_its_extraction_and_segments(project_db):
    with appdb.db(project_db) as conn:
        conn.execute(
            "INSERT INTO sources(id,project,label,created,updated) VALUES('src_1','tok','A',"
            "'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')"
        )
        conn.execute(
            "INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,sha256,"
            "stored_key,status,uploaded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("sv_1", "src_1", "tok", 1, "a.txt", "txt", "text/plain", 3, "d" * 64,
             "dd/ee/" + "d" * 64 + ".txt", "extracted", "2026-01-01T00:00:00Z"),
        )
        conn.execute(
            "INSERT INTO source_extractions(id,version,extractor,extractor_version,status,text,"
            "char_count,meta,warnings,created) VALUES('sx_1','sv_1','text','1','ok','abc',3,"
            "'{}','[]','2026-01-01T00:00:00Z')"
        )
        conn.execute(
            "INSERT INTO source_segments(id,extraction,ordinal,kind,text,start,end,locator)"
            " VALUES('sg_1','sx_1',0,'section','abc',0,3,'{}')"
        )
    with appdb.db(project_db) as conn:
        conn.execute("DELETE FROM source_versions WHERE id='sv_1'")
    with appdb.db(project_db) as conn:
        assert conn.execute("SELECT COUNT(*) FROM source_extractions").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM source_segments").fetchone()[0] == 0
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []


def test_a_failed_transaction_leaves_no_partial_schema(tmp_path):
    """The runner applies each migration in one transaction."""
    path = tmp_path / "partial.sqlite3"
    make_v1(path)
    original = migrations.statements

    def broken(sql):  # a migration that dies halfway through
        parsed = original(sql)
        return parsed[:-1] + ["CREATE TABLE boom (id TEXT) REFERENCES nowhere(id)"]

    migrations.statements = broken
    try:
        with pytest.raises(Exception):
            with appdb.db(path):
                pass
    finally:
        migrations.statements = original
    assert user_version(path) == 1
    assert "sources" not in tables(path)
