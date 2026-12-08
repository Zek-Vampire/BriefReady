"""Phase 4: traceability, artefact versioning and test-scenario generation."""

import pytest
from fastapi.testclient import TestClient
from Siddharth.api import app
from evaluate_cross_source import evaluate, load as load_relations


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


def test_cross_source_classifier_never_calls_a_contradiction_a_duplicate():
    result = evaluate(load_relations())
    assert result["pairs"] >= 20
    # The safety gate: precision on contradictions matters more than any recall figure.
    assert result["safety"]["reported_as_equivalent_or_overlap"] == 0
    assert result["safety"]["contradictory_pairs"] >= 5
    assert set(result["per_class"]) == {
        "contradictory",
        "equivalent",
        "overlapping",
        "related_distinct",
        "None",
    }


def test_traceability_reports_real_links_and_missing_criteria(workspace):
    owner, project, base = workspace
    report = owner.get(base + "/traceability").json()
    assert report["summary"]["requirements"] == len(project["allRows"])
    assert all("evidence" in row for row in report["requirements"])
    assert report["summary"]["gaps"] == len(report["gaps"])

    target = project["queue"][0]
    row = next(entry for entry in project["rows"] if entry["id"] == target)
    answer = row["choices"][0] if row["choices"] else "Registered customers only"
    assert (
        owner.put(
            f"/api/projects/{project['token']}/{target}",
            json={"answer": answer, "origin": "Human approval"},
        ).is_success
    )
    after = owner.get(base + "/traceability").json()
    assert any(
        gap["kind"] == "confirmed_without_criterion" and gap["id"] == target
        for gap in after["gaps"]
    )
    confirmed = next(row for row in after["requirements"] if row["id"] == target)
    assert confirmed["lifecycle"] == "Confirmed"
    assert confirmed["traced"] is False


def test_decision_without_a_requirement_is_reported(workspace):
    owner, project, base = workspace
    post(owner, base + "/notes", {"kind": "Decision", "title": "Payments", "detail": "Use Stripe"})
    report = owner.get(base + "/traceability").json()
    assert any(gap["kind"] == "decision_without_requirement" for gap in report["gaps"])


def test_artifact_versions_can_be_compared(workspace):
    owner, project, base = workspace
    doc = post(
        owner,
        base + "/artifacts",
        {
            "title": "Scope",
            "kind": "Requirements specification",
            "requirements": [project["rows"][0]["id"]],
        },
    )
    uri = base + "/items/" + doc["id"]
    post(owner, uri + "/review", {"version": 1, "state": "submitted", "rationale": "Review"})
    post(owner, uri + "/review", {"version": 2, "state": "approved", "rationale": "Agreed"})
    owner.put(uri, json={"version": 3, "text": "# Scope\n\nRevised body for comparison."})

    diff = owner.get(uri + "/diff/1/4").json()
    assert diff["before"] == 1 and diff["after"] == 4
    assert any(line.startswith("+Revised body") for line in diff["lines"])
    assert any(line.startswith("-") for line in diff["lines"])
    assert owner.get(uri + "/diff/1/99").status_code == 404


def test_test_specification_generates_given_when_then(workspace):
    owner, project, base = workspace
    target = project["queue"][0]
    row = next(entry for entry in project["rows"] if entry["id"] == target)
    answer = row["choices"][0] if row["choices"] else "Registered customers only"
    owner.put(
        f"/api/projects/{project['token']}/{target}",
        json={"answer": answer, "origin": "Human approval"},
    )
    doc = post(
        owner,
        base + "/artifacts",
        {"title": "Checkout tests", "kind": "Test specification", "requirements": [target]},
    )
    text = doc["body"]["text"]
    assert "Given " in text and "When " in text
    assert "Scenario: " in text
    assert answer.rstrip(".").casefold() in text.casefold(), "the scenario uses the approved wording"
    assert "How to use these scenarios" in text
    assert doc["body"]["type"] == "Test specification"
