"""Phase 5 collaboration: threaded discussion, supersession, change requests, stale notices.

Every case drives the real HTTP surface on an isolated database. Nothing here asserts against a
mock: the point of the phase is that permissions, attribution and version history agree with each
other, which only the integrated path can show.
"""

import json

import pytest
from fastapi.testclient import TestClient
from Siddharth.api import app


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
    base = f"/api/v1/projects/{project['token']}/studio"
    return owner, project, base


def member(owner, base, handle, role):
    joined = account(handle)
    invite = post(owner, base + "/team/invite", {"handle": handle, "role": role})
    post(joined, "/api/v1/account/join", invite)
    return joined


def approve(owner, base, key, replaces=""):
    post(
        owner,
        base + "/items/" + key + "/review",
        {"version": 1, "state": "submitted", "rationale": "Ready for review"},
    )
    body = {"version": 2, "state": "approved", "rationale": "Agreed"}
    if replaces:
        body["replaces"] = replaces
    return post(owner, base + "/items/" + key + "/review", body)


def test_comment_threads_carry_author_and_resolve(workspace):
    owner, p, base = workspace
    record = post(
        owner,
        base + "/notes",
        {"kind": "Objective", "title": "Checkout", "detail": "Reduce checkout time"},
    )
    thread = post(
        owner,
        base + "/comments",
        {"title": "Which customers?", "detail": "Guest or registered?", "target": record["id"]},
    )
    reply = post(
        owner,
        base + "/comments",
        {
            "title": "Registered only",
            "detail": "Accounts are required.",
            "target": record["id"],
            "parent": thread["id"],
        },
    )
    assert reply["body"]["parent"] == thread["id"]

    board = owner.get(base).json()
    comments = {i["id"]: i for i in board["items"] if i["kind"] == "Comment"}
    assert comments[thread["id"]]["author"] == "owner"
    assert comments[reply["id"]]["body"]["parent"] == thread["id"]

    # A resolved thread accepts no new replies.
    resolved = post(
        owner,
        base + "/items/" + thread["id"] + "/review",
        {"version": 1, "state": "resolved", "rationale": "Answered by the reply"},
    )
    assert resolved["status"] == "resolved"
    assert (
        owner.post(
            base + "/comments",
            json={
                "title": "Late thought",
                "detail": "One more question",
                "target": record["id"],
                "parent": thread["id"],
            },
        ).status_code
        == 409
    )


def test_comment_rejects_reply_to_non_comment_and_foreign_project(workspace):
    owner, p, base = workspace
    record = post(
        owner,
        base + "/notes",
        {"kind": "Objective", "title": "Checkout", "detail": "Reduce checkout time"},
    )
    assert (
        owner.post(
            base + "/comments",
            json={"title": "Reply", "detail": "Wrong parent", "target": record["id"], "parent": record["id"]},
        ).status_code
        == 422
    )
    other = owner.post("/api/projects", json={"source": "A separate project."}).json()
    other_base = f"/api/v1/projects/{other['token']}/studio"
    other_record = post(
        owner,
        other_base + "/notes",
        {"kind": "Objective", "title": "Elsewhere", "detail": "Different project"},
    )
    foreign = post(
        owner,
        other_base + "/comments",
        {"title": "Elsewhere", "detail": "Different project", "target": other_record["id"]},
    )
    assert (
        owner.post(
            base + "/comments",
            json={
                "title": "Cross-project reply",
                "detail": "Must not resolve",
                "target": record["id"],
                "parent": foreign["id"],
            },
        ).status_code
        == 404
    )


def test_reviewer_resolves_but_viewer_cannot(workspace):
    owner, p, base = workspace
    record = post(
        owner,
        base + "/notes",
        {"kind": "Objective", "title": "Checkout", "detail": "Reduce checkout time"},
    )
    thread = post(
        owner,
        base + "/comments",
        {"title": "Scope", "detail": "Which fields?", "target": record["id"]},
    )
    viewer = member(owner, base, "reader", "Viewer")
    assert (
        viewer.post(
            base + "/items/" + thread["id"] + "/review",
            json={"version": 1, "state": "resolved", "rationale": "Looks done"},
        ).status_code
        == 403
    )
    reviewer = member(owner, base, "approver", "Reviewer")
    assert (
        reviewer.post(
            base + "/items/" + thread["id"] + "/review",
            json={"version": 1, "state": "resolved", "rationale": "Answered in the thread"},
        ).is_success
    )


