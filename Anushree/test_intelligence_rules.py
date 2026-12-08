"""Deterministic intelligence: rules, thresholds, rubric, ranking, persistence and the v1 API.

Every assertion here is about behaviour a reviewer depends on: a finding cites evidence that
exists, a score is explainable, a re-run does not duplicate, and a human decision survives.
"""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from Siddharth.api import app
from Siddharth.app.domain import evidence as guard
from Siddharth.app.domain.finding import build, fingerprint, validate_data
from Siddharth.app.intelligence import (
    ambiguity,
    contradiction,
    duplicates,
    quality,
    risk,
    sources,
    text,
)
from Siddharth.app.services import ranking, scope

HERE = Path(__file__).resolve().parent
AI = HERE / "fixtures" / "ai"

client = TestClient(app)

STORE = (
    "Build a store. Guest checkout must be available. "
    "Customers must register before payment. We must use Stripe."
)


def row(text_value, *, rid="r1", category="Functional", severity="Medium",
        parent="", lifecycle="Unreviewed", refs=None, title=None):
    return {
        "id": rid,
        "title": title or rid,
        "evidence": text_value,
        "answer": text_value,
        "refs": refs
        if refs is not None
        else [{"source": "original", "quote": text_value, "start": 0, "end": len(text_value)}],
        "category": category,
        "lifecycle": lifecycle,
        "phase": "Unscheduled",
        "severity": severity,
        "owner": "",
        "intent": "Requested",
        "origin": "Explicitly stated",
        "question": "",
        "status": "unclear",
        "parent": parent,
        "choices": [],
    }


def project(source_value):
    item = {"source": source_value, "records": [], "rows": []}
    return item, sources.statements(item)


# --------------------------------------------------------------------------- text primitives


def test_normalisation_and_tokens():
    assert text.normalise("The  Catalogue's Prices!") == "the catalogue s prices"
    assert "the" not in text.tokens("the catalogue and prices")
    assert text.tokens("the catalogue and prices") == ["catalogue", "prices"]


def test_similarity_bounds():
    assert text.similarity("same words here", "same words here") == 1.0
    assert text.similarity("customers track orders", "admins export reports") < 0.3
    assert text.similarity("Users can upload documents securely.",
                           "Users can upload files securely.") > 0.7


def test_vague_lexicon_is_whole_word():
    assert "fast" in text.vague_terms("The site must be fast.")
    assert text.vague_terms("The fastest route") == []


# ------------------------------------------------------------------------- duplicate thresholds


def test_classification_thresholds():
    exact = duplicates.classify(
        "The catalogue must list all products with prices.",
        "The catalogue must list all products with prices.",
        same_topic=True,
    )
    assert exact == ("exact", 1.0)

    paraphrase = duplicates.classify(
        "Users can upload documents securely.", "Users can upload files securely.", same_topic=True
    )
    assert paraphrase[0] == "paraphrase"

    overlap = duplicates.classify(
        "The checkout must accept card payments.",
        "The checkout must support refunds.",
        same_topic=True,
    )
    assert overlap[0] == "overlap"

    assert duplicates.classify("Customers can track orders.", "Admins can export reports.",
                               same_topic=True) is None


def test_related_distinct_requires_shared_topic():
    left = "Customers should be able to buy products online."
    right = "Shoppers may purchase products on the website."
    assert duplicates.classify(left, right, same_topic=True)[0] == "related_distinct"
    assert duplicates.classify(left, right, same_topic=False) is None


def test_thresholds_are_ordered():
    assert duplicates.RELATED < duplicates.OVERLAP < duplicates.PARAPHRASE < duplicates.EXACT


def test_two_requirements_from_one_sentence_are_not_duplicates():
    span = [{"source": "original", "quote": "Customers can browse the catalogue.", "start": 0, "end": 34}]
    rows = [row("Customers can browse the catalogue.", rid="a", refs=span),
            row("Customers can browse the catalogue.", rid="b", refs=span)]
    assert duplicates.detect(rows) == []


def test_duplicate_corpus():
    corpus = json.loads((AI / "duplicates.json").read_text(encoding="utf-8"))
    for case in corpus["cases"]:
        verdict = duplicates.classify(case["left"], case["right"], same_topic=True)
        expected = case["expect"]
        actual = verdict[0] if verdict else None
        assert actual == expected, f"{case['id']}: expected {expected}, got {actual}"


