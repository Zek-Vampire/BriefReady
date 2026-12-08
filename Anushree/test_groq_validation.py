"""Groq validation: the thirteen scenarios Phase 1.5 requires, without touching the network.

Every case drives the real adapter (`GroqProvider`) and the real orchestrator, and only the
transport (`Siddharth.groq.complete`) is replaced. That keeps the assertions about behaviour a
user would see: the deterministic findings survive, a rejected semantic suggestion is counted,
attribution is preserved, and no credential or client text reaches a log record.

Scenario 14 (a live call against Groq) needs `GROQ_API_KEY`; it is skipped and reported as
BLOCKED by `Anushree/groq_live_check.py` rather than pretended here.
"""

import asyncio
import json
import logging

import pytest

from Siddharth import groq
from Siddharth.app.ai.groq_provider import GroqProvider, provider_if_configured
from Siddharth.app.ai.provider import LLMRequest, ProviderRejected, ProviderUnavailable
from Siddharth.app.ai.schemas import SemanticConflictBatch
from Siddharth.app.services import intelligence as service

SOURCE = (
    "Guest checkout must be available. Customers must register before payment. "
    "The first release will not include a client portal. "
    "Clients will sign in to the portal to review documents."
)

GOOD = {
    "conflicts": [
        {
            "a_quote": "The first release will not include a client portal.",
            "b_quote": "Clients will sign in to the portal to review documents.",
            "category": "business_rule",
            "explanation": "The portal is excluded in one statement and described as built.",
            "severity": "High",
            "suggested_question": "Is the client portal in the first release?",
        }
    ]
}


def item():
    return {"source": SOURCE, "records": [], "rows": []}


def request():
    return LLMRequest(
        name="semantic_conflicts",
        version="2",
        instructions="x",
        context={"statements": [{"id": "s0", "text": SOURCE}]},
        limit=100,
        schema=SemanticConflictBatch,
    )


def transport(monkeypatch, result=None, error=None):
    """Replace only the transport. `result` is returned, `error` is raised."""
    calls = {"n": 0}

    async def fake(*args, **kwargs):
        calls["n"] += 1
        if error is not None:
            raise error
        return result

    monkeypatch.setattr(groq, "complete", fake)
    return calls


def analyse(mode="semantic"):
    return asyncio.run(service.detect_all(item(), mode=mode, provider=GroqProvider()))


# ---------------------------------------------------------------- 1. valid response


def test_1_valid_structured_response_is_accepted(monkeypatch):
    transport(monkeypatch, GOOD)
    findings, stats, version = analyse()
    semantic = [f for f in findings if f["data"].get("detected_by") == "semantic"]
    assert len(semantic) == 1
    assert stats["rejected"] == 0
    assert version == "semantic_conflicts@2"
    assert stats["prompt_version"] == "semantic_conflicts@2"


# ------------------------------------------------------- 2. malformed / non-JSON response


def test_2_malformed_response_is_rejected_not_crashed(monkeypatch):
    transport(monkeypatch, "{not json at all")
    findings, stats, _ = analyse()
    assert stats["provider_error"]
    assert any(f["kind"] == "contradiction" for f in findings)  # deterministic work survives
    assert all(
        f["data"].get("detected_by") == "rule"
        for f in findings
        if f["kind"] == "contradiction"
    )


# --------------------------------------------------------------- 3. missing required fields


def test_3_missing_required_fields_are_rejected(monkeypatch):
    transport(monkeypatch, {"conflicts": [{"a_quote": "Guest checkout must be available."}]})
    findings, stats, _ = analyse()
    assert stats["provider_error"]
    assert all(
        f["data"].get("detected_by") == "rule"
        for f in findings
        if f["kind"] == "contradiction"
    )


# ------------------------------------------------------------- 4. unexpected extra fields


def test_4_unexpected_fields_are_rejected(monkeypatch):
    payload = json.loads(json.dumps(GOOD))
    payload["confidence"] = 0.93
    transport(monkeypatch, payload)
    findings, stats, _ = analyse()
    assert stats["provider_error"]
    assert not [f for f in findings if f["data"].get("detected_by") == "semantic"]


# ------------------------------------------------------------------- 5. empty response


def test_5_empty_response_is_harmless(monkeypatch):
    transport(monkeypatch, {})
    findings, stats, _ = analyse()
    assert stats["rejected"] == 0
    assert stats["semantic_considered"] > 0
    assert any(f["kind"] == "contradiction" for f in findings)


# ------------------------------------------------------- 6, 7, 8. timeout / rate limit / 5xx


@pytest.mark.parametrize(
    "message",
    [
        "Groq request timed out after 20 seconds.",
        "Groq rate limit reached (429). Try again shortly.",
        "Groq returned a server error (500).",
    ],
)
def test_6_7_8_transport_failures_degrade_to_deterministic(monkeypatch, message):
    calls = transport(monkeypatch, error=groq.ProviderError(message))
    findings, stats, _ = analyse()
    assert calls["n"] == 1  # no retry storm
    assert stats["provider_error"] == message
    assert any(f["kind"] == "contradiction" for f in findings)
    assert stats["semantic_considered"] > 0


