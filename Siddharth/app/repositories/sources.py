"""The only module that writes SQL for the five source tables.

Every function takes an open connection and does no I/O beyond SQL, so the service layer owns
transactions and the router owns HTTP. Rows are returned as plain dicts because that is what the
API renders.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Iterable

from Siddharth.app.domain import source as domain


def _row(row: sqlite3.Row | None) -> dict | None:
    return dict(row) if row is not None else None


# ------------------------------------------------------------------ sources


def create_source(conn: sqlite3.Connection, project: str, label: str) -> str:
    ident = domain.new_id("source")
    stamp = domain.now()
    conn.execute(
        "INSERT INTO sources(id,project,label,removed,current_version_id,created,updated)"
        " VALUES(?,?,?,0,NULL,?,?)",
        (ident, project, label, stamp, stamp),
    )
    return ident


def get_source(conn: sqlite3.Connection, project: str, source_id: str) -> dict | None:
    return _row(
        conn.execute(
            "SELECT * FROM sources WHERE id=? AND project=?", (source_id, project)
        ).fetchone()
    )


def list_sources(
    conn: sqlite3.Connection, project: str, *, limit: int, offset: int
) -> tuple[list[dict], int]:
    total = conn.execute(
        "SELECT COUNT(*) FROM sources WHERE project=? AND removed=0", (project,)
    ).fetchone()[0]
    rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM sources WHERE project=? AND removed=0"
            " ORDER BY created, id LIMIT ? OFFSET ?",
            (project, limit, offset),
        )
    ]
    return rows, total


def count_sources(conn: sqlite3.Connection, project: str) -> int:
    return conn.execute(
        "SELECT COUNT(*) FROM sources WHERE project=? AND removed=0", (project,)
    ).fetchone()[0]


def set_current_version(conn: sqlite3.Connection, source_id: str, version_id: str) -> None:
    conn.execute(
        "UPDATE sources SET current_version_id=?, updated=? WHERE id=?",
        (version_id, domain.now(), source_id),
    )


def touch_source(conn: sqlite3.Connection, source_id: str) -> None:
    conn.execute("UPDATE sources SET updated=? WHERE id=?", (domain.now(), source_id))


def mark_removed(conn: sqlite3.Connection, source_id: str) -> None:
    conn.execute(
        "UPDATE sources SET removed=1, updated=? WHERE id=?", (domain.now(), source_id)
    )


def rename_source(conn: sqlite3.Connection, source_id: str, label: str) -> None:
    conn.execute(
        "UPDATE sources SET label=?, updated=? WHERE id=?", (label, domain.now(), source_id)
    )


# ------------------------------------------------------------------ versions


def next_version_number(conn: sqlite3.Connection, source_id: str) -> int:
    current = conn.execute(
        "SELECT COALESCE(MAX(version),0) FROM source_versions WHERE source=?", (source_id,)
    ).fetchone()[0]
    return int(current) + 1


def create_version(
    conn: sqlite3.Connection,
    *,
    source_id: str,
    project: str,
    version: int,
    filename: str,
    ext: str,
    mime: str,
    size: int,
    sha256: str,
    stored_key: str,
    status: str = "uploaded",
) -> str:
    ident = domain.new_id("version")
    conn.execute(
        "INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,sha256,"
        "stored_key,status,extraction_version,error_code,error_message,uploaded)"
        " VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,?)",
        (
            ident,
            source_id,
            project,
            version,
            filename,
            ext,
            mime,
            size,
            sha256,
            stored_key,
            status,
            domain.now(),
        ),
    )
    return ident


def get_version(conn: sqlite3.Connection, version_id: str) -> dict | None:
    return _row(
        conn.execute("SELECT * FROM source_versions WHERE id=?", (version_id,)).fetchone()
    )


def get_version_in_project(
    conn: sqlite3.Connection, project: str, version_id: str
) -> dict | None:
    return _row(
        conn.execute(
            "SELECT * FROM source_versions WHERE id=? AND project=?", (version_id, project)
        ).fetchone()
    )


def versions_for(conn: sqlite3.Connection, source_id: str) -> list[dict]:
    return [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM source_versions WHERE source=? ORDER BY version", (source_id,)
        )
    ]


def find_version_by_digest(
    conn: sqlite3.Connection, source_id: str, sha256: str
) -> dict | None:
    return _row(
        conn.execute(
            "SELECT * FROM source_versions WHERE source=? AND sha256=?", (source_id, sha256)
        ).fetchone()
    )


def find_digest_in_project(conn: sqlite3.Connection, project: str, sha256: str) -> dict | None:
    """File-level identity across the whole project: the same bytes, not similar text."""
    return _row(
        conn.execute(
            "SELECT v.* FROM source_versions v JOIN sources s ON s.id = v.source"
            " WHERE v.project=? AND v.sha256=? AND s.removed=0"
            " ORDER BY v.uploaded, v.version LIMIT 1",
            (project, sha256),
        ).fetchone()
    )


def set_status(
    conn: sqlite3.Connection,
    version_id: str,
    status: str,
    *,
    error_code: str | None = None,
    error_message: str | None = None,
    extraction_version: str | None = None,
) -> None:
    conn.execute(
        "UPDATE source_versions SET status=?, error_code=?, error_message=?,"
        " extraction_version=COALESCE(?, extraction_version) WHERE id=?",
        (status, error_code, error_message, extraction_version, version_id),
    )


# ------------------------------------------------------------------ extractions


def create_extraction(
    conn: sqlite3.Connection,
    *,
    version_id: str,
    extractor: str,
    extractor_version: str,
    status: str,
    text: str,
    meta: dict,
    warnings: list[str],
) -> str:
    ident = domain.new_id("extraction")
    conn.execute(
        "INSERT INTO source_extractions(id,version,extractor,extractor_version,status,text,"
        "char_count,meta,warnings,created) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (
            ident,
            version_id,
            extractor,
            extractor_version,
            status,
            text,
            len(text),
            json.dumps(meta, ensure_ascii=False),
            json.dumps(warnings, ensure_ascii=False),
            domain.now(),
        ),
    )
    return ident


def get_extraction(conn: sqlite3.Connection, extraction_id: str) -> dict | None:
    row = _row(
        conn.execute(
            "SELECT * FROM source_extractions WHERE id=?", (extraction_id,)
        ).fetchone()
    )
    return _decode_extraction(row)


def get_extraction_in_project(
    conn: sqlite3.Connection, project: str, source_id: str, version_id: str, extraction_id: str
) -> dict | None:
    """One exact attempt, validated through its version, source and project."""
    row = _row(
        conn.execute(
            "SELECT x.* FROM source_extractions x"
            " JOIN source_versions v ON v.id=x.version"
            " JOIN sources s ON s.id=v.source"
            " WHERE x.id=? AND v.id=? AND v.source=? AND v.project=? AND s.project=?",
            (extraction_id, version_id, source_id, project, project),
        ).fetchone()
    )
    return _decode_extraction(row)


USABLE = ("ok", "warning")


def current_extraction(conn: sqlite3.Connection, version_id: str) -> dict | None:
    """The preferred usable extraction for a version.

    Retries append a new extraction instead of replacing history. Only ``ok`` and ``warning``
    attempts are usable: an empty or failed retry must not hide the last usable text or make
    citations unresolvable. If nothing usable exists, the latest attempt is returned so the
    failure or empty result stays visible.
    """
    row = _row(
        conn.execute(
            "SELECT * FROM source_extractions WHERE version=? AND status IN ('ok','warning')"
            " ORDER BY created DESC, rowid DESC LIMIT 1",
            (version_id,),
        ).fetchone()
    )
    if row is None:
        row = _row(
            conn.execute(
                "SELECT * FROM source_extractions WHERE version=?"
                " ORDER BY created DESC, rowid DESC LIMIT 1",
                (version_id,),
            ).fetchone()
        )
    return _decode_extraction(row)


def usable_extraction(conn: sqlite3.Connection, version_id: str) -> dict | None:
    """The preferred extraction only when it is genuinely usable."""
    row = current_extraction(conn, version_id)
    return row if row is not None and row["status"] in USABLE else None


def latest_extraction(conn: sqlite3.Connection, version_id: str) -> dict | None:
    """The most recent attempt, successful or not, for diagnostics and history."""
    row = _row(
        conn.execute(
            "SELECT * FROM source_extractions WHERE version=? ORDER BY created DESC, rowid DESC"
            " LIMIT 1",
            (version_id,),
        ).fetchone()
    )
    return _decode_extraction(row)


def extractions_for(conn: sqlite3.Connection, version_id: str) -> list[dict]:
    return [
        _decode_extraction(dict(row))
        for row in conn.execute(
            "SELECT * FROM source_extractions WHERE version=?"
            " ORDER BY created DESC, rowid DESC",
            (version_id,),
        )
    ]


def _decode_extraction(row: dict | None) -> dict | None:
    if row is None:
        return None
    row["meta"] = json.loads(row.get("meta") or "{}")
    row["warnings"] = json.loads(row.get("warnings") or "[]")
    return row





# ------------------------------------------------------------------ segments


def insert_segments(
    conn: sqlite3.Connection, extraction_id: str, segments: Iterable[dict]
) -> int:
    rows = []
    count = 0
    for item in segments:
        count += 1
        rows.append(
            (
                domain.new_id("segment"),
                extraction_id,
                item["ordinal"],
                item["kind"],
                item["text"],
                item["start"],
                item["end"],
                json.dumps(item.get("locator") or {}, ensure_ascii=False),
            )
        )
    conn.executemany(
        "INSERT INTO source_segments(id,extraction,ordinal,kind,text,start,end,locator)"
        " VALUES(?,?,?,?,?,?,?,?)",
        rows,
    )
    return count


def _segment_filter(
    extraction_id: str,
    kind: str | None,
    page: int | None,
    sheet: str | None,
) -> tuple[str, list]:
    where = ["extraction=?"]
    params: list = [extraction_id]
    if kind:
        where.append("kind=?")
        params.append(kind)
    if page is not None:
        where.append("json_extract(locator,'$.page')=?")
        params.append(page)
    if sheet is not None:
        where.append("json_extract(locator,'$.sheet')=?")
        params.append(sheet)
    return " AND ".join(where), params


def segments_for(
    conn: sqlite3.Connection,
    extraction_id: str,
    *,
    kind: str | None = None,
    page: int | None = None,
    sheet: str | None = None,
    limit: int,
    offset: int,
) -> list[dict]:
    clause, params = _segment_filter(extraction_id, kind, page, sheet)
    rows = conn.execute(
        f"SELECT * FROM source_segments WHERE {clause} ORDER BY ordinal LIMIT ? OFFSET ?",
        (*params, limit, offset),
    )
    return [_decode_segment(dict(r)) for r in rows]


def count_segments(
    conn: sqlite3.Connection,
    extraction_id: str,
    *,
    kind: str | None = None,
    page: int | None = None,
    sheet: str | None = None,
) -> int:
    clause, params = _segment_filter(extraction_id, kind, page, sheet)
    return conn.execute(
        f"SELECT COUNT(*) FROM source_segments WHERE {clause}", params
    ).fetchone()[0]


def get_segment(conn: sqlite3.Connection, segment_id: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM source_segments WHERE id=?", (segment_id,)
    ).fetchone()
    return _decode_segment(dict(row)) if row else None


def _decode_segment(row: dict) -> dict:
    row["locator"] = json.loads(row.get("locator") or "{}")
    return row


def kinds_present(conn: sqlite3.Connection, extraction_id: str) -> list[str]:
    return [
        r[0]
        for r in conn.execute(
            "SELECT DISTINCT kind FROM source_segments WHERE extraction=? ORDER BY kind",
            (extraction_id,),
        )
    ]


# ------------------------------------------------------------------ events


def add_event(
    conn: sqlite3.Connection,
    *,
    project: str,
    source_id: str,
    label: str,
    version_id: str | None = None,
    detail: dict | None = None,
) -> None:
    from Siddharth.app.identity import event
    event(conn,project,label,source_id)
    conn.execute(
        "INSERT INTO source_events(project,source,version,label,detail,at)"
        " VALUES(?,?,?,?,?,?)",
        (
            project,
            source_id,
            version_id,
            label,
            json.dumps(detail or {}, ensure_ascii=False),
            domain.now(),
        ),
    )


def events_for(conn: sqlite3.Connection, source_id: str, *, limit: int = 50) -> list[dict]:
    return [
        {**dict(r), "detail": json.loads(r["detail"] or "{}")}
        for r in conn.execute(
            "SELECT * FROM source_events WHERE source=? ORDER BY id DESC LIMIT ?",
            (source_id, limit),
        )
    ]
