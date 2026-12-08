"""Canonical requirement lifecycle and approval policy.

Every entry point that can make a requirement count as agreed delegates here: the legacy
approval endpoint, the generic review command, stakeholder responses, refinement revisions,
snapshot restoration and generic Workbench revision review. Route middleware is only a coarse
gate; this module is the rule.
"""

from __future__ import annotations

import json

from fastapi import HTTPException

from Siddharth.app.identity import require
from Siddharth.app.services import refinement


EDITABLE = frozenset(
    {"lifecycle", "owner", "phase", "question", "answer", "mergedInto", "parent"}
)

# Legacy ``status`` is kept for compatibility, but it is derived from the authoritative lifecycle
# on every write so the two can never disagree.
STATUS = {
    "Confirmed": "confirmed",
    "Rejected": "rejected",
    "Deferred": "deferred",
    "Not applicable": "not_applicable",
}


def sync_status(row: dict) -> None:
    lifecycle = row.get("lifecycle") or "Unreviewed"
    row["status"] = STATUS.get(
        lifecycle, "unclear" if row.get("refs") else "missing"
    )


def validate_answer(row: dict, answer: str) -> str:
    value = (answer or "").strip()
    if not value:
        raise HTTPException(422, "Supply agreed wording before confirming.")
    if row.get("id") == "accounts" and value not in (row.get("choices") or []):
        raise HTTPException(422, "Use the account choices in Clarification.")
    markers = refinement.unresolved(value)
    if markers:
        raise HTTPException(
            422,
            "Resolve the bracketed placeholders before approval: "
            + ", ".join(markers)
            + ".",
        )
    return value


def validate_pending_revision(
    conn,
    token: str,
    row: dict,
    revision_id: str | None,
    answer: str,
):
    """Validate that an approval targets the exact current pending revision wording.

    Raises HTTP 409 when the revision is missing, stale, belongs to another
    requirement, or its proposed wording does not match the submitted answer.
    """
    import json

    if not revision_id:
        raise HTTPException(
            409,
            "No pending requirement revision was supplied.",
        )

    if row.get("refinement_revision") != revision_id:
        raise HTTPException(
            409,
            "This is not the current pending revision.",
        )

    record = conn.execute(
        """
        SELECT *
        FROM work_items
        WHERE project = ?
          AND id = ?
          AND kind = 'Requirement revision'
          AND status = 'submitted'
        """,
        (token, revision_id),
    ).fetchone()

    if record is None:
        raise HTTPException(
            409,
            "The revision is no longer awaiting approval.",
        )

    data = json.loads(record["body"])

    if data.get("requirement") != row["id"]:
        raise HTTPException(
            409,
            "The revision belongs to another requirement.",
        )

    proposed = (data.get("proposed") or "").strip()

    if proposed != answer.strip():
        raise HTTPException(
            409,
            "Approved wording must match the submitted revision.",
        )

    if proposed != (row.get("answer") or "").strip():
        raise HTTPException(
            409,
            "The requirement changed after submission.",
        )

    return record


def settle_revision(c, token: str, requirement: str, revision_id: str | None) -> None:
    """Close exactly one submitted revision in the caller's transaction.

    Identity is the revision id recorded on the requirement when the wording was submitted. Text
    equality is never used to guess which historical decision is being approved.
    """
    from Siddharth.app.repositories import workspace as repo

    if not revision_id:
        return
    found = c.execute(
        "SELECT * FROM work_items WHERE project=? AND id=? AND kind='Requirement revision'"
        " AND status='submitted'",
        (token, revision_id),
    ).fetchone()
    if not found:
        raise HTTPException(409, "The submitted revision is no longer awaiting review.")
    data = json.loads(found["body"])
    if data.get("requirement") != requirement:
        raise HTTPException(409, "That revision belongs to another requirement.")
    data["review"] = {
        "version": found["version"],
        "rationale": "Requirement approved after revision review.",
        "actor": __import__("Siddharth.app.identity", fromlist=["actor"]).actor.get(),
    }
    repo.write(
        c,
        token,
        "Requirement revision",
        data,
        key=found["id"],
        status="approved",
        expected=found["version"],
    )


def approve(
    item: dict,
    row: dict,
    *,
    role: str | None,
    answer: str,
    owner: str = "",
    origin: str = "Human approval",
    revision_id: str | None = None,
    conn=None,
) -> str:
    """Approve one requirement. Returns the previous wording for the audit event."""
    require(role, "requirement.approve")
    value = validate_answer(row, answer)
    previous = row.get("answer") or ""
    row["decisionOrigin"] = (
        "Approved AI suggestion" if origin == "AI suggestion" else "Human approval"
    )
    row["intent"] = __import__("Rojin.intelligence", fromlist=["intent"]).intent(value)
    row["answer"] = value
    row["owner"] = (owner or "").strip()
    row["lifecycle"] = "Confirmed"
    if (row.get("phase") or "Unscheduled") == "Unscheduled":
        row["phase"] = "Initial release"
    sync_status(row)

    if revision_id:
        if conn is not None:
            validate_pending_revision(
                conn,
                item["token"],
                row,
                revision_id,
                value,
            )
        row["approved_revision"] = revision_id
        row.pop("refinement_revision", None)

    return previous


