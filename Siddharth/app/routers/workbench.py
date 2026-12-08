"""Versioned discovery, delivery, technical documents and team reviews."""

import csv
import io
import json
import secrets
import time
from typing import Literal
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from Siddharth import store
from Siddharth.app.db import db
from Siddharth.app.identity import actor, digest, event, require, role_of, stamp
from Siddharth.app.repositories import workspace as repo
from Siddharth.app.services import (
    completeness,
    cross_source,
    delivery,
    readiness,
    refinement,
    requirements,
    traceability,
)

router = APIRouter(prefix="/api/v1/projects/{token}/studio")


class Note(BaseModel):
    kind: Literal[
        "Objective",
        "Stakeholder",
        "Meeting",
        "Decision",
        "Risk",
        "Feature",
        "Actual outcome",
        "Discovery option",
        "Epic",
        "Work package",
        "Task",
    ]
    title: str = Field(min_length=1, max_length=160)
    detail: str = Field(min_length=1, max_length=8000)
    requirement: str = Field(default="", max_length=128)
    target: str = Field(default="", max_length=128)
    owner: str = Field(default="", max_length=80)
    organization_role: str = Field(default="", max_length=150)
    authority: str = Field(default="", max_length=500)
    participants: str = Field(default="", max_length=500)
    meeting_date: str = Field(default="", max_length=32)
    actions: str = Field(default="", max_length=2000)
    metric: str = Field(default="", max_length=500)
    # Stakeholder records keep organizational role separate from project role and authority.
    project_role: str = Field(default="", max_length=80)
    contact: str = Field(default="", max_length=200)
    reviews: str = Field(default="", max_length=2000)
    alternatives: str = Field(default="", max_length=4000)
    # Meeting records separate what was agreed from what is still open.
    agenda: str = Field(default="", max_length=2000)
    decisions: str = Field(default="", max_length=4000)
    questions: str = Field(default="", max_length=4000)
    # Risk records use an ordinal 1-5 scale; the product is an ordinal score, not a probability.
    likelihood: int | None = Field(default=None, ge=1, le=5)
    impact_level: int | None = Field(default=None, ge=1, le=5)
    risk_status: str = Field(default="", max_length=40)
    mitigation: str = Field(default="", max_length=2000)
    # Actual outcomes reference the estimate they are measured against.
    estimate: str = Field(default="", max_length=128)
    actual_hours: float | None = Field(default=None, ge=0, le=100000)