# ---------------------------------------------------------------- contradiction rule families


def test_every_rule_family_has_an_id():
    assert len(contradiction.rule_ids()) == 9
    assert len(set(contradiction.rule_ids())) == 9


def test_conflict_corpus_precision_and_recall():
    corpus = json.loads((AI / "conflicts.json").read_text(encoding="utf-8"))
    true_positives = false_positives = false_negatives = 0
    failures = []
    for case in corpus["cases"]:
        item, statements = project(case["text"])
        predicted = {finding["data"]["rule_id"] for finding in contradiction.detect(statements)}
        expected = set(case["expect"])
        true_positives += len(predicted & expected)
        false_positives += len(predicted - expected)
        false_negatives += len(expected - predicted)
        if predicted != expected:
            failures.append(f"{case['id']}: expected {sorted(expected)}, got {sorted(predicted)}")

    precision = true_positives / (true_positives + false_positives) if true_positives + false_positives else 1.0
    recall = true_positives / (true_positives + false_negatives) if true_positives + false_negatives else 1.0
    print(f"\nconflict corpus: precision={precision:.3f} recall={recall:.3f}")
    # The plan's gate. Reported honestly rather than tuned away.
    assert precision >= 0.90, failures
    assert recall >= 0.70, failures
    assert failures == []


def test_every_contradiction_cites_two_verifiable_spans():
    item, statements = project(STORE)
    found = contradiction.detect(statements)
    assert found
    stored = guard.sources_for(item)
    for finding in found:
        data = finding["data"]
        assert len(data["statements"]) == 2
        assert data["statements"][0]["quote"] != data["statements"][1]["quote"]
        for statement in data["statements"]:
            assert guard.resolve(statement["quote"], stored) is not None
        assert data["explanation"]
        assert data["suggested_question"]
        assert finding["severity"] in ("Low", "Medium", "High", "Critical")


EXPECTED_NATURE = {
    "access.guest_vs_required": ("access_rule", "High"),
    "access.accounts_yes_no": ("access_rule", "High"),
    "permission.read_write_conflict": ("permission", "High"),
    "constraint.budget_conflict": ("constraint", "Critical"),
    "stack.must_vs_must_not": ("technical_decision", "High"),
    "deadline.multiple_dates": ("deadline", "High"),
    "deadline.relative_vs_fixed": ("deadline", "Medium"),
    "nfr.target_conflict": ("numeric_target", "High"),
    "intent.opposition": ("business_rule", "Medium"),
}


def test_severity_and_category_are_fixed_per_family():
    corpus = json.loads((AI / "conflicts.json").read_text(encoding="utf-8"))
    seen = set()
    for case in corpus["cases"]:
        item, statements = project(case["text"])
        for finding in contradiction.detect(statements):
            rule_id = finding["data"]["rule_id"]
            seen.add(rule_id)
            assert (finding["data"]["category"], finding["severity"]) == EXPECTED_NATURE[rule_id]
    assert seen == set(EXPECTED_NATURE)


# ------------------------------------------------------------------------ evidence guard


def test_evidence_guard_rejects_paraphrase():
    stored = guard.sources_for({"source": STORE, "records": []})
    assert guard.resolve("Guest checkout must be available.", stored) is not None
    assert guard.resolve("guest checkout is available", stored) is None
    assert guard.resolve("", stored) is None
    assert guard.resolve_all(["Guest checkout must be available.", "invented text"], stored) is None


def test_evidence_offsets_are_code_points():
    quote = "Customers must register before payment."
    stored = guard.sources_for({"source": STORE, "records": []})
    span = guard.resolve(quote, stored)
    assert STORE[span.start : span.end] == quote


# ---------------------------------------------------------------------------- quality rubric


def test_quality_totals_are_exact():
    strong = quality.score_row(row("Customers can browse the catalogue.", rid="catalogue"))
    assert strong["dimensions"] == {
        "clarity": 25,
        "completeness": 10,
        "testability": 8,
        "consistency": 20,
        "feasibility": 15,
    }
    assert strong["total"] == 78

    weak = quality.score_row(
        row("The system must be fast.", rid="performance", category="Non-functional")
    )
    assert weak["dimensions"] == {
        "clarity": 10,
        "completeness": 0,
        "testability": 0,
        "consistency": 20,
        "feasibility": 15,
    }
    assert weak["total"] == 45


