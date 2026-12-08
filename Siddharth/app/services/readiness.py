"""Explainable project readiness.

The score is arithmetic over named factors, each of which a reviewer can inspect and dispute.
It is not a model output, and it never hides a blocker behind an average: any factor with
``blocking`` set keeps the band at "Not ready" whatever the arithmetic says.
"""

from __future__ import annotations

RISK_HIGH = 12  # likelihood x impact on a 1-5 scale, shared with the risk register
RISK_CLOSED = {"accepted", "mitigated", "closed", "resolved"}

# Explicit readiness states.
NOT_STARTED = "Not started"
NOT_ASSESSED = "Not assessed"
INCOMPLETE = "Incomplete"
UNDER_REVIEW = "Under review"
COMPLETE = "Complete"
NOT_APPLICABLE = "Not applicable"


def risk_band(score: float) -> str:
    """Shared risk policy used by the risk register and the readiness engine."""
    if score >= 20:
        return "Critical"
    if score >= 12:
        return "High"
    if score >= 5:
        return "Medium"
    return "Low"


# (id, label, weight, blocking, action)
FACTORS: tuple[tuple[str, str, int, bool, str], ...] = (
    ("critical_unresolved", "Critical decisions resolved", 5, True, "Resolve the remaining critical decisions."),
    ("open_questions", "Clarification queue empty", 4, True, "Answer the open clarification questions."),
    ("missing_categories", "Requirement categories discussed", 4, False, "Review the completeness gaps and record a decision for each."),
    ("unapproved_requirements", "Requirements approved", 3, False, "Approve or reject the remaining proposals."),
    ("stale_documents", "Technical documents current", 3, False, "Regenerate the documents whose inputs changed."),
    ("unapproved_artifacts", "Technical documents approved", 2, False, "Review the draft technical documents."),
    ("high_risks", "High risks mitigated", 3, True, "Assign an owner and a mitigation to each high risk."),
    ("unresolved_contradictions", "Contradictions resolved", 5, True, "Resolve or dismiss each contradictory finding."),
    ("open_change_requests", "Change requests decided", 2, False, "Approve, reject or withdraw the open change requests."),
    ("unverified_assumptions", "Assumptions confirmed", 2, False, "Confirm or reject the recorded assumptions."),
)


def _count_risks(items: list[dict]) -> tuple[int, list[str]]:
    high, names = 0, []
    for item in items:
        if item.get("kind") != "Risk":
            continue
        body = item.get("body") or {}
        state = str(body.get("risk_status") or "").lower()
        if state in RISK_CLOSED:
            continue
        score = body.get("score")
        if isinstance(score, (int, float)) and score >= RISK_HIGH:
            high += 1
            names.append(str(body.get("title") or item.get("id")))
    return high, names


def assess(item: dict, items: list[dict], coverage: dict) -> dict:
    """Build the factor table, the derived score, the band and the next actions."""
    rows = [row for row in item["rows"] if not row.get("mergedInto")]
    applicable = [
        r
        for r in rows
        if r["lifecycle"] not in ("Rejected", "Not applicable", "Deferred")
        and r["phase"] not in ("Future phase", "Deferred")
    ]
    critical = [
        row for row in rows if row.get("severity") == "Critical" and row.get("lifecycle") != "Confirmed"
    ]
    unapproved = [row for row in rows if row.get("lifecycle") != "Confirmed"]
    artifacts = [entry for entry in items if entry.get("kind") == "Artifact"]
    stale = [entry for entry in artifacts if entry.get("stale")]
    draft = [
        entry
        for entry in artifacts
        if entry.get("status") in ("draft", "submitted", "changes_requested", "under_review")
    ]
    changes = [
        entry
        for entry in items
        if entry.get("kind") == "Change request"
        and entry.get("status") in ("submitted", "under_review")
    ]
    assumptions = [
        entry
        for entry in item.get("records") or []
        if entry.get("kind") == "Assumption" and entry.get("state") == "Proposed"
    ]
    high_risks, risk_names = _count_risks(items)

    # Core contradictions from the intelligence findings system, not only Workbench Comparison records.
    contradictions = []
    for entry in items:
        if entry.get("kind") == "Comparison":
            body = entry.get("body") or {}
            if body.get("relation") == "contradictory" and entry.get("status") not in ("resolved", "dismissed"):
                contradictions.append(entry)
        elif entry.get("kind") == "Conflict":
            body = entry.get("body") or {}
            if body.get("state") not in ("resolved", "dismissed"):
                contradictions.append(entry)

    counts = {
        "critical_unresolved": len(critical),
        "open_questions": len(item.get("queue") or []),
        "missing_categories": len(coverage.get("gaps") or []),
        "unapproved_requirements": len(unapproved),
        "stale_documents": len(stale),
        "unapproved_artifacts": len(draft),
        "high_risks": high_risks,
        "unresolved_contradictions": len(contradictions),
        "open_change_requests": len(changes),
        "unverified_assumptions": len(assumptions),
    }

    factors = []
    passed_weight = 0
    total_weight = 0
    blockers = []
    for key, label, weight, blocking, action in FACTORS:
        count = counts.get(key, 0)
        ok = count == 0
        total_weight += weight
        if ok:
            passed_weight += weight
        elif blocking:
            blockers.append(label)
        detail = (
            "Nothing outstanding."
            if ok
            else (
                f"{count} outstanding"
                + ("." if key != "high_risks" else ": " + ", ".join(risk_names[:3]) + ".")
            )
        )
        factors.append(
            {
                "id": key,
                "label": label,
                "weight": weight,
                "blocking": blocking,
                "status": "pass" if ok else "fail",
                "count": count,
                "detail": detail,
                "action": action,
            }
        )

    # Empty project: no applicable requirements means "Not started" unless blockers exist.
    if not applicable:
        score = 0
        band = "Not ready" if blockers else NOT_STARTED
        if blockers:
            blockers = ["No requirements assessed yet."] + blockers
    else:
        score = round(100 * passed_weight / total_weight) if total_weight else 100
        band = "Not ready" if blockers else ("Ready" if score >= 90 else "Needs review")

    actions = [
        {"factor": row["label"], "action": row["action"], "weight": row["weight"]}
        for row in sorted(
            (factor for factor in factors if factor["status"] == "fail"),
            key=lambda factor: (-factor["weight"], factor["id"]),
        )[:5]
    ]
    return {
        "score": score,
        "band": band,
        "blockers": blockers,
        "factors": factors,
        "next_actions": actions,
        "applicable_requirements": len(applicable),
        "confirmed_requirements": sum(1 for r in applicable if r["lifecycle"] == "Confirmed"),
        "note": (
            "Score = passed factor weight / total weight. Blocking factors keep the band at "
            "'Not ready' regardless of the arithmetic. An empty project is 'Not started', not complete."
        ),
    }
