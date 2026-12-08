"""Cross-source relations, discovery intelligence and delivery planning.

These are arithmetic and rule tests against the real services, plus the HTTP surface where the
wiring itself is the risk (precedence, risk scoring, outcome variance).
"""

import pytest
from fastapi.testclient import TestClient
from Siddharth.api import app
from Siddharth.app.services import completeness, delivery, readiness, refinement
from Rojin.discovery import interpretations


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


# ---------------------------------------------------------------- 2C completeness


def test_completeness_reports_gaps_as_questions_not_requirements():
    result = completeness.assess(
        {"project_type": "E-commerce", "source": "Sell ceramics online.", "rows": [], "records": []}
    )
    names = {gap["category"] for gap in result["gaps"]}
    assert {"Returns and refunds", "Payment failure", "Inventory"} <= names
    assert 0 <= result["coverage"] < 1
    assert result["total"] == result["covered"] + len(result["gaps"])
    assert all(gap["question"].endswith("?") for gap in result["gaps"])
    assert "not a quality score" in result["note"]


def test_completeness_credits_discussed_categories():
    item = {
        "project_type": "E-commerce",
        "source": "A shop with returns and refunds.",
        "rows": [
            {"id": "r1", "title": "Error handling", "answer": "Show an error when payment fails"},
            {"id": "r2", "title": "Stock", "answer": "Inventory must reflect stock"},
        ],
        "records": [],
    }
    result = completeness.assess(item)
    covered = {row["name"]: row for row in result["categories"]}
    assert covered["Returns and refunds"]["covered"] is True
    assert covered["Error handling"]["requirements"] == ["r1"]
    assert covered["Inventory"]["covered"] is True


def test_interpretations_are_grounded_and_never_approved():
    options = interpretations({"source": "A management system for our college."})
    assert len(options) == 5
    assert all(option["assumption"] and option["question"] for option in options)
    assert all("approved" not in option["method"].lower() for option in options)


# ---------------------------------------------------------------- 2C refinement


def test_refinement_marks_missing_values_instead_of_inventing_them():
    row = {"id": "r1", "title": "Page speed", "answer": "The site should load fast."}
    result = refinement.proposal(row)
    assert result["changed"] is True
    # Modality is preserved, not auto-substituted: 'should' remains, a change is proposed.
    assert "should" in result["proposed"]
    assert "must" not in result["proposed"]
    assert "[X ms]" in result["proposed"]
    kinds = {change["kind"] for change in result["changes"]}
    assert {"measurable", "modality"} <= kinds
    assert result["acceptance_criterion"].startswith("Verify that")
    assert "nothing has been applied" in result["note"].lower()


def test_refinement_leaves_measurable_wording_alone():
    row = {"id": "r2", "title": "Login", "answer": "The system must expire sessions after 15 minutes."}
    result = refinement.proposal(row)
    assert result["changed"] is False
    assert result["changes"] == []


def test_refinement_flags_compound_and_bare_numbers():
    result = refinement.proposal(
        {"id": "r3", "title": "Export", "answer": "Users can export 50 records and delete them."}
    )
    kinds = {change["kind"] for change in result["changes"]}
    assert "atomicity" in kinds
    assert "unit" in kinds


# ---------------------------------------------------------------- 2B precedence


def test_source_precedence_is_stored_and_advisory(workspace):
    owner, project, base = workspace
    source = base.removesuffix("/studio") + "/sources"
    one = owner.post(source, params={"filename": "a.txt"}, content=b"Customers must confirm the address.").json()["source"]["id"]
    two = owner.post(
        source,
        params={"filename": "b.txt", "distinct": True},
        content=b"Customers must confirm the shipping address.",
    ).json()["source"]["id"]

    record = post(owner, base + "/precedence", {"sources": [two, one], "note": "Legal review wins"})
    assert record["body"]["order"] == [two, one]
    view = owner.get(base + "/precedence").json()
    ranks = {row["id"]: row["rank"] for row in view["sources"]}
    assert ranks[two] == 1 and ranks[one] == 2
    assert "never inferred" in view["note"]

    assert (
        owner.post(base + "/precedence", json={"sources": ["missing"], "note": ""}).status_code
        == 422
    )

    owner.post(base + "/compare", json={})
    findings = [item for item in owner.get(base).json()["items"] if item["kind"] == "Comparison"]
    assert findings, "the two near-identical statements should be compared"
    hint = findings[0]["body"]["precedence"]
    assert hint["higher"] == two and hint["advisory"] is True
    assert findings[0]["status"] == "open", "precedence must not resolve the finding"


# ---------------------------------------------------------------- 2C / 3 readiness