def test_quality_deductions_explain_themselves():
    payload = quality.score_row(
        row("The system must be fast.", rid="performance", category="Non-functional")
    )
    by_rule = {entry["rule_id"]: entry for entry in payload["deductions"]}
    assert by_rule["clarity.too_short"]["points"] == -10
    assert by_rule["clarity.vague_terms"]["points"] == -5
    assert "fast" in by_rule["clarity.vague_terms"]["rationale"]
    assert by_rule["clarity.vague_terms"]["fix"]
    assert all(entry["rationale"] for entry in payload["deductions"])
    assert payload["suggestions"]


def test_total_equals_sum_of_dimensions():
    for case in (row("Customers can browse the catalogue."), row("The system must be fast.", rid="performance", category="Non-functional")):
        payload = quality.score_row(case)
        assert payload["total"] == sum(payload["dimensions"].values())
        assert 0 <= payload["total"] <= quality.TOTAL_MAX


def test_consistency_reacts_to_findings_and_parent():
    base = row("Customers can browse the catalogue.", rid="catalogue")
    parent = row("Some parent", rid="p", lifecycle="Unreviewed")
    payload = quality.score_row(
        base, contradictions=2, duplicate="other", by_id={"p": parent, "catalogue": base} | {}
    )
    # -15 for two contradictions, -5 for the duplicate, no parent penalty here (parent empty)
    assert payload["dimensions"]["consistency"] == 0
    with_parent = dict(base, parent="p")
    assert quality.score_row(with_parent, by_id={"p": parent})["dimensions"]["consistency"] == 15


def test_linked_criterion_adds_testability():
    criterion = {"id": "c1", "kind": "Criterion", "state": "Confirmed", "related": "catalogue"}
    payload = quality.score_row(
        row("Customers can browse the catalogue.", rid="catalogue"), records=[criterion]
    )
    assert payload["dimensions"]["testability"] == 14


def test_untracked_integration_costs_feasibility():
    payload = quality.score_row(
        row("Payments must use Stripe.", rid="payment"), records=[]
    )
    assert payload["dimensions"]["feasibility"] == 10


# ------------------------------------------------------------------------------- ambiguity


def test_ambiguity_checks_fire_for_known_cases():
    item = {"source": "The system must be fast.", "records": [], "rows": []}
    rows = [row("The system must be fast.", rid="performance", category="Non-functional")]
    found = ambiguity.detect(rows, sources.statements(item))
    assert len(found) == 1
    checks = set(found[0]["data"]["checks"])
    assert {"vague_term", "missing_numeric_target", "no_verification"} <= checks
    assert found[0]["severity"] == "High"


def test_ungrounded_requirements_are_never_scored():
    """Evidence first: a topic the client never mentioned is a question, not a finding."""
    unstated = dict(row("", rid="accounts", title="Customer accounts"), refs=[], evidence="")
    item = {"source": "Customers can browse the catalogue.", "records": [], "rows": []}
    assert quality.detect([unstated], contradiction_counts={}, duplicate_map={}, records=[]) == []
    assert ambiguity.detect([unstated], sources.statements(item)) == []


def test_ambiguity_reports_missing_error_handling():
    item = {"source": "Customers can browse the catalogue.", "records": [], "rows": []}
    rows = [row("Customers can browse the catalogue.", rid="catalogue")]
    found = ambiguity.detect(rows, sources.statements(item))
    assert found[0]["data"]["checks"] == ["missing_error_handling"]


def test_ambiguity_stays_quiet_on_a_precise_requirement():
    precise = (
        "Customers can browse the catalogue and the checkout rejects an expired card "
        "with an error message within 2 seconds."
    )
    item = {"source": precise, "records": [], "rows": []}
    rows = [row(precise, rid="catalogue")]
    assert ambiguity.detect(rows, sources.statements(item)) == []


# ------------------------------------------------------------------------------------- risk


