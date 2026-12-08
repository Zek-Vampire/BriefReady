"""Phase 5.5 P0 regressions: refinement approval, capability policy, provenance, scheduling."""

import pytest
from fastapi.testclient import TestClient
from Siddharth import store
from Siddharth.api import app
from Siddharth.app.services import delivery


def account(handle):
    client = TestClient(app)
    response = client.post(
        "/api/v1/account/signup",
        json={"handle": handle, "password": "local-test-account-123"},
    )
    assert response.status_code == 201, response.text
    return client


def post(client, path, body):
    response = client.post(path, json=body)
    assert response.is_success, response.text
    return response.json()


@pytest.fixture
def workspace(monkeypatch):
    monkeypatch.setenv("BRIEFREADY_MODE", "team")
    owner = account("owner")
    project = owner.post(
        "/api/projects", json={"source": "A modern shop with customer accounts."}
    ).json()
    return owner, project, f"/api/v1/projects/{project['token']}/studio"


def member(owner, base, handle, role):
    client = account(handle)
    invite = post(owner, base + "/team/invite", {"handle": handle, "role": role})
    assert client.post("/api/v1/account/join", json=invite).is_success
    return client


def confirmed_row(client, project):
    """Approve a free-text decision so refinement has an approved wording to preserve.

    The ``accounts`` decision is a closed choice list, which the legacy endpoint validates
    separately; it is not a useful target for arbitrary refined wording.
    """
    key = next(entry for entry in project["queue"] if entry != "accounts")
    row = next(entry for entry in project["rows"] if entry["id"] == key)
    if not row["answer"]:
        answer = row["choices"][0] if row["choices"] else "Registered customers only"
        approved = client.put(
            f"/api/projects/{project['token']}/{key}",
            json={
                "answer": answer,
                "origin": "Human approval",
                "revision": project["revision"],
            },
        )
        assert approved.is_success, approved.text
    current = client.get("/api/projects/" + project["token"]).json()
    return current, key, next(entry for entry in current["rows"] if entry["id"] == key)


def apply_text(client, project, base, key, text, revision=None):
    return client.post(
        base + f"/requirements/{key}/refinements/apply",
        json={
            "text": text,
            "changes": [{"kind": "clarification", "before": "", "after": text}],
            "revision": project["revision"] if revision is None else revision,
        },
    )


# ------------------------------------------------------------ refinement revisions


def test_refinement_creates_an_unapproved_revision_and_keeps_history(workspace):
    owner, project, base = workspace
    project, key, row = confirmed_row(owner, project)
    previous = row["answer"]
    applied = apply_text(
        owner, project, base, key, previous.rstrip(".") + " for registered customers."
    )
    assert applied.is_success, applied.text
    body = applied.json()
    assert body["lifecycle"] == "Unreviewed"
    assert body["previous"] == previous

    current = owner.get("/api/projects/" + project["token"]).json()
    refined = next(entry for entry in current["rows"] if entry["id"] == key)
    assert refined["lifecycle"] == "Unreviewed"
    assert refined["refinement"]["previous"] == previous
    assert refined["decisionOrigin"] == "Refinement proposal"

    # Reloading is reading the same persisted state, not a transient toast.
    again = owner.get("/api/projects/" + project["token"]).json()
    assert next(e for e in again["rows"] if e["id"] == key)["lifecycle"] == "Unreviewed"

    items = owner.get(base).json()["items"]
    revision = next(item for item in items if item["kind"] == "Requirement revision")
    assert revision["status"] == "submitted"
    assert revision["body"]["previous"]["answer"] == previous
    assert revision["body"]["proposed"] == refined["answer"]
    assert revision["body"]["source_revision"] == project["revision"]
    assert revision["body"]["unresolved"] == []


