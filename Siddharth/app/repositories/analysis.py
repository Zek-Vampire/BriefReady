"""Persistence for ``analysis_runs`` and ``findings``.

Every statement is parameterised. The only interesting behaviour is :func:`upsert_findings`:
re-analysis updates the row it already created and deliberately leaves ``status`` alone, so a
reviewer's dismissal is never undone by running the analysis again.
"""

from __future__ import annotations

import base64
import json
import sqlite3
from datetime import datetime, timezone
from uuid import uuid4


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _finding(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "project": row["project"],
        "run_id": row["run_id"],
        "kind": row["kind"],
        "fingerprint": row["fingerprint"],
        "severity": row["severity"],
        "score": row["score"],
        "status": row["status"],
        "requirement": row["requirement"],
        "data": json.loads(row["data"]),
        "evidence": json.loads(row["evidence"] or "[]"),
        "created": row["created"],
        "updated": row["updated"],
    }


def _run(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "project": row["project"],
        "revision": row["revision"],
        "engine_version": row["engine_version"],
        "prompt_version": row["prompt_version"],
        "status": row["status"],
        "mode": row["mode"],
        "stats": json.loads(row["stats"] or "{}"),
        "error": row["error"],
        "started": row["started"],
        "finished": row["finished"],
    }


def start_run(
    conn: sqlite3.Connection,
    project: str,
    revision: int,
    engine_version: str,
    mode: str,
    prompt_version: str | None = None,
) -> str:
    run_id = uuid4().hex
    conn.execute(
        "INSERT INTO analysis_runs(id,project,revision,engine_version,prompt_version,status,"
        "mode,stats,error,started,finished) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (run_id, project, revision, engine_version, prompt_version, "running", mode, "{}", None, now(), None),
    )
    return run_id


def finish_run(
    conn: sqlite3.Connection,
    run_id: str,
    status: str,
    stats: dict | None = None,
    error: str | None = None,
) -> None:
    conn.execute(
        "UPDATE analysis_runs SET status=?, stats=?, error=?, finished=? WHERE id=?",
        (status, json.dumps(stats or {}), error, now(), run_id),
    )


def upsert_findings(
    conn: sqlite3.Connection, project: str, run_id: str, findings: list[dict]
) -> tuple[int, int]:
    """Insert new findings, refresh existing ones. Returns ``(inserted, updated)``."""
    stamp = now()
    inserted = updated = 0
    for finding in findings:
        kind = finding["kind"]
        exists = conn.execute(
            "SELECT 1 FROM findings WHERE project=? AND kind=? AND fingerprint=?",
            (project, kind, finding["fingerprint"]),
        ).fetchone()
        if exists:
            conn.execute(
                "UPDATE findings SET run_id=?, severity=?, score=?, requirement=?, data=?, "
                "evidence=?, updated=? WHERE project=? AND kind=? AND fingerprint=?",
                (
                    run_id,
                    finding["severity"],
                    finding.get("score"),
                    finding.get("requirement"),
                    json.dumps(finding["data"], ensure_ascii=False),
                    json.dumps(finding.get("evidence") or [], ensure_ascii=False),
                    stamp,
                    project,
                    kind,
                    finding["fingerprint"],
                ),
            )
            updated += 1
        else:
            conn.execute(
                "INSERT INTO findings(id,project,run_id,kind,fingerprint,severity,score,status,"
                "requirement,data,evidence,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    uuid4().hex,
                    project,
                    run_id,
                    kind,
                    finding["fingerprint"],
                    finding["severity"],
                    finding.get("score"),
                    "open",
                    finding.get("requirement"),
                    json.dumps(finding["data"], ensure_ascii=False),
                    json.dumps(finding.get("evidence") or [], ensure_ascii=False),
                    stamp,
                    stamp,
                ),
            )
            inserted += 1
    return inserted, updated


def prune(conn: sqlite3.Connection, project: str, run_id: str) -> int:
    """Remove previously-detected findings this run no longer produces.

    Only ``open`` findings are removed: anything a human has accepted, dismissed or resolved
    is the record of a decision and survives even if the text that produced it changes. This
    is what stops a re-analysis from either duplicating findings or silently deleting review
    history.
    """
    cursor = conn.execute(
        "DELETE FROM findings WHERE project=? AND run_id<>? AND status='open'",
        (project, run_id),
    )
    return cursor.rowcount or 0


def get_run(conn: sqlite3.Connection, project: str, run_id: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM analysis_runs WHERE project=? AND id=?", (project, run_id)
    ).fetchone()
    return _run(row) if row else None


def latest_run(conn: sqlite3.Connection, project: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM analysis_runs WHERE project=? ORDER BY started DESC, rowid DESC LIMIT 1",
        (project,),
    ).fetchone()
    return _run(row) if row else None


