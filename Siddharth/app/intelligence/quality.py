"""Requirement quality: a deterministic 100-point rubric.

Every point is attributable. Each dimension produces credit/deduction entries carrying the
rule that moved the score, a rationale, and a concrete fix, so the UI can show
"Clarity 15/25 — vague terms: modern, fast" and "Replace 'fast' with a measured target"
instead of an unexplained number. A model may later *suggest* wording, but it never sets the
score: the rubric has to be reproducible and exactly testable.
"""

from __future__ import annotations

import re

from Siddharth.app.domain.finding import build
from Siddharth.app.intelligence.text import (
    NUMERIC_TOPICS,
    has_measure,
    has_number,
    observable_verb,
    relative_quantities,
    roles,
    vague_terms,
)

# A requirement whose text names a measurable topic is held to the numeric-target expectation
# even when its row id is not the topic name. Phase 1.5: the evaluator found a performance
# requirement scored as though a target were never required.

CLARITY_MAX = 25
COMPLETENESS_MAX = 20
TESTABILITY_MAX = 20
CONSISTENCY_MAX = 20
FEASIBILITY_MAX = 15
TOTAL_MAX = 100

PASS = 60  # the "good enough to schedule" line used by the risk engine

_SCOPE_BOUNDARY = re.compile(
    r"\b(?:include|includes|exclude|excludes|only|except|at least|no more than|within"
    r"|out of scope|not in scope|up to)\b",
    re.I,
)
_ERROR_PATH = re.compile(
    r"\b(?:error|invalid|fail|failure|unavailable|empty|timeout|timed out|reject|denied"
    r"|not found|expire|retry|fallback|edge case)\b",
    re.I,
)
_VERIFICATION = re.compile(
    r"\b(?:verif|measur|test|monitor|audit|check|review|benchmark|instrument)\w*", re.I
)
_PASSIVE = re.compile(
    r"\b(?:is|are|was|were|be|been|being)\s+\w+(?:ed|en)\b", re.I
)
_ACTOR = re.compile(
    r"\b(?:by|owner|team|client|customer|user|admin|staff|manager|we|vendor|agency)\b", re.I
)
_PRONOUN_START = re.compile(r"^(?:it|this|that|they|those|there)\b", re.I)
_THIRD_PARTY = re.compile(
    r"\b(?:razorpay|stripe|paypal|auth0|firebase|google maps|twilio|aws s3|sendgrid"
    r"|mailchimp|shopify|hubspot|salesforce)\b",
    re.I,
)


_TOPIC_WORDS = re.compile(
    r"\b(?:performance|load time|page load|response time|latency|uptime|availability"
    r"|scalab\w*|storage|capacity|throughput|deadline|go[- ]live|launch|accessibility)\b",
    re.I,
)


def text_of(row: dict) -> str:
    return (row.get("answer") or row.get("evidence") or row.get("title") or "").strip()


def _numeric_topic(row: dict, text: str) -> bool:
    """Topic id or explicit topic wording: both mean a number is expected."""
    return row.get("id") in NUMERIC_TOPICS or bool(_TOPIC_WORDS.search(text))


def _entry(rule_id: str, points: int, kind: str, rationale: str, fix: str = "") -> dict:
    return {"rule_id": rule_id, "points": points, "kind": kind, "rationale": rationale, "fix": fix}


def _clarity(text: str) -> tuple[int, list[dict]]:
    score, entries = CLARITY_MAX, []
    if len(text) < 25:
        score -= 10
        entries.append(
            _entry(
                "clarity.too_short",
                -10,
                "deduction",
                f"Only {len(text)} characters, which is rarely enough to state a requirement.",
                "State the actor, the behaviour and the observable outcome.",
            )
        )
    vague = vague_terms(text)
    if vague:
        penalty = 5 * min(len(vague), 3)
        score -= penalty
        entries.append(
            _entry(
                "clarity.vague_terms",
                -penalty,
                "deduction",
                "Unmeasurable terms: " + ", ".join(vague[:6]) + ".",
                "Replace '" + vague[0] + "' with a measurable target or a reference example.",
            )
        )
    if _PRONOUN_START.match(text) and len(text.split()) < 8:
        score -= 5
        entries.append(
            _entry(
                "clarity.pronoun_subject",
                -5,
                "deduction",
                "The subject is a pronoun, so the requirement does not say what it applies to.",
                "Name the object this requirement governs.",
            )
        )
    if _PASSIVE.search(text) and not _ACTOR.search(text):
        score -= 5
        entries.append(
            _entry(
                "clarity.no_actor",
                -5,
                "deduction",
                "Passive wording with no named actor.",
                "Say who performs the action.",
            )
        )
    return max(0, score), entries


