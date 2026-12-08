"""Phase 5.6 domain-integrity regressions.

These tests attack equivalent execution paths, not just the happy-path endpoint. Every
requirement confirmation must obey one policy, and every persistence failure must roll back the
whole domain change.
"""

import json

import pytest
from fastapi.testclient import TestClient

from Siddharth import store
from Siddharth.api import app
from Siddharth.app.repositories import sources as source_repo


def account(handle):
    client = TestClient(app)
    response = client.post(
        "/api/v1/account/signup",
        json={"handle": handle, "password": "local-test-account-123"},
    )
    assert response.status_code == 201, response.text
    return client


def member(owner, base, handle, role):
    client = account(handle)
    invite = owner.post(base + "/team/invite", json={"handle": handle, "role": role})
    assert invite.is_success, invite.text
    joined = client.post("/api/v1/account/join", json=invite.json())
    assert joined.is_success, joined.text
    return client


@pytest.fixture
def workspace(monkeypatch):
    monkeypatch.setenv("BRIEFREADY_MODE", "team")
    owner = account("owner")
    project = owner.post(
        "/api/projects", json={"source": "A modern shop with customer accounts."}
    ).json()
    return owner, project, f"/api/v1/projects/{project['token']}/studio"


def current(client, project):
    return client.get("/api/projects/" + project["token"]).json()


def first_open(project):
    key = next(entry for entry in project["queue"] if entry != "accounts")
    row = next(entry for entry in project["rows"] if entry["id"] == key)
    return key, row, (row["choices"][0] if row["choices"] else "Registered customers only")


def confirm_owner(owner, project, key, answer):
    response = owner.put(
        f"/api/projects/{project['token']}/{key}",
        json={"answer": answer, "origin": "Human approval", "revision": project["revision"]},
    )
    assert response.is_success, response.text
    return response.json()


def command(client, project, action, *, key="", value="", fields=None):
    return client.post(
        f"/api/projects/{project['token']}/work/{action}",
        json={
            "revision": project["revision"],
            "key": key,
            "value": value,
            "fields": fields or {},
        },
    )


# ---------------------------------------------------------------- approval paths


def test_editor_cannot_confirm_through_generic_requirement_command(workspace):
    owner, project, base = workspace
    key, row, answer = first_open(project)
    editor = member(owner, base, "writer", "Editor")
    blocked = command(
        editor,
        project,
        "requirement",
        key=key,
        fields={"lifecycle": "Confirmed", "answer": answer},
    )
    assert blocked.status_code == 403, blocked.text
    assert next(e for e in current(owner, project)["rows"] if e["id"] == key)[
        "lifecycle"
    ] != "Confirmed"

    allowed = command(
        owner,
        project,
        "requirement",
        key=key,
        fields={"lifecycle": "Confirmed", "answer": answer},
    )
    assert allowed.is_success, allowed.text
    updated = next(e for e in allowed.json()["rows"] if e["id"] == key)
    assert updated["lifecycle"] == "Confirmed"
    assert updated["status"] == "confirmed"


def test_editor_cannot_confirm_a_stakeholder_response(workspace):
    owner, project, base = workspace
    editor = member(owner, base, "writer", "Editor")
    reviewer = member(owner, base, "checker", "Reviewer")

    interpreted = command(editor, project, "interpret", value="Export invoices as PDFs.")
    assert interpreted.is_success, interpreted.text
    project = interpreted.json()
    proposal = next(e for e in project["records"] if e["kind"] == "Response")

    blocked = command(
        editor, project, "review", key=proposal["id"], fields={"state": "Confirmed"}
    )
    assert blocked.status_code == 403, blocked.text

    approved = command(
        reviewer, project, "review", key=proposal["id"], fields={"state": "Confirmed"}
    )
    assert approved.is_success, approved.text
    row = next(r for r in approved.json()["rows"] if r.get("answer") == proposal["title"])
    assert row["lifecycle"] == "Confirmed"
    assert row["status"] == "confirmed"


def test_editing_confirmed_wording_never_retains_approval(workspace):
    owner, project, _base = workspace
    key, _row, answer = first_open(project)
    project = confirm_owner(owner, project, key, answer)
    edited = command(
        owner,
        project,
        "requirement",
        key=key,
        fields={"answer": answer + " for registered customers."},
    )
    assert edited.is_success, edited.text
    row = next(e for e in edited.json()["rows"] if e["id"] == key)
    assert row["lifecycle"] == "Unreviewed"
    assert row["status"] != "confirmed"