def test_unresolved_placeholders_block_approval(workspace):
    owner, project, base = workspace
    project, key, _row = confirmed_row(owner, project)
    applied = apply_text(
        owner, project, base, key, "The system must respond within [X ms]."
    )
    assert applied.is_success
    assert applied.json()["unresolved"] == ["[X ms]"]
    current = owner.get("/api/projects/" + project["token"]).json()
    reviewed = current["rows"]
    assert next(e for e in reviewed if e["id"] == key)["lifecycle"] == "Unreviewed"
    blocked = owner.put(
        f"/api/projects/{project['token']}/{key}",
        json={"answer": "The system must respond within [X ms].", "origin": "Human approval", "revision": current["revision"]},
    )
    assert blocked.status_code == 422
    assert "X ms" in blocked.json()["detail"]


def test_stale_revision_cannot_apply(workspace):
    owner, project, base = workspace
    project, key, _row = confirmed_row(owner, project)
    stale = apply_text(owner, project, base, key, "Reworded.", revision=project["revision"] + 5)
    assert stale.status_code == 409


# ------------------------------------------------------------ capability policy


def test_only_owner_or_reviewer_can_approve_a_legacy_requirement(workspace):
    owner, project, base = workspace
    key = project["queue"][0]
    row = next(entry for entry in project["rows"] if entry["id"] == key)
    answer = row["choices"][0] if row["choices"] else "Registered customers only"
    current = owner.get("/api/projects/" + project["token"]).json()
    legacy = f"/api/projects/{project['token']}/{key}"

    editor = member(owner, base, "writer", "Editor")
    viewer = member(owner, base, "reader", "Viewer")
    reviewer = member(owner, base, "checker", "Reviewer")
    payload = {"answer": answer, "origin": "Human approval", "revision": current["revision"]}
    assert editor.put(legacy, json=payload).status_code == 403
    assert viewer.put(legacy, json=payload).status_code == 403

    approved = reviewer.put(legacy, json=payload)
    assert approved.is_success, approved.text
    assert next(e for e in approved.json()["rows"] if e["id"] == key)["lifecycle"] == "Confirmed"


def test_refined_revision_is_approved_only_by_a_reviewer(workspace):
    owner, project, base = workspace
    project, key, row = confirmed_row(owner, project)
    editor = member(owner, base, "writer", "Editor")
    reviewer = member(owner, base, "checker", "Reviewer")
    text = row["answer"].rstrip(".") + " within 2 seconds."
    assert apply_text(editor, project, base, key, text).is_success

    current = owner.get("/api/projects/" + project["token"]).json()
    payload = {"answer": text, "origin": "Human approval", "revision": current["revision"]}
    assert editor.put(f"/api/projects/{project['token']}/{key}", json=payload).status_code == 403
    approved = reviewer.put(f"/api/projects/{project['token']}/{key}", json=payload)
    assert approved.is_success, approved.text
    assert next(e for e in approved.json()["rows"] if e["id"] == key)["lifecycle"] == "Confirmed"

    items = owner.get(base).json()["items"]
    revision = next(item for item in items if item["kind"] == "Requirement revision")
    assert revision["status"] == "approved"
    # The review names the version it examined; approval writes the next version.
    assert revision["body"]["review"]["version"] == 1
    assert revision["version"] == 2


# ------------------------------------------------------------ extraction provenance


def test_retry_appends_an_extraction_and_keeps_old_segments(workspace):
    owner, project, base = workspace
    source = f"/api/v1/projects/{project['token']}/sources"
    uploaded = owner.post(
        source,
        params={"filename": "brief.txt"},
        content=b"Customers must confirm the address. Refunds within 30 days.",
    ).json()
    sid = uploaded["source"]["id"]
    vid = uploaded["version"]["id"]
    first = owner.get(source + f"/{sid}/versions/{vid}/extractions").json()
    first_id = first["attempts"][0]["id"]
    segment = owner.get(source + f"/{sid}/versions/{vid}/segments?limit=1").json()["segments"][0]

    retried = owner.post(source + f"/{sid}/versions/{vid}/retry")
    assert retried.is_success, retried.text
    history = owner.get(source + f"/{sid}/versions/{vid}/extractions").json()
    ids = [attempt["id"] for attempt in history["attempts"]]
    assert first_id in ids and len(ids) == 2
    assert history["preferred"] != first_id

    with store.db() as conn:
        kept = conn.execute(
            "SELECT extraction,text FROM source_segments WHERE id=?", (segment["id"],)
        ).fetchone()
    assert kept["extraction"] == first_id
    assert kept["text"] == segment["text"]


