"""Exercise the real account, project, source and workbench routes on isolated storage."""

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
    assert "HttpOnly" in response.headers["set-cookie"]
    return client


@pytest.fixture
def workspace(monkeypatch):
    monkeypatch.setenv("BRIEFREADY_MODE", "team")
    owner = account("owner")
    project = owner.post(
        "/api/projects", json={"source": "A modern shop with customer accounts."}
    ).json()
    base = f"/api/v1/projects/{project['token']}/studio"
    return owner, project, base


def post(client, path, body):
    response = client.post(path, json=body)
    assert response.is_success, response.text
    return response.json()


@pytest.mark.parametrize("role", ["Reviewer", "Editor", "Viewer"])
def test_membership_review_and_revocation(workspace, role):
    owner, p, base = workspace
    member = account("collaborator")
    anon = TestClient(app)
    assert anon.get(base).status_code == 401
    assert member.get("/api/projects/" + p["token"]).status_code == 404
    invite = post(
        owner, base + "/team/invite", {"handle": "collaborator", "role": role}
    )
    post(member, "/api/v1/account/join", invite)
    assert member.post("/api/v1/account/join", json=invite).status_code == 404
    assert member.get(base).json()["role"] == role
    assert (
        member.post(
            base + "/team/invite", json={"role": "Viewer", "handle": "owner"}
        ).status_code
        == 403
    )
    objective = {
        "kind": "Objective",
        "title": "Checkout",
        "detail": "Reduce checkout time",
        "metric": "Order duration",
    }
    item = post(owner, base + "/notes", objective)
    assert member.post(base + "/notes", json=objective).status_code == (
        200 if role == "Editor" else 403
    )
    review = base + "/items/" + item["id"] + "/review"
    post(
        owner,
        review,
        {"version": 1, "state": "submitted", "rationale": "Ready to assess"},
    )
    response = member.post(
        review, json={"version": 2, "state": "approved", "rationale": "Meets the goal"}
    )
    assert response.status_code == (200 if role == "Reviewer" else 403)
    if role == "Reviewer":
        assert (
            owner.put(
                base + "/items/" + item["id"], json={"version": 1, "text": "New goal"}
            ).status_code
            == 409
        )
        assert (
            owner.put(
                base + "/items/" + item["id"], json={"version": 3, "text": "New goal"}
            ).json()["status"]
            == "draft"
        )
        assert len(member.get(base + "/items/" + item["id"] + "/versions").json()) == 4
        post(
            member,
            base + "/comments",
            {"title": "Scope", "detail": "Which customers?", "target": item["id"]},
        )
        post(
            member,
            base + "/change-requests",
            {"title": "Clarify", "detail": "Clarify the segment", "target": item["id"]},
        )
        notices = owner.get(base).json()["notices"]
        post(owner, base + f"/notifications/{notices[0]['id']}/read", {})
    uid = member.get("/api/v1/account/session").json()["user"]["id"]
    assert owner.delete(base + "/team/members/" + uid).is_success
    assert member.get(base).status_code == 404
    assert member.get("/api/v1/account/projects").json() == []
    post(owner, "/api/v1/account/signout", {})
    assert owner.get(base).status_code == 401