def test_readiness_is_arithmetic_over_named_factors(workspace):
    owner, project, base = workspace
    report = owner.get(base + "/readiness").json()
    factors = {row["id"]: row for row in report["factors"]}
    assert factors["open_questions"]["count"] > 0
    assert report["band"] == "Not ready"
    assert "Clarification queue empty" in report["blockers"]
    passed = sum(row["weight"] for row in report["factors"] if row["status"] == "pass")
    total = sum(row["weight"] for row in report["factors"])
    assert report["score"] == round(100 * passed / total)
    assert report["next_actions"] and report["next_actions"][0]["weight"] >= report["next_actions"][-1]["weight"]


def test_risk_score_and_band_are_ordinal_and_explicit(workspace):
    owner, project, base = workspace
    risk = post(
        owner,
        base + "/notes",
        {
            "kind": "Risk",
            "title": "Payment provider outage",
            "detail": "Checkout stops",
            "likelihood": 4,
            "impact_level": 5,
            "mitigation": "Queue orders and retry",
        },
    )
    assert risk["body"]["score"] == 20
    assert risk["body"]["band"] == "Critical"
    assert "not a calibrated probability" in risk["body"]["scale"]
    assert (
        owner.post(
            base + "/notes",
            json={"kind": "Risk", "title": "Unknown", "detail": "No scale"},
        ).status_code
        == 422
    )


# ---------------------------------------------------------------- 3 delivery


def scenario_body(**overrides):
    body = {
        "title": "Baseline",
        "estimates": [],
        "hours_per_day": 4,
        "start": "2027-01-01",
        "extra_cost": 0,
        "contingency_pct": 0,
        "assumption": "One engineer at four productive hours a day",
    }
    body.update(overrides)
    return body


def test_critical_chain_follows_the_binding_constraint():
    rows = {
        "a": {"title": "Accounts", "parent": None},
        "b": {"title": "Login", "parent": "a"},
    }
    estimates = {
        "a": {"requirement": "a", "title": "Accounts", "hours": 8, "labor_cost": 800, "currency": "INR", "assignee": "Dev"},
        "b": {"requirement": "b", "title": "Login", "hours": 4, "labor_cost": 400, "currency": "INR", "assignee": "Dev"},
    }
    model = delivery.Scenario.model_validate(
        scenario_body(estimates=["a", "b"], extra_cost=0, contingency_pct=0)
    )
    result = delivery.scenario(model, estimates, rows)
    assert result["critical_path"] == ["a", "b"]
    assert result["duration_days"] == 3
    # Total float, not project finish minus task finish: A ends on day 2 but blocks B,
    # so it has none.
    assert result["schedule"]["a"]["slack_days"] == 0
    assert result["schedule"]["b"]["slack_days"] == 0
    assert result["schedule"]["a"]["critical"] is True
    assert "backward pass" in result["method"]


def test_capacity_serialises_independent_tasks_into_one_chain():
    rows = {"a": {"title": "A", "parent": None}, "b": {"title": "B", "parent": None}}
    estimates = {
        "a": {"requirement": "a", "title": "A", "hours": 8, "labor_cost": 0, "currency": "INR", "assignee": "Dev"},
        "b": {"requirement": "b", "title": "B", "hours": 4, "labor_cost": 0, "currency": "INR", "assignee": "Dev"},
    }
    model = delivery.Scenario.model_validate(scenario_body(estimates=["a", "b"]))
    result = delivery.scenario(model, estimates, rows)
    assert result["duration_days"] == 3
    assert result["critical_path"] == ["a", "b"]
    assert result["schedule"]["b"]["driver"] == "a", "capacity, not a dependency, set the start"


def test_costs_are_user_supplied_and_added_to_the_total():
    rows = {"a": {"title": "A", "parent": None}}
    estimates = {
        "a": {"requirement": "a", "title": "A", "hours": 8, "labor_cost": 800, "currency": "INR", "assignee": "Dev"}
    }
    model = delivery.Scenario.model_validate(
        scenario_body(
            estimates=["a"],
            extra_cost=100,
            contingency_pct=10,
            costs=[{"label": "Hosting", "category": "Infrastructure", "amount": 50}],
        )
    )
    result = delivery.scenario(model, estimates, rows)
    assert result["other_costs"] == 50
    assert result["total"] == round((800 + 100 + 50) * 1.1, 2)


def test_scenario_comparison_reports_only_real_deltas():
    left = {
        "id": "l",
        "title": "Four hours",
        "currency": "INR",
        "duration_days": 3,
        "effort_hours": 12,
        "total": 900,
        "finish": "2027-01-03",
        "schedule": {"a": {}, "b": {}},
        "warnings": [],
    }
    right = {
        "id": "r",
        "title": "Six hours",
        "currency": "INR",
        "duration_days": 2,
        "effort_hours": 12,
        "total": 900,
        "finish": "2027-01-02",
        "schedule": {"a": {}, "c": {}},
        "warnings": ["External prerequisite: x"],
    }
    result = delivery.compare(left, right)
    assert result["delta"] == {"duration_days": -1, "effort_hours": 0, "total": 0}
    assert result["added"] == ["c"] and result["removed"] == ["b"]
    assert result["common"] == ["a"]
