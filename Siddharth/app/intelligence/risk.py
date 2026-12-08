"""Risk register: deterministic signals, explicit arithmetic, no forecasting.

Every row is derived from a countable fact in the project (open severe contradictions, missing
access, an absent milestone). Probability and impact are engine-assigned heuristics on a 1-5
scale, ``score = probability x impact``, and the ``basis`` string states the fact that produced
it. The UI must present these as indicative, never as predictions. Owners are left empty for a
human to assign.

A seeded randomiser would make scores look sophisticated and be untestable. This does not do
that.
"""

from __future__ import annotations

import re

from Siddharth.app.domain.evidence import Evidence
from Siddharth.app.domain.finding import build
from Siddharth.app.intelligence.quality import PASS

RELATIVE_DEADLINE = re.compile(r"\b(?:asap|soon|quickly|urgent|immediately)\b", re.I)
_ERROR_PATH = re.compile(r"\b(?:error|invalid|fail|timeout|reject|denied)\b", re.I)


def band(score: int) -> str:
    if score >= 16:
        return "High"
    if score >= 9:
        return "Medium"
    return "Low"


def _safe_evidence(ref, sources: dict[str, str]) -> list[dict]:
    if not isinstance(ref, dict):
        return []
    try:
        evidence = Evidence(
            source=ref["source"], quote=ref["quote"], start=ref["start"], end=ref["end"]
        )
    except (KeyError, TypeError, ValueError):
        return []
    text = sources.get(evidence.source)
    return [evidence.model_dump()] if text is not None and evidence.matches(text) else []


def _risk(
    signal: str,
    category: str,
    probability: int,
    impact: int,
    *,
    mitigation: str,
    basis: str,
    affected: list[str] | None = None,
    evidence: list[dict] | None = None,
) -> dict:
    score = probability * impact
    return build(
        kind="risk",
        fingerprint_parts=(signal,),
        severity=band(score),
        score=score,
        requirement=None,
        data={
            "category": category,
            "probability": probability,
            "impact": impact,
            "score": score,
            "evidence": evidence or [],
            "affected_requirements": sorted(affected or []),
            "mitigation": mitigation,
            "owner": "",
            "status": "open",
            "basis": basis,
        },
        evidence=evidence or [],
    )


