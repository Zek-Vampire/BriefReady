"""Validated domain models for the intelligence layer."""

from Siddharth.app.domain.evidence import Evidence, resolve, sources_for, verify
from Siddharth.app.domain.finding import (
    AMBIGUITY_CHECKS,
    CONTRADICTION_CATEGORIES,
    FINDING_KINDS,
    FINDING_STATUSES,
    RISK_CATEGORIES,
    SCOPE_CHANGE_TYPES,
    SEVERITIES,
    build as build_finding,
    fingerprint,
    validate_data,
)

__all__ = [
    "AMBIGUITY_CHECKS",
    "CONTRADICTION_CATEGORIES",
    "Evidence",
    "FINDING_KINDS",
    "FINDING_STATUSES",
    "RISK_CATEGORIES",
    "SCOPE_CHANGE_TYPES",
    "SEVERITIES",
    "build",
    "build_finding",
    "fingerprint",
    "resolve",
    "sources_for",
    "validate_data",
    "verify",
]
