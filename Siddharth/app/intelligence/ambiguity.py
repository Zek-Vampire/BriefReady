"""Ambiguity detection: the ways a requirement can be read two ways.

Each check is a deterministic predicate over the requirement text, and the finding lists every
check that fired with a specific question. Severity follows impact: a missing measurable target
or a missing failure path blocks acceptance, so it outranks a vague adjective.
"""

from __future__ import annotations

import re

from Siddharth.app.domain.finding import build
from Siddharth.app.intelligence.quality import text_of
from Siddharth.app.intelligence.text import (
    NUMERIC_TOPICS,
    failure_sides,
    failure_verbs,
    has_date_anchor,
    has_measure,
    has_number,
    relative_quantities,
    roles,
    vague_terms,
)

_ROLE_WORDING = re.compile(
    r"\b(?:permission|permissions|role|roles|access|admin|administrator|restricted"
    r"|authori[sz]ed|only)\b",
    re.I,
)
_ERROR_PATH = re.compile(
    r"\b(?:error|invalid|fail|failure|unavailable|empty|timeout|timed out|reject|denied"
    r"|not found|expire|expiry|retry|fallback|out-of-stock|no results|on expiry)\b",
    re.I,
)
# "If payment fails, …": a failure word attached to a subject it can fail about. Phase 1.5
# added this because the evaluator found the check was advising error paths for requirements
# that already had one, which is worse than useless.
_FAILURE_COMPOUND = re.compile(
    r"\b(?:if|when|whenever|if an?|if the|should)\b[^.]{0,60}?"
    r"\b(?:fails?|failed|declined|rejected|expired|unavailable|times? out|cannot be)\b",
    re.I,
)
# A requirement that states a condition and its consequence already defines the edge case,
# even when no word resembling "error" appears: "If the customer is signed in, the cart is
# restored" and "otherwise a guest cart is created" are both complete branches.
_CONDITIONAL = re.compile(
    r"\b(?:if|when|whenever|once|unless|after|before)\b[^.;]{1,80},"
    r"|\b(?:otherwise|if no|if none|if not|when no|when none|in the absence of|instead)\b",
    re.I,
)
_VERIFICATION = re.compile(
    r"\b(?:verif|measur|test|monitor|audit|benchmark|instrument)\w*", re.I
)
_PLURAL_ROLE = re.compile(
    r"\b(?:users|customers|clients|admins|administrators|managers|members|staff|shoppers"
    r"|visitors|employees|operators)\b",
    re.I,
)
_HEDGE = re.compile(r"\b(?:etc\.?|and so on|or similar|as needed|if necessary)\b", re.I)

QUESTION = {
    "vague_term": "Which measurable target replaces the subjective wording?",
    "relative_quantity": "What exact number or range does this refer to?",
    "missing_numeric_target": "What threshold will be measured, on which device and network?",
    "unnamed_role": "Which named role holds this permission?",
    "missing_error_handling": "What should happen when the input is missing or invalid?",
    "no_verification": "How will this quality attribute be verified?",
    "plural_role": "Which single role does this apply to?",
}


def checks_for(row: dict, project_text: str, project_roles: set[str]) -> tuple[list[str], list[str]]:
    """Return ``(check ids, human reasons)`` fired for one requirement."""
    text = text_of(row)
    found: list[str] = []
    reasons: list[str] = []

    vague = vague_terms(text)
    if vague and not has_measure(text):
        found.append("vague_term")
        reasons.append("subjective wording without a measurable qualifier: " + ", ".join(vague[:4]))

    relative = relative_quantities(text)
    if relative and not has_number(text):
        found.append("relative_quantity")
        reasons.append("a quantity is stated relatively: " + ", ".join(relative[:4]))

    if row.get("id") in NUMERIC_TOPICS and not has_measure(text):
        # A written-out or ISO date is a measurable deadline; "ASAP" is not.
        anchored = _is_deadline(row, text) and has_date_anchor(text)
        if not anchored:
            found.append("missing_numeric_target")
            reasons.append("this topic needs a measurable target and none is present")

    if _ROLE_WORDING.search(text) and not roles(text):
        found.append("unnamed_role")
        reasons.append("permission wording names no role")

    if row.get("category") == "Functional" and not _describes_failure(text):
        found.append("missing_error_handling")
        reasons.append("no error or edge-case behaviour is described")

    if row.get("category") == "Non-functional" and not _VERIFICATION.search(text):
        # "99.9% monthly, announced 48 hours ahead" is already a verifiable statement.
        if not has_measure(text):
            found.append("no_verification")
            reasons.append("no verification method is named")

    # "Customers can browse products" is ordinary English, not ambiguity: the check only earns
    # its place when a *permission* is being assigned, which is when "which role?" matters.
    # A sentence that names more than one role ("managers and finance staff") is enumerating
    # them, so there is nothing to disambiguate.
    if (
        _PLURAL_ROLE.search(text)
        and _ROLE_WORDING.search(text)
        and len(project_roles) >= 2
        and len(roles(text)) < 2
    ):
        found.append("plural_role")
        reasons.append(
            "a plural role is used where the project defines several roles ("
            + ", ".join(sorted(project_roles)[:4])
            + ")"
        )

    if _HEDGE.search(text) and "vague_term" not in found:
        found.append("vague_term")
        reasons.append("an open-ended list leaves the requirement unbounded")

    return found, reasons


def _describes_failure(text: str) -> bool:
    """True when the requirement already says what happens when something goes wrong."""
    if _ERROR_PATH.search(text):
        return True
    if _FAILURE_COMPOUND.search(text):
        return True
    if _CONDITIONAL.search(text):
        return True
    # "Stock may be zero", "orders with no results": a failure word next to a subject.
    return bool(failure_verbs(text)) and bool(failure_sides(text))


def _is_deadline(row: dict, text: str) -> bool:
    return row.get("id") == "deadline" or bool(
        re.search(r"\bdeadline|go[- ]live|launch\b", text, re.I)
    )


def severity_for(checks: list[str]) -> str:
    """Severity reflects how much the gap blocks scheduling, not how many words are missing.

    Phase 1.5 measured `missing_error_handling` firing on 52 of 52 functional requirements in
    the stored projects. A finding that fires on everything cannot outrank a genuinely blocking
    gap, so on its own it is Medium rather than High. It is still reported: nothing is hidden.
    """
    blocking = {"missing_numeric_target", "unnamed_role"}
    if blocking & set(checks):
        return "High"
    if "missing_error_handling" in checks or len(checks) >= 2:
        return "Medium"
    return "Low"


def detect(rows: list[dict], statements: list) -> list[dict]:
    """One ``ambiguity`` finding per requirement, listing every check that fired."""
    project_text = " ".join(statement.quote for statement in statements)
    project_roles = set(roles(project_text))
    found = []
    for row in rows:
        if row.get("mergedInto"):
            continue
        # Only assess wording the client supplied. An unstated topic has no quotation to be
        # ambiguous about; that gap belongs to the clarification queue.
        if not row.get("refs"):
            continue
        checks, reasons = checks_for(row, project_text, project_roles)
        if not checks:
            continue
        found.append(
            build(
                kind="ambiguity",
                fingerprint_parts=(row["id"],),
                severity=severity_for(checks),
                requirement=row["id"],
                data={
                    "requirement": row["id"],
                    "checks": checks,
                    "explanation": f"{row.get('title') or row['id']}: " + "; ".join(reasons) + ".",
                    "suggested_question": QUESTION[checks[0]],
                },
                evidence=list(row.get("refs") or [])[:1],
            )
        )
    return found