def _completeness(row: dict, text: str) -> tuple[int, list[dict]]:
    score, entries = 0, []

    if roles(text) or row.get("owner"):
        score += 5
        entries.append(
            _entry("completeness.actor", 5, "credit", "Names the actor or has an owner.")
        )
    else:
        entries.append(
            _entry(
                "completeness.actor",
                0,
                "deduction",
                "No actor and no owner.",
                "Name who is responsible for this requirement.",
            )
        )

    if _SCOPE_BOUNDARY.search(text):
        score += 5
        entries.append(
            _entry("completeness.scope", 5, "credit", "States an inclusion or exclusion boundary.")
        )
    else:
        entries.append(
            _entry(
                "completeness.scope",
                0,
                "deduction",
                "No stated boundary, so the edges of this requirement are open.",
                "State what is included and what is explicitly excluded.",
            )
        )

    if _numeric_topic(row, text):
        if has_number(text) or has_measure(text):
            score += 5
            entries.append(
                _entry("completeness.target", 5, "credit", "Gives a measurable target.")
            )
        else:
            entries.append(
                _entry(
                    "completeness.target",
                    0,
                    "deduction",
                    "This topic is meaningless without a number, and none is given.",
                    "Add the threshold, volume or date that will be verified.",
                )
            )
    else:
        score += 5
        entries.append(
            _entry(
                "completeness.target", 5, "credit", "No numeric target is required for this topic."
            )
        )

    functional = row.get("category") == "Functional"
    if functional and _ERROR_PATH.search(text):
        score += 5
        entries.append(
            _entry("completeness.failure_path", 5, "credit", "Describes a failure or edge case.")
        )
    elif not functional and _VERIFICATION.search(text):
        score += 5
        entries.append(
            _entry("completeness.failure_path", 5, "credit", "Names how the target is verified.")
        )
    else:
        entries.append(
            _entry(
                "completeness.failure_path",
                0,
                "deduction",
                "No error path described."
                if functional
                else "No verification method described.",
                "Say what should happen when the input is missing, invalid or late."
                if functional
                else "Say how this quality will be measured.",
            )
        )
    return score, entries


def _testability(row: dict, text: str, criteria: list[dict]) -> tuple[int, list[dict]]:
    score, entries = 0, []
    verb = observable_verb(text)
    if verb:
        score += 8
        entries.append(
            _entry("testability.observable", 8, "credit", f"Observable behaviour ('{verb}').")
        )
    else:
        entries.append(
            _entry(
                "testability.observable",
                0,
                "deduction",
                "No observable behaviour a test could assert.",
                "Describe what a reviewer can see happen.",
            )
        )

    if has_measure(text) or has_number(text):
        score += 6
        entries.append(
            _entry("testability.measurable", 6, "credit", "Contains a measurable value.")
        )
    else:
        entries.append(
            _entry(
                "testability.measurable",
                0,
                "deduction",
                "Nothing measurable to compare against.",
                "Add the quantity, state or threshold the test will check.",
            )
        )

    linked = [entry for entry in criteria if entry.get("related") == row.get("id")]
    if linked:
        score += 6
        entries.append(
            _entry(
                "testability.criterion",
                6,
                "credit",
                f"{len(linked)} linked acceptance criterion/criteria.",
            )
        )
    else:
        entries.append(
            _entry(
                "testability.criterion",
                0,
                "deduction",
                "No acceptance criterion is linked.",
                "Propose an acceptance criterion for this requirement.",
            )
        )
    return score, entries


def _consistency(
    row: dict, contradictions: int, duplicate: str | None, by_id: dict[str, dict]
) -> tuple[int, list[dict]]:
    score, entries = CONSISTENCY_MAX, []
    if contradictions:
        penalty = min(15, 10 + 5 * (contradictions - 1))
        score -= penalty
        entries.append(
            _entry(
                "consistency.contradiction",
                -penalty,
                "deduction",
                f"{contradictions} open contradiction(s) involve this requirement.",
                "Resolve the contradiction with the client before scheduling.",
            )
        )
    if duplicate:
        score -= 5
        entries.append(
            _entry(
                "consistency.duplicate",
                -5,
                "deduction",
                f"Overlaps another requirement ({duplicate}).",
                "Merge the duplicate wording or separate the two requirements.",
            )
        )
    parent = row.get("parent") or ""
    if parent:
        parent_row = by_id.get(parent)
        if parent_row is None or parent_row.get("lifecycle") != "Confirmed":
            score -= 5
            entries.append(
                _entry(
                    "consistency.parent",
                    -5,
                    "deduction",
                    "Depends on a requirement that is not confirmed.",
                    "Confirm the parent decision, or remove the dependency.",
                )
            )
    return max(0, score), entries


