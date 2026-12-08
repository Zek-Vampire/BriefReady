from fastapi.testclient import TestClient
import pytest
from Siddharth.api import app
from Siddharth import store

CLIENT = TestClient(app)
SCENARIO = (
    "I need a modern e-commerce website for my clothing brand. Customers should browse products and purchase them online. "
    "We would like customer accounts, but guest checkout should also be possible. Use Razorpay. The website should be fast and mobile-friendly. "
    "We have product images, but the website content is not ready yet. We want to launch quickly, preferably by the end of next month. "
    "We may introduce subscriptions and a loyalty programme in the future. The client should be able to manage products after launch."
)


def start(text=SCENARIO):
    res = CLIENT.post("/api/projects", json={"source": text, "name": "Fixture"})
    assert res.status_code == 200, res.text
    return res.json()


def cmd(p, action, key="", value="", **fields):
    res = CLIENT.post(
        "/api/projects/" + p["token"] + "/work/" + action,
        json=dict(revision=p["revision"], key=key, value=value, fields=fields),
    )
    assert res.status_code == 200, res.text
    return res.json()


def row(p, id):
    return next(r for r in p["allRows"] if r["id"] == id)


def test_scenario_and_evidence():
    p = start()
    assert p["project_type"] == "E-commerce"
    assert {"Functional", "Non-functional", "Design", "Content", "Delivery"} <= {
        r["category"] for r in p["allRows"]
    }
    assert row(p, "billing")["phase"] == row(p, "loyalty")["phase"] == "Future phase"
    assert "billing" not in p["queue"] and row(p, "accounts")["severity"] == "Critical"
    assert "calendar date" in row(p, "deadline")["question"]
    assert any(
        e["kind"] == "Integration" and e["title"] == "Razorpay" for e in p["records"]
    )
    assert all(
        p["source"][ref["start"] : ref["end"]] == ref["quote"]
        for r in p["allRows"]
        for ref in r["refs"]
    )
    assert all(r["lifecycle"] == "Unreviewed" for r in p["allRows"])


@pytest.mark.parametrize(
    "source,key,expected",
    [
        ("We do not need subscriptions.", "billing", "Excluded"),
        ("If the network fails, offline mode is required.", "offline", "Conditional"),
        ("We might add analytics.", "reports", "Optional"),
        ("Later we will add loyalty points.", "loyalty", "Future"),
    ],
)
def test_intent(source, key, expected):
    assert row(start(source), key)["intent"] == expected


def test_conflict_and_resolution():
    p = start(
        "Access without registration. All customers must register before accessing the website."
    )
    e = next(e for e in p["records"] if e["kind"] == "Conflict")
    assert e["other"] in p["source"] and e["evidence"] in p["source"]
    p = cmd(
        p,
        "review",
        e["id"],
        state="Confirmed",
        resolution="Public browsing, registered ordering.",
    )
    assert next(r for r in p["records"] if r["id"] == e["id"])["resolution"].startswith(
        "Public"
    )


def test_group_split_merge_unicode():
    p = start(
        "🧵 Customers should track their orders. Users should see their purchase status."
    )
    r = row(p, "tracking")
    assert len(r["refs"]) == 2
    p = cmd(p, "split", r["id"], "1")
    separated = p["allRows"][-1]
    p = cmd(p, "requirement", separated["id"], mergedInto=r["id"])
    assert separated["id"] not in [r["id"] for r in p["rows"]]
    p = cmd(p, "requirement", separated["id"], mergedInto="")
    assert row(p, separated["id"])["refs"][0]["quote"].startswith("Users")


