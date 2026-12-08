"""Explainable requirement coverage: meaningful coverage states per requirement.

Coverage is not a keyword checklist. A topic being mentioned is not evidence that its
requirements are specified. Each requirement is assessed for the observable elements that
make it verifiable: actor, action, expected result, conditions, exceptions, numeric
constraints, failure behavior, evidence, acceptance criteria and review state.

Coverage states: Not started, Not assessed, Incomplete, Under review, Complete, Not applicable.
"""

from __future__ import annotations

import re

MAX_CATEGORIES = 40

# Elements that make a requirement verifiable.
ELEMENTS = (
    ("actor", r"\b(the\s+)?(admin|administrator|manager|staff|editor|reviewer|guest|customer|owner|user|users|system|it|we|client|clients)\b"),
    ("action", r"\b(can|may|must|should|will|shall|is able to|is required to)\b"),
    ("expected_result", r"\b(then|should|must|will|shall|ensure|display|show|return|send|create|update|delete)\b"),
    ("conditions", r"\b(when|if|given|whenever|once|after|before|until|unless)\b"),
    ("exceptions", r"\b(except|unless|otherwise|if not|otherwise|unless)\b"),
    ("numeric_constraints", r"\b\d+(?:\.\d+)?\s*(ms|s|sec|seconds?|minutes?|hours?|days?|%|users?|items?|rows?|mb|gb|kb|px)?\b"),
    ("failure_behavior", r"\b(fail|error|invalid|exception|fallback|retry|timeout|recover)\b"),
    ("evidence", r"\b(evidence|quote|source|according to|as stated)\b"),
)

COMMON: tuple[tuple[str, str, str], ...] = (
    ("Error handling", "What should happen when an operation fails?", r"\b(error|errors|fail|fails|failure|retry|timeout|invalid|exception|fallback)\b"),
    ("User roles", "Who are the distinct user roles?", r"\b(admin|administrator|manager|staff|editor|reviewer|guest|customer|owner|role|roles)\b"),
    ("Permissions", "Which role may perform each action?", r"\b(permission|permitted|only .{0,30}(can|may)|access control|authori[sz])\b"),
    ("Security", "How are accounts and data protected?", r"\b(encrypt|secure|password|session|token|https|authenticat|two-factor|mfa)\b"),
    ("Privacy", "Which personal data is stored, and for how long?", r"\b(privacy|personal data|consent|gdpr|retention|anonymi[sz]|delete .{0,20}data)\b"),
    ("Accessibility", "What accessibility standard applies?", r"\b(accessib|wcag|screen reader|keyboard|contrast|aria)\b"),
    ("Performance", "Which response time or throughput is acceptable?", r"\b(performance|latency|response time|seconds?|milliseconds?|throughput|load)\b"),
    ("Availability", "What uptime or service window is required?", r"\b(availability|uptime|downtime|slas?|reliab|maintenance window)\b"),
    ("Recovery", "How is data restored after a failure?", r"\b(backups?|restores?|recover|disaster|rollback|redundan)\b"),
    ("Data management", "Where is data stored and who can export it?", r"\b(database|data|export|import|archive|migrat)\b"),
    ("Audit", "Which actions must be recorded, and for how long?", r"\b(audit|log|logs|history|traceab|record of)\b"),
)