def test_supersession_is_atomic_and_requires_reviewer(workspace):
    owner, p, base = workspace
    first = post(
        owner,
        base + "/notes",
        {
            "kind": "Decision",
            "title": "Payments",
            "detail": "Use Stripe",
            "alternatives": "Adyen was rejected on integration cost.",
        },
    )
    assert first["body"]["alternatives"].startswith("Adyen")
    approve(owner, base, first["id"])

    second = post(
        owner, base + "/notes", {"kind": "Decision", "title": "Payments", "detail": "Use Adyen"}
    )
    updated = approve(owner, base, second["id"], replaces=first["id"])
    assert updated["status"] == "approved"
    assert updated["body"]["review"]["replaces"] == first["id"]

    old = next(
        version
        for version in owner.get(base + "/items/" + first["id"] + "/versions").json()
        if version["version"] == 4
    )
    assert old["status"] == "superseded"
    assert old["body"]["superseded_by"] == second["id"]

    # Superseding needs an approved predecessor, so drafting cannot retire approved work.
    third = post(
        owner, base + "/notes", {"kind": "Decision", "title": "Payments", "detail": "Use Paypal"}
    )
    assert (
        owner.post(
            base + "/items/" + third["id"] + "/review",
            json={
                "version": 1,
                "state": "approved",
                "rationale": "Skip review",
                "replaces": second["id"],
            },
        ).status_code
        == 409
    )
    editor = member(owner, base, "writer", "Editor")
    post(
        owner,
        base + "/items/" + third["id"] + "/review",
        {"version": 1, "state": "submitted", "rationale": "Ready to assess"},
    )
    assert (
        editor.post(
            base + "/items/" + third["id"] + "/review",
            json={"version": 2, "state": "approved", "rationale": "Editor approval"},
        ).status_code
        == 403
    )


def test_change_request_records_impact_without_touching_the_baseline(workspace):
    owner, p, base = workspace
    requirement = p["rows"][0]["id"]
    task = post(
        owner,
        base + "/notes",
        {
            "kind": "Task",
            "requirement": requirement,
            "title": "Draft fields",
            "detail": "Confirm which fields are required",
        },
    )
    before = owner.get("/api/projects/" + p["token"]).json()["revision"]
    change = post(
        owner,
        base + "/change-requests",
        {
            "title": "Add gift receipts",
            "detail": "Stakeholders want receipts that hide prices.",
            "requirements": [requirement],
            "schedule_impact": "Three additional days",
            "cost_impact": "One design review",
            "risks": "Receipt template may not support a second layout",
            "approvals": "Owner and store manager",
        },
    )
    assert change["status"] == "submitted"
    assert change["body"]["impact"]["requirements"][0]["id"] == requirement
    assert task["id"] in {r["id"] for r in change["body"]["impact"]["records"]}
    assert owner.get("/api/projects/" + p["token"]).json()["revision"] == before
    assert (
        owner.post(
            base + "/change-requests",
            json={
                "title": "Unknown scope",
                "detail": "Names a requirement that does not exist",
                "requirements": ["not-a-requirement"],
            },
        ).status_code
        in (404, 422)
    )


def test_new_source_version_notifies_about_stale_documents(workspace):
    owner, p, base = workspace
    source = base.removesuffix("/studio") + "/sources"
    requirement = p["rows"][0]["id"]
    first = owner.post(
        source,
        params={"filename": "policy.txt"},
        content=b"Customers must confirm their shipping address before checkout.",
    ).json()["source"]["id"]
    post(
        owner,
        base + "/artifacts",
        {"title": "Scope", "kind": "Requirements specification", "requirements": [requirement]},
    )
    assert not owner.get(base).json()["notices"]

    for revision in (
        b"Customers must confirm their shipping address before paying.",
        b"Customers may confirm their shipping address after checkout.",
    ):
        uploaded = owner.post(
            source, params={"filename": "policy.txt", "version_of": first}, content=revision
        )
        assert uploaded.status_code == 201, uploaded.text

    notices = owner.get(base).json()["notices"]
    stale = [n for n in notices if "Inputs changed" in n["message"]]
    # One notice remains while unread: the same document is stale for the same reason.
    assert len(stale) == 1
    timeline = [row["action"] for row in owner.get(base).json()["activity"]]
    assert "Source uploaded" in timeline
    assert "Source revised to v2" in timeline


def test_stakeholder_and_meeting_details_persist(workspace):
    owner, p, base = workspace
    stakeholder = post(
        owner,
        base + "/notes",
        {
            "kind": "Stakeholder",
            "title": "Priya",
            "detail": "Store operations",
            "organization_role": "Head of retail",
            "project_role": "Decision maker",
            "authority": "Approves checkout policy",
            "contact": "priya@example.invalid",
            "reviews": "Checkout flow, returns policy",
        },
    )
    assert stakeholder["body"]["project_role"] == "Decision maker"
    assert stakeholder["body"]["contact"] == "priya@example.invalid"
    meeting = post(
        owner,
        base + "/notes",
        {
            "kind": "Meeting",
            "title": "Kickoff",
            "detail": "Notes from the first review",
            "meeting_date": "2027-01-05",
            "participants": "Priya, owner",
            "agenda": "Scope and checkout",
            "decisions": "Guest checkout excluded",
            "questions": "Who owns returns?",
            "actions": "Priya to confirm returns by Friday",
        },
    )
    assert meeting["body"]["decisions"] == "Guest checkout excluded"
    assert meeting["body"]["questions"] == "Who owns returns?"