def test_snapshot_restore_creates_an_unapproved_working_copy(workspace):
    owner, project, _base = workspace
    key, _row, answer = first_open(project)
    project = confirm_owner(owner, project, key, answer)
    snap = command(owner, project, "snapshot", value="approved baseline")
    assert snap.is_success, snap.text
    snapshots = owner.get(
        f"/api/projects/{project['token']}/work/history"
    ).json()["snapshots"]
    snapshot_id = snapshots[0]["id"]

    # Change approved wording, which must demote it, then restore the approved snapshot.
    current_project = current(owner, project)
    changed = command(
        owner,
        current_project,
        "requirement",
        key=key,
        fields={"answer": answer + " with a reviewed exception."},
    )
    assert changed.is_success, changed.text
    restored = command(owner, changed.json(), "restore", key=str(snapshot_id))
    assert restored.is_success, restored.text
    row = next(e for e in restored.json()["rows"] if e["id"] == key)
    assert row["lifecycle"] == "Unreviewed"
    assert row["decisionOrigin"].startswith("Restored snapshot")


# ---------------------------------------------------------------- atomicity


def test_refinement_failure_leaves_no_wording_or_revision(workspace, monkeypatch):
    owner, project, base = workspace
    key, _row, answer = first_open(project)
    project = confirm_owner(owner, project, key, answer)
    before = current(owner, project)
    revision_before = before["revision"]

    def explode(*_args, **_kwargs):
        raise RuntimeError("simulated persistence failure")

    monkeypatch.setattr("Siddharth.store.save", explode)
    client = TestClient(
        app, cookies=owner.cookies, raise_server_exceptions=False
    )
    failed = client.post(
        base + f"/requirements/{key}/refinements/apply",
        json={
            "text": answer + " within 2 seconds.",
            "changes": [],
            "revision": before["revision"],
        },
    )
    assert failed.status_code == 500
    after = current(owner, project)
    row = next(e for e in after["rows"] if e["id"] == key)
    assert row["answer"] == answer
    assert after["revision"] == revision_before
    items = owner.get(base).json()["items"]
    assert not any(item["kind"] == "Requirement revision" for item in items)


def test_approval_failure_rolls_back_requirement_and_revision(workspace, monkeypatch):
    owner, project, base = workspace
    key, _row, answer = first_open(project)
    project = confirm_owner(owner, project, key, answer)
    text = answer + " within 2 seconds."
    applied = owner.post(
        base + f"/requirements/{key}/refinements/apply",
        json={"text": text, "changes": [], "revision": project["revision"]},
    )
    assert applied.is_success, applied.text
    project = current(owner, project)

    def explode(*_args, **_kwargs):
        raise RuntimeError("simulated notice failure")

    monkeypatch.setattr("Siddharth.app.repositories.workspace.notify_stale", explode)
    client = TestClient(
        app, cookies=owner.cookies, raise_server_exceptions=False
    )
    failed = client.put(
        f"/api/projects/{project['token']}/{key}",
        json={"answer": text, "origin": "Human approval", "revision": project["revision"]},
    )
    assert failed.status_code == 500
    after = current(owner, project)
    row = next(e for e in after["rows"] if e["id"] == key)
    assert row["lifecycle"] == "Unreviewed"
    assert row["answer"] == text
    items = owner.get(base).json()["items"]
    revision = next(item for item in items if item["kind"] == "Requirement revision")
    assert revision["status"] == "submitted"


def test_generic_revision_review_approves_the_exact_requirement(workspace):
    owner, project, base = workspace
    key, _row, answer = first_open(project)
    project = confirm_owner(owner, project, key, answer)
    editor = member(owner, base, "writer", "Editor")
    reviewer = member(owner, base, "checker", "Reviewer")
    text = answer + " within 2 seconds."
    applied = editor.post(
        base + f"/requirements/{key}/refinements/apply",
        json={"text": text, "changes": [], "revision": project["revision"]},
    )
    assert applied.is_success, applied.text
    revision_id = applied.json()["revision"]

    items = owner.get(base).json()["items"]
    record = next(item for item in items if item["id"] == revision_id)
    blocked = reviewer.post(
        base + f"/items/{revision_id}/review",
        json={"version": record["version"], "state": "approved", "rationale": "Reviewed."},
    )
    assert blocked.is_success, blocked.text
    row = next(e for e in current(owner, project)["rows"] if e["id"] == key)
    assert row["lifecycle"] == "Confirmed" and row["answer"] == text
    items = owner.get(base).json()["items"]
    assert next(item for item in items if item["id"] == revision_id)["status"] == "approved"


# ---------------------------------------------------------------- evidence identity


