"""Scope change detection against an approved baseline, with derived impact.

The baseline is a saved snapshot (the approved scope captured at a moment in time). Diffing
against it answers the only question that matters commercially: *what changed since we agreed
this?*

Impact labels are rules with a stated basis, not estimates. They exist to route a change to a
human, and the UI must label them "indicative".
"""

from __future__ import annotations

import json

from Siddharth.app.domain.finding import build
from Siddharth.app.intelligence.quality import text_of

_LIMIT = ("budget", "cost", "deadline", "date", "must use", "limit", "cap", "no more than", "only")
_SEVERITY_RANK = {"Critical": 4, "High": 3, "Medium": 2, "Low": 1}


def baseline_rows(snapshot: dict) -> tuple[list[dict], list[dict]]:
    """Extract the comparable rows and records from a stored snapshot document."""
    if isinstance(snapshot, str):
        snapshot = json.loads(snapshot)
    return list(snapshot.get("rows") or []), list(snapshot.get("records") or [])


def descendants(rows: list[dict], root: str) -> list[str]:
    """The requirement plus everything that depends on it, transitively."""
    found = {root}
    changed = True
    while changed:
        changed = False
        for row in rows:
            if row.get("parent") in found and row["id"] not in found:
                found.add(row["id"])
                changed = True
    return sorted(found)


def _deliverables(records: list[dict], requirements: set[str]) -> list[str]:
    """Register entries attached to the affected requirements, plus their children."""
    chosen = {
        entry["id"]
        for entry in records
        if entry.get("related") in requirements or entry.get("deliverable") in requirements
    }
    changed = True
    while changed:
        changed = False
        for entry in records:
            if entry.get("parent") in chosen and entry["id"] not in chosen:
                chosen.add(entry["id"])
                changed = True
    return sorted(chosen)


def _labels(
    records: list[dict], requirements: set[str], deliverables: list[str], severity: str
) -> tuple[str, str, str]:
    """Return ``(schedule_impact, cost_impact, basis)`` with the reasoning that produced them."""
    if not deliverables and _SEVERITY_RANK.get(severity, 2) <= 2:
        return "none", "none", "No approved deliverable depends on this statement."

    milestones = [e for e in records if e.get("kind") == "Milestone" and e.get("date")]
    if not milestones:
        schedule = "unknown"
        schedule_basis = "no dated milestone exists to measure the change against"
    elif len(deliverables) > 3:
        schedule = "weeks"
        schedule_basis = f"{len(deliverables)} deliverables are affected"
    else:
        schedule = "days"
        schedule_basis = f"{len(deliverables)} deliverable(s) need rework"

    if any(e.get("kind") in ("Integration", "Asset") for e in records if e.get("id") in deliverables):
        cost = "material"
        cost_basis = "new integrations or assets are involved"
    elif not deliverables:
        cost = "none"
        cost_basis = "no deliverable is affected"
    elif len(deliverables) <= 2:
        cost = "minor"
        cost_basis = "rework is limited to two deliverables"
    else:
        cost = "material"
        cost_basis = f"{len(deliverables)} deliverables are affected"

    return schedule, cost, f"{schedule_basis}; {cost_basis}."


def _change(
    change_type: str,
    key: str,
    *,
    original: str | None,
    requested: str,
    item: dict,
    extra_requirements: list[str] | None = None,
) -> dict:
    rows = item["rows"]
    records = item.get("records") or []
    affected_requirements = set(descendants(rows, key)) if any(
        row["id"] == key for row in rows
    ) else set()
    affected_requirements |= set(extra_requirements or [])
    deliverables = _deliverables(records, affected_requirements)
    severity = next(
        (
            row.get("severity", "Medium")
            for row in rows
            if row["id"] == key
        ),
        "Medium",
    )
    schedule, cost, basis = _labels(records, affected_requirements, deliverables, severity)
    return build(
        kind="scope_change",
        fingerprint_parts=(change_type, key),
        severity=severity if severity in _SEVERITY_RANK else "Medium",
        requirement=key,
        data={
            "change_type": change_type,
            "original": original,
            "requested": requested,
            "affected_requirements": sorted(affected_requirements),
            "affected_deliverables": deliverables,
            "schedule_impact": schedule,
            "cost_impact": cost,
            "approval_required": change_type != "modification" or original is not None,
            "basis": basis,
        },
        evidence=[],
    )


def diff(item: dict, snapshot: dict) -> list[dict]:
    """Classify each difference between the baseline and the current project."""
    base_rows, base_records = baseline_rows(snapshot)
    base = {row["id"]: row for row in base_rows if not row.get("mergedInto")}
    current = {row["id"]: row for row in item["rows"] if not row.get("mergedInto")}
    found: list[dict] = []

    for key, row in current.items():
        old = base.get(key)
        if old is None:
            if row.get("lifecycle") == "Confirmed" or (row.get("answer") or "").strip():
                found.append(
                    _change(
                        "addition",
                        key,
                        original=None,
                        requested=text_of(row) or row.get("title", key),
                        item=item,
                    )
                )
            continue

        old_answer = (old.get("answer") or "").strip()
        new_answer = (row.get("answer") or "").strip()
        if old_answer and new_answer and old_answer != new_answer:
            found.append(
                _change(
                    "modification",
                    key,
                    original=old_answer,
                    requested=new_answer,
                    item=item,
                )
            )
        elif old.get("lifecycle") == "Confirmed" and row.get("lifecycle") in (
            "Deferred",
            "Not applicable",
            "Rejected",
        ):
            found.append(
                _change(
                    "removal",
                    key,
                    original=old_answer or old.get("evidence", ""),
                    requested=f"{row.get('lifecycle')} in the current revision",
                    item=item,
                )
            )

    for key, row in base.items():
        if key in current:
            continue
        found.append(
            _change(
                "removal",
                key,
                original=(row.get("answer") or "").strip() or row.get("evidence", ""),
                requested="no longer present in the current revision",
                item=item,
            )
        )

    base_ids = {entry["id"] for entry in base_records}
    for entry in item.get("records") or []:
        if entry.get("kind") != "Constraint" or entry["id"] in base_ids:
            continue
        if entry.get("state") == "Rejected":
            continue
        title = (entry.get("title") or "").lower()
        if not any(token in title for token in _LIMIT):
            continue
        found.append(
            _change(
                "constraint",
                entry["id"],
                original=None,
                requested=entry.get("title", ""),
                item=item,
                extra_requirements=[entry["related"]]
                if isinstance(entry.get("related"), str) and entry.get("related")
                else [],
            )
        )

    unique: dict[str, dict] = {}
    for finding in found:
        unique.setdefault(finding["fingerprint"], finding)
    return list(unique.values())
