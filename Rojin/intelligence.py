"""Explainable source analysis. All spans are Unicode code-point offsets."""

import re
from datetime import datetime, timezone, date
from uuid import uuid4
from Rojin.model import TOPICS

TYPES = {
    "E-commerce": (
        r"e-?commerce|storefront|checkout|buy online|catalogue|online store",
        ("catalogue", "checkout", "payment", "orders", "management"),
    ),
    "Client portal": (r"client portal", ("access", "files")),
    "Mobile app": (
        r"mobile app|android|ios",
        ("platform", "permissions", "offline", "notifications", "storage"),
    ),
    "SaaS": (r"saas|multi.tenant", ("access", "billing", "storage")),
    "Dashboard": (r"dashboard|admin panel", ("access", "management", "reports")),
    "API": (r"\bapi\b|backend", ("access", "storage", "api_contract")),
    "Landing page": (r"landing page", ("pages", "responsive", "hosting")),
    "Web application": (r"web app|application", ("access", "storage", "hosting")),
    "Website": (r"website|web site", ("pages", "responsive", "hosting")),
}
# Topic ID, category, source vocabulary, client-facing question.
SPECS = {
    "catalogue": (
        "Functional",
        r"browse|catalog(?:ue)?|product listings",
        "Which products and details should customers see?",
    ),
    "checkout": (
        "Functional",
        r"checkout|check out|purchase|buy online",
        "How should a customer complete a purchase?",
    ),
    "payment": (
        "Technical",
        r"payment|razorpay|stripe|paypal",
        "Which payment provider and payment flows should be supported?",
    ),
    "orders": (
        "Operational",
        r"order management|fulfil|order confirmation",
        "Who processes orders and handles exceptions?",
    ),
    "tracking": (
        "Functional",
        r"track.{0,20}order|order tracking|purchase status|order status",
        "What order updates should customers see?",
    ),
    "management": (
        "Operational",
        r"manage products|product management|admin panel",
        "Who may manage products and what edits can they make?",
    ),
    "access": (
        "Technical",
        r"role.based|permission|authori[sz]ation",
        "Who can access each part of the product?",
    ),
    "files": (
        "Functional",
        r"upload|files|documents",
        "Which files can users share and with whom?",
    ),
    "platform": (
        "Technical",
        r"android|ios|platform",
        "Which platforms must the first release support?",
    ),
    "permissions": (
        "Technical",
        r"camera|location permission",
        "Which device permissions are needed and why?",
    ),
    "offline": ("Functional", r"offline", "What should work without a connection?"),
    "notifications": (
        "Functional",
        r"notification|push alert",
        "Which events need a notification?",
    ),
    "storage": (
        "Technical",
        r"storage|database|retain|data residency",
        "Where should data be kept and for how long?",
    ),
    "billing": (
        "Business",
        r"subscription|billing",
        "Which billing features belong in this release?",
    ),
    "loyalty": (
        "Business",
        r"loyalty|reward points",
        "Which customer rewards, if any, are planned?",
    ),
    "reports": (
        "Functional",
        r"reports?|analytics",
        "Which decisions should the reports support?",
    ),
    "api_contract": (
        "Technical",
        r"endpoint|api contract",
        "What inputs, outputs and error cases should the API support?",
    ),
    "pages": ("Delivery", r"\bpages?\b", "Which pages are in scope?"),
    "responsive": (
        "Non-functional",
        r"responsive|mobile.friendly",
        "Which screen sizes and workflows should be tested?",
    ),
    "hosting": (
        "Operational",
        r"hosting|deploy",
        "Who supplies hosting and approves deployment?",
    ),
    "performance": (
        "Non-functional",
        r"\bfast\b|latency|performance",
        "Which interaction needs a response-time target, on which device?",
    ),
    "security": (
        "Non-functional",
        r"secure|security",
        "Which information needs protection and how will that be verified?",
    ),
    "accessibility": (
        "Non-functional",
        r"accessibility|accessible to|screen reader|keyboard access",
        "Which users, assistive technologies and journeys should we test?",
    ),
    "reliability": (
        "Non-functional",
        r"reliable|reliability|fault.toleran",
        "What should users experience if a dependency fails?",
    ),
    "availability": (
        "Non-functional",
        r"availability|uptime|always online",
        "Which service hours and outage thresholds should be verified?",
    ),
    "scalability": (
        "Non-functional",
        r"scalable|scalability|concurrent users",
        "How many concurrent users or transactions should the system handle?",
    ),
    "browsers": (
        "Non-functional",
        r"browser|safari|firefox",
        "Which browsers and versions must the team test?",
    ),
    "maintainability": (
        "Non-functional",
        r"maintainab|maintainable",
        "What handoff and maintenance tasks must the team demonstrate?",
    ),
    "budget": (
        "Business",
        r"budget|spend limit",
        "Which budget limit applies to delivery?",
    ),
    "stack": (
        "Technical",
        r"must use|compatible with|required stack",
        "Which existing technology is a binding constraint?",
    ),
    "refunds": (
        "Operational",
        r"refund|chargeback",
        "Who handles refunds, and which flow needs support?",
    ),
}
BASE = {
    "scope": "Delivery",
    "design": "Design",
    "accounts": "Functional",
    "login": "Technical",
    "recovery": "Functional",
    "data": "Technical",
    "content": "Content",
    "deadline": "Delivery",
    "acceptance": "Delivery",
}
STATES = (
    "Unreviewed",
    "Awaiting client",
    "Proposed",
    "Confirmed",
    "Deferred",
    "Not applicable",
    "Rejected",
)
PHASES = ("Initial release", "Future phase", "Deferred", "Unscheduled")


