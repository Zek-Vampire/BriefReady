"""Phase 5.5 correctness: threads, headers, throttling, readiness, contracts, scenarios."""

import pytest
from fastapi.testclient import TestClient
from Siddharth import store
from Siddharth.api import app
from Siddharth.app import identity
from Siddharth.app.services import artifact_export, delivery, readiness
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


# ---------------------------------------------------------------- collaboration


def test_reply_to_a_child_of_a_resolved_thread_is_rejected(workspace):
    owner, project, base = workspace
    objective = post(
        owner,
        base + "/notes",
        {"kind": "Objective", "title": "Checkout", "detail": "Reduce checkout time"},
    )
    root = post(
        owner,
        base + "/comments",
        {"title": "Which customers?", "detail": "Guest or registered?", "target": objective["id"]},
    )
    child = post(
        owner,
        base + "/comments",
        {
            "title": "Registered only",
            "detail": "Accounts are required.",
            "target": objective["id"],
            "parent": root["id"],
        },
    )
    owner.post(
        base + f"/items/{root['id']}/review",
        json={"version": 1, "state": "resolved", "rationale": "Answered in the reply"},
    )
    # The immediate parent (child) is still posted; only its ancestor is resolved.
    blocked = owner.post(
        base + "/comments",
        json={
            "title": "One more thing",
            "detail": "Can we split the flow?",
            "target": objective["id"],
            "parent": child["id"],
        },
    )
    assert blocked.status_code == 409
    assert "ancestor" in blocked.json()["detail"].lower()


# ---------------------------------------------------------------- security


def test_security_headers_are_present_and_api_responses_are_not_cached():
    client = TestClient(app)
    page = client.get("/")
    assert page.status_code == 200
    assert page.headers["x-content-type-options"] == "nosniff"
    assert page.headers["x-frame-options"] == "DENY"
    assert "default-src 'self'" in page.headers["content-security-policy"]
    api = client.get("/api/v1/account/session")
    assert api.headers["cache-control"] == "no-store"


def test_repeated_failed_signins_are_throttled():
    identity.FAILED_SIGNINS.clear()
    handle = "throttle"
    account(handle)
    client = TestClient(app)
    for _ in range(5):
        assert (
            client.post(
                "/api/v1/account/signin",
                json={"handle": handle, "password": "wrong-password-123"},
            ).status_code
            == 401
        )
    blocked = client.post(
        "/api/v1/account/signin",
        json={"handle": handle, "password": "local-test-account-123"},
    )
    assert blocked.status_code == 429
    identity.FAILED_SIGNINS.clear()


# ---------------------------------------------------------------- readiness


def test_contradictions_block_readiness():
    report = readiness.assess(
        {"rows": [], "queue": [], "records": []},
        [
            {
                "id": "c1",
                "kind": "Comparison",
                "status": "open",
                "body": {"relation": "contradictory", "title": "Stack conflict"},
            }
        ],
        {"gaps": []},
    )
    factors = {row["id"]: row for row in report["factors"]}
    assert factors["unresolved_contradictions"]["count"] == 1
    assert report["band"] == "Not ready"
    assert "Contradictions resolved" in report["blockers"]


def test_mitigated_risk_is_not_a_permanent_blocker():
    report = readiness.assess(
        {"rows": [], "queue": [], "records": []},
        [
            {
                "id": "r1",
                "kind": "Risk",
                "status": "draft",
                "body": {"title": "Outage", "score": 25, "risk_status": "mitigated"},
            }
        ],
        {"gaps": []},
    )
    factors = {row["id"]: row for row in report["factors"]}
    assert factors["high_risks"]["count"] == 0


# ---------------------------------------------------------------- contracts


def test_api_contract_uses_resources_and_methods_not_numbered_reads():
    contract = artifact_export.api_contract(
        "Shop",
        [
            {
                "id": "orders",
                "title": "Order",
                "answer": "Customers can place orders.",
                "lifecycle": "Confirmed",
            }
        ],
    )
    assert "/orders" in contract["paths"]
    assert "post" in contract["paths"]["/orders"]
    # Create-only resources do not get an automatic read-by-id endpoint.
    assert "/orders/{id}" not in contract["paths"]
    assert not any(path.startswith("/capabilities/") for path in contract["paths"])
    # Never impose BriefReady's br_session cookie on another project's API design.
    assert "sessionCookie" not in contract["components"]["securitySchemes"]


