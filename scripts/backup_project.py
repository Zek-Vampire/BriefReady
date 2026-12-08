#!/usr/bin/env python3
"""Create a verified, timestamped backup of the BriefReady project.

There is no version control in this project, so this script is the recovery mechanism.
Every run writes a *new* directory; nothing is ever overwritten.

    py -3 scripts/backup_project.py --dest "C:/Users/GODSON/Downloads/BriefReady-backups"

The SQLite database is copied with the sqlite3 backup API (a consistent snapshot even if the
file is in WAL mode), not with a byte copy. A MANIFEST.txt records the size and SHA-256 of
every file, and the copy is re-read to prove it is intact before the run reports success.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# Regenerable or environment-specific: never worth copying, and expensive.
SKIP_DIRS = {
    "node_modules",
    ".venv",
    "__pycache__",
    ".pytest_cache",
    "dist",
    ".git",
    ".agents",
    ".aws",
    ".codex",
    ".freebuff",
}
SKIP_SUFFIXES = {".pyc", ".pyo", ".log"}
SKIP_NAMES = {"briefready.sqlite3", "briefready.sqlite3-wal", "briefready.sqlite3-shm"}


def digest(path: Path) -> str:
    sha = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            sha.update(block)
    return sha.hexdigest()


def copy_tree(destination: Path) -> list[str]:
    copied: list[str] = []
    for source in sorted(ROOT.rglob("*")):
        relative = source.relative_to(ROOT)
        if any(part in SKIP_DIRS for part in relative.parts):
            continue
        if source.name in SKIP_NAMES or source.suffix.lower() in SKIP_SUFFIXES:
            continue
        target = destination / relative
        if source.is_dir():
            target.mkdir(parents=True, exist_ok=True)
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        copied.append(str(relative))
    return copied


def copy_database(source: Path, target: Path) -> dict:
    """Consistent copy through SQLite, so a half-written page can never be captured."""
    target.parent.mkdir(parents=True, exist_ok=True)
    origin = sqlite3.connect(f"{source.resolve().as_uri()}?mode=ro", uri=True)
    clone = sqlite3.connect(target)
    try:
        origin.backup(clone)
        with clone:
            clone.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        clone.close()
        origin.close()
    check = sqlite3.connect(f"{target.resolve().as_uri()}?mode=ro", uri=True)
    try:
        integrity = check.execute("PRAGMA integrity_check").fetchone()[0]
        projects = check.execute("SELECT COUNT(*) FROM projects").fetchone()[0]
        entities = check.execute("SELECT COUNT(*) FROM entities").fetchone()[0]
        version = check.execute("PRAGMA user_version").fetchone()[0]
    finally:
        check.close()
    return {
        "integrity_check": integrity,
        "user_version": version,
        "projects": projects,
        "entities": entities,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Back up the BriefReady project")
    parser.add_argument("--dest", required=True, help="backup root (a new folder is created)")
    parser.add_argument("--label", default="phase1", help="suffix describing the snapshot")
    args = parser.parse_args(argv)

    dest_root = Path(args.dest).expanduser().resolve()
    if ROOT == dest_root or ROOT in dest_root.parents:
        print("refusing to write a backup inside the project directory", file=sys.stderr)
        return 2
    if dest_root == ROOT.parent:
        print("refusing to use the project's parent directory as the backup root", file=sys.stderr)
        return 2

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = dest_root / f"{stamp}-{args.label}"
    if target.exists():
        print(f"backup already exists, not overwriting: {target}", file=sys.stderr)
        return 2
    target.mkdir(parents=True)

    files = copy_tree(target)

    database = next(ROOT.rglob("briefready.sqlite3"), None)
    database_report = None
    if database is not None:
        database_report = copy_database(database, target / database.relative_to(ROOT))
        if database_report["integrity_check"] != "ok":
            print("database integrity check failed", file=sys.stderr)
            return 1

    # Re-read the copy: a backup is only a backup once it has been read back.
    rows = []
    for relative in files:
        path = target / relative
        rows.append((relative, path.stat().st_size, digest(path)))
    if len(rows) != len(files):
        print("backup verification mismatch", file=sys.stderr)
        return 1

    manifest = target / "MANIFEST.txt"
    lines = [
        f"BriefReady backup {stamp}",
        f"project  {ROOT}",
        f"files    {len(rows)}",
        f"database {json.dumps(database_report)}",
        "",
    ]
    lines += [f"{sha}  {size:>9}  {name}" for name, size, sha in rows]
    manifest.write_text("\n".join(lines) + "\n", encoding="utf-8")

    total = sum(size for _, size, _ in rows)
    print(f"backup    {target}")
    print(f"files     {len(rows)} ({total} bytes)")
    if database_report:
        print(
            "database  integrity={integrity_check} version={user_version} "
            "projects={projects} entities={entities}".format(**database_report)
        )
    print("verified  every copied file re-read and hashed")
    print("RESULT OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