def uid():
    return uuid4().hex


def detect_type(text):
    return next(
        (t for t, (pattern, _) in TYPES.items() if re.search(pattern, text, re.I)),
        "Website",
    )


def spans(text):
    for m in re.finditer(r"[^.!?;\n]+(?:[.!?;]+|$)?", text):
        raw = m.group()
        if raw.strip():
            start = m.start() + len(raw) - len(raw.lstrip())
            yield {
                "quote": raw.strip(),
                "start": start,
                "end": start + len(raw.strip()),
                "source": "original",
            }


def intent(text):
    if re.search(r"future|later|next phase|eventually", text, re.I):
        return "Future"
    if re.search(r"\bif\b|provided that|only when|unless", text, re.I):
        return "Conditional"
    if re.search(
        r"\b(no|without|exclude[ds]?|never)\b|not (?:need|required|include|want)|do not|don't",
        text,
        re.I,
    ):
        return "Excluded"
    if re.search(r"\b(may|might|optional|possibly)\b", text, re.I):
        return "Optional"
    return "Requested"


def assess(row, children):
    if children and row["id"] == "accounts":
        return (
            "Critical",
            f"Controls {children} downstream decisions about identity and access.",
        )
    if children or row["category"] == "Technical":
        return (
            "High",
            "Affects architecture or the applicability of downstream decisions.",
        )
    if row["category"] in ("Functional", "Delivery", "Business", "Non-functional"):
        return (
            "Medium",
            "Affects release scope, verification or the delivery agreement.",
        )
    return "Low", "Can usually be clarified during preparation of this deliverable."


def record(kind, title, **fields):
    stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    return dict(
        id=uid(),
        kind=kind,
        title=title,
        state="Proposed",
        **({"created": stamp, "updated": stamp} | fields),
    )