def _feasibility(row: dict, text: str, records: list[dict]) -> tuple[int, list[dict]]:
    score, entries = 0, []
    related = [entry for entry in records if entry.get("related") == row.get("id")]

    integrations = [entry for entry in related if entry.get("kind") == "Integration"]
    unready = [
        entry
        for entry in integrations
        if entry.get("access") not in (None, "", "Ready", "Not required")
    ]
    if unready:
        entries.append(
            _entry(
                "feasibility.integration_access",
                0,
                "deduction",
                f"{len(unready)} integration(s) are not confirmed ready.",
                "Confirm access and credentials before scheduling the integration work.",
            )
        )
    else:
        score += 5
        entries.append(
            _entry("feasibility.integration_access", 5, "credit", "Every integration is ready.")
        )

    named = _THIRD_PARTY.findall(text)
    tracked = {str(entry.get("title", "")).lower() for entry in integrations}
    untracked = [name for name in named if name.lower() not in tracked]
    if untracked:
        entries.append(
            _entry(
                "feasibility.external_dependency",
                0,
                "deduction",
                "Names an external service with no tracked integration: "
                + ", ".join(sorted(set(untracked))[:3])
                + ".",
                "Record the integration so its access can be tracked.",
            )
        )
    else:
        score += 5
        entries.append(
            _entry(
                "feasibility.external_dependency", 5, "credit", "No untracked external dependency."
            )
        )

    assets = [entry for entry in related if entry.get("kind") == "Asset"]
    outstanding = [
        entry
        for entry in assets
        if entry.get("access") not in (None, "", "Received", "Approved", "Not required")
    ]
    if outstanding:
        entries.append(
            _entry(
                "feasibility.assets",
                0,
                "deduction",
                f"{len(outstanding)} required asset(s) have not been received.",
                "Obtain the asset or schedule the work that produces it.",
            )
        )
    else:
        score += 5
        entries.append(
            _entry("feasibility.assets", 5, "credit", "Every required asset is available.")
        )
    return score, entries


def score_row(
    row: dict,
    *,
    contradictions: int = 0,
    duplicate: str | None = None,
    records: list[dict] | None = None,
    by_id: dict[str, dict] | None = None,
) -> dict:
    """Score one requirement and return the full explainable payload."""
    records = records or []
    by_id = by_id or {}
    text = text_of(row)
    criteria = [entry for entry in records if entry.get("kind") == "Criterion"]

    clarity, clarity_entries = _clarity(text)
    completeness, completeness_entries = _completeness(row, text)
    testability, testability_entries = _testability(row, text, criteria)
    consistency, consistency_entries = _consistency(row, contradictions, duplicate, by_id)
    feasibility, feasibility_entries = _feasibility(row, text, records)

    dimensions = {
        "clarity": clarity,
        "completeness": completeness,
        "testability": testability,
        "consistency": consistency,
        "feasibility": feasibility,
    }
    entries = (
        clarity_entries
        + completeness_entries
        + testability_entries
        + consistency_entries
        + feasibility_entries
    )
    total = max(0, min(TOTAL_MAX, sum(dimensions.values())))
    suggestions, seen = [], set()
    for entry in entries:
        if entry["kind"] == "deduction" and entry["fix"] and entry["fix"] not in seen:
            seen.add(entry["fix"])
            suggestions.append(entry["fix"])
    return {
        "requirement": row["id"],
        "total": total,
        "dimensions": dimensions,
        "deductions": entries,
        "suggestions": suggestions[:5],
    }


def severity_for(total: int) -> str:
    if total < 40:
        return "High"
    if total < PASS:
        return "Medium"
    return "Low"


def detect(
    rows: list[dict],
    *,
    contradiction_counts: dict[str, int],
    duplicate_map: dict[str, str],
    records: list[dict],
) -> list[dict]:
    """Score every live requirement and return one ``quality`` finding each."""
    by_id = {row["id"]: row for row in rows}
    found = []
    for row in rows:
        if row.get("mergedInto"):
            continue
        # Evidence first: a requirement the client never actually stated is a question, not a
        # requirement. The clarification queue surfaces it; the rubric must not score it.
        if not row.get("refs"):
            continue
        payload = score_row(
            row,
            contradictions=contradiction_counts.get(row["id"], 0),
            duplicate=duplicate_map.get(row["id"]),
            records=records,
            by_id=by_id,
        )
        found.append(
            build(
                kind="quality",
                fingerprint_parts=(row["id"],),
                severity=severity_for(payload["total"]),
                requirement=row["id"],
                score=payload["total"],
                data=payload,
                evidence=list(row.get("refs") or [])[:1],
            )
        )
    return found
