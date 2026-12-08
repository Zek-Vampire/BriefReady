"""Explainable requirement coverage: which categories the project never discussed.

Coverage is a checklist, not a model score. Every category names the observable signal that
satisfies it and the requirements that matched, so a reviewer can disagree with the checklist
instead of arguing with a percentage. A category is *discussed* when the project text or a
requirement mentions its signal; it is not a claim that the requirement is good.

Gaps are potential omissions, never mandatory features. "Returns and refunds" is a reasonable
question for a shop and a nonsensical one for an internal reporting tool, which is why the domain
comes from the project type and the reviewer decides.
"""

from __future__ import annotations

import re

MAX_CATEGORIES = 40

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


def domain_of(item: dict) -> str:
    declared = (item.get("project_type") or "").strip()
    if declared in DOMAIN:
        return declared
    text = (item.get("source") or "").lower()
    for key, name in ALIASES.items():
        if key in text:
            return name
    return ""


def _texts(item: dict) -> list[tuple[str, str]]:
    """(id, text) for the project source and every live requirement."""
    found: list[tuple[str, str]] = [("source", item.get("source") or "")]
    for row in item.get("rows") or []:
        if row.get("mergedInto"):
            continue
        for value in (row.get("answer"), row.get("evidence"), row.get("title")):
            if value:
                found.append((row["id"], str(value)))
    return found


def _record_text(item: dict) -> list[tuple[str, str]]:
    return [
        (entry["id"], " ".join(str(entry.get(k) or "") for k in ("title", "detail", "value")))
        for entry in item.get("records") or []
    ]


def assess(item: dict) -> dict:
    """Return the checklist, coverage ratio and the gaps that need review."""
    domain = domain_of(item)
    templates = list(COMMON) + list(DOMAIN.get(domain, ()))
    texts = _texts(item)
    records = _record_text(item)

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

    criteria = [
        entry
        for entry in item.get("records") or []
        if entry.get("kind") == "Criterion" and entry.get("state") == "Confirmed"
    ]
    categories.append(
        {
            "name": "Acceptance criteria",
            "question": "How will each confirmed requirement be demonstrated?",
            "covered": bool(criteria),
            "requirements": sorted(
                {entry.get("related") for entry in criteria if entry.get("related")}
            ),
            "basis": (
                f"{len(criteria)} confirmed acceptance criterion(s)"
                if criteria
                else "No confirmed acceptance criterion exists"
            ),
        }
    )

    gaps = [
        {"category": row["name"], "question": row["question"], "why": row["basis"]}
        for row in categories
        if not row["covered"]
    ]
    covered = sum(1 for row in categories if row["covered"])
    return {
        "domain": domain or "General",
        "categories": categories,
        "covered": covered,
        "total": len(categories),
        "coverage": round(covered / len(categories), 3) if categories else 0.0,
        "gaps": gaps,
        "note": (
            "Coverage is a checklist of discussed categories, not a quality score. "
            "A gap is a question to consider, not a required feature."
        ),
    }
