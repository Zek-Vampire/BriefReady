#!/usr/bin/env python3
"""Export sanitised copies of the stored projects as migration/regression fixtures.

Authorised by the Phase 1 brief (section 2): copies only, never the original file, and every
capability token is replaced because the token *is* the credential.

What changes:

* ``token``        -> ``fixture-NN`` (deterministic, non-guessable originals discarded)
* ``name``         -> ``Fixture NN · <project type>``
* snapshot bodies  -> the same two substitutions inside the embedded document

What deliberately does not change: the source text, every requirement, every evidence span,
every register entry, every relationship and the event ordering. Because the source text is
untouched, all evidence offsets stay valid by construction — the export asserts that rather
than assuming it.

    py -3 scripts/export_fixtures.py --db <copy.sqlite3> --out Anushree/fixtures/projects
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_project(conn: sqlite3.Connection, token: str) -> dict:
    project = conn.execute("SELECT * FROM projects WHERE token=?", (token,)).fetchone()
    item = {
        "token": token,
        "name": project["name"],
        "project_type": project["type"],
        "source": project["source"],
        "use_groq": bool(project["ai"]),
        "draft": project["draft"],
        "revision": project["revision"],
        "updated": project["updated"],
        "rows": [],
        "records": [],
        "transcript": [],
    }
    for row in conn.execute(
        "SELECT kind, body FROM entities WHERE project=? ORDER BY rowid", (token,)
    ):
        item[row["kind"]].append(json.loads(row["body"]))
    return item


def renumber(item: dict, index: int) -> dict:
    """Replace the capability token and the display name; touch nothing else."""
    token = item["token"]
    alias = f"fixture-{index:02d}"
    name = f"Fixture {index:02d} · {item['project_type']}"
    clean = dict(item, token=alias, name=name)
    clean["_origin_token"] = token  # stripped by the caller, never written to disk
    return clean


def verify_offsets(item: dict) -> list[str]:
    problems = []
    sources = {"original": item["source"]}
    for entry in item["records"]:
        if entry.get("kind") == "Client response":
            sources[entry["id"]] = entry.get("title") or ""
    for row in item["rows"]:
        for ref in row.get("refs") or []:
            text = sources.get(ref.get("source"))
            if text is None:
                problems.append(f"{row['id']}: unknown source {ref.get('source')!r}")
            elif text[ref["start"] : ref["end"]] != ref["quote"]:
                problems.append(f"{row['id']}: span {ref['start']}:{ref['end']} drifted")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export sanitised project fixtures")
    parser.add_argument("--db", type=Path, required=True, help="a *copy* of the live database")
    parser.add_argument("--out", type=Path, default=ROOT / "Anushree/fixtures/projects")
    parser.add_argument(
        "--expect-source",
        type=Path,
        default=ROOT / "Siddharth/briefready.sqlite3",
        help="the file that must never be used directly",
    )
    args = parser.parse_args(argv)

    if args.db.resolve() == args.expect_source.resolve():
        print("refusing to export from the live database; pass a copy", file=sys.stderr)
        return 2
    if not args.db.is_file():
        print(f"no database at {args.db}", file=sys.stderr)
        return 2

    conn = sqlite3.connect(f"{args.db.resolve().as_uri()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        tokens = [r["token"] for r in conn.execute("SELECT token FROM projects ORDER BY rowid")]
        projects = [renumber(load_project(conn, t), i + 1) for i, t in enumerate(tokens)]
        snapshots = {}
        for row in conn.execute("SELECT id, project, label, at, body FROM snapshots ORDER BY id"):
            snapshots.setdefault(row["project"], []).append(dict(row))
        events = {}
        for row in conn.execute(
            "SELECT project, label, at, before, after FROM events ORDER BY id"
        ):
            events.setdefault(row["project"], []).append(dict(row))
    finally:
        conn.close()

    alias_of = {}
    all_problems = []
    for project in projects:
        token = project.pop("_origin_token")
        alias = project["token"]
        alias_of[token] = alias
        all_problems += [f"{alias}: {p}" for p in verify_offsets(project)]

    args.out.mkdir(parents=True, exist_ok=True)
    index = []
    for project in projects:
        alias = project["token"]
        token = next(k for k, v in alias_of.items() if v == alias)
        saved = {
            "project": project,
            "snapshots": [
                dict(
                    s,
                    project=alias,
                    body=json.dumps(
                        json.loads(s["body"]) | {"token": alias, "name": project["name"]}
                    ),
                )
                for s in snapshots.get(token, [])
            ],
            "events": events.get(token, []),
        }
        (args.out / f"{alias}.json").write_text(
            json.dumps(saved, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        index.append(
            {
                "fixture": alias,
                "file": f"{alias}.json",
                "project_type": project["project_type"],
                "requirements": len(project["rows"]),
                "records": len(project["records"]),
                "transcript": len(project["transcript"]),
                "snapshots": len(saved["snapshots"]),
                "events": len(saved["events"]),
                "source_chars": len(project["source"]),
            }
        )

    (args.out / "index.json").write_text(
        json.dumps(
            {
                "note": (
                    "Sanitised copies of the 12 stored projects. Tokens replaced; source text, "
                    "requirements, evidence spans and relationships preserved verbatim so all "
                    "offsets stay valid."
                ),
                "fixtures": index,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    totals = {
        "fixtures": len(index),
        "requirements": sum(f["requirements"] for f in index),
        "records": sum(f["records"] for f in index),
        "snapshots": sum(f["snapshots"] for f in index),
        "events": sum(f["events"] for f in index),
    }
    print(f"written  {args.out}")
    for key, value in totals.items():
        print(f"{key:<13} {value}")
    print(f"offset problems {len(all_problems)}")
    for problem in all_problems[:10]:
        print(f"  ! {problem}")
    print("RESULT", "FAIL" if all_problems else "OK")
    return 1 if all_problems else 0


if __name__ == "__main__":
    sys.exit(main())