SEVERITY_ORDER = (
    "CASE severity WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END"
)


def run_findings(conn: sqlite3.Connection, run_id: str) -> list[dict]:
    """Findings for a run, worst first — the order a reviewer should read them in."""
    return [
        _finding(row)
        for row in conn.execute(
            f"SELECT * FROM findings WHERE run_id=? ORDER BY {SEVERITY_ORDER}, kind, created, id",
            (run_id,),
        )
    ]


def _cursor(value: dict) -> str:
    return base64.urlsafe_b64encode(f"{value['created']}|{value['id']}".encode()).decode()


def _decode(cursor: str) -> tuple[str, str]:
    created, _, finding_id = base64.urlsafe_b64decode(cursor.encode()).decode().partition("|")
    return created, finding_id


def list_findings(
    conn: sqlite3.Connection,
    project: str,
    *,
    kind: str | None = None,
    status: str | None = None,
    severity: str | None = None,
    requirement: str | None = None,
    limit: int = 50,
    cursor: str | None = None,
) -> tuple[list[dict], str | None]:
    clauses, values = ["project=?"], [project]
    for column, value in (
        ("kind", kind),
        ("status", status),
        ("severity", severity),
        ("requirement", requirement),
    ):
        if value:
            clauses.append(f"{column}=?")
            values.append(value)
    if cursor:
        created, finding_id = _decode(cursor)
        clauses.append("(created < ? OR (created = ? AND id < ?))")
        values.extend([created, created, finding_id])
    values.append(limit + 1)
    rows = conn.execute(
        "SELECT * FROM findings WHERE " + " AND ".join(clauses) +
        " ORDER BY created DESC, id DESC LIMIT ?",
        values,
    ).fetchall()
    page = [_finding(row) for row in rows[:limit]]
    return page, (_cursor(page[-1]) if len(rows) > limit and page else None)


def get_finding(conn: sqlite3.Connection, project: str, finding_id: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM findings WHERE project=? AND id=?", (project, finding_id)
    ).fetchone()
    return _finding(row) if row else None


def update_status(
    conn: sqlite3.Connection, project: str, finding_id: str, status: str, note: str = ""
) -> dict | None:
    row = conn.execute(
        "SELECT * FROM findings WHERE project=? AND id=?", (project, finding_id)
    ).fetchone()
    if row is None:
        return None
    data = json.loads(row["data"])
    from Siddharth.app.identity import event
    event(conn,project,"Finding "+status,finding_id)
    if note:
        data["review_note"] = note
    if status == "resolved" and note:
        data["resolution"] = note
    conn.execute(
        "UPDATE findings SET status=?, data=?, updated=? WHERE project=? AND id=?",
        (status, json.dumps(data, ensure_ascii=False), now(), project, finding_id),
    )
    return get_finding(conn, project, finding_id)


def counts(conn: sqlite3.Connection, project: str, run_id: str | None) -> dict:
    """Summary counts for the run bar and the summary strip."""
    if run_id:
        rows = conn.execute(
            "SELECT kind, severity, status, score FROM findings WHERE project=? AND run_id=?",
            (project, run_id),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT kind, severity, status, score FROM findings WHERE project=?", (project,)
        ).fetchall()
    by_kind: dict[str, int] = {}
    by_severity: dict[str, int] = {}
    by_status: dict[str, int] = {}
    quality_scores = []
    for row in rows:
        by_kind[row["kind"]] = by_kind.get(row["kind"], 0) + 1
        by_severity[row["severity"]] = by_severity.get(row["severity"], 0) + 1
        by_status[row["status"]] = by_status.get(row["status"], 0) + 1
        if row["kind"] == "quality" and row["score"] is not None:
            quality_scores.append(row["score"])
    return {
        "by_kind": by_kind,
        "by_severity": by_severity,
        "by_status": by_status,
        "quality_average": round(sum(quality_scores) / len(quality_scores)) if quality_scores else None,
        "total": len(rows),
    }


def find_by_kind(conn: sqlite3.Connection, project: str, kind: str) -> list[dict]:
    return [
        _finding(row)
        for row in conn.execute(
            "SELECT * FROM findings WHERE project=? AND kind=? ORDER BY created, id",
            (project, kind),
        )
    ]


def record_event(
    conn: sqlite3.Connection, project: str, label: str, before: str = "", after: str = ""
) -> None:
    """Append an audit event without touching ``projects.revision``.

    Reviewing a finding is not a change to the client's scope, so it must not invalidate an
    editor's in-flight revision. It is still recorded, because every human decision is
    traceable.
    """
    conn.execute(
        "INSERT INTO events(project,label,at,before,after) VALUES(?,?,?,?,?)",
        (project, label, now(), before, after),
    )
