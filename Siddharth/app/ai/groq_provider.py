"""Groq adapter over the existing transport.

This wraps :func:`Siddharth.groq.complete` rather than replacing it, so the provider behaviour
the current tests assert (schema selection, one constrained-retry, error phrasing) is exactly
preserved. The adapter only adds: prompt identity, structured validation, and logging that
cannot leak a key or client content.
"""

from __future__ import annotations

import logging
import os

from pydantic import ValidationError

from Siddharth import groq
from Siddharth.app.ai.provider import (
    LLMRequest,
    LLMResult,
    ProviderRejected,
    ProviderUnavailable,
    summarise,
)

log = logging.getLogger("briefready.ai")


class GroqProvider:
    """The only provider in Phase 1. A second provider only needs this interface."""

    name = "groq"

    @property
    def model(self) -> str:
        return os.getenv("GROQ_MODEL") or "openai/gpt-oss-20b"

    async def complete(self, request: LLMRequest) -> LLMResult:
        meta = summarise(request)
        try:
            data = await groq.complete(
                request.instructions, request.context, request.limit, request.schema
            )
        except groq.ProviderError as exc:
            # Message text comes from the transport and never contains the credential.
            log.warning("provider unavailable %s: %s", meta["prompt"], exc)
            raise ProviderUnavailable(str(exc)) from None
        try:
            validated = request.schema.model_validate(data)
        except ValidationError:
            log.warning("provider returned an invalid payload for %s", meta["prompt"])
            raise ProviderRejected(
                "The model returned a response that did not match the required schema."
            ) from None
        log.info(
            "provider ok %s model=%s context_bytes=%s",
            meta["prompt"],
            self.model,
            meta["context_bytes"],
        )
        return LLMResult(
            data=validated.model_dump(mode="json"),
            provider=self.name,
            model=self.model,
            prompt_version=request.prompt_version,
        )


def provider_if_configured() -> GroqProvider | None:
    """Return a provider only when a key is present, so the UI can disable the option."""
    return GroqProvider() if os.getenv("GROQ_API_KEY", "").strip() else None
