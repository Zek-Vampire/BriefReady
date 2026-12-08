"""Adaptive clarification: which question to ask next, and why.

Severity alone is a poor order: a Critical question nobody depends on is less urgent than a
High question that unblocks five others. The score below is exposed alongside a ``rank_reason``
string, so a reviewer can see exactly why a question came first instead of trusting a number.
"""

from __future__ import annotations

from Siddharth.app.intelligence import quality

IMPACT = {"Critical": 4, "High": 3, "Medium": 2, "Low": 1}
WEIGHT_IMPACT = 3
WEIGHT_UNCERTAINTY = 2
WEIGHT_FANOUT = 2
WEIGHT_NO_EVIDENCE = 1
FANOUT_CAP = 3

MAXIMUM = {
    "clarity": quality.CLARITY_MAX,
    "completeness": quality.COMPLETENESS_MAX,
    "testability": quality.TESTABILITY_MAX,
    "consistency": quality.CONSISTENCY_MAX,
    "feasibility": quality.FEASIBILITY_MAX,
}


def _dependants(rows: list[dict], root: str) -> int:
    found = {root}
    changed = True
    while changed:
        changed = False
        for row in rows:
            if row.get("parent") in found and row["id"] not in found:
                found.add(row["id"])
                changed = True
    return len(found) - 1


def _blocked(row: dict, by_id: dict[str, dict]) -> bool:
    parent = row.get("parent") or ""
    return bool(parent) and (
        parent not in by_id or by_id[parent].get("lifecycle") != "Confirmed"
    )


def score(row: dict, rows: list[dict], dimensions: dict[str, int] | None) -> dict:
    impact = IMPACT.get(row.get("severity", "Medium"), 2)
    weak = [
        name
        for name, maximum in MAXIMUM.items()
        if dimensions is not None and dimensions.get(name, maximum) < 0.6 * maximum
    ]
    fanout = min(FANOUT_CAP, _dependants(rows, row["id"]))
    no_evidence = 0 if row.get("refs") else 1
    priority = (
        WEIGHT_IMPACT * impact
        + WEIGHT_UNCERTAINTY * len(weak)
        + WEIGHT_FANOUT * fanout
        + WEIGHT_NO_EVIDENCE * no_evidence
    )

    reasons = [f"{row.get('severity', 'Medium').lower()} impact"]
    if weak:
        reasons.append(f"{len(weak)} weak quality dimension(s): " + ", ".join(weak[:3]))
    if fanout:
        reasons.append(f"{fanout} dependent decision(s)")
    if no_evidence:
        reasons.append("no source quotation")
    return {
        "requirement": row["id"],
        "question": row.get("question") or "",
        "title": row.get("title") or row["id"],
        "rank": priority,
        "rank_reason": "Ranks here because: " + ", ".join(reasons) + ".",
        "factors": {
            "impact": impact,
            "uncertainty": len(weak),
            "fanout": fanout,
            "evidence": 0 if no_evidence else 1,
        },
    }


def rank(
    item: dict,
    queue: list[str] | None = None,
    dimensions_by_requirement: dict[str, dict] | None = None,
    *,
    limit: int = 5,
) -> list[dict]:
    """Order the open questions by explainable priority, stable under ties."""
    rows = item["rows"]
    by_id = {row["id"]: row for row in rows}
    order = {key: index for index, key in enumerate(queue if queue is not None else [])}
    candidates = [
        by_id[key]
        for key in (queue if queue is not None else [row["id"] for row in rows])
        if key in by_id and not by_id[key].get("mergedInto")
    ]
    scored = [
        score(row, rows, (dimensions_by_requirement or {}).get(row["id"]))
        for row in candidates
        if not _blocked(row, by_id)
    ]
    scored.sort(
        key=lambda entry: (
            -entry["rank"],
            order.get(entry["requirement"], 10**6),
            entry["title"],
        )
    )
    return scored[: max(1, limit)]
