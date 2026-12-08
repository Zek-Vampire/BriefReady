#!/usr/bin/env python3
"""BriefReady database integrity gate.

Prints row counts, ``PRAGMA user_version`` and a canonical SHA-256 over the stored
entities, then re-validates every evidence span, every intra-project reference and every
snapshot body. Exits non-zero on any mismatch, so it can wrap a migration as a gate.

Usage
-----
    py -3 scripts/verify_db.py <db> [--expect-version N] [--expect-fingerprint HEX]
    py -3 scripts/verify_db.py <db> --json-out docs/baseline-integrity.json

The database is opened read-only: this script can never modify the data it inspects.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

CORE_TABLES = ("projects", "entities", "events", "snapshots")
ADDED_TABLES = ("analysis_runs", "findings")


def open_readonly(path: Path) -> sqlite3.Connection:
    """Open an existing SQLite file without write access."""
    if not path.is_file():
        raise SystemExit(f"verify_db: no database at {path}")
    conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def table_names(conn: sqlite3.Connection) -> set[str]:
    return {
        r["name"]
        for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }


def counts(conn: sqlite3.Connection, names: tuple[str, ...]) -> dict[str, int]:
    present = table_names(conn)
    return {
        name: conn.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
        for name in names
        if name in present
    }


def canonical(body: str) -> str:
    """Re-serialise an entity body so formatting changes cannot move the fingerprint."""
    return json.dumps(
        json.loads(body), ensure_ascii=False, sort_keys=True, separators=(",", ":")
    )


def fingerprint(conn: sqlite3.Connection) -> str:
    """SHA-256 over (project, kind, id, canonical body) ordered by key."""
    digest = hashlib.sha256()
    for row in conn.execute(
        "SELECT project, kind, id, body FROM entities ORDER BY project, kind, id"
    ):
        digest.update(
            "\x1f".join((row["project"], row["kind"], row["id"], canonical(row["body"]))).encode(
                "utf-8"
            )
        )
        digest.update(b"\x1e")
    return digest.hexdigest()


def check_spans(token: str, subject: str, body: dict, sources: dict[str, str], problems: list):
    for ref in body.get("refs") or []:
        source = ref.get("source")
        quote = ref.get("quote", "")
        start, end = ref.get("start"), ref.get("end")
        if source not in sources:
            problems.append(f"{token}/{subject}: evidence cites unknown source {source!r}")
            continue
        text = sources[source]
        if not isinstance(start, int) or not isinstance(end, int):
            problems.append(f"{token}/{subject}: evidence offsets are not integers")
        elif start < 0 or end > len(text) or text[start:end] != quote:
            problems.append(
                f"{token}/{subject}: span {start}:{end} does not equal its quotation"
            )


def validate(conn: sqlite3.Connection) -> list[str]:
    """Re-validate evidence, references and snapshot bodies. Returns problem strings."""
    problems: list[str] = []
    projects = {r["token"]: dict(r) for r in conn.execute("SELECT * FROM projects")}
    grouped: dict[str, list[tuple[str, str, dict]]] = {}
    for row in conn.execute(
        "SELECT project, kind, id, body FROM entities ORDER BY project, kind, id"
    ):
        grouped.setdefault(row["project"], []).append(
            (row["kind"], row["id"], json.loads(row["body"]))
        )

    for token, entities in grouped.items():
        project = projects.get(token)
        if project is None:
            problems.append(f"{token}: entities exist without a project row")
            continue
        sources = {"original": project["source"] or ""}
        ids: dict[str, set[str]] = {"rows": set(), "records": set(), "transcript": set()}
        for kind, key, body in entities:
            ids.setdefault(kind, set()).add(key)
            if kind == "records" and body.get("kind") == "Client response":
                sources[key] = body.get("title") or ""

        for kind, key, body in entities:
            if kind == "rows":
                check_spans(token, key, body, sources, problems)
                parent = body.get("parent") or ""
                if parent and parent not in ids["rows"]:
                    problems.append(f"{token}/{key}: dangling parent {parent!r}")
                merged = body.get("mergedInto") or ""
                if merged and merged not in ids["rows"]:
                    problems.append(f"{token}/{key}: dangling mergedInto {merged!r}")
            elif kind == "records":
                related = body.get("related") or ""
                if related and related not in ids["rows"]:
                    problems.append(f"{token}/{key}: dangling related {related!r}")
                for field in ("parent", "deliverable"):
                    link = body.get(field) or ""
                    if link and link not in ids["records"]:
                        problems.append(f"{token}/{key}: dangling {field} {link!r}")
                for field in ("reference", "second"):
                    ref = body.get(field)
                    if ref:
                        check_spans(token, f"{key}.{field}", {"refs": [ref]}, sources, problems)

    for snap in conn.execute("SELECT id, project, body FROM snapshots"):
        try:
            saved = json.loads(snap["body"])
        except (TypeError, ValueError):
            problems.append(f"snapshot {snap['id']}: body is not valid JSON")
            continue
        if not isinstance(saved, dict) or "rows" not in saved:
            problems.append(f"snapshot {snap['id']}: body is not a project document")
            continue
        sources = {"original": saved.get("source") or ""}
        for entry in saved.get("records") or []:
            if entry.get("kind") == "Client response":
                sources[entry.get("id")] = entry.get("title") or ""
        for row in saved.get("rows") or []:
            check_spans(
                f"snapshot {snap['id']}", str(row.get("id")), row, sources, problems
            )
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="BriefReady database integrity gate")
    parser.add_argument("database", type=Path)
    parser.add_argument("--expect-version", type=int, default=None)
    parser.add_argument("--expect-fingerprint", default=None)
    parser.add_argument("--json-out", type=Path, default=None)
    args = parser.parse_args(argv)

    conn = open_readonly(args.database)
    try:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        core = counts(conn, CORE_TABLES)
        added = counts(conn, ADDED_TABLES)
        digest = fingerprint(conn)
        problems = validate(conn)
    finally:
        conn.close()

    report = {
        "database": str(args.database),
        "user_version": version,
        "counts": core,
        "added_tables": added,
        "entity_fingerprint": digest,
        "problems": problems,
    }

    print(f"database          {args.database}")
    print(f"user_version      {version}")
    for name, value in core.items():
        print(f"count {name:<13} {value}")
    for name, value in added.items():
        print(f"count {name:<13} {value}")
    print(f"entity_fingerprint {digest}")
    print(f"problems          {len(problems)}")
    for problem in problems[:40]:
        print(f"  ! {problem}")
    if len(problems) > 40:
        print(f"  ! … {len(problems) - 40} more")

    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    failed = bool(problems)
    if args.expect_version is not None and version != args.expect_version:
        print(f"MISMATCH: expected user_version {args.expect_version}, found {version}")
        failed = True
    if args.expect_fingerprint and digest != args.expect_fingerprint:
        print("MISMATCH: entity fingerprint changed")
        failed = True

    print("RESULT", "FAIL" if failed else "OK")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