def test_risk_arithmetic_banding_and_basis():
    item, statements = project(STORE)
    found = contradiction.detect(statements)
    rows = [row("Guest checkout must be available.", rid="checkout")]
    risks = risk.detect(item, rows, found, [])
    assert risks
    for finding in risks:
        data = finding["data"]
        assert 1 <= data["probability"] <= 5
        assert 1 <= data["impact"] <= 5
        assert data["score"] == data["probability"] * data["impact"]
        assert finding["score"] == data["score"]
        assert data["basis"].strip()
        assert data["mitigation"].strip()
        assert data["owner"] == ""
        assert finding["severity"] == risk.band(data["score"])


def test_risk_band_boundaries():
    assert risk.band(25) == "High"
    assert risk.band(16) == "High"
    assert risk.band(15) == "Medium"
    assert risk.band(9) == "Medium"
    assert risk.band(8) == "Low"


def test_risk_ignores_low_grade_contradictions():
    item = {"source": "Plain text.", "records": [], "rows": []}
    low = build(
        kind="contradiction",
        fingerprint_parts=("x", 1),
        severity="Low",
        data={
            "category": "business_rule",
            "statements": [
                {"source": "original", "quote": "Plain", "start": 0, "end": 5},
                {"source": "original", "quote": "text.", "start": 6, "end": 11},
            ],
            "affected_requirements": ["a"],
            "explanation": "e",
            "suggested_question": "q",
            "detected_by": "rule",
            "rule_id": "intent.opposition",
        },
        evidence=[],
    )
    signals = {finding["fingerprint"] for finding in risk.detect(item, [], [low], [])}
    assert fingerprint("risk", "risk.severe_contradiction") not in signals


# -------------------------------------------------------------------------------- ranking


def test_ranking_orders_by_explainable_score():
    rows = [
        row("Critical thing", rid="a", severity="Critical"),
        row("Child of a", rid="b", severity="High", parent="a"),
        row("Medium thing used twice", rid="c", severity="Medium"),
        row("Uses c", rid="d", severity="Low", parent="c"),
        row("Also uses c", rid="e", severity="Low", parent="c"),
    ]
    item = {"rows": rows, "source": "", "records": []}
    ranked = ranking.rank(item, ["a", "b", "c", "d", "e"], {})
    assert ranked[0]["requirement"] == "a"
    # b depends on an unconfirmed parent, so it is gated out rather than ranked.
    assert "b" not in {entry["requirement"] for entry in ranked}
    assert ranked[1]["requirement"] == "c"
    assert "impact" in ranked[0]["rank_reason"]
    assert ranked[0]["rank"] > ranked[1]["rank"]
    # d and e hang off the unconfirmed c, so they are gated out too.
    assert len(ranked) == 2


def test_ranking_uses_quality_uncertainty():
    rows = [row("Thing one", rid="a", severity="Medium"), row("Thing two", rid="b", severity="Medium")]
    item = {"rows": rows, "source": "", "records": []}
    weak = {"clarity": 1, "completeness": 1, "testability": 1, "consistency": 1, "feasibility": 1}
    ranked = ranking.rank(item, ["a", "b"], {"a": weak})
    assert ranked[0]["requirement"] == "a"
    assert ranked[0]["factors"]["uncertainty"] == 5


# ---------------------------------------------------------------------------------- scope


def test_scope_classification():
    old = [
        dict(row("Old wording", rid="a", lifecycle="Confirmed")),
        dict(row("Removed thing", rid="gone", lifecycle="Confirmed")),
    ]
    item = {
        "source": "",
        "records": [],
        "rows": [
            dict(row("New wording", rid="a", lifecycle="Confirmed")),
            dict(row("Added thing", rid="new", lifecycle="Confirmed")),
        ],
    }
    changes = scope.diff(item, {"rows": old, "records": []})
    kinds = {change["data"]["change_type"] for change in changes}
    assert kinds == {"addition", "removal", "modification"}
    modification = next(c for c in changes if c["data"]["change_type"] == "modification")
    assert modification["data"]["original"] == "Old wording"
    assert modification["data"]["requested"] == "New wording"
    assert modification["data"]["approval_required"] is True


def test_scope_impact_propagates_dependencies():
    rows = [
        dict(row("Root", rid="a")),
        dict(row("Child", rid="b", parent="a")),
        dict(row("Grandchild", rid="c", parent="b")),
    ]
    assert scope.descendants(rows, "a") == ["a", "b", "c"]