def test_historical_citation_resolves_after_retry(workspace):
    owner, project, _base = workspace
    source = f"/api/v1/projects/{project['token']}/sources"
    uploaded = owner.post(
        source,
        params={"filename": "brief.txt"},
        content=b"Customers must confirm the address. Refunds within 30 days.",
    ).json()
    sid, vid = uploaded["source"]["id"], uploaded["version"]["id"]
    first = owner.get(source + f"/{sid}/versions/{vid}/extractions").json()["attempts"][0]
    segment = owner.get(source + f"/{sid}/versions/{vid}/segments?limit=1").json()[
        "segments"
    ][0]
    requirement = next(
        entry for entry in project["queue"] if entry != "accounts"
    )

    citations = f"/api/v1/projects/{project['token']}/studio/citations"
    cited = owner.post(
        citations,
        json={
            "requirement": requirement,
            "source": sid,
            "version": vid,
            "segment": segment["id"],
            "quote": segment["text"],
            "start": segment["start"],
            "end": segment["end"],
        },
    )
    assert cited.is_success, cited.text
    assert cited.json()["body"]["evidence"][0]["extraction"] == first["id"]

    retried = owner.post(source + f"/{sid}/versions/{vid}/retry")
    assert retried.is_success, retried.text
    preferred = owner.get(source + f"/{sid}/versions/{vid}/extractions").json()[
        "preferred"
    ]
    assert preferred != first["id"]

    # No extraction id: the segment's own extraction is authoritative, not the preferred one.
    resolved = owner.post(
        source + f"/{sid}/evidence",
        json={
            "version_id": vid,
            "segment_id": segment["id"],
            "quote": segment["text"],
            "start": segment["start"],
            "end": segment["end"],
        },
    )
    assert resolved.is_success, resolved.text
    assert resolved.json()["evidence"]["extraction"] == first["id"]

    explicit = owner.post(
        source + f"/{sid}/evidence",
        json={
            "version_id": vid,
            "extraction_id": first["id"],
            "quote": segment["text"],
            "start": segment["start"],
            "end": segment["end"],
        },
    )
    assert explicit.is_success, explicit.text
    assert explicit.json()["evidence"]["extraction"] == first["id"]

    historical = owner.get(
        source + f"/{sid}/versions/{vid}/extractions/{first['id']}/segments"
    )
    assert historical.is_success and historical.json()["segments"]
    assert owner.get(
        source + f"/{sid}/versions/{vid}/extractions/{first['id']}/text"
    ).json()["extraction"] == first["id"]

    report = owner.get(
        f"/api/v1/projects/{project['token']}/studio/traceability"
    ).json()
    entry = next(row for row in report["requirements"] if row["id"] == requirement)
    assert entry["valid_citations"] == 1 and entry["unresolved_citations"] == 0


def test_wrong_offsets_are_rejected_even_when_the_quote_appears_elsewhere(workspace):
    owner, project, _base = workspace
    source = f"/api/v1/projects/{project['token']}/sources"
    uploaded = owner.post(
        source,
        params={"filename": "brief.txt"},
        content=b"Alpha must work. Beta must work.",
    ).json()
    sid, vid = uploaded["source"]["id"], uploaded["version"]["id"]
    segments = owner.get(source + f"/{sid}/versions/{vid}/segments").json()["segments"]
    quote = "must work"
    second = next(segment for segment in segments if segment["text"].endswith("Beta must work."))
    bad = owner.post(
        source + f"/{sid}/evidence",
        json={
            "version_id": vid,
            "quote": quote,
            "start": second["start"],
            "end": second["start"] + len(quote),
        },
    )
    assert bad.status_code == 422
    assert bad.json()["code"] == "quote_mismatch"


# ---------------------------------------------------------------- preferred attempt


def test_empty_attempt_does_not_replace_a_usable_extraction(workspace):
    owner, project, _base = workspace
    source = f"/api/v1/projects/{project['token']}/sources"
    uploaded = owner.post(
        source, params={"filename": "brief.txt"}, content=b"Customers must confirm."
    ).json()
    vid = uploaded["version"]["id"]
    usable = uploaded["version"]["extraction"]["id"]
    with store.db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        source_repo.create_extraction(
            conn,
            version_id=vid,
            extractor="test",
            extractor_version="1",
            status="empty",
            text="",
            meta={},
            warnings=[],
        )
        preferred = source_repo.current_extraction(conn, vid)
    assert preferred["id"] == usable
    assert preferred["status"] in ("ok", "warning")


def test_failed_new_version_does_not_become_the_source_head(workspace, monkeypatch):
    owner, project, _base = workspace
    from Siddharth.app.services import sources as service
    from Siddharth.app.sources import ExtractionError

    source = f"/api/v1/projects/{project['token']}/sources"
    first = owner.post(
        source, params={"filename": "brief.txt"}, content=b"Customers must confirm."
    ).json()
    sid = first["source"]["id"]

    def refuse(*_args, **_kwargs):
        raise ExtractionError("corrupt", "simulated failure")

    monkeypatch.setattr(service, "extract", refuse)
    second = owner.post(
        source,
        params={"filename": "brief-v2.txt", "version_of": sid},
        content=b"Customers must confirm the delivery address.",
    ).json()
    assert second["version"]["status"] == "failed"
    assert second["version"]["usable"] is False
    detail = owner.get(source + f"/{sid}").json()
    assert detail["source"]["current_version_id"] == first["version"]["id"]