def test_change_review_and_nonaccount_dependency():
    p = start()
    p = cmd(p, "requirement", "payment", lifecycle="Confirmed", answer="Use Razorpay.")
    assert "refunds" in p["queue"]
    p = cmd(
        p,
        "interpret",
        value="Use Stripe. We need five pages. Customers can check out as guests.",
    )
    r = next(
        e for e in p["records"] if e["kind"] == "Response" and e["related"] == "payment"
    )
    assert r["previous"] == row(p, "payment")["answer"] == "Use Razorpay."
    p = cmd(p, "review", r["id"], state="Confirmed")
    assert row(p, "payment")["answer"] == "Use Stripe."
    assert any(e["kind"] == "Scope change" for e in p["records"])
    p = cmd(
        p, "requirement", "payment", lifecycle="Confirmed", answer="No online payments"
    )
    assert "refunds" not in p["queue"]


def test_plan_history_and_restore():
    p = start()
    p = cmd(
        p,
        "requirement",
        "checkout",
        lifecycle="Confirmed",
        phase="Initial release",
        answer="Add an item to the cart and view its quantity",
    )
    p = cmd(p, "breakdown", "checkout")
    p = cmd(p, "criteria", "checkout")
    children = [
        e for e in p["records"] if e["kind"] == "Deliverable" and e.get("parent")
    ]
    assert children and any(
        e["kind"] == "Criterion" and e["related"] == "checkout" for e in p["records"]
    )
    for kind, fields in [
        ("Assumption", {"reason": "Confirm in review"}),
        ("Constraint", {"category": "Budget"}),
        ("Responsibility", {"implement": "Developer", "approve": "Client"}),
        ("Asset", {"access": "Received", "format": "SVG"}),
        ("Integration", {"access": "Ready"}),
        ("Milestone", {"date": "2027-01-15"}),
    ]:
        p = cmd(
            p,
            "entry",
            value=kind + " test",
            kind=kind,
            state="Confirmed",
            related="checkout",
            deliverable=children[0]["id"],
            **fields,
        )
    p = cmd(p, "draft", value="Approved handoff")
    p = cmd(p, "snapshot", value="Review one")
    id = store.history(p["token"])["snapshots"][0]["id"]
    changed = cmd(p, "draft", value="Edited handoff")
    assert CLIENT.get("/api/projects/" + p["token"]).json()["draft"] == "Edited handoff"
    assert (
        CLIENT.post(
            "/api/projects/" + p["token"] + "/work/draft",
            json={"revision": p["revision"], "value": "stale"},
        ).status_code
        == 409
    )
    restored = cmd(changed, "restore", str(id))
    assert restored["draft"] == "Approved handoff"
    assert len(store.history(p["token"])["snapshots"]) == 2


def test_provider_fallback_and_ai_plan(monkeypatch):
    from Siddharth import groq

    async def offline(*args):
        raise groq.ProviderError("Unavailable")

    monkeypatch.setattr(groq, "complete", offline)
    p = CLIENT.post(
        "/api/projects",
        json={"source": "A store", "use_groq": True, "allow_local_fallback": True},
    ).json()
    assert not p["use_groq"] and p["warning"]

    async def model(instructions, ctx, limit, schema):
        if "components" in schema.model_fields:
            return {"components": ["Verify a product can be selected."]}
        return {"decisions": []}

    monkeypatch.setattr(groq, "complete", model)
    p = CLIENT.post(
        "/api/projects", json={"source": "A store", "use_groq": True}
    ).json()
    p = cmd(
        p,
        "requirement",
        "scope",
        lifecycle="Confirmed",
        answer="A product selection page",
    )
    for action, kind in [("breakdown", "Deliverable"), ("criteria", "Criterion")]:
        p = cmd(p, action, "scope")
        assert any(
            e["kind"] == kind
            and e["state"] == "Proposed"
            and e["title"] == "Verify a product can be selected."
            for e in p["records"]
        )