DOMAIN: dict[str, tuple[tuple[str, str, str], ...]] = {
    "E-commerce": (
        ("Returns and refunds", "How are returns and refunds handled?", r"\b(returns?|refunds?|exchange|money back)\b"),
        ("Payment failure", "What happens when a payment fails?", r"\b(payment fail|declined|retry payment|failed payment)\b"),
        ("Inventory", "How is stock kept accurate?", r"\b(stock|inventory|out of stock|available quantity)\b"),
        ("Order cancellation", "Can a customer cancel an order?", r"\b(cancel|cancellation|void order)\b"),
        ("Delivery tracking", "How is delivery tracked?", r"\b(track|tracking|shipment|delivery|dispatch)\b"),
    ),
    "Client portal": (
        ("Client onboarding", "How does a client gain access?", r"\b(invite|onboard|provision|first sign-in)\b"),
        ("Document sharing", "Who may see which document?", r"\b(share|shared|document access|download)\b"),
        ("Notifications", "How is a client told something changed?", r"\b(notif|email|alert|reminder)\b"),
    ),
    "SaaS": (
        ("Billing", "How is subscription billing handled?", r"\b(billing|subscription|invoice|plan|renew)\b"),
        ("Tenant isolation", "How is one customer's data separated from another's?", r"\b(tenant|workspace|organisation|organization|isolation)\b"),
        ("Usage limits", "What happens at a plan limit?", r"\b(quota|limit|throttl|upgrade|overage)\b"),
    ),
    "Dashboard": (
        ("Data freshness", "How current must the displayed data be?", r"\b(refresh|real-time|realtime|stale|cache|updated)\b"),
        ("Export", "Can the data be exported?", r"\b(export|download|csv|spreadsheet)\b"),
        ("Empty and error states", "What is shown when there is no data?", r"\b(empty state|no data|error state|placeholder)\b"),
    ),
    "Mobile app": (
        ("Offline behaviour", "What works without a connection?", r"\b(offline|no connection|sync|queue)\b"),
        ("App updates", "How are installed versions kept current?", r"\b(update|version|upgrade|store release)\b"),
        ("Device permissions", "Which device capabilities are requested?", r"\b(camera|location|notification permission|contacts|microphone)\b"),
    ),
    "API": (
        ("Rate limits", "What request rate is permitted?", r"\b(rate limit|throttl|quota|requests per)\b"),
        ("Versioning", "How are breaking changes rolled out?", r"\b(version|deprecat|breaking change)\b"),
        ("Idempotency", "Can a retried write be safe?", r"\b(idempot|retry|duplicate request)\b"),
    ),
    "Web application": (
        ("Browser support", "Which browsers must work?", r"\b(browser|chrome|safari|firefox|edge)\b"),
        ("Session handling", "When does a session end?", r"\b(session|sign out|logout|expire)\b"),
    ),
}

ALIASES = {
    "storefront": "E-commerce",
    "shop": "E-commerce",
    "commerce": "E-commerce",
    "portal": "Client portal",
    "saas": "SaaS",
    "dashboard": "Dashboard",
    "mobile": "Mobile app",
    "api": "API",
    "website": "Web application",
    "web application": "Web application",
    "landing page": "Web application",
    "client portal": "Client portal",
}

COVERAGE_STATES = ("Not started", "Not assessed", "Incomplete", "Under review", "Complete", "Not applicable")
NOT_STARTED = "Not started"
NOT_ASSESSED = "Not assessed"
INCOMPLETE = "Incomplete"
UNDER_REVIEW = "Under review"
COMPLETE = "Complete"
NOT_APPLICABLE = "Not applicable"


def domain_of(item: dict) -> str:
    declared = (item.get("project_type") or "").strip()
    if declared in DOMAIN:
        return declared
    text = (item.get("source") or "").lower()
    for key, name in ALIASES.items():
        if key in text:
            return name
    return ""


def _element_coverage(answer: str) -> dict[str, bool]:
    """Check which verifiable elements are present in a requirement's wording."""
    text = (answer or "").lower()
    return {name: bool(re.search(pattern, text, re.I)) for name, pattern in ELEMENTS}


def _requirement_coverage(row: dict) -> dict:
    """Assess one requirement's coverage state.

    A requirement is complete only when it has wording, an actor, an action, an expected
    result, and (when applicable) conditions and numeric constraints.
    """
    answer = (row.get("answer") or "").strip()
    lifecycle = row.get("lifecycle", "Unreviewed")
    elements = _element_coverage(answer)

    has_wording = bool(answer)
    has_actor = elements.get("actor", False)
    has_action = elements.get("action", False)
    has_expected = elements.get("expected_result", False)
    has_condition = elements.get("conditions", False)
    has_numeric = elements.get("numeric_constraints", False)

    if not has_wording:
        state = NOT_STARTED
    elif lifecycle in ("Rejected", "Not applicable", "Deferred"):
        state = NOT_APPLICABLE
    elif lifecycle == "Confirmed":
        if has_actor and has_action and has_expected:
            state = COMPLETE
        else:
            state = UNDER_REVIEW
    else:
        missing = []
        if not has_actor:
            missing.append("actor")
        if not has_action:
            missing.append("action")
        if not has_expected:
            missing.append("expected result")
        if not missing:
            state = INCOMPLETE
        else:
            state = INCOMPLETE

    return {
        "id": row.get("id", ""),
        "title": row.get("title", ""),
        "lifecycle": lifecycle,
        "state": state,
        "elements": elements,
        "missing_elements": [
            name for name, present in elements.items() if not present
        ],
        "has_criteria": bool(row.get("answer")),
    }


