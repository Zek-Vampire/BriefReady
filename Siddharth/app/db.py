"""Connection factory and migration entry point.

Everything that touches SQLite goes through :func:`db`, which keeps today's contract
(``row_factory`` set, ``timeout``, commit on exit) while adding foreign-key enforcement, a
busy timeout and the ordered migration runner. ``Siddharth.store`` delegates here, so the
legacy public API (``load``/``save``/``history``/``version``) is unchanged.
"""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from Siddharth.app import errors, migrations

# The pre-runner schema, kept byte-for-byte equivalent to the bootstrap that shipped in
# store.db(). Only used when the file has never been initialised.
SCHEMA_0001 = """
CREATE TABLE IF NOT EXISTS projects(token TEXT PRIMARY KEY,name TEXT,type TEXT,source TEXT,ai INTEGER,draft TEXT,revision INTEGER,updated TEXT);
CREATE TABLE IF NOT EXISTS entities(project TEXT,kind TEXT,id TEXT,body TEXT,PRIMARY KEY(project,kind,id));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,project TEXT,label TEXT,at TEXT,before TEXT,after TEXT);
CREATE TABLE IF NOT EXISTS snapshots(id INTEGER PRIMARY KEY,project TEXT,label TEXT,at TEXT,body TEXT);
CREATE INDEX IF NOT EXISTS event_project ON events(project,id);
"""


def database_path() -> Path:
    """Resolve the database file exactly the way ``store.db()`` always has."""
    configured = os.environ.get("BRIEFREADY_DB")
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parents[1] / "briefready.sqlite3"


def bootstrap(conn: sqlite3.Connection) -> None:
    """Create the version-1 schema for a brand-new database."""
    conn.executescript(SCHEMA_0001)
    conn.execute("PRAGMA user_version=1")
    conn.commit()


def prepare(conn: sqlite3.Connection) -> int:
    """Ensure the schema is current. Returns the resulting ``user_version``."""
    current = migrations.version(conn)
    if current == 0:
        bootstrap(conn)
        current = 1
    return migrations.run(conn)


@contextmanager
def db(path: Path | str | None = None):
    """Yield a migrated connection; commit on clean exit, always close."""
    target = Path(path) if path else database_path()
    live = Path(__file__).resolve().parents[1] / "briefready.sqlite3"
    if target.resolve() == live.resolve() or (target.exists() and live.exists() and target.samefile(live)):
        # The checked-in file holds real project data and must never be migrated by accident.
        # Answer with an actionable envelope instead of an opaque 500 from a RuntimeError.
        raise errors.ApiError(
            503,
            "database_not_configured",
            "Set BRIEFREADY_DB to a working copy (or a new file). The checked-in "
            "database is protected from automatic migration.",
            "BRIEFREADY_DB",
        )
    conn = sqlite3.connect(target, timeout=8)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=5000")
        prepare(conn)
        previous_changes = conn.total_changes
        yield conn
        if conn.total_changes != previous_changes:
            from Siddharth.app.identity import validate_writer
            validate_writer(conn)
        conn.commit()
    finally:
        conn.close()
