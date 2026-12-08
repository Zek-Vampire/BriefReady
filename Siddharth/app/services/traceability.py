"""Requirement lifecycle traceability.

Builds the chain the directive asks for — source evidence → requirement → decision → estimate →
technical document → acceptance criterion → change request — from records that actually exist.
Nothing is inferred to make the matrix look complete; a missing link is reported as a gap.

The matrix is deliberately conservative: a requirement is "traced" only when it has a source
quotation (or a validated citation) and, if confirmed, a confirmed acceptance criterion.
"""

from __future__ import annotations

import json


def _body(row) -> dict:
    try:
        return json.loads(row["body"])
    except (TypeError, ValueError, KeyError):
        return {}


def buckets(work: list[dict]) -> dict[str, dict[str, list[dict]]]:
    """Map requirement id -> kind -> the records naming it."""
    found: dict[str, dict[str, list[dict]]] = {}
    for row in work:
        body = row.get("body") or {}
        keys: set[str] = set()
        if isinstance(body.get("requirement"), str) and body["requirement"]:
            keys.add(body["requirement"])
        if isinstance(body.get("requirements"), list):
            keys.update(key for key in body["requirements"] if isinstance(key, str))
        for key in keys:
            found.setdefault(key, {}).setdefault(row["kind"], []).append(
                {
                    "id": row["id"],
                    "status": row["status"],
                    "title": body.get("title", ""),
                    **(
                        {"evidence": body.get("evidence") or []}
                        if row["kind"] == "Citation"
                        else {}
                    ),
                }
            )
    return found


def _evidence_ok(conn, project: str, ref: dict) -> bool:
    """A citation resolves only if its segment and version still exist and the quote matches."""
    segment_id = ref.get("segment")
    if not isinstance(segment_id, str) or not segment_id:
        return False
    row = conn.execute(
        "SELECT s.text, e.version FROM source_segments s"
        " JOIN source_extractions e ON e.id = s.extraction"
        " JOIN source_versions v ON v.id = e.version"
        " WHERE s.id=? AND v.project=?",
        (segment_id, project),
    ).fetchone()
    if not row:
        return False
    if ref.get("version") and row["version"] != ref["version"]:
        return False
    quote = ref.get("quote") or ""
    return bool(quote) and quote in row["text"]


def matrix(conn, item: dict) -> dict:
    token = item["token"]
    rows = [row for row in item["rows"] if not row.get("mergedInto")]
    ids = {row["id"] for row in rows}
    work = [
        dict(row)
        for row in conn.execute(
            "SELECT id,kind,status,body FROM work_items WHERE project=? ORDER BY id", (token,)
        )
    ]
    for row in work:
        row["body"] = _body(row)
    linked = buckets(work)

    criteria: dict[str, list[dict]] = {}
    for entry in item.get("records") or []:
        related = entry.get("related")
        if entry.get("kind") == "Criterion" and isinstance(related, str) and related:
            criteria.setdefault(related, []).append(
                {"id": entry["id"], "state": entry.get("state"), "title": entry.get("title", "")}
            )

    requirements = []
    for row in rows:
        entry = linked.get(row["id"], {})
        links = {
            "citations": entry.get("Citation", []),
            "decisions": entry.get("Decision", []),
            "estimates": entry.get("Estimate", []),
            "artifacts": entry.get("Artifact", []),
            "change_requests": entry.get("Change request", []),
            "criteria": criteria.get(row["id"], []),
        }
        confirmed_criterion = any(c.get("state") == "Confirmed" for c in links["criteria"])
        valid_citations = [
            citation
            for citation in links["citations"]
            if citation.get("evidence")
            and all(_evidence_ok(conn, token, ref) for ref in citation["evidence"])
        ]
        unresolved = [
            citation for citation in links["citations"] if citation not in valid_citations
        ]
        evidence = bool(row.get("refs")) or bool(valid_citations)
        traced = evidence and (row.get("lifecycle") != "Confirmed" or confirmed_criterion)
        requirements.append(
            {
                "id": row["id"],
                "title": row.get("title") or row["id"],
                "lifecycle": row.get("lifecycle"),
                "severity": row.get("severity"),
                "evidence": evidence,
                "valid_citations": len(valid_citations),
                "unresolved_citations": len(unresolved),
                "traced": traced,
                **links,
            }
        )

    gaps = []
    for entry in requirements:
        if not entry["evidence"]:
            gaps.append(
                {
                    "kind": "requirement_without_evidence",
                    "id": entry["id"],
                    "message": f"'{entry['title']}' has no source quotation and no validated citation.",
                    "severity": "High",
                }
            )
        if entry["unresolved_citations"]:
            gaps.append(
                {
                    "kind": "evidence_unresolvable",
                    "id": entry["id"],
                    "message": (
                        f"'{entry['title']}' has {entry['unresolved_citations']} citation(s) "
                        "whose segment, version or quotation no longer resolves."
                    ),
                    "severity": "High",
                }
            )
        if entry["lifecycle"] == "Confirmed" and not any(
            criterion.get("state") == "Confirmed" for criterion in entry["criteria"]
        ):
            gaps.append(
                {
                    "kind": "confirmed_without_criterion",
                    "id": entry["id"],
                    "message": f"'{entry['title']}' is confirmed but has no confirmed acceptance criterion.",
                    "severity": "High",
                }
            )

    for row in work:
        body = row["body"]
        if row["kind"] == "Artifact":
            inputs = body.get("requirements") or []
            if not inputs:
                gaps.append(
                    {
                        "kind": "artifact_without_inputs",
                        "id": row["id"],
                        "message": f"'{body.get('title', row['id'])}' names no input requirement.",
                        "severity": "Medium",
                    }
                )
            unknown = [key for key in inputs if key not in ids]
            if unknown:
                gaps.append(
                    {
                        "kind": "artifact_references_unknown_requirement",
                        "id": row["id"],
                        "message": f"'{body.get('title', row['id'])}' references {len(unknown)} requirement(s) that no longer exist.",
                        "severity": "High",
                    }
                )
        if row["kind"] == "Decision" and not body.get("requirement"):
            gaps.append(
                {
                    "kind": "decision_without_requirement",
                    "id": row["id"],
                    "message": f"'{body.get('title', row['id'])}' is not linked to a requirement.",
                    "severity": "Low",
                }
            )

    confirmed = [entry for entry in requirements if entry["lifecycle"] == "Confirmed"]
    traced_confirmed = [entry for entry in confirmed if entry["traced"]]
    return {
        "requirements": requirements,
        "gaps": gaps,
        "summary": {
            "requirements": len(requirements),
            "confirmed": len(confirmed),
            "traced_confirmed": len(traced_confirmed),
            "with_evidence": sum(1 for entry in requirements if entry["evidence"]),
            "with_decision": sum(1 for entry in requirements if entry["decisions"]),
            "with_estimate": sum(1 for entry in requirements if entry["estimates"]),
            "with_artifact": sum(1 for entry in requirements if entry["artifacts"]),
            "gaps": len(gaps),
        },
        "note": (
            "Only recorded links are shown. A missing link is a gap, never filled in to make "
            "the matrix look complete."
        ),
    }