class Comment(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    detail: str = Field(min_length=1, max_length=16000)
    target: str = Field(min_length=1, max_length=128)
    parent: str = Field(default="", max_length=128)


class Change(BaseModel):
    """A formal scope change. It never edits the approved baseline by itself."""

    title: str = Field(min_length=1, max_length=160)
    detail: str = Field(min_length=1, max_length=16000)
    target: str = Field(default="", max_length=128)
    requirements: list[str] = Field(default_factory=list, max_length=100)
    schedule_impact: str = Field(default="", max_length=1000)
    cost_impact: str = Field(default="", max_length=1000)
    risks: str = Field(default="", max_length=2000)
    approvals: str = Field(default="", max_length=1000)


class RefinementApply(BaseModel):
    text: str = Field(min_length=1, max_length=64000)
    changes: list[dict] = Field(default_factory=list, max_length=50)
    revision: int | None = Field(default=None, ge=1)


class Document(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    kind: str = Field(max_length=80)
    requirements: list[str] = Field(min_length=1, max_length=100)
    notes: str = Field(default="", max_length=4000)


class Revision(BaseModel):
    version: int = Field(ge=1)
    text: str = Field(min_length=1, max_length=64000)


class Review(BaseModel):
    version: int = Field(ge=1)
    state: Literal[
        "submitted",
        "approved",
        "rejected",
        "changes_requested",
        "dismissed",
        "resolved",
        "escalated",
        "under_review",
        "superseded",
    ]
    rationale: str = Field(min_length=1, max_length=2000)
    replaces: str = Field(default="", max_length=128)


class Invite(BaseModel):
    handle: str = Field(min_length=3, max_length=48)
    role: Literal["Editor", "Reviewer", "Viewer"]


def tx(c, p, request):
    c.execute("BEGIN IMMEDIATE")
    if request.state.user and role_of(c, p, actor.get()) != request.state.role:
        raise HTTPException(409, "Membership changed. Reload the project.")


def material(c, p, body):
    if body.get("requirement"):
        repo.basis(c, p, [body["requirement"]])
    if body.get("target"):
        repo.get(c, p, body["target"])
    return body


def impact_of(c, token, seeds):
    """Requirements, their dependants and the records that name either.

    One implementation serves both the impact view and a change request, so a proposal cannot
    claim a smaller blast radius than the report a reviewer can open.
    """
    project = store.load(token)
    rows = {r["id"]: r for r in project["rows"]}
    if any(key not in rows for key in seeds):
        raise HTTPException(404, "Requirement unavailable.")
    children = {}
    for row in rows.values():
        children.setdefault(row.get("parent"), []).append(row["id"])
    affected = set(seeds)
    pending = list(seeds)
    while pending:
        for child in children.get(pending.pop(), []):
            if child not in affected:
                affected.add(child)
                pending.append(child)
    linked = []
    for row in c.execute(
        "SELECT id,kind,body,status FROM work_items WHERE project=? ORDER BY id", (token,)
    ):
        body = json.loads(row["body"])
        refs = (
            set(body.get("requirements", []))
            | set(body.get("schedule", {}))
            | {body.get("requirement")}
        )
        if refs & affected:
            linked.append(
                dict(
                    id=row["id"],
                    kind=row["kind"],
                    title=body["title"],
                    status=row["status"],
                )
            )
    return {
        "requirements": [{"id": k, "title": rows[k]["title"]} for k in sorted(affected)],
        "records": linked,
    }


@router.get("")
def dashboard(
    token: str,
    request: Request,
    offset: int = Query(0, ge=0),
    limit: int = Query(80, ge=1, le=150),
):
    with db() as c:
        rows = [
            repo.unpack(r)
            for r in c.execute(
                "SELECT w.*,u.handle AS author FROM work_items w "
                "LEFT JOIN users u ON u.id=w.actor "
                "WHERE w.project=? ORDER BY w.at DESC,w.id LIMIT ? OFFSET ?",
                (token, limit, offset),
            )
        ]
        for row in rows:
            row["stale"] = repo.stale(c, token, row)
        people = [
            dict(r)
            for r in c.execute(
                "SELECT u.handle,m.role,u.id FROM members m JOIN users u ON u.id=m.user_id WHERE m.project=? ORDER BY u.handle",
                (token,),
            )
        ]
        feed = [
            dict(r)
            for r in c.execute(
                "SELECT a.id,a.action,a.target,a.at,u.handle FROM activity a LEFT JOIN users u ON u.id=a.actor WHERE a.project=? ORDER BY a.id DESC LIMIT 100",
                (token,),
            )
        ]
        notices = [
            dict(r)
            for r in c.execute(
                "SELECT id,message,target,is_read FROM notices WHERE project=? AND recipient=? ORDER BY id DESC LIMIT 60",
                (token, actor.get()),
            )
        ]
        return {
            "items": rows,
            "total": c.execute(
                "SELECT COUNT(*) FROM work_items WHERE project=?", (token,)
            ).fetchone()[0],
            "members": people,
            "activity": feed,
            "notices": notices,
            "role": request.state.role,
            "self": actor.get(),
        }


@router.get("/items/{key}/versions")
def versions(token: str, key: str):
    with db() as c:
        repo.get(c, token, key)
        return [
            repo.unpack(row)
            for row in c.execute(
                "SELECT * FROM work_versions WHERE item=? ORDER BY version DESC LIMIT 100",
                (key,),
            )
        ]


@router.post("/notes")
def note(token: str, body: Note, request: Request):
    with db() as c:
        tx(c, token, request)
        data = material(c, token, body.model_dump())
        if body.kind == "Risk":
            if body.likelihood is None or body.impact_level is None:
                raise HTTPException(422, "Record both likelihood and impact on the 1-5 scale.")
            score = body.likelihood * body.impact_level
            data["score"] = score
            data["band"] = readiness.risk_band(score)
            data["scale"] = "Ordinal likelihood x impact (1-5 each); not a calibrated probability."
        if body.kind == "Actual outcome":
            if body.actual_hours is None or not body.estimate:
                raise HTTPException(422, "Record the estimate and the actual hours.")
            estimate = repo.get(c, token, body.estimate)
            if estimate["kind"] != "Estimate":
                raise HTTPException(422, "Measure the outcome against an estimate.")
            planned = estimate["body"]["hours"]
            data["estimated_hours"] = planned
            data["variance_hours"] = round(body.actual_hours - planned, 2)
            data["variance_pct"] = round((body.actual_hours - planned) / planned * 100, 1) if planned else None
            data["estimate_version"] = estimate["version"]
        return repo.write(c, token, body.kind, data)


@router.post("/comments")
def comment(token: str, body: Comment, request: Request):
    with db() as c:
        tx(c, token, request)
        material(c, token, body.model_dump())
        if body.parent:
            cursor = repo.get(c, token, body.parent)
            if cursor["kind"] != "Comment":
                raise HTTPException(422, "Reply to a comment, not to another record type.")
            # Resolving a root must close the whole thread. Checking only the immediate
            # parent let a reply to an unresolved child bypass a resolved ancestor.
            seen: set[str] = set()
            while cursor:
                if cursor["id"] in seen:
                    raise HTTPException(422, "This reply chain is cyclic.")
                seen.add(cursor["id"])
                if cursor["status"] != "posted":
                    raise HTTPException(
                        409, "An ancestor thread is resolved. Open a new discussion."
                    )
                ancestor = (cursor["body"] or {}).get("parent")
                cursor = repo.get(c, token, ancestor) if ancestor else None
        return repo.write(c, token, "Comment", body.model_dump(), status="posted")


@router.post("/change-requests")
def change(token: str, body: Change, request: Request):
    with db() as c:
        tx(c, token, request)
        repo.basis(c, token, body.requirements)
        data = material(c, token, body.model_dump())
        data["impact"] = impact_of(c, token, body.requirements)
        return repo.write(c, token, "Change request", data, status="submitted")


@router.post("/estimates")
def estimate(token: str, body: delivery.Estimate, request: Request):
    with db() as c:
        tx(c, token, request)
        data = body.calculate()
        data["basis"] = repo.basis(c, token, [body.requirement])
        return repo.write(c, token, "Estimate", data)


@router.post("/scenarios")
def plan(token: str, body: delivery.Scenario, request: Request):
    with db() as c:
        tx(c, token, request)
        estimates = {key: repo.get(c, token, key) for key in set(body.estimates)}
        if any(
            e["kind"] != "Estimate" or repo.stale(c, token, e)
            for e in estimates.values()
        ):
            raise HTTPException(422, "Select current estimates from this project.")
        rows = {
            r["id"]: json.loads(r["body"])
            for r in c.execute(
                "SELECT id,body FROM entities WHERE project=? AND kind='rows'", (token,)
            )
        }
        try:
            data = delivery.scenario(
                body, {k: e["body"] for k, e in estimates.items()}, rows
            )
        except (ValueError, OverflowError) as exc:
            raise HTTPException(422, str(exc)) from None
        data["basis"] = repo.basis(c, token, list(data["schedule"]))
        data["estimate_versions"] = {k: e["version"] for k, e in estimates.items()}
        return repo.write(c, token, "Scenario", data)


@router.post("/artifacts")
def generate(token: str, body: Document, request: Request):
    project = store.load(token)
    with db() as c:
        tx(c, token, request)
        if (
            c.execute(
                "SELECT revision FROM projects WHERE token=?", (token,)
            ).fetchone()[0]
            != project["revision"]
        ):
            raise HTTPException(409, "Project changed. Retry generation.")
        try:
            data = delivery.artifact(
                body.kind, body.title, project, body.requirements, body.notes
            )
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        ground_document(c, token, data, body.requirements)
        return repo.write(c, token, "Artifact", data)


@router.put("/items/{key}")
def revise(token: str, key: str, body: Revision, request: Request):
    with db() as c:
        tx(c, token, request)
        old = repo.get(c, token, key)
        if old["kind"] not in (
            "Artifact",
            "Decision",
            "Meeting",
            "Objective",
            "Risk",
            "Change request",
        ):
            raise HTTPException(422, "This record uses a new proposal for revisions.")
        data = old["body"]
        data["text" if old["kind"] == "Artifact" else "detail"] = body.text
        # Editing prose preserves the captured inputs. Regeneration explicitly refreshes them.
        return repo.write(c, token, old["kind"], data, key=key, expected=body.version)


@router.post("/items/{key}/review")
def review(token: str, key: str, body: Review, request: Request):
    with db() as c:
        tx(c, token, request)
        old = repo.get(c, token, key)
        if old["kind"] == "Comment":
            # A thread is resolved, never approved: discussion is not a decision.
            allowed = ("resolved",) if old["status"] == "posted" else ()
        elif old["kind"] == "Comparison":
            allowed = ("under_review", "dismissed", "resolved", "escalated")
        elif old["status"] in ("draft", "changes_requested"):
            allowed = ("submitted",)
        elif old["status"] in ("submitted", "under_review"):
            allowed = ("approved", "rejected", "changes_requested", "under_review")
        elif old["status"] == "approved":
            allowed = ("superseded",)
        else:
            allowed = ()
        if body.state not in allowed:
            raise HTTPException(409, "Review transition unavailable.")
        if body.state in ("approved", "rejected", "superseded") and request.state.role not in (
            "Owner",
            "Reviewer",
        ):
            raise HTTPException(403, "Approval requires a reviewer or owner.")
        if old["kind"] == "Requirement revision" and body.state in ("approved", "rejected"):
            # A revision record is not a second source of truth. Approving it must approve the
            # exact requirement wording through the canonical lifecycle service.
            project = store.load(token)
            key = old["body"].get("requirement")
            row = next((r for r in project["rows"] if r["id"] == key), None)
            if row is None:
                raise HTTPException(409, "The requirement no longer exists.")
            if body.state == "approved":
                # Re-fetch the requirement inside the transaction so the row state is current.
                refreshed = next(r for r in project["rows"] if r["id"] == key)
                requirements.validate_pending_revision(
                    c,
                    token,
                    refreshed,
                    old["id"],
                    old["body"].get("proposed", ""),
                )
                previous = requirements.approve(
                    project,
                    refreshed,
                    role=request.state.role,
                    answer=refreshed["answer"],
                    owner=refreshed.get("owner", ""),
                    origin="Requirement revision",
                    revision_id=old["id"],
                    conn=c,
                )
                store.save(
                    project,
                    "Approved " + refreshed["title"],
                    previous,
                    refreshed["answer"],
                    conn=c,
                )
                row["lifecycle"] = "Confirmed"
                row["approved_revision"] = old["id"]
                row.pop("refinement_revision", None)
            data = {
                **old["body"],
                "review": {
                    "version": body.version,
                    "rationale": body.rationale,
                    "actor": actor.get(),
                },
            }
            return repo.write(
                c,
                token,
                old["kind"],
                data,
                key=old["id"],
                status=body.state,
                expected=body.version,
            )
        if body.state == "approved" and repo.stale(c, token, old):
            raise HTTPException(
                409, "Inputs changed. Revise the record before approval."
            )
        if body.replaces:
            if body.replaces == key:
                raise HTTPException(422, "A record cannot supersede itself.")
            replaced = repo.get(c, token, body.replaces)
            if replaced["kind"] != old["kind"]:
                raise HTTPException(422, "Supersede a record of the same type.")
            if replaced["status"] != "approved" or body.state != "approved":
                raise HTTPException(
                    409, "Approval can only supersede another approved record."
                )
            # Written in the same transaction as the approval below, so a failed approval
            # cannot leave an approved record marked as replaced.
            repo.write(
                c,
                token,
                replaced["kind"],
                {
                    **replaced["body"],
                    "superseded_by": key,
                    "review": {
                        "version": replaced["version"],
                        "rationale": "Superseded by record " + key + ".",
                        "actor": actor.get(),
                    },
                },
                key=body.replaces,
                status="superseded",
                expected=replaced["version"],
            )
        data = {
            **old["body"],
            "review": {
                "version": body.version,
                "rationale": body.rationale,
                "actor": actor.get(),
                **({"replaces": body.replaces} if body.replaces else {}),
            },
        }
        return repo.write(
            c,
            token,
            old["kind"],
            data,
            key=key,
            status=body.state,
            expected=body.version,
        )


@router.post("/compare")
def compare(token: str, request: Request):
    with db() as c:
        tx(c, token, request)
        findings, capped = cross_source.compare(c, token)
        existing = {
            row[0]
            for row in c.execute(
                "SELECT json_extract(body,'$.fingerprint') FROM work_items WHERE project=? AND kind='Comparison'",
                (token,),
            )
        }
        count = 0
        for finding in findings:
            if finding["fingerprint"] not in existing:
                repo.write(c, token, "Comparison", finding, status="open")
                count += 1
        return {"created": count, "capped": capped, "checked": len(findings)}


@router.get("/drift/{source}")
def drift(token: str, source: str):
    with db() as c:
        return cross_source.drift(c, token, source)


@router.post("/team/invite")
def invite(token: str, body: Invite, request: Request):
    with db() as c:
        tx(c, token, request)
        if not actor.get():
            raise HTTPException(403, "Use team mode for invitations.")
        who = c.execute(
            "SELECT id FROM users WHERE handle=?", (body.handle.lower(),)
        ).fetchone()
        if not who:
            raise HTTPException(404, "Ask this person to register an account first.")
        if role_of(c, token, who[0]):
            raise HTTPException(409, "Already a member.")
        raw = secrets.token_urlsafe(30)
        c.execute(
            "DELETE FROM invitations WHERE project=? AND invited=?", (token, who[0])
        )
        c.execute(
            "INSERT INTO invitations VALUES(?,?,?,?,?)",
            (digest(raw), token, who[0], body.role, int(time.time()) + 86400),
        )
        event(c, token, "Invitation issued", body.handle)
        return {"invitation": raw, "expires_in_hours": 24}


@router.delete("/team/members/{uid}")
def revoke(token: str, uid: str, request: Request):
    with db() as c:
        tx(c, token, request)
        if not c.execute(
            "DELETE FROM members WHERE project=? AND user_id=? AND role<>'Owner'",
            (token, uid),
        ).rowcount:
            raise HTTPException(409, "Choose a non-owner member.")
        c.execute("DELETE FROM invitations WHERE project=? AND invited=?", (token, uid))
        event(c, token, "Membership revoked", uid, notify=True)
    return {"revoked": True}


@router.post("/notifications/{key}/read")
def read(token: str, key: int):
    with db() as c:
        if not c.execute(
            "UPDATE notices SET is_read=1 WHERE id=? AND project=? AND recipient=?",
            (key, token, actor.get()),
        ).rowcount:
            raise HTTPException(404, "Notification unavailable.")
    return {"read": True}


@router.get("/items/{key}/export/{fmt}")
def export(
    token: str, key: str, fmt: Literal["md", "json", "csv", "docx", "pdf", "openapi"]
):
    with db() as c:
        item = repo.get(c, token, key)
    if item["kind"] != "Artifact":
        raise HTTPException(422, "Choose a technical artifact.")
    d = item["body"]
    text = d["text"]
    name = f"briefready-{key}-v{item['version']}.{fmt}"
    headers = {"Content-Disposition": f'attachment; filename="{name}"'}
    metadata = f"Revision {item['version']} · {item['status']} · {item['at']}"
    text += (
        "\n\n"
        + metadata
        + "\n"
        + "\n".join(
            f"Source {sid} · version {version}"
            for sid, version in d["basis"]["source_versions"]
        )
    )
    if fmt == "pdf":
        from Siddharth.app.services.artifact_export import pdf

        return Response(pdf(text), media_type="application/pdf", headers=headers)
    if fmt == "openapi":
        if "openapi" not in d:
            raise HTTPException(422, "Choose an API design document.")
        return Response(
            json.dumps(d["openapi"], indent=2),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{name}.json"'},
        )
    if fmt == "json":
        return Response(
            json.dumps(item, indent=2), media_type="application/json", headers=headers
        )
    if fmt == "docx":
        from docx import Document

        doc = Document()
        for line in text.splitlines():
            if line.startswith("# "):
                doc.add_heading(line[2:], 0)
            elif line.startswith("## "):
                doc.add_heading(line[3:], 1)
            elif line:
                doc.add_paragraph(line)
        stream = io.BytesIO()
        doc.save(stream)
        return Response(
            stream.getvalue(),
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers=headers,
        )
    if fmt == "csv":
        out = io.StringIO()
        writer = csv.writer(out)
        writer.writerow(["Requirement", "Input fingerprint"])
        writer.writerows(d["basis"]["requirements"])
        return Response(out.getvalue(), media_type="text/csv", headers=headers)
    return Response(text, media_type="text/markdown", headers=headers)


@router.get("/interpretations")
def interpretations(token: str):
    from Rojin.discovery import interpretations

    return interpretations(store.load(token))


class Citation(BaseModel):
    requirement: str = Field(min_length=1, max_length=128)
    source: str = Field(min_length=1, max_length=64)
    version: str = Field(min_length=1, max_length=64)
    segment: str = Field(min_length=1, max_length=64)
    quote: str = Field(min_length=1, max_length=4000)
    start: int = Field(ge=0)
    end: int = Field(ge=1)
    extraction: str | None = Field(default=None, max_length=64)


@router.post("/citations")
def cite(token: str, body: Citation, request: Request):
    from Siddharth.app.services import sources

    with db() as c:
        tx(c, token, request)
        repo.basis(c, token, [body.requirement])
        ref = sources.evidence(
            c,
            token,
            body.source,
            version_id=body.version,
            quote=body.quote,
            segment_id=body.segment,
            start=body.start,
            end=body.end,
            extraction_id=body.extraction,
        )["evidence"]
        fingerprint = json.dumps(
            [body.requirement, ref["version"], ref["extraction"], ref["start"], ref["end"]]
        )
        old = c.execute(
            "SELECT * FROM work_items WHERE project=? AND kind='Citation' AND json_extract(body,'$.fingerprint')=?",
            (token, fingerprint),
        ).fetchone()
        if old:
            return repo.unpack(old)
        return repo.write(
            c,
            token,
            "Citation",
            dict(
                title=ref["label"],
                requirement=body.requirement,
                evidence=[ref],
                fingerprint=fingerprint,
            ),
            status="linked",
        )


class Regeneration(BaseModel):
    version: int = Field(ge=1)
    rationale: str = Field(min_length=1, max_length=2000)


class Membership(BaseModel):
    role: Literal["Editor", "Reviewer", "Viewer"]


@router.put("/team/members/{uid}")
def change_role(token: str, uid: str, body: Membership, request: Request):
    with db() as c:
        tx(c, token, request)
        if not c.execute(
            "UPDATE members SET role=? WHERE project=? AND user_id=? AND role<>'Owner'",
            (body.role, token, uid),
        ).rowcount:
            raise HTTPException(409, "Choose a non-owner member.")
        event(c, token, "Membership role changed to " + body.role, uid, notify=True)
    return {"role": body.role}


@router.post("/items/{key}/regenerate")
def regenerate(token: str, key: str, body: Regeneration, request: Request):
    project = store.load(token)
    with db() as c:
        tx(c, token, request)
        current = c.execute(
            "SELECT revision FROM projects WHERE token=?", (token,)
        ).fetchone()[0]
        if current != project["revision"]:
            raise HTTPException(409, "Inputs changed during generation.")
        old = repo.get(c, token, key)
        if old["kind"] != "Artifact":
            raise HTTPException(422, "Select an artifact.")
        previous = old["body"]
        try:
            data = delivery.artifact(
                previous["type"],
                previous["title"],
                project,
                previous["requirements"],
                previous.get("notes", ""),
            )
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        ground_document(c, token, data, previous["requirements"])
        data["regeneration_reason"] = body.rationale
        return repo.write(c, token, "Artifact", data, key=key, expected=body.version)


def ground_document(c, token, data, requirements):
    data["basis"] = repo.basis(c, token, requirements)
    linked = []
    for row in c.execute(
        "SELECT id,body,version,status FROM work_items WHERE project=? AND kind IN ('Citation','Decision') ORDER BY id",
        (token,),
    ):
        body = json.loads(row["body"])
        if body.get("requirement") in requirements and (
            row["status"] == "approved" or body.get("evidence")
        ):
            linked.append(
                {
                    "id": row["id"],
                    "version": row["version"],
                    "title": body["title"],
                    "evidence": body.get("evidence", []),
                }
            )
    data["linked_inputs"] = linked
    for link in linked:
        data["text"] += "\n\n" + link["title"] + " · v" + str(link["version"])
        for ref in link["evidence"]:
            data["text"] += "\n" + ref["quote"] + " · " + ref["version"]


@router.get("/impact/{requirement}")
def impact(token: str, requirement: str):
    with db() as c:
        return impact_of(c, token, [requirement])


class RefinementRequest(BaseModel):
    requirement: str = Field(min_length=1, max_length=128)
    text: str = Field(default="", max_length=8000)


class Precedence(BaseModel):
    sources: list[str] = Field(min_length=1, max_length=200)
    note: str = Field(default="", max_length=1000)


class ScenarioComparison(BaseModel):
    left: str = Field(min_length=1, max_length=128)
    right: str = Field(min_length=1, max_length=128)


@router.get("/completeness")
def coverage(token: str):
    return completeness.assess(store.load(token))


@router.get("/readiness")
def readiness_report(token: str):
    from Siddharth.api import workspace

    project = workspace(store.load(token))
    with db() as c:
        return readiness.assess(project, ordered_items(c, token), completeness.assess(project))


@router.post("/refinements")
def refine(token: str, body: RefinementRequest):
    project = store.load(token)
    row = next((item for item in project["rows"] if item["id"] == body.requirement), None)
    if row is None:
        raise HTTPException(404, "Requirement unavailable.")
    return refinement.proposal(row, text=body.text.strip() or None)


@router.post("/requirements/{key}/refinements/apply")
def apply_refinement(
    token: str, key: str, body: RefinementApply, request: Request
):
    """Save proposed wording as an unapproved revision. It never confirms a requirement."""
    require(request.state.role, "requirement.edit")
    project = store.load(token)
    row = next((item for item in project["rows"] if item["id"] == key), None)
    if row is None:
        raise HTTPException(404, "Requirement unavailable.")
    if body.revision is not None and body.revision != project["revision"]:
        raise HTTPException(409, "Project changed. Reload before applying wording.")
    text = body.text.strip()
    previous = {
        "answer": row.get("answer") or "",
        "lifecycle": row.get("lifecycle") or "",
        "owner": row.get("owner") or "",
    }
    if not text:
        raise HTTPException(422, "Proposed wording is empty.")
    if text == previous["answer"].strip():
        raise HTTPException(409, "The proposal does not change the wording.")
    markers = refinement.unresolved(text)
    based_on = project["revision"]
    row.update(
        answer=text,
        lifecycle="Unreviewed",
        decisionOrigin="Refinement proposal",
    )
    requirements.sync_status(row)
    row["refinement"] = {
        "proposed": text,
        "previous": previous["answer"],
        "at": stamp(),
        "by": actor.get(),
        "unresolved": markers,
    }
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        record = repo.write(
            c,
            token,
            "Requirement revision",
            {
                "requirement": key,
                "title": row["title"],
                "previous": previous,
                "proposed": text,
                "changes": body.changes,
                "unresolved": markers,
                "source_revision": based_on,
            },
            status="submitted",
        )
        row["refinement_revision"] = record["id"]
        # Same transaction: wording without its revision record must never survive a failure.
        store.save(project, "Refined " + row["title"], previous["answer"], text, conn=c)
    return {
        "revision": record["id"],
        "lifecycle": "Unreviewed",
        "previous": previous["answer"],
        "unresolved": markers,
        "message": "Revision saved; it has not been approved.",
    }


@router.get("/traceability")
def links(token: str):
    with db() as c:
        return traceability.matrix(c, store.load(token))


@router.get("/items/{key}/diff/{before}/{after}")
def diff_versions(token: str, key: str, before: int, after: int):
    import difflib

    with db() as c:
        repo.get(c, token, key)
        found = {
            row["version"]: row
            for row in c.execute(
                "SELECT version,body FROM work_versions WHERE item=? AND version IN (?,?)",
                (key, before, after),
            )
        }
        if len(found) != 2:
            raise HTTPException(404, "Both versions must exist for this record.")

        def lines(version):
            body = json.loads(found[version]["body"])
            text = body.get("text") or body.get("detail") or json.dumps(body, indent=2)
            return str(text).splitlines()

        changes = list(
            difflib.unified_diff(
                lines(before), lines(after), fromfile=f"v{before}", tofile=f"v{after}", lineterm=""
            )
        )
        return {
            "item": key,
            "before": before,
            "after": after,
            "lines": changes[:400],
            "truncated": len(changes) > 400,
        }


@router.get("/precedence")
def precedence(token: str):
    with db() as c:
        return precedence_view(c, token)


@router.post("/precedence")
def set_precedence(token: str, body: Precedence, request: Request):
    with db() as c:
        tx(c, token, request)
        known = {
            row["id"]
            for row in c.execute(
                "SELECT id FROM sources WHERE project=? AND removed=0", (token,)
            )
        }
        order = list(dict.fromkeys(body.sources))
        if any(source not in known for source in order):
            raise HTTPException(422, "Order sources that belong to this project.")
        data = {
            "title": "Authoritative source order",
            "order": order,
            "note": body.note,
        }
        existing = c.execute(
            "SELECT id,version,body FROM work_items "
            "WHERE project=? AND kind='Source precedence' ORDER BY at LIMIT 1",
            (token,),
        ).fetchone()
        if existing:
            data = {**json.loads(existing["body"]), **data}
            return repo.write(
                c,
                token,
                "Source precedence",
                data,
                key=existing["id"],
                status="set",
                expected=existing["version"],
            )
        return repo.write(c, token, "Source precedence", data, status="set")


@router.post("/scenarios/compare")
def compare_scenarios(token: str, body: ScenarioComparison):
    with db() as c:
        left = repo.get(c, token, body.left)
        right = repo.get(c, token, body.right)
        if left["kind"] != "Scenario" or right["kind"] != "Scenario":
            raise HTTPException(422, "Compare two scenarios.")
        try:
            return delivery.compare(
                {**left["body"], "id": left["id"]},
                {**right["body"], "id": right["id"]},
            )
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None


def ordered_items(c, token):
    rows = [
        repo.unpack(row)
        for row in c.execute(
            "SELECT * FROM work_items WHERE project=? ORDER BY at DESC,id", (token,)
        )
    ]
    for row in rows:
        row["stale"] = repo.stale(c, token, row)
    return rows


def precedence_view(c, token):
    sources = [
        dict(row)
        for row in c.execute(
            "SELECT id,label,removed,current_version_id FROM sources WHERE project=? ORDER BY id",
            (token,),
        )
    ]
    row = c.execute(
        "SELECT * FROM work_items WHERE project=? AND kind='Source precedence' ORDER BY at LIMIT 1",
        (token,),
    ).fetchone()
    record = repo.unpack(row) if row else None
    order = (record["body"].get("order") if record else []) or []
    rank = {source: index + 1 for index, source in enumerate(order)}
    return {
        "sources": [{**source, "rank": rank.get(source["id"])} for source in sources],
        "record": record,
        "note": (
            "Precedence is what the project states; it is never inferred from a newer file or "
            "from an AI suggestion. It is shown on comparison findings as a hint only."
        ),
    }