def test_scope_labels_are_indicative_not_invented():
    item = {"source": "", "records": [], "rows": [dict(row("x", rid="a"))]}
    changes = scope.diff(item, {"rows": [], "records": []})
    assert changes
    payload = changes[0]["data"]
    assert payload["schedule_impact"] in ("none", "days", "weeks", "unknown")
    assert payload["cost_impact"] in ("none", "minor", "material", "unknown")
    assert payload["basis"]


# ------------------------------------------------------------------------- fingerprints


def test_fingerprints_are_stable_and_distinct():
    assert fingerprint("risk", "signal") == fingerprint("risk", "signal")
    assert fingerprint("risk", "signal") != fingerprint("risk", "other")
    assert fingerprint("risk", "signal") != fingerprint("quality", "signal")
    with pytest.raises(ValueError):
        fingerprint("nonsense", "x")


def test_payload_validation_rejects_bad_data():
    with pytest.raises(Exception):
        validate_data("risk", {"category": "scope", "probability": 4, "impact": 4, "score": 99,
                               "mitigation": "m", "basis": "b"})
    with pytest.raises(Exception):
        validate_data("quality", {"requirement": "a", "total": 120, "dimensions": {}})


# ------------------------------------------------------------------- API and persistence


def start(source_value=STORE):
    result = client.post("/api/projects", json={"source": source_value})
    assert result.status_code == 200, result.text
    return result.json()


def analyse(token, revision, mode="deterministic"):
    return client.post(
        f"/api/v1/projects/{token}/analysis", json={"revision": revision, "mode": mode}
    )


def test_legacy_projection_contract_is_unchanged():
    project_ = start("A modern website.")
    assert set(project_) == {
        "token",
        "name",
        "project_type",
        "source",
        "use_groq",
        "draft",
        "revision",
        "updated",
        "rows",
        "allRows",
        "records",
        "queue",
        "readiness",
        "transcript",
        "warning",
    }


def test_analysis_persists_findings():
    project_ = start()
    response = analyse(project_["token"], project_["revision"])
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["run"]["status"] == "succeeded"
    assert body["run"]["engine_version"]
    assert body["run"]["mode"] == "deterministic"
    assert body["counts"]["total"] == len(body["findings"])
    kinds = {finding["kind"] for finding in body["findings"]}
    assert {"contradiction", "quality", "ambiguity", "risk"} <= kinds


def test_repeat_analysis_is_idempotent():
    project_ = start()
    first = analyse(project_["token"], project_["revision"]).json()
    second = analyse(project_["token"], project_["revision"]).json()
    assert second["run"]["stats"]["inserted"] == 0
    assert second["counts"]["total"] == first["counts"]["total"]
    assert {f["fingerprint"] for f in second["findings"]} == {
        f["fingerprint"] for f in first["findings"]
    }


def test_analysis_rejects_a_stale_revision():
    project_ = start()
    stale = analyse(project_["token"], project_["revision"] + 5)
    assert stale.status_code == 409
    assert stale.json()["code"] == "stale_revision"


def test_analysis_rejects_an_unknown_mode():
    project_ = start()
    response = client.post(
        f"/api/v1/projects/{project_['token']}/analysis",
        json={"revision": project_["revision"], "mode": "magic"},
    )
    assert response.status_code == 422


def test_analysis_of_an_unknown_project():
    assert analyse("no-such-token", 1).status_code == 404


def test_review_workflow_enforces_transitions():
    project_ = start()
    token, revision = project_["token"], project_["revision"]
    body = analyse(token, revision).json()
    finding = next(f for f in body["findings"] if f["kind"] == "contradiction")

    dismiss_without_note = client.post(
        f"/api/v1/projects/{token}/findings/{finding['id']}",
        json={"revision": revision, "action": "dismiss", "note": ""},
    )
    assert dismiss_without_note.status_code == 422
    assert dismiss_without_note.json()["code"] == "note_required"

    accepted = client.post(
        f"/api/v1/projects/{token}/findings/{finding['id']}",
        json={"revision": revision, "action": "accept", "note": "Confirmed with the client."},
    )
    assert accepted.status_code == 200
    assert accepted.json()["finding"]["status"] == "accepted"
    assert accepted.json()["project_projection"]["revision"] == revision

    resolved = client.post(
        f"/api/v1/projects/{token}/findings/{finding['id']}",
        json={"revision": revision, "action": "resolve", "note": "Accounts will be optional."},
    )
    assert resolved.status_code == 200
    assert resolved.json()["finding"]["data"]["resolution"] == "Accounts will be optional."

    twice = client.post(
        f"/api/v1/projects/{token}/findings/{finding['id']}",
        json={"revision": revision, "action": "resolve", "note": "again"},
    )
    assert twice.status_code == 422
    assert twice.json()["code"] == "invalid_transition"


