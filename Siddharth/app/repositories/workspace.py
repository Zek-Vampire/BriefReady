"""Append-only record revisions and optimistic review transitions."""

import hashlib
import json
import secrets
from fastapi import HTTPException
from Siddharth.app.identity import actor, event, stamp


def unpack(row):
    return {**dict(row), "body": json.loads(row["body"])}


def get(c, project, key):
    row = c.execute(
        "SELECT * FROM work_items WHERE id=? AND project=?", (key, project)
    ).fetchone()
    if not row:
        raise HTTPException(404, "Record unavailable.")
    return unpack(row)


def basis(c, p, requirements):
    rows = []
    for key in requirements:
        row = c.execute(
            "SELECT body FROM entities WHERE project=? AND kind='rows' AND id=?",
            (p, key),
        ).fetchone()
        if not row:
            raise HTTPException(422, "Select a requirement from this project.")
        rows.append((key, hashlib.sha256(row[0].encode()).hexdigest()))
    heads = [
        tuple(r)
        for r in c.execute(
            "SELECT id,current_version_id FROM sources WHERE project=? AND removed=0 ORDER BY id",
            (p,),
        )
    ]
    related = []
    for record in c.execute(
        "SELECT id,body FROM entities WHERE project=? AND kind='records' ORDER BY id",
        (p,),
    ):
        link = json.loads(record["body"]).get("related")
        if not link or link in requirements:
            related.append(
                (record["id"], hashlib.sha256(record["body"].encode()).hexdigest())
            )
    work = []
    for record in c.execute(
        "SELECT id,version,status,body FROM work_items WHERE project=? AND kind IN ('Citation','Decision') ORDER BY id",
        (p,),
    ):
        item = json.loads(record["body"])
        if item.get("requirement") in requirements and (
            record["status"] == "approved" or item.get("evidence")
        ):
            work.append((record["id"], record["version"]))
    return {
        "reviewed_inputs": work,
        "requirements": rows,
        "source_versions": heads,
        "related_records": related,
    }


def stale(c, p, item):
    for ref in item["body"].get("evidence", []):
        if not c.execute(
            "SELECT 1 FROM sources WHERE project=? AND id=? AND current_version_id=? AND removed=0",
            (p, ref["source"], ref["version"]),
        ).fetchone():
            return True
    for key, version in item["body"].get("estimate_versions", {}).items():
        if not c.execute(
            "SELECT 1 FROM work_items WHERE project=? AND id=? AND version=?",
            (p, key, version),
        ).fetchone():
            return True
    old = item["body"].get("basis")
    if not old:
        return False
    try:
        new = basis(c, p, [k for k, _ in old["requirements"]])
    except HTTPException:
        return True
    return json.dumps(old, sort_keys=True) != json.dumps(new, sort_keys=True)


def notify_stale(c, p):
    """Record one unread notice per technical document that its inputs have invalidated.

    Staleness is already derived on read (``stale``); this turns it into something the people who
    own the document can act on. Notices are idempotent while unread, so a second revision does
    not stack duplicates. Every member is told, including the uploader: a stale document is a
    state of the project, not an accusation aimed at one person.
    """
    affected = []
    # Every artifact is scanned. A fixed cap silently stopped notifying projects past its
    # limit, which is worse than a slower revision.
    for row in c.execute(
        "SELECT * FROM work_items WHERE project=? AND kind='Artifact' ORDER BY id",
        (p,),
    ):
        item = unpack(row)
        if stale(c, p, item):
            affected.append(item)
    for item in affected:
        message = "Inputs changed for " + item["body"]["title"]
        c.execute(
            "INSERT INTO notices(project,recipient,message,target,at) "
            "SELECT ?,user_id,?,?,? FROM members WHERE project=? AND NOT EXISTS ("
            "SELECT 1 FROM notices n WHERE n.project=? AND n.recipient=members.user_id "
            "AND n.target=? AND n.message=? AND n.is_read=0)",
            (p, message, item["id"], stamp(), p, p, item["id"], message),
        )
    if affected:
        event(c, p, f"{len(affected)} technical document(s) became stale", "")
    return len(affected)


def write(c, p, kind, body, *, key=None, status="draft", expected=None):
    payload = json.dumps(body, allow_nan=False)
    now = stamp()
    user = actor.get()
    if key:
        if not c.execute(
            "UPDATE work_items SET body=?,status=?,actor=?,at=?,version=version+1 WHERE id=? AND project=? AND kind=? AND version=?",
            (payload, status, user, now, key, p, kind, expected),
        ).rowcount:
            raise HTTPException(409, "Record changed. Reload before saving.")
        version = expected + 1
    else:
        key = secrets.token_urlsafe(18)
        version = 1
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)",
            (key, p, kind, version, status, payload, user, now),
        )
    c.execute(
        "INSERT INTO work_versions VALUES(?,?,?,?,?,?)",
        (key, version, payload, status, user, now),
    )
    event(
        c,
        p,
        f"{kind} · {status} · revision {version}",
        key,
        notify=kind in ("Comment", "Change request", "Decision", "Meeting")
        or status in ("submitted", "approved", "changes_requested", "rejected"),
    )
    return get(c, p, key)