def analyse(source, rows, project_type):
    evidence = list(spans(source))
    checks = TYPES[project_type][1]
    # Account registration and guest checkout can coexist; ask about their interaction.
    if re.search(r"guest checkout|check out as guests", source, re.I) and re.search(
        r"accounts?", source, re.I
    ):
        next(r for r in rows if r["id"] == "accounts")["question"] = (
            "Should accounts be optional alongside guest checkout, or required for any flow?"
        )
    for key, (category, pattern, question) in SPECS.items():
        refs = [r for r in evidence if re.search(pattern, r["quote"], re.I)]
        if (
            not refs
            and key not in checks
            and not (key == "refunds" and "payment" in checks)
        ):
            continue
        row = dict(
            id=key,
            title=key.replace("_", " ").capitalize(),
            parent="payment" if key == "refunds" else "",
            evidence=refs[0]["quote"] if refs else "",
            question=question,
            choices=[],
            risk="",
            answer="",
            owner="",
            category=category,
            refs=refs,
            status="unclear" if refs else "missing",
        )
        rows.append(row)
    for row in rows:
        refs = row.get("refs")
        if refs is None:
            q = row["evidence"]
            refs = [
                dict(
                    quote=q,
                    start=ref["start"] + ref["quote"].index(q),
                    end=ref["start"] + ref["quote"].index(q) + len(q),
                    source="original",
                )
                for ref in evidence
                if q and q in ref["quote"]
            ]
            if q and not refs and q in source:
                start = source.index(q)
                refs = [
                    dict(quote=q, start=start, end=start + len(q), source="original")
                ]
        if row["id"] in TOPICS and row["evidence"]:
            extras = [
                ref
                for ref in evidence
                if re.search(TOPICS[row["id"]].pattern, ref["quote"], re.I)
                and not any(
                    ref["start"] <= saved["start"] < ref["end"] for saved in refs
                )
            ]
            refs.extend(extras)
        row.update(
            refs=refs,
            category=row.get("category", BASE.get(row["id"], "Functional")),
            lifecycle="Unreviewed",
            origin="Explicitly stated" if refs else "Inferred",
            intent=intent(row["evidence"]) if refs else "Unspecified",
        )
        options = ALTERNATIVES.get(row["id"], [])
        if options and not row["choices"]:
            row["choices"] = [option for option, _ in options]
        row["tradeoffs"] = {option: note for option, note in options}
        row["phase"] = "Future phase" if row["intent"] == "Future" else "Unscheduled"
        row["severity"], row["priorityReason"] = assess(
            row, sum(r["parent"] == row["id"] for r in rows)
        )
        if (
            row["evidence"]
            and re.search(
                r"\b(modern|simple|professional|user.friendly)\b", row["evidence"], re.I
            )
            and row["id"] == "design"
        ):
            row["question"] = (
                "Which reference design and observable visual details would meet your expectations?"
            )
        if row["id"] == "performance" and re.search(
            r"\b\d+(?:\.\d+)?\s*(?:ms|seconds?)", row["evidence"], re.I
        ):
            row["question"] = (
                "Which test device and network should be used to verify the stated target?"
            )
        if row["id"] == "deadline" and re.search(
            r"asap|quickly|next month|soon", row["evidence"], re.I
        ):
            row["question"] = (
                "Which calendar date and launch milestone can both sides commit to?"
            )
    # Keep the source references for duplicate candidates reversible.
    for row in rows:
        row["duplicateCandidate"] = len({ref["start"] for ref in row["refs"]}) > 1
    records = []
    for ref in evidence:
        q = ref["quote"]
        linked = next((r["id"] for r in reversed(rows) if ref in r["refs"]), "scope")
        fields = dict(evidence=q, related=linked, owner="", reason="", reference=ref)
        if intent(q) == "Excluded":
            records.append(record("Exclusion", q, **fields))
        if re.search(
            r"must use|budget|compatible|hosting restrict|limited to|deadline", q, re.I
        ):
            records.append(
                record(
                    "Constraint",
                    q,
                    category="Budget"
                    if re.search("budget", q, re.I)
                    else "Delivery"
                    if re.search("deadline", q, re.I)
                    else "Technical",
                    **fields,
                )
            )
        if re.search(
            r"launch|deadline|milestone|prototype review|sign.off|testing|design approval|final delivery",
            q,
            re.I,
        ):
            explicit = re.search(r"\b\d{4}-\d{2}-\d{2}\b", q)
            try:
                day = (
                    date.fromisoformat(explicit.group()).isoformat() if explicit else ""
                )
            except ValueError:
                day = ""
            records.append(
                record(
                    "Milestone",
                    q,
                    date=day,
                    notes="Verify the exact date." if not day else "",
                    **fields,
                )
            )
        for match in re.finditer(
            r"\b(logos?|(?:product )?(?:images|photos|photographs)|copy|content|brand guidelines|videos?|icons?)\b",
            q,
            re.I,
        ):
            records.append(
                record(
                    "Asset",
                    match.group(),
                    access="Awaiting client"
                    if re.search(
                        r"(?:not ready|awaiting|not yet)",
                        re.split(
                            r"[,;]|\bbut\b", q[match.start() :], maxsplit=1, flags=re.I
                        )[0],
                        re.I,
                    )
                    else "Not requested",
                    **fields,
                )
            )
        for match in re.finditer(
            r"\b(razorpay|stripe|paypal|auth0|firebase|google maps|twilio|aws s3|google analytics)\b",
            q,
            re.I,
        ):
            records.append(
                record("Integration", match.group(), access="Unverified", **fields)
            )
    records.extend(conflicts(evidence))
    return records