def test_sources_estimate_artifact_and_stale_review(workspace):
    owner, p, base = workspace
    src = base.removesuffix("/studio") + "/sources"

    def upload(content, **options):
        response = owner.post(
            src, params={"filename": "policy.txt", **options}, content=content
        )
        assert response.status_code == 201, response.text
        return response.json()["source"]["id"]

    text = "Customers must confirm their shipping address before checkout."
    one = upload(text)
    assert one != upload(text, distinct=True)
    assert post(owner, base + "/compare", {})["created"] >= 1
    assert post(owner, base + "/compare", {})["created"] == 0
    comparison = owner.get(base).json()["items"][0]
    for ref in comparison["body"]["evidence"]:
        post(
            owner,
            src + "/" + ref["source"] + "/evidence",
            {
                "version_id": ref["version"],
                "quote": ref["quote"],
                "start": ref["start"],
                "end": ref["end"],
            },
        )
    req = p["rows"][0]["id"]
    estimate = post(
        owner,
        base + "/estimates",
        dict(
            title="Checkout",
            requirement=req,
            low=4,
            likely=8,
            high=12,
            rate=100,
            currency="INR",
            assumption="One engineer",
        ),
    )
    assert estimate["body"]["hours"] == 8
    scenario = post(
        owner,
        base + "/scenarios",
        dict(
            title="First sprint",
            estimates=[estimate["id"]],
            hours_per_day=4,
            start="2027-01-01",
            extra_cost=100,
            contingency_pct=10,
            assumption="Calendar days",
        ),
    )
    assert (scenario["body"]["duration_days"], scenario["body"]["total"]) == (2, 990)
    doc = post(
        owner,
        base + "/artifacts",
        dict(title="Scope", kind="Requirements specification", requirements=[req]),
    )
    uri = base + "/items/" + doc["id"]
    for fmt in ("md", "csv", "docx", "json"):
        assert owner.get(uri + "/export/" + fmt).is_success
    post(
        owner,
        uri + "/review",
        {"version": 1, "state": "submitted", "rationale": "Review scope"},
    )
    upload("Customers may update their address after checkout.", version_of=one)
    assert owner.get(base + "/drift/" + one).json()["changes"]
    assert all(i["stale"] for i in owner.get(base).json()["items"])
    assert (
        owner.post(
            uri + "/review",
            json={"version": 2, "state": "approved", "rationale": "Proceed"},
        ).status_code
        == 409
    )


def test_link_and_regenerate(workspace):
    owner, p, base = workspace
    src = base.removesuffix("/studio") + "/sources"
    content = "All purchase receipts must include the order number."
    item = owner.post(src, params={"filename": "policy.txt"}, content=content).json()
    sid = item["source"]["id"]
    evidence = post(
        owner,
        src + "/" + sid + "/evidence",
        {"version_id": item["version"]["id"], "quote": content},
    )["evidence"]
    req = p["rows"][0]["id"]
    payload = {**evidence, "requirement": req}
    link = post(owner, base + "/citations", payload)
    assert post(owner, base + "/citations", payload)["id"] == link["id"]
    assert (
        owner.post(
            base + "/citations", json={**payload, "quote": "Different text"}
        ).status_code
        == 422
    )
    doc = post(
        owner,
        base + "/artifacts",
        {"kind": "API design", "title": "Order API", "requirements": [req]},
    )
    assert content in doc["body"]["text"]
    uri = base + "/items/" + doc["id"]
    assert owner.get(uri + "/export/pdf").content.startswith(b"%PDF")
    assert owner.get(uri + "/export/openapi").json()["openapi"] == "3.1.0"
    revised = post(
        owner, uri + "/regenerate", {"version": 1, "rationale": "Refresh inputs"}
    )
    assert revised["version"] == 2
    assert len(owner.get(uri + "/versions").json()) == 2


def test_impact_interpretations_and_explicit_modal():
    from Rojin.discovery import interpretations
    from Siddharth.app.intelligence.contradiction import detect
    from Siddharth.app.intelligence.sources import Statement

    options = interpretations({"source": "Management system for our college."})
    assert len(options) == 5 and all(option["question"] for option in options)

    def check(right):
        quotes = ["Staff may archive closed tickets.", right]
        return [
            f
            for f in detect(
                [Statement(str(i), q, 0, len(q)) for i, q in enumerate(quotes)]
            )
            if f["data"]["rule_id"] == "permission.explicit_opposition"
        ]

    assert check("Staff must not archive closed tickets.")
    assert not check("Guests must not archive closed tickets.")


def test_impact_tracks_requirement_and_selected_work(workspace):
    client, p, base = workspace
    req = p["rows"][0]["id"]
    item = post(
        client,
        base + "/notes",
        {
            "kind": "Task",
            "requirement": req,
            "title": "Review fields",
            "detail": "Identify required input",
        },
    )
    report = client.get(base + "/impact/" + req).json()
    assert item["id"] in {r["id"] for r in report["records"]}