def test_transport_errors_map_to_provider_unavailable(monkeypatch):
    transport(monkeypatch, error=groq.ProviderError("Groq rate limit reached (429)."))
    with pytest.raises(ProviderUnavailable):
        asyncio.run(GroqProvider().complete(request()))


# ------------------------------------------------------- 9, 10. invalid / fabricated quote


def test_9_paraphrased_quotation_is_rejected(monkeypatch):
    transport(
        monkeypatch,
        {
            "conflicts": [
                {
                    "a_quote": "The first release excludes a client portal.",  # not verbatim
                    "b_quote": "Clients will sign in to the portal to review documents.",
                    "category": "business_rule",
                    "explanation": "e",
                    "severity": "High",
                    "suggested_question": "q",
                }
            ]
        },
    )
    findings, stats, _ = analyse()
    assert stats["rejected"] == 1
    assert not [f for f in findings if f["data"].get("detected_by") == "semantic"]


def test_10_fabricated_quotation_is_rejected(monkeypatch):
    transport(
        monkeypatch,
        {
            "conflicts": [
                {
                    "a_quote": "The client portal is required by 2027.",
                    "b_quote": "Clients will sign in to the portal to review documents.",
                    "category": "business_rule",
                    "explanation": "e",
                    "severity": "High",
                    "suggested_question": "q",
                }
            ]
        },
    )
    findings, stats, _ = analyse()
    assert stats["rejected"] == 1
    assert not [f for f in findings if f["data"].get("detected_by") == "semantic"]


# ------------------------------------------------------ 11. duplicate semantic suggestion


def test_11_restating_a_deterministic_pair_is_rejected(monkeypatch):
    transport(
        monkeypatch,
        {
            "conflicts": [
                {
                    "a_quote": "Guest checkout must be available.",
                    "b_quote": "Customers must register before payment.",
                    "category": "access_rule",
                    "explanation": "Same pair the rule already found.",
                    "severity": "High",
                    "suggested_question": "q",
                }
            ]
        },
    )
    findings, stats, _ = analyse()
    assert stats["rejected"] >= 1
    assert not [f for f in findings if f["data"].get("detected_by") == "semantic"]


def test_11b_repeating_the_same_batch_twice_yields_one_finding(monkeypatch):
    payload = {
        "conflicts": [
            GOOD["conflicts"][0],
            dict(GOOD["conflicts"][0]),  # identical second entry
        ]
    }
    transport(monkeypatch, payload)
    findings, stats, _ = analyse()
    semantic = [f for f in findings if f["data"].get("detected_by") == "semantic"]
    assert len(semantic) == 1
    assert stats["rejected"] == 1


# ------------------------------------------- 12. repeated analysis of unchanged project


def test_12_repeated_analysis_is_stable(monkeypatch):
    transport(monkeypatch, GOOD)
    first, first_stats, _ = analyse()
    second, second_stats, _ = analyse()
    assert [f["fingerprint"] for f in first] == [f["fingerprint"] for f in second]
    assert len(first) == len(second)
    assert first_stats["rejected"] == second_stats["rejected"]


# ------------------------------------------------- 13. provider failure keeps determinism


def test_13_provider_failure_never_erases_deterministic_findings(monkeypatch):
    transport(monkeypatch, GOOD)
    with_provider, _, _ = analyse()
    transport(monkeypatch, error=groq.ProviderError("Groq rate limit reached (429)."))
    without_provider, stats, _ = analyse()
    rule_ids = lambda findings: sorted(  # noqa: E731
        f["fingerprint"]
        for f in findings
        if f["kind"] == "contradiction" and f["data"].get("detected_by") == "rule"
    )
    assert rule_ids(with_provider) == rule_ids(without_provider)
    assert stats["provider_error"]
    assert stats["semantic_considered"] > 0


# ---------------------------------------------------------------- credential handling


def test_provider_is_only_offered_when_a_key_exists(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    assert provider_if_configured() is None
    monkeypatch.setenv("GROQ_API_KEY", "test-key-not-a-real-credential")
    assert provider_if_configured() is not None


def test_logs_never_contain_the_key_or_the_client_text(monkeypatch, caplog):
    monkeypatch.setenv("GROQ_API_KEY", "sk-should-never-appear")
    transport(monkeypatch, GOOD)
    with caplog.at_level(logging.DEBUG, logger="briefready.ai"):
        analyse()
    emitted = "\n".join(record.getMessage() for record in caplog.records)
    assert "sk-should-never-appear" not in emitted
    assert "Guest checkout" not in emitted


def test_invalid_payload_is_a_rejection_not_an_outage(monkeypatch):
    transport(monkeypatch, {"conflicts": [{"a_quote": 1}]})
    with pytest.raises(ProviderRejected):
        asyncio.run(GroqProvider().complete(request()))
