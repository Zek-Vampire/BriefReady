"""Finding vocabulary, structured payloads and stable fingerprints.

Every finding is one row in ``findings`` whose ``data`` column holds a payload validated by
the model registered for its kind. The payload models are the contract the API returns and
the UI renders, so they are the single place a shape is defined.

Fingerprints make re-analysis idempotent: the same detection over the same evidence must
produce the same fingerprint, and the unique ``(project, kind, fingerprint)`` constraint then
collapses the duplicate instead of growing the table.
"""

from __future__ import annotations

import hashlib
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from Siddharth.app.domain.evidence import Evidence

FINDING_KINDS = (
    "contradiction",
    "duplicate",
    "quality",
    "ambiguity",
    "scope_change",
    "risk",
)
SEVERITIES = ("Low", "Medium", "High", "Critical")
FINDING_STATUSES = ("open", "accepted", "dismissed", "resolved")
SEVERITY_RANK = {"Critical": 4, "High": 3, "Medium": 2, "Low": 1}

CONTRADICTION_CATEGORIES = (
    "access_rule",
    "business_rule",
    "deadline",
    "technical_decision",
    "permission",
    "constraint",
    "numeric_target",
)
SCOPE_CHANGE_TYPES = ("addition", "removal", "modification", "constraint")
RISK_CATEGORIES = ("scope", "technical", "delivery", "dependency", "data", "adoption")
AMBIGUITY_CHECKS = (
    "vague_term",
    "relative_quantity",
    "missing_numeric_target",
    "unnamed_role",
    "missing_error_handling",
    "no_verification",
    "plural_role",
)
RISK_STATUSES = ("open", "mitigated", "accepted", "closed")


def fingerprint(kind: str, *parts: object) -> str:
    """Stable identity for a detection: kind plus its normalised subject keys.

    Deliberately excludes prose, severity and confidence: rewording an explanation must
    update the existing finding, not create a second one.
    """
    if kind not in FINDING_KINDS:
        raise ValueError(f"unknown finding kind {kind!r}")
    payload = "|".join([kind, *(str(part) for part in parts)])
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class _Payload(BaseModel):
    model_config = {"extra": "forbid"}


class ContradictionPayload(_Payload):
    category: Literal[CONTRADICTION_CATEGORIES]  # type: ignore[valid-type]
    statements: list[Evidence] = Field(min_length=2, max_length=2)
    affected_requirements: list[str] = Field(default_factory=list)
    explanation: str = Field(min_length=1, max_length=2000)
    suggested_question: str = Field(min_length=1, max_length=500)
    detected_by: Literal["rule", "semantic"]
    rule_id: str | None = None

    @field_validator("statements")
    @classmethod
    def _distinct(cls, value: list[Evidence]) -> list[Evidence]:
        if value[0].quote == value[1].quote:
            raise ValueError("a contradiction needs two different statements")
        return value


class DuplicatePayload(_Payload):
    classification: Literal["exact", "paraphrase", "overlap", "related_distinct"]
    similarity: float = Field(ge=0.0, le=1.0)
    primary: str
    duplicates: list[str] = Field(min_length=1, max_length=20)
    recommended_action: Literal["merge", "retain", "separate"]
    explanation: str = Field(default="", max_length=2000)


class QualityPayload(_Payload):
    requirement: str
    total: int = Field(ge=0, le=100)
    dimensions: dict[str, int]
    deductions: list[dict] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)


class AmbiguityPayload(_Payload):
    requirement: str
    checks: list[Literal[AMBIGUITY_CHECKS]] = Field(min_length=1)  # type: ignore[valid-type]
    explanation: str = Field(min_length=1, max_length=2000)
    suggested_question: str = Field(min_length=1, max_length=500)


class ScopeChangePayload(_Payload):
    change_type: Literal[SCOPE_CHANGE_TYPES]  # type: ignore[valid-type]
    original: str | None = None
    requested: str
    affected_requirements: list[str] = Field(default_factory=list)
    affected_deliverables: list[str] = Field(default_factory=list)
    schedule_impact: Literal["none", "days", "weeks", "unknown"] = "unknown"
    cost_impact: Literal["none", "minor", "material", "unknown"] = "unknown"
    approval_required: bool = True
    basis: str = ""


class RiskPayload(_Payload):
    category: Literal[RISK_CATEGORIES]  # type: ignore[valid-type]
    probability: int = Field(ge=1, le=5)
    impact: int = Field(ge=1, le=5)
    score: int = Field(ge=1, le=25)
    evidence: list[Evidence] = Field(default_factory=list)
    affected_requirements: list[str] = Field(default_factory=list)
    mitigation: str = Field(min_length=1, max_length=1000)
    owner: str = ""
    status: Literal["open", "mitigated", "accepted", "closed"] = "open"
    basis: str = Field(min_length=1, max_length=1000)

    @field_validator("score")
    @classmethod
    def _arithmetic(cls, value: int, info) -> int:
        probability = info.data.get("probability")
        impact = info.data.get("impact")
        if probability and impact and value != probability * impact:
            raise ValueError("risk score must equal probability x impact")
        return value


PAYLOADS: dict[str, type[_Payload]] = {
    "contradiction": ContradictionPayload,
    "duplicate": DuplicatePayload,
    "quality": QualityPayload,
    "ambiguity": AmbiguityPayload,
    "scope_change": ScopeChangePayload,
    "risk": RiskPayload,
}


def validate_data(kind: str, data: dict) -> dict:
    """Validate a payload against its kind's model and return plain JSON."""
    model = PAYLOADS.get(kind)
    if model is None:
        raise ValueError(f"unknown finding kind {kind!r}")
    return model.model_validate(data).model_dump(mode="json")


def build(
    *,
    kind: str,
    fingerprint_parts: tuple,
    severity: str,
    data: dict,
    requirement: str | None = None,
    score: int | None = None,
    evidence: list[dict] | None = None,
) -> dict:
    """Assemble one finding record ready for validation, persistence and the API."""
    if kind not in FINDING_KINDS:
        raise ValueError(f"unknown finding kind {kind!r}")
    if severity not in SEVERITIES:
        raise ValueError(f"unknown severity {severity!r}")
    return {
        "kind": kind,
        "fingerprint": fingerprint(kind, *fingerprint_parts),
        "severity": severity,
        "score": score,
        "status": "open",
        "requirement": requirement,
        "data": validate_data(kind, data),
        "evidence": evidence if evidence is not None else [],
    }