def edit(item: dict, row: dict, fields: dict, *, role: str | None) -> str:
    """Validate and apply a generic requirement edit, including approval transitions.

    Validate the entire patch first. Apply allowed non-lifecycle fields consistently.
    Process lifecycle and approval transitions after identifying material changes.

    A confirmed requirement whose answer changes without an explicit Confirmed transition
    loses its approval. Retaining approval silently was how an Editor could edit agreed wording.
    """
    if not set(fields) <= EDITABLE:
        raise HTTPException(422, "Unknown requirement field.")
    target = fields.get("lifecycle", row.get("lifecycle") or "Unreviewed")
    if target not in __import__("Rojin.intelligence", fromlist=["STATES"]).STATES:
        raise HTTPException(422, "Choose a valid state and phase.")

    before = dict(row)

    explicitly_confirmed = fields.get("lifecycle") == "Confirmed"

    material_fields = {
        "answer",
        "question",
        "phase",
        "parent",
        "mergedInto",
    }

    material_changed = any(
        key in fields
        and fields[key] != before.get(key)
        for key in material_fields
    )

    was_confirmed = row.get("lifecycle") == "Confirmed"

    if explicitly_confirmed:
        previous = approve(
            item,
            row,
            role=role,
            answer=fields.get("answer", row.get("answer") or ""),
            owner=fields.get("owner", row.get("owner") or ""),
            origin="Human approval",
        )
    elif was_confirmed and material_changed and not explicitly_confirmed:
        # Never let new wording inherit an old approval.
        previous = row.get("answer") or ""
        for key, value in fields.items():
            if key not in ("lifecycle",):
                row[key] = value
        row["lifecycle"] = "Unreviewed"
        row["decisionOrigin"] = "Edited after approval"
        row.pop("refinement_revision", None)
        sync_status(row)
    else:
        previous = str({key: row.get(key, "") for key in fields})
        for key, value in fields.items():
            if key != "lifecycle":
                row[key] = value
        if "lifecycle" in fields:
            row["lifecycle"] = target
        sync_status(row)

    if "parent" in fields:
        for candidate in item["rows"]:
            children = sum(e.get("parent") == candidate.get("id") for e in item["rows"])
            severity, reason = __import__(
                "Rojin.intelligence", fromlist=["assess"]
            ).assess(candidate, children)
            candidate["severity"], candidate["priorityReason"] = severity, reason
    return previous


def restored_rows(rows: list[dict], records: list[dict]) -> int:
    """Turn a restored snapshot into an unapproved working copy.

    Historical snapshots keep their own approved state. Restoring their contents as the current
    version does not re-approve it: a reviewer must approve again, so restoration can never be an
    approval bypass for an Editor.
    """
    changed = 0
    for row in rows:
        if row.get("lifecycle") == "Confirmed":
            row["lifecycle"] = "Unreviewed"
            row["decisionOrigin"] = "Restored snapshot; re-approval required"
            row.pop("refinement_revision", None)
            changed += 1
        sync_status(row)
    for record in records:
        if record.get("kind") in ("Criterion", "Response") and record.get("state") == "Confirmed":
            record["state"] = "Proposed"
            record["notes"] = "Restored from a snapshot; confirm this decision again."
            changed += 1
    return changed


def confirm_response(item: dict, response: dict, *, role: str | None) -> dict:
    """Apply a stakeholder response as a confirmed requirement through the same policy."""
    require(role, "requirement.approve")
    row = next(
        (entry for entry in item["rows"] if entry.get("id") == response.get("related")),
        None,
    )
    if row and row.get("answer") != response.get("previous", ""):
        raise HTTPException(
            409,
            "The decision changed after interpretation. Review this response again.",
        )
    if not row:
        row = dict(
            id=__import__("Rojin.intelligence", fromlist=["uid"]).uid(),
            title=response["title"][:70],
            category="Functional",
            parent="",
            evidence="",
            refs=[],
            question="How should this requirement be verified?",
            choices=[],
            risk="",
            severity="Medium",
            priorityReason="Introduces new project scope.",
            owner="",
            phase="Unscheduled",
            lifecycle="Unreviewed",
            status="missing",
            answer="",
        )
        item["rows"].append(row)
        response["related"] = row["id"]

    value = validate_answer(row, response["title"])
    previous = row.get("answer") or ""
    if previous and previous != value:
        for entry in item["records"]:
            if (
                entry.get("related") == row["id"]
                and entry.get("kind") in ("Deliverable", "Criterion")
                and entry.get("state") == "Confirmed"
            ):
                entry.update(
                    state="Proposed",
                    notes="Recheck after a change to the approved requirement.",
                    updated=__import__("Siddharth.store", fromlist=["now"]).now(),
                )
        item["records"].append(
            __import__("Rojin.intelligence", fromlist=["record"]).record(
                "Scope change",
                row["title"],
                related=row["id"],
                previous=previous,
                replacement=value,
                reference=response.get("reference"),
            )
        )
    row.setdefault("refs", []).append(response["reference"])
    row.update(
        origin="Confirmed by client",
        intent=__import__("Rojin.intelligence", fromlist=["intent"]).intent(value),
        answer=value,
        lifecycle="Confirmed",
        decisionOrigin="Stakeholder response",
    )
    if row["intent"] == "Future":
        row["phase"] = "Future phase"
    elif row.get("phase") == "Unscheduled":
        row["phase"] = "Initial release"
    sync_status(row)
    return row
