"""Provider abstraction, prompt versioning, the semantic evidence guard and failure fallback.

No test here touches the network. The provider is either a fake or a recorder, so the
assertions are about our own validation logic — which is the part that must be trustworthy.
"""

import asyncio
import json
from pathlib import Path

import pytest

from Siddharth.app.ai import prompts
from Siddharth.app.ai.groq_provider import GroqProvider
from Siddharth.app.ai.provider import (
    LLMRequest,
    LLMResult,
    ProviderRejected,
    ProviderUnavailable,
    summarise,
)
from Siddharth.app.ai.schemas import SemanticConflictBatch
from Siddharth.app.services import intelligence as service

HERE = Path(__file__).resolve().parent
AI = HERE / "fixtures" / "ai"
RECORDED = json.loads((AI / "recorded" / "semantic_batch.json").read_text(encoding="utf-8"))["response"]

SOURCE = (
    "The first release will not include a client portal. "
    "Clients will sign in to the portal to review documents. "
    "Guest checkout must be available. Customers must register before payment."
)


class FakeProvider:
    """Records the request and replays a fixed payload."""

    name = "fake"

    def __init__(self, payload):
        self.payload = payload
        self.requests: list[LLMRequest] = []

    async def complete(self, request: LLMRequest) -> LLMResult:
        self.requests.append(request)
        validated = request.schema.model_validate(self.payload)
        return LLMResult(
            data=validated.model_dump(mode="json"),
            provider=self.name,
            model="fake-1",
            prompt_version=request.prompt_version,
        )


class BrokenProvider:
    name = "broken"

    async def complete(self, request: LLMRequest) -> LLMResult:
        raise ProviderUnavailable("Groq reached its usage limit. Try again later.")


class GarbageProvider:
    name = "garbage"

    async def complete(self, request: LLMRequest) -> LLMResult:
        raise ProviderRejected("The model returned a response that did not match the required schema.")


def item():
    return {"source": SOURCE, "records": [], "rows": []}


# ------------------------------------------------------------------------- prompt registry


def test_prompt_registry_is_versioned():
    prompt = prompts.get("semantic_conflicts")
    assert prompt.version == "2"
    assert prompt.id == "semantic_conflicts@2"
    assert "character-for-character" in prompt.instructions
    assert prompts.get("semantic_conflicts", "2") is prompt
    assert "semantic_conflicts@2" in prompts.ids()


def test_prompt_versions_are_addressed_not_mutated():
    with pytest.raises(KeyError):
        prompts.get("semantic_conflicts", "1")
    with pytest.raises(KeyError):
        prompts.get("no_such_prompt")


# ------------------------------------------------------------------------- request metadata


def test_request_metadata_never_includes_the_payload():
    request = LLMRequest(
        name="semantic_conflicts",
        version="2",
        instructions="x",
        context={"statements": [{"id": "s0", "text": "secret client wording"}]},
        limit=100,
        schema=SemanticConflictBatch,
    )
    meta = summarise(request)
    assert "secret client wording" not in json.dumps(meta)
    assert meta["prompt"] == "semantic_conflicts@2"
    assert meta["schema"] == "SemanticConflictBatch"


# ------------------------------------------------------------------- semantic pass behaviour


def test_semantic_pass_accepts_only_verifiable_evidence():
    provider = FakeProvider(RECORDED)
    findings, stats, prompt_version = asyncio.run(
        service.detect_all(item(), mode="semantic", provider=provider)
    )
    assert prompt_version == "semantic_conflicts@2"
    assert stats["semantic_considered"] == 4

    semantic = [f for f in findings if f["data"].get("detected_by") == "semantic"]
    assert len(semantic) == 1
    assert semantic[0]["data"]["statements"][0]["quote"] == (
        "The first release will not include a client portal."
    )
    # One fabricated quotation and one restatement of a deterministic pair are rejected.
    assert stats["rejected"] == 2
    rules = [f for f in findings if f["kind"] == "contradiction" and f["data"]["detected_by"] == "rule"]
    assert len(rules) == 1


def test_semantic_pass_sends_only_statements():
    provider = FakeProvider({"conflicts": []})
    asyncio.run(service.detect_all(item(), mode="semantic", provider=provider))
    request = provider.requests[0]
    assert set(request.context) == {"statements"}
    assert all(set(entry) == {"id", "text"} for entry in request.context["statements"])
    assert request.schema is SemanticConflictBatch


def test_deterministic_results_survive_provider_failure():
    for provider in (BrokenProvider(), GarbageProvider()):
        findings, stats, _ = asyncio.run(
            service.detect_all(item(), mode="semantic", provider=provider)
        )
        assert stats["provider_error"]
        assert any(f["kind"] == "contradiction" for f in findings)
        assert all(
            f["data"].get("detected_by") == "rule"
            for f in findings
            if f["kind"] == "contradiction"
        )


def test_deterministic_mode_never_calls_a_provider():
    provider = FakeProvider({"conflicts": []})
    asyncio.run(service.detect_all(item(), mode="deterministic", provider=provider))
    assert provider.requests == []


def test_empty_semantic_batch_is_harmless():
    provider = FakeProvider({"conflicts": []})
    findings, stats, _ = asyncio.run(
        service.detect_all(item(), mode="semantic", provider=provider)
    )
    assert stats["rejected"] == 0
    assert stats["contradictions"] == len([f for f in findings if f["kind"] == "contradiction"])


# ------------------------------------------------------------------------ schema rejection


def test_schema_rejects_out_of_vocabulary_output():
    with pytest.raises(Exception):
        SemanticConflictBatch.model_validate(
            {
                "conflicts": [
                    {
                        "a_quote": "a",
                        "b_quote": "b",
                        "category": "made_up",
                        "explanation": "e",
                        "severity": "Severe",
                        "suggested_question": "q",
                    }
                ]
            }
        )


def test_schema_rejects_extra_keys():
    with pytest.raises(Exception):
        SemanticConflictBatch.model_validate(
            {"conflicts": [], "confidence": 0.9}
        )


# ------------------------------------------------------------------------ groq adapter


def test_groq_adapter_maps_transport_errors(monkeypatch):
    from Siddharth import groq

    async def boom(*args, **kwargs):
        raise groq.ProviderError("Set GROQ_API_KEY on the server or use local analysis.")

    monkeypatch.setattr(groq, "complete", boom)
    request = LLMRequest(
        name="semantic_conflicts",
        version="2",
        instructions="x",
        context={"statements": []},
        limit=10,
        schema=SemanticConflictBatch,
    )
    with pytest.raises(ProviderUnavailable):
        asyncio.run(GroqProvider().complete(request))


def test_groq_adapter_rejects_invalid_payloads(monkeypatch):
    from Siddharth import groq

    async def wrong(*args, **kwargs):
        return {"not_conflicts": "nope"}

    monkeypatch.setattr(groq, "complete", wrong)
    request = LLMRequest(
        name="semantic_conflicts",
        version="2",
        instructions="x",
        context={"statements": []},
        limit=10,
        schema=SemanticConflictBatch,
    )

    with pytest.raises(ProviderRejected):
        asyncio.run(GroqProvider().complete(request))