def test_test_scenarios_include_permission_failure_cases():
    item = {
        "rows": [
            {
                "id": "accounts",
                "title": "Account deletion",
                "answer": "Only administrators may delete customer accounts.",
                "question": "Who may delete an account?",
                "evidence": "Only administrators may delete customer accounts.",
                "lifecycle": "Confirmed",
            }
        ],
        "records": [],
        "name": "Shop",
        "project_type": "E-commerce",
        "revision": 1,
    }
    artifact = delivery.artifact(
        "Test specification", "Deletion tests", item, ["accounts"], ""
    )
    text = artifact["text"]
    assert "administrators" in text.lower()
    assert "unauthorised user" in text.lower()
    assert "rejected" in text.lower()
    assert "then the agreed outcome" not in text.lower()


# ---------------------------------------------------------------- traceability


def test_traceability_reports_a_citation_that_no_longer_resolves(workspace):
    owner, project, base = workspace
    requirement = project["queue"][0]
    source = f"/api/v1/projects/{project['token']}/sources"
    uploaded = owner.post(
        source,
        params={"filename": "brief.txt"},
        content=b"Customers must confirm the delivery address.",
    ).json()
    sid = uploaded["source"]["id"]
    vid = uploaded["version"]["id"]
    segment = owner.get(source + f"/{sid}/versions/{vid}/segments?limit=1").json()["segments"][0]
    cited = post(
        owner,
        base + "/citations",
        {
            "requirement": requirement,
            "source": sid,
            "version": vid,
            "segment": segment["id"],
            "quote": segment["text"],
            "start": segment["start"],
            "end": segment["end"],
        },
    )
    assert cited["body"]["evidence"][0]["segment"] == segment["id"]
    report = owner.get(base + "/traceability").json()
    entry = next(row for row in report["requirements"] if row["id"] == requirement)
    assert entry["valid_citations"] == 1 and entry["unresolved_citations"] == 0

    with store.db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("UPDATE source_segments SET text='tampered' WHERE id=?", (segment["id"],))
    broken = owner.get(base + "/traceability").json()
    entry = next(row for row in broken["requirements"] if row["id"] == requirement)
    assert entry["unresolved_citations"] == 1
    assert any(gap["kind"] == "evidence_unresolvable" for gap in broken["gaps"])


# ---------------------------------------------------------------- discovery


def test_interpretations_change_with_the_project_domain():
    security = interpretations(
        {"source": "An AI-powered cybersecurity monitoring platform for small businesses."}
    )
    commerce = interpretations({"source": "An online shop selling ceramics."})
    college = interpretations({"source": "A management system for our college."})
    assert len(security) == len(commerce) == len(college) == 5
    assert security[0]["title"] != commerce[0]["title"]
    assert {option["domain"] for option in security} == {"security"}
    assert {option["domain"] for option in commerce} == {"ecommerce"}
    assert all(option["features"] and option["scope_boundaries"] for option in security)
    assert all("approved" not in option["method"].lower() for option in security)


# ---------------------------------------------------------------- OpenAPI contract tests


def _contract(rows):
    return artifact_export.api_contract("Test", rows)


def test_openapi_create_only_resource():
    contract = _contract([
        {"id": "r1", "title": "Order", "answer": "Customers can place orders.", "lifecycle": "Confirmed"}
    ])
    assert "/orders" in contract["paths"]
    assert "post" in contract["paths"]["/orders"]
    assert contract["paths"]["/orders"]["post"]["responses"]["201"]["description"] == "Created"
    assert "/orders/{id}" not in contract["paths"]


def test_openapi_read_only_resource():
    contract = _contract([
        {"id": "r1", "title": "Product", "answer": "View product details.", "lifecycle": "Confirmed"}
    ])
    assert "/products" in contract["paths"]
    assert "get" in contract["paths"]["/products"]
    assert contract["paths"]["/products"]["get"]["responses"]["200"]["description"] == "Current representation"


def test_openapi_update_only_resource():
    contract = _contract([
        {"id": "r1", "title": "Profile", "answer": "Update profile information.", "lifecycle": "Confirmed"}
    ])
    assert "/profiles/{id}" in contract["paths"]
    assert "patch" in contract["paths"]["/profiles/{id}"]
    assert contract["paths"]["/profiles/{id}"]["patch"]["responses"]["200"]["description"] == "Updated representation"


def test_openapi_delete_only_resource():
    contract = _contract([
        {"id": "r1", "title": "Account", "answer": "Delete an account.", "lifecycle": "Confirmed"}
    ])
    assert "/accounts/{id}" in contract["paths"]
    assert "delete" in contract["paths"]["/accounts/{id}"]
    assert contract["paths"]["/accounts/{id}"]["delete"]["responses"]["204"]["description"] == "Removed or archived"