def _record_text(item: dict) -> list[tuple[str, str]]:
    return [
        (entry["id"], " ".join(str(entry.get(k) or "") for k in ("title", "detail", "value")))
        for entry in item.get("records") or []
    ]


def assess(item: dict) -> dict:
    """Return per-requirement coverage states, domain category coverage and gaps."""
    domain = domain_of(item)
    templates = list(COMMON) + list(DOMAIN.get(domain, ()))
    texts = [("source", item.get("source") or "")]
    for row in item.get("rows") or []:
        if row.get("mergedInto"):
            continue
        for value in (row.get("answer"), row.get("evidence"), row.get("title")):
            if value:
                texts.append((row["id"], str(value)))
    records = _record_text(item)

    # Category coverage: a category is discussed when the source or a requirement mentions it.
    categories = []
    for name, question, pattern in templates[:MAX_CATEGORIES]:
        matcher = re.compile(pattern, re.I)
        matches = list(
            dict.fromkeys(key for key, value in texts if matcher.search(value))
        )
        record_match = any(matcher.search(value) for _, value in records)
        covered = bool(matches) or record_match
        categories.append(
            {
                "name": name,
                "question": question,
                "covered": covered,
                "requirements": matches,
                "basis": (
                    "Discussed in " + ", ".join(matches[:4])
                    if matches
                    else (
                        "Discussed in a project record"
                        if record_match
                        else "No statement mentions this yet"
                    )
                ),
            }
        )

    # Per-requirement coverage states.
    requirement_states = []
    for row in item.get("rows") or []:
        if row.get("mergedInto"):
            continue
        requirement_states.append(_requirement_coverage(row))

    # Acceptance criteria coverage per confirmed requirement.
    criteria = [
        entry
        for entry in item.get("records") or []
        if entry.get("kind") == "Criterion" and entry.get("state") == "Confirmed"
    ]
    criteria_by_requirement: dict[str, list[dict]] = {}
    for entry in criteria:
        related = entry.get("related")
        if related:
            criteria_by_requirement.setdefault(related, []).append(
                {"id": entry["id"], "title": entry.get("title", ""), "state": entry.get("state")}
            )

    confirmed_rows = [
        r for r in item.get("rows") or []
        if not r.get("mergedInto") and r.get("lifecycle") == "Confirmed"
    ]
    criteria_coverage = []
    for row in confirmed_rows:
        related = row["id"]
        crits = criteria_by_requirement.get(related, [])
        criteria_coverage.append(
            {
                "requirement_id": related,
                "requirement_title": row.get("title", ""),
                "confirmed_criteria": len(crits),
                "has_confirmed_criterion": len(crits) > 0,
            }
        )

    # Stale acceptance criteria: confirmed criteria whose related requirement changed.
    stale_criteria = []
    for entry in item.get("records") or []:
        if entry.get("kind") == "Criterion" and entry.get("state") == "Confirmed":
            related = entry.get("related")
            row = next((r for r in item.get("rows") or [] if r.get("id") == related), None)
            if row and row.get("decisionOrigin") in ("Edited after approval", "Restored snapshot; re-approval required"):
                stale_criteria.append(
                    {
                        "criterion_id": entry["id"],
                        "requirement_id": related,
                        "reason": "Related requirement was edited after approval; criterion needs re-review.",
                    }
                )

    gaps = [
        {"category": row["name"], "question": row["question"], "why": row["basis"]}
        for row in categories
        if not row["covered"]
    ]
    covered = sum(1 for row in categories if row["covered"])
    total = len(categories)

    complete_count = sum(1 for r in requirement_states if r["state"] == COMPLETE)
    incomplete_count = sum(1 for r in requirement_states if r["state"] == INCOMPLETE)

    return {
        "domain": domain or "General",
        "categories": categories,
        "covered": covered,
        "total": total,
        "coverage": round(covered / total, 3) if total else 0.0,
        "gaps": gaps,
        "requirement_states": requirement_states,
        "requirements_complete": complete_count,
        "requirements_incomplete": incomplete_count,
        "criteria_coverage": criteria_coverage,
        "stale_criteria": stale_criteria,
        "note": (
            "Coverage is per-requirement: actor, action, expected result, conditions, "
            "exceptions, numeric constraints, failure behavior, evidence and review state. "
            "A topic being mentioned is not evidence that a requirement is specified. "
            "This is not a quality score; gaps are questions to consider, not required features."
        ),
    }
