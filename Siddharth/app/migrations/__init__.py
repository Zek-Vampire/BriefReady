"""Ordered, idempotent schema migrations.

Rules enforced here (they are the whole point of the module):

* Versions are applied in order and never skipped. A database at version *n* only ever
  receives migration *n+1*.
* Every migration runs inside a single transaction together with its ``user_version`` bump,
  so a failure leaves the file exactly as it was.
* Running the runner twice is a no-op: each target version is recorded, not inferred.
* Data is only ever added. No migration in this package drops or renames a column.
"""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

HERE = Path(__file__).resolve().parent

# (target user_version, filename). Append only; never reorder or renumber.
MIGRATIONS: tuple[tuple[int, str], ...] = (
    (2, "0002_intelligence.sql"),
    (3, "0003_sources.sql"),
    (4, "0004_workspace.sql"),
)

LATEST = MIGRATIONS[-1][0] if MIGRATIONS else 0

_COMMENT = re.compile(r"--[^\n]*")


def statements(sql: str) -> list[str]:
    """Split a migration file into executable statements.

    The scripts in this package contain no semicolons inside string literals, so a split on
    ``;`` after removing line comments is exact. ``executescript`` is deliberately avoided:
    it issues an implicit COMMIT, which would break the all-or-nothing guarantee.
    """
    cleaned = _COMMENT.sub("", sql)
    return [part.strip() for part in cleaned.split(";") if part.strip()]


def version(conn: sqlite3.Connection) -> int:
    return conn.execute("PRAGMA user_version").fetchone()[0]


def apply_one(conn: sqlite3.Connection, target: int, filename: str) -> None:
    """Apply one migration atomically, then record the new version."""
    path = HERE / filename
    if not path.is_file():
        raise RuntimeError(f"Migration {filename} is missing from {HERE}.")
    body = path.read_text(encoding="utf-8")
    current = version(conn)
    if current != target - 1:
        raise RuntimeError(
            f"Refusing to apply migration {target}: database is at version {current}."
        )
    conn.execute("BEGIN IMMEDIATE")
    try:
        for statement in statements(body):
            conn.execute(statement)
        conn.execute(f"PRAGMA user_version={target}")
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def run(conn: sqlite3.Connection) -> int:
    """Bring the connection's database to :data:`LATEST`. Returns the resulting version."""
    current = version(conn)
    if current > LATEST:
        raise RuntimeError(
            "This project database requires a newer BriefReady version."
        )
    for target, filename in MIGRATIONS:
        if current >= target:
            continue
        if current != target - 1:
            raise RuntimeError(
                f"Refusing to skip schema version {current + 1}: the database is at {current}."
            )
        apply_one(conn, target, filename)
        current = target
    return current