def detect(
    item: dict,
    rows: list[dict],
    contradictions: list[dict],
    quality: list[dict],
) -> list[dict]:
    """Derive the risk register from the project state and the findings of this run."""
    sources = {"original": item.get("source") or ""}
    for entry in item.get("records") or []:
        if entry.get("kind") == "Client response":
            sources[entry["id"]] = entry.get("title") or ""
    records = item.get("records") or []
    live = [row for row in rows if not row.get("mergedInto")]
    found: list[dict] = []

    severe = [
        finding
        for finding in contradictions
        if finding["severity"] in ("Critical", "High")
    ]
    if severe:
        first = severe[0]["data"]
        affected = sorted(
            {key for finding in severe for key in finding["data"]["affected_requirements"]}
        )
        found.append(
            _risk(
                "risk.severe_contradiction",
                "scope",
                4,
                4,
                mitigation="Resolve the highest-severity contradiction with the client before "
                "scheduling dependent work.",
                basis=f"{len(severe)} contradiction(s) of High or Critical severity are open.",
                affected=affected,
                evidence=list(first["statements"]),
            )
        )

    weak = [finding for finding in quality if finding["score"] is not None and finding["score"] < PASS]
    if len(weak) >= 3:
        found.append(
            _risk(
                "risk.low_quality",
                "scope",
                4,
                3,
                mitigation="Clarify the weakest requirements before they are estimated or built.",
                basis=f"{len(weak)} requirement(s) score below {PASS}/100 on the quality rubric.",
                affected=sorted(finding["requirement"] for finding in weak if finding["requirement"]),
            )
        )

    integrations = [entry for entry in records if entry.get("kind") == "Integration"]
    unready = [
        entry
        for entry in integrations
        if entry.get("access") not in (None, "", "Ready", "Not required")
    ]
    if unready:
        found.append(
            _risk(
                "risk.unverified_integration",
                "dependency",
                3,
                3,
                mitigation="Confirm integration access and credentials before scheduling the "
                "integration work.",
                basis=f"{len(unready)} integration(s) are recorded without confirmed access.",
                affected=sorted(
                    {
                        entry.get("related")
                        for entry in unready
                        if isinstance(entry.get("related"), str) and entry.get("related")
                    }
                ),
                evidence=_safe_evidence(unready[0].get("reference"), sources),
            )
        )

    assets = [entry for entry in records if entry.get("kind") == "Asset"]
    missing = [
        entry
        for entry in assets
        if entry.get("access") not in (None, "", "Received", "Approved", "Not required")
    ]
    if missing:
        found.append(
            _risk(
                "risk.outstanding_asset",
                "delivery",
                3,
                4,
                mitigation="Obtain the outstanding assets, or agree who produces them and when.",
                basis=f"{len(missing)} required asset(s) have not been received.",
                affected=sorted(
                    {
                        entry.get("related")
                        for entry in missing
                        if isinstance(entry.get("related"), str) and entry.get("related")
                    }
                ),
                evidence=_safe_evidence(missing[0].get("reference"), sources),
            )
        )

    milestones = [
        entry
        for entry in records
        if entry.get("kind") == "Milestone" and entry.get("state") == "Confirmed"
    ]
    if not any(entry.get("date") for entry in milestones):
        found.append(
            _risk(
                "risk.no_dated_milestone",
                "delivery",
                4,
                3,
                mitigation="Agree one dated milestone and record it in the register.",
                basis="No confirmed milestone carries a calendar date.",
                affected=sorted(
                    row["id"] for row in live if row.get("id") == "deadline"
                ),
                evidence=_safe_evidence(
                    next(
                        (
                            entry.get("reference")
                            for entry in records
                            if entry.get("kind") == "Milestone"
                        ),
                        None,
                    ),
                    sources,
                ),
            )
        )

    loose_deadline = next(
        (finding for finding in contradictions if finding["data"].get("rule_id") == "deadline.relative_vs_fixed"),
        None,
    )
    relative_rows = [
        row for row in live if RELATIVE_DEADLINE.search(row.get("evidence") or "")
    ]
    if relative_rows:
        found.append(
            _risk(
                "risk.relative_deadline",
                "delivery",
                4,
                3,
                mitigation="Replace relative deadline wording with one agreed calendar date.",
                basis="The request states a relative deadline rather than a date.",
                affected=[row["id"] for row in relative_rows],
                evidence=list(relative_rows[0].get("refs") or [])[:1],
            )
        )
    elif loose_deadline:
        found.append(
            _risk(
                "risk.relative_deadline",
                "delivery",
                4,
                3,
                mitigation="Replace relative deadline wording with one agreed calendar date.",
                basis="The request mixes relative and fixed deadline wording.",
                affected=list(loose_deadline["data"]["affected_requirements"]),
                evidence=list(loose_deadline["data"]["statements"]),
            )
        )

    by_id = {row["id"]: row for row in rows}
    blocked = [
        row
        for row in live
        if row.get("parent")
        and (
            row["parent"] not in by_id
            or by_id[row["parent"]].get("lifecycle") != "Confirmed"
        )
    ]
    if blocked:
        found.append(
            _risk(
                "risk.unconfirmed_parent",
                "technical",
                3,
                3,
                mitigation="Confirm the parent decision so this requirement can be settled.",
                basis=f"{len(blocked)} requirement(s) depend on an unconfirmed parent.",
                affected=[row["id"] for row in blocked],
                evidence=list(blocked[0].get("refs") or [])[:1],
            )
        )

    untargeted = [
        row
        for row in live
        if row.get("category") == "Non-functional"
        and not re.search(r"\b\d", row.get("evidence") or "")
    ]
    if untargeted:
        found.append(
            _risk(
                "risk.nfr_without_target",
                "technical",
                3,
                4,
                mitigation="Agree a measurable target for each non-functional requirement.",
                basis=f"{len(untargeted)} non-functional requirement(s) carry no measurable target.",
                affected=[row["id"] for row in untargeted],
                evidence=list(untargeted[0].get("refs") or [])[:1],
            )
        )

    confirmed = [row for row in live if row.get("lifecycle") == "Confirmed"]
    unowned = [row for row in confirmed if not (row.get("owner") or "").strip()]
    if confirmed and unowned:
        found.append(
            _risk(
                "risk.unowned_requirement",
                "delivery",
                3,
                2,
                mitigation="Assign an owner to each confirmed requirement.",
                basis=f"{len(unowned)} of {len(confirmed)} confirmed requirement(s) have no owner.",
                affected=[row["id"] for row in unowned],
                evidence=list(unowned[0].get("refs") or [])[:1],
            )
        )

    unique: dict[str, dict] = {}
    for finding in found:
        unique.setdefault(finding["fingerprint"], finding)
    return list(unique.values())