def conflicts(refs):
    rules = [
        (
            r"guest checkout|without (?:registration|an account|registering)|check out as guests",
            r"must (?:register|sign in)|registration (?:is )?required|mandatory registration",
            "accounts",
        ),
        (
            r"(?:need|require|include) customer accounts",
            r"no customer accounts|do not need customer accounts|exclude customer accounts",
            "accounts",
        ),
    ]
    found = []
    for a, b, topic in rules:
        for left in refs:
            for right in refs:
                if left == right:
                    continue
                if (
                    re.search(a, left["quote"], re.I)
                    and not re.search(b, left["quote"], re.I)
                    and re.search(b, right["quote"], re.I)
                ):
                    found.append(
                        record(
                            "Conflict",
                            "Which access rule should apply?",
                            related=topic,
                            evidence=left["quote"],
                            other=right["quote"],
                            reason="The two statements imply different access rules.",
                            reference=left,
                            second=right,
                        )
                    )
    pairs = {(r["evidence"], r["other"]) for r in found}
    for key, (_, pattern, _) in SPECS.items():
        relevant = [ref for ref in refs if re.search(pattern, ref["quote"], re.I)]
        for i, left in enumerate(relevant):
            for right in relevant[i + 1 :]:
                if {intent(left["quote"]), intent(right["quote"])} != {
                    "Requested",
                    "Excluded",
                }:
                    continue
                if (left["quote"], right["quote"]) in pairs:
                    continue
                pairs.add((left["quote"], right["quote"]))
                found.append(
                    record(
                        "Conflict",
                        "Should " + key.replace("_", " ") + " be included?",
                        related=key,
                        evidence=left["quote"],
                        other=right["quote"],
                        reason="One statement requests this capability and the other appears to exclude it.",
                        reference=left,
                        second=right,
                    )
                )
    return found


# Suggested interpretations and their practical trade-offs; they are never assignments.
ALTERNATIVES = {
    "payment": [
        (
            "Use Razorpay",
            "Requires a provider account and agreement on checkout, verification and refunds.",
        ),
        (
            "Use Stripe",
            "Requires integration with its checkout flow and confirmation of account access.",
        ),
        (
            "No online payments",
            "The project needs another way to record or collect payment.",
        ),
    ],
    "content": [
        (
            "Client supplies final copy and images",
            "Delivery depends on receiving approved assets.",
        ),
        (
            "Delivery team prepares copy and images",
            "Adds production and review work to scope.",
        ),
    ],
    "performance": [
        (
            "Measure load time on the agreed mobile device",
            "Requires a test device, network profile and an agreed threshold.",
        ),
        (
            "Measure checkout responsiveness",
            "Focuses testing on the purchase path. A numeric target is still open.",
        ),
    ],
    "accounts": [
        (
            "Yes, include customer accounts",
            "Adds sign-in, recovery and stored account data.",
        ),
        (
            "No, exclude customer accounts",
            "Leaves identity-free flows to define, including guest checkout when relevant.",
        ),
    ],
    "hosting": [
        ("Client manages hosting", "Requires access and an agreed deployment handoff."),
        (
            "Delivery team manages hosting",
            "Requires ongoing ownership and maintenance terms.",
        ),
    ],
    "scope": [
        (
            "One focused landing page",
            "Limits navigation and content production for the first release.",
        ),
        (
            "A multi-page experience",
            "Requires a page inventory and review of each page.",
        ),
    ],
    "design": [
        (
            "Minimal layout with generous space",
            "Places more emphasis on photography and content hierarchy.",
        ),
        (
            "Bold editorial layout with strong colour",
            "Requires agreement on brand assets and visual contrast.",
        ),
    ],
    "offline": [
        ("Read cached content offline", "Requires a policy for stale information."),
        ("Online access only", "Simplifies sync but makes the network a dependency."),
    ],
}