def test_failed_retry_preserves_the_last_usable_extraction(workspace, monkeypatch):
    from Siddharth.app.services import sources as service
    from Siddharth.app.sources import ExtractionError

    owner, project, base = workspace
    source = f"/api/v1/projects/{project['token']}/sources"
    uploaded = owner.post(
        source,
        params={"filename": "brief.txt"},
        content=b"Customers must confirm the address.",
    ).json()
    sid = uploaded["source"]["id"]
    vid = uploaded["version"]["id"]
    preferred = uploaded["version"]["extraction"]["id"]

    def refuse(*_args, **_kwargs):
        raise ExtractionError("unsupported", "The file could not be read.")

    monkeypatch.setattr(service, "extract", refuse)
    failed = owner.post(source + f"/{sid}/versions/{vid}/retry")
    assert failed.is_success, failed.text
    body = failed.json()["version"]
    assert body["status"] == "failed"
    assert body["usable"] is True
    assert body["extraction"]["id"] == preferred
    assert owner.get(source + f"/{sid}/versions/{vid}/segments").json()["segments"]


# ------------------------------------------------------------ scheduling


def estimate(req, title, hours, assignee):
    return {
        "requirement": req,
        "title": title,
        "hours": hours,
        "labor_cost": 0,
        "currency": "INR",
        "assignee": assignee,
    }


def model(**overrides):
    body = {
        "title": "Plan",
        "estimates": [],
        "hours_per_day": 4,
        "start": "2027-01-01",
        "extra_cost": 0,
        "contingency_pct": 0,
        "assumption": "One pool per assignee",
    }
    body.update(overrides)
    return delivery.Scenario.model_validate(body)


def test_total_float_is_not_project_finish_minus_task_finish():
    rows = {
        "a": {"title": "A", "parent": None},
        "b": {"title": "B", "parent": "a"},
        "c": {"title": "C", "parent": None},
    }
    estimates = {
        "a": estimate("a", "A", 4, "Dev"),
        "b": estimate("b", "B", 4, "Dev2"),
        "c": estimate("c", "C", 16, "Dev3"),
    }
    result = delivery.scenario(model(estimates=["a", "b", "c"]), estimates, rows)
    # A ends on day 1 and the plan ends on day 4; its float is 2, not 3, because B
    # cannot start until A finishes.
    assert result["schedule"]["a"]["total_float_days"] == 2
    assert result["schedule"]["b"]["total_float_days"] == 2
    assert result["schedule"]["c"]["total_float_days"] == 0
    assert result["dependency_critical_path"] == ["c"]


def test_excluded_prerequisite_never_crashes_the_chain():
    rows = {
        "x": {"title": "Vendor contract", "parent": None},
        "a": {"title": "A", "parent": "x"},
    }
    estimates = {"a": estimate("a", "A", 8, "Dev")}
    result = delivery.scenario(
        model(estimates=["a"], external={"x": "blocking"}), estimates, rows
    )
    assert result["blocked"] is True and result["provisional"] is True
    assert result["external_prerequisites"] == [
        {"requirement": "x", "title": "Vendor contract", "status": "blocking"}
    ]
    assert result["critical_path"] == ["a"]

    undeclared = delivery.scenario(model(estimates=["a"]), estimates, rows)
    assert undeclared["provisional"] is True and undeclared["blocked"] is False


def test_unknown_prerequisite_is_a_structured_error():
    rows = {"a": {"title": "A", "parent": "ghost"}}
    estimates = {"a": estimate("a", "A", 8, "Dev")}
    with pytest.raises(ValueError, match="Unknown prerequisite"):
        delivery.scenario(model(estimates=["a"]), estimates, rows)