def test_review_survives_reanalysis():
    project_ = start()
    token, revision = project_["token"], project_["revision"]
    body = analyse(token, revision).json()
    finding = next(f for f in body["findings"] if f["kind"] == "ambiguity")
    assert client.post(
        f"/api/v1/projects/{token}/findings/{finding['id']}",
        json={"revision": revision, "action": "dismiss", "note": "Known and accepted."},
    ).status_code == 200
    again = analyse(token, revision).json()
    kept = next(f for f in again["findings"] if f["id"] == finding["id"])
    assert kept["status"] == "dismissed"


def test_finding_detail_and_filters():
    project_ = start()
    token, revision = project_["token"], project_["revision"]
    body = analyse(token, revision).json()
    target = body["findings"][0]

    assert client.get(f"/api/v1/projects/{token}/findings/{target['id']}").json()["finding"]["id"] == target["id"]
    assert client.get(f"/api/v1/projects/{token}/findings/not-a-finding").status_code == 404

    risks = client.get(f"/api/v1/projects/{token}/findings?kind=risk").json()
    assert all(item["kind"] == "risk" for item in risks["items"])
    assert client.get(f"/api/v1/projects/{token}/findings?kind=nonsense").status_code == 422
    assert client.get(f"/api/v1/projects/{token}/findings?severity=Severe").status_code == 422
    assert client.get(f"/api/v1/projects/{token}/findings?limit=0").status_code == 422

    page = client.get(f"/api/v1/projects/{token}/findings?limit=2").json()
    assert len(page["items"]) == 2
    if page["next_cursor"]:
        following = client.get(
            f"/api/v1/projects/{token}/findings?limit=2&cursor={page['next_cursor']}"
        ).json()
        assert {item["id"] for item in following["items"]}.isdisjoint(
            {item["id"] for item in page["items"]}
        )


def test_quality_and_clarification_endpoints():
    project_ = start()
    token, revision = project_["token"], project_["revision"]
    analyse(token, revision)
    quality_body = client.get(f"/api/v1/projects/{token}/quality").json()
    assert quality_body["available"] is True
    assert quality_body["items"]
    assert all(0 <= item["total"] <= 100 for item in quality_body["items"])
    assert client.get(f"/api/v1/projects/{token}/quality?requirement=no-such").status_code == 404

    questions = client.get(f"/api/v1/projects/{token}/clarification/next?limit=3").json()
    assert 1 <= len(questions["items"]) <= 3
    assert all(entry["rank_reason"] for entry in questions["items"])


def test_scope_endpoint_requires_a_baseline():
    project_ = start()
    token, revision = project_["token"], project_["revision"]
    assert client.get(f"/api/v1/projects/{token}/scope/diff").status_code == 422
    assert client.get(f"/api/v1/projects/{token}/scope/diff?baseline=latest").status_code == 422

    client.post(
        f"/api/projects/{token}/work/snapshot",
        json={"revision": revision, "value": "Approved scope"},
    )
    latest = client.get(f"/api/v1/projects/{token}/scope/diff?baseline=latest")
    assert latest.status_code == 200
    assert latest.json()["baseline"]["label"] == "Approved scope"
    assert "changes" in latest.json()


def test_meta_endpoint():
    body = client.get("/api/v1/meta").json()
    assert body["finding_kinds"] == list(
        ("contradiction", "duplicate", "quality", "ambiguity", "scope_change", "risk")
    )
    assert "Assumption" in body["register_kinds"]
    assert "semantic" in body["analysis_modes"]
    assert body["prompts"]
