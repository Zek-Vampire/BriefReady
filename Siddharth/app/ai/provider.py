"""The provider boundary.

Nothing above this module knows which model is used. A caller builds an :class:`LLMRequest`
(prompt identity, instructions, context, schema) and receives a validated :class:`LLMResult`.
Two failure modes are distinguished because they need different handling:

* :class:`ProviderUnavailable` — no key, network, quota. The deterministic engine still works,
  so the caller degrades instead of failing the whole run.
* :class:`ProviderRejected` — the model answered but the answer did not match the schema. That
  is a defect in the response, not an outage.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable

from pydantic import BaseModel


class ProviderUnavailable(Exception):
    """The provider cannot be reached, is not configured, or refused the request."""


class ProviderRejected(Exception):
    """The provider replied, but the reply did not satisfy the declared schema."""


@dataclass(frozen=True)
class LLMRequest:
    name: str
    version: str
    instructions: str
    context: dict
    limit: int
    schema: type[BaseModel]

    @property
    def prompt_version(self) -> str:
        return f"{self.name}@{self.version}"


@dataclass(frozen=True)
class LLMResult:
    data: dict
    provider: str
    model: str
    prompt_version: str
    attempts: int = 1


@runtime_checkable
class LLMProvider(Protocol):
    name: str

    async def complete(self, request: LLMRequest) -> LLMResult:  # pragma: no cover - protocol
        ...


def summarise(request: LLMRequest) -> dict[str, Any]:
    """Loggable metadata about a call: never the payload, never a credential."""
    return {
        "prompt": request.prompt_version,
        "schema": request.schema.__name__,
        "context_keys": sorted(request.context),
        "context_bytes": len(str(request.context)),
    }