def test_dates_states_rejection_rematch_and_followup():
    p = start("Launch on 2027-03-01. No subscriptions. We have a fixed budget.")
    assert (
        next(e for e in p["records"] if e["kind"] == "Milestone")["date"]
        == "2027-03-01"
    )
    assert any(
        e["kind"] == "Exclusion" and e["state"] == "Proposed" for e in p["records"]
    )
    for state in (
        "Awaiting client",
        "Deferred",
        "Rejected",
        "Not applicable",
        "Unreviewed",
    ):
        p = cmd(p, "requirement", "billing", lifecycle=state)
        assert row(p, "billing")["lifecycle"] == state
    p = cmd(p, "interpret", value="It should be polished soon.")
    response = next(e for e in p["records"] if e["kind"] == "Response")
    p = cmd(p, "review", response["id"], related="design")
    p = cmd(p, "review", response["id"], state="Confirmed")
    assert row(p, "design")["answer"] == "It should be polished soon."
    assert any(e["kind"] == "Follow-up" for e in p["records"])
    p = cmd(
        p,
        "entry",
        value="An alternate design",
        kind="AI suggestion",
        related="design",
        state="Rejected",
    )
    assert row(p, "design")["answer"] != "An alternate design"


@pytest.mark.parametrize(
    "request_text,kind,topic",
    [
        ("A website", "Website", "responsive"),
        ("An e-commerce store", "E-commerce", "catalogue"),
        ("A web app", "Web application", "access"),
        ("An Android mobile app", "Mobile app", "permissions"),
        ("A SaaS tool", "SaaS", "billing"),
        ("A client portal", "Client portal", "files"),
        ("An admin dashboard", "Dashboard", "reports"),
        ("A landing page", "Landing page", "hosting"),
        ("An API backend", "API", "api_contract"),
    ],
)
def test_project_specific_checks(request_text, kind, topic):
    p = start(request_text)
    assert p["project_type"] == kind and row(p, topic)["origin"] == "Inferred"


def test_domain_invariants():
    p = start()
    p = cmd(p, "entry", value="Root", kind="Deliverable")
    parent = p["records"][-1]["id"]
    p = cmd(p, "entry", value="Child", kind="Deliverable", parent=parent)
    child = p["records"][-1]["id"]
    res = CLIENT.post(
        "/api/projects/" + p["token"] + "/work/entry",
        json={
            "key": parent,
            "value": "Root",
            "revision": p["revision"],
            "fields": {"parent": child},
        },
    )
    assert res.status_code == 422
    res = CLIENT.post(
        "/api/projects/" + p["token"] + "/work/entry",
        json={
            "value": "Constraint",
            "revision": p["revision"],
            "fields": {"kind": "Constraint", "evidence": "fabricated"},
        },
    )
    assert res.status_code == 422


def test_new_response_becomes_traceable_requirement_only_after_review():
    p = start("A landing page.")
    p = cmd(p, "interpret", value="Export invoices as PDFs.")
    proposal = next(e for e in p["records"] if e["kind"] == "Response")
    assert not proposal["related"]
    p = cmd(p, "review", proposal["id"], state="Confirmed")
    row = next(r for r in p["rows"] if r["answer"] == proposal["title"])
    assert row["origin"] == "Confirmed by client"
    assert row["refs"][0]["source"] == proposal["reference"]["source"]


def test_custom_requirement_dependencies_are_recursive_and_acyclic():
    p = start("We need a modern store.")
    p = cmd(p, "requirement", "design", parent="scope")
    p = cmd(p, "requirement", "content", parent="design")
    assert {"design", "content"}.isdisjoint(p["queue"])
    p = cmd(
        p, "requirement", "scope", lifecycle="Confirmed", answer="A product listing"
    )
    assert "design" in p["queue"] and "content" not in p["queue"]
    p = cmd(
        p, "requirement", "design", lifecycle="Confirmed", answer="An editorial layout"
    )
    assert "content" in p["queue"]
    cycle = CLIENT.post(
        "/api/projects/" + p["token"] + "/work/requirement",
        json={
            "revision": p["revision"],
            "key": "scope",
            "fields": {"parent": "content"},
        },
    )
    assert cycle.status_code == 422
    p = cmd(p, "requirement", "scope", lifecycle="Deferred")
    assert {"design", "content"}.isdisjoint(r["id"] for r in p["rows"])