def test_openapi_public_endpoint():
    contract = _contract([
        {"id": "r1", "title": "Status", "answer": "This endpoint is public, without authentication.", "lifecycle": "Confirmed"}
    ])
    op = contract["paths"]["/statuses"]["get"]
    assert op.get("security") == []


def test_openapi_api_key_endpoint():
    contract = _contract([
        {"id": "r1", "title": "Key", "answer": "Use an API key to access this endpoint.", "lifecycle": "Confirmed"}
    ])
    op = contract["paths"]["/keys"]["get"]
    assert op["security"] == [{"apiKeyAuth": []}]
    assert "apiKeyAuth" in contract["components"]["securitySchemes"]


def test_openapi_bearer_auth():
    contract = _contract([
        {"id": "r1", "title": "Token", "answer": "Present a bearer token to authenticate.", "lifecycle": "Confirmed"}
    ])
    op = contract["paths"]["/tokens"]["get"]
    assert op["security"] == [{"bearerAuth": []}]
    assert "bearerAuth" in contract["components"]["securitySchemes"]


def test_openapi_session_auth():
    contract = _contract([
        {"id": "r1", "title": "Login", "answer": "Sign in with a session cookie.", "lifecycle": "Confirmed"}
    ])
    op = contract["paths"]["/logins"]["get"]
    assert op["security"] == [{"sessionCookie": []}]
    assert contract["components"]["securitySchemes"]["sessionCookie"]["name"] == "session"


def test_openapi_oauth_missing_configuration():
    contract = _contract([
        {"id": "r1", "title": "Social", "answer": "Log in with OAuth.", "lifecycle": "Confirmed"}
    ])
    op = contract["paths"]["/socials"]["get"]
    assert op.get("x-security-unresolved") is True
    assert "oauth" not in contract["components"]["securitySchemes"]


def test_openapi_two_requirements_one_operation():
    contract = _contract([
        {"id": "r1", "title": "Order", "answer": "Create an order.", "lifecycle": "Confirmed"},
        {"id": "r2", "title": "Place Order", "answer": "Place an order for a customer.", "lifecycle": "Confirmed"},
    ])
    op = contract["paths"]["/orders"]["post"]
    ids = op["x-requirement-ids"]
    assert "r1" in ids and "r2" in ids
    assert op.get("x-review-required") is True


def test_openapi_conflicting_security_requirements():
    contract = _contract([
        {"id": "r1", "title": "Key", "answer": "Use an API key to access this endpoint.", "lifecycle": "Confirmed"},
        {"id": "r2", "title": "Key", "answer": "Present a bearer token to authenticate.", "lifecycle": "Confirmed"},
    ])
    op = contract["paths"]["/keys"]["get"]
    assert op.get("x-security-conflict") is True


def test_openapi_empty_project():
    contract = _contract([])
    assert contract["paths"] == {}
    assert contract["components"]["securitySchemes"] == {}


def test_openapi_unconfirmed_requirements_skipped():
    contract = _contract([
        {"id": "r1", "title": "Draft", "answer": "Not yet confirmed.", "lifecycle": "Unreviewed"},
        {"id": "r2", "title": "Real", "answer": "A confirmed requirement.", "lifecycle": "Confirmed"},
    ])
    assert "/reals" in contract["paths"]
    assert not any("draft" in path.lower() for path in contract["paths"])


def test_openapi_repeated_generation_no_leaked_state():
    first = _contract([
        {"id": "r1", "title": "Key", "answer": "Use an API key.", "lifecycle": "Confirmed"}
    ])
    assert "apiKeyAuth" in first["components"]["securitySchemes"]
    second = _contract([
        {"id": "r2", "title": "Session", "answer": "Use a session cookie.", "lifecycle": "Confirmed"}
    ])
    assert "apiKeyAuth" not in second["components"]["securitySchemes"]
    assert "sessionCookie" in second["components"]["securitySchemes"]


def test_openapi_valid_schema_references():
    contract = _contract([
        {"id": "r1", "title": "Order", "answer": "Create an order.", "lifecycle": "Confirmed"}
    ])
    from openapi_spec_validator import validate
    validate(contract)
    for path_ops in contract["paths"].values():
        for op in path_ops.values():
            ref = op.get("responses", {}).get("200", {}).get("content", {}).get("application/json", {}).get("schema")
            if ref and "$ref" in ref:
                assert ref["$ref"] in contract["components"]["schemas"]
