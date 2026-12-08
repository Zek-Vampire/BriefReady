"""Single-user SQLite storage. Each mutable entity is an individually keyed row.

The connection factory and schema bootstrap moved to :mod:`Siddharth.app.db` when the
ordered migration runner replaced the hand-rolled ``user_version`` ceiling. ``db()`` keeps
the exact contract every caller relies on (row factory, timeout, commit on exit).
"""

import json
from Siddharth.app.identity import actor,event
from contextlib import contextmanager
from datetime import datetime, timezone
from fastapi import HTTPException
from Siddharth.app.db import db as connection
from Siddharth.domain import validate


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


@contextmanager
def db():
    with connection() as conn:
        yield conn


def load(token):
    with db() as c:
        c.execute("BEGIN")
        p = c.execute("SELECT * FROM projects WHERE token=?", (token,)).fetchone()
        if not p:
            raise HTTPException(404, "Project not found. Open it from your library.")
        item = dict(
            token=token,
            name=p["name"],
            project_type=p["type"],
            source=p["source"],
            use_groq=bool(p["ai"]),
            draft=p["draft"],
            revision=p["revision"],
            updated=p["updated"],
            rows=[],
            records=[],
            transcript=[],
        )
        for e in c.execute(
            "SELECT kind,body FROM entities WHERE project=? ORDER BY rowid", (token,)
        ):
            item[e["kind"]].append(json.loads(e["body"]))
        return item


def _save_on(c, item, label, before, after, snapshot, stamp):
    """Write one project revision on an existing transaction.

    Callers that also write a requirement revision use this so the project pointer, entity rows,
    audit event and companion record commit or roll back together.
    """
    validate(item)
    token = item["token"]
    rev = item["revision"]
    if rev == 0:
        c.execute(
            "INSERT INTO projects VALUES(?,?,?,?,?,?,?,?)",
            (
                token,
                item["name"],
                item["project_type"],
                item["source"],
                item["use_groq"],
                item["draft"],
                1,
                stamp,
            ),
        )
        if actor.get():
            c.execute("INSERT INTO members VALUES(?,?,?)", (token, actor.get(), "Owner"))
    elif not c.execute(
        "UPDATE projects SET draft=?,revision=revision+1,updated=? WHERE token=? AND revision=?",
        (item["draft"], stamp, token, rev),
    ).rowcount:
        raise HTTPException(
            409, "This project changed. Reload it before saving your edits."
        )
    if snapshot:
        c.execute(
            "INSERT INTO snapshots(project,label,at,body) VALUES(?,?,?,?)",
            (token, snapshot[0], stamp, snapshot[1]),
        )
    event(c, token, label)
    for kind in ("rows", "records", "transcript"):
        current = {
            r["id"]: r["body"]
            for r in c.execute(
                "SELECT id,body FROM entities WHERE project=? AND kind=?",
                (token, kind),
            )
        }
        for index, entity in enumerate(item[kind]):
            key = entity.get("id", str(index))
            encoded = json.dumps(entity, ensure_ascii=False)
            if current.pop(key, None) != encoded:
                c.execute(
                    "INSERT INTO entities VALUES(?,?,?,?) ON CONFLICT(project,kind,id) DO UPDATE SET body=excluded.body",
                    (token, kind, key, encoded),
                )
        c.executemany(
            "DELETE FROM entities WHERE project=? AND kind=? AND id=?",
            [(token, kind, key) for key in current],
        )
    c.execute(
        "INSERT INTO events(project,label,at,before,after) VALUES(?,?,?,?,?)",
        (token, label, stamp, before, after),
    )


def save(item, label, before="", after="", snapshot=None, conn=None):
    """Save the project, optionally on a caller-owned transaction.

    ``conn=None`` keeps the historical behaviour. Supplying a connection defers commit to the
    caller, which is what makes requirement wording and its revision record atomic.
    """
    stamp = now()
    if conn is not None:
        _save_on(conn, item, label, before, after, snapshot, stamp)
    else:
        with db() as c:
            c.execute("BEGIN IMMEDIATE")
            _save_on(c, item, label, before, after, snapshot, stamp)
    item.update(revision=item["revision"] + 1, updated=stamp)


def history(token):
    with db() as c:
        return {
            table: [
                dict(r)
                for r in c.execute(
                    f"SELECT {cols} FROM {table} WHERE project=? ORDER BY id DESC",
                    (token,),
                )
            ]
            for table, cols in (
                ("events", "id,label,at,before,after"),
                ("snapshots", "id,label,at"),
            )
        }


def version(token, id):
    with db() as c:
        result = c.execute(
            "SELECT body FROM snapshots WHERE project=? AND id=?", (token, id)
        ).fetchone()
        if not result:
            raise HTTPException(404, "Snapshot not found.")
        return json.loads(result["body"])
