"""/api/v1 — the additive intelligence surface.

The legacy ``/api`` contract is frozen: every endpoint here is new, so an existing consumer
cannot break. Rules kept in this module:

* every mutation takes ``revision`` and returns ``409`` when it is stale;
* reviewing a finding never changes a requirement and never bumps the project revision;
* unknown vocabulary is a ``422`` with the offending field named.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, FastAPI
from pydantic import BaseModel, Field

from Rojin import intelligence as legacy

from Siddharth import store
from Siddharth.app import errors
from Siddharth.app.ai import prompts
from Siddharth.app.ai.groq_provider import GroqProvider, provider_if_configured
from Siddharth.app.ai.provider import ProviderUnavailable
from Siddharth.app.domain.finding import (
    FINDING_KINDS,
    FINDING_STATUSES,
    SEVERITIES,
    SEVERITY_RANK,
)
from Siddharth.app.repositories import analysis
from Siddharth.app.services import intelligence as service
from Siddharth.app.services import scope
from Siddharth.domain import RegisterEntry

router = APIRouter(prefix="/api/v1", tags=["v1"])

REGISTER_KINDS = list(RegisterEntry.model_fields["kind"].annotation.__args__)

TRANSITIONS = {
    "open": ("accept", "dismiss", "resolve"),
    "accepted": ("resolve", "dismiss"),
    "dismissed": ("accept", "resolve"),
    "resolved": ("dismiss",),
}
ACTION_STATUS = {"accept": "accepted", "dismiss": "dismissed", "resolve": "resolved"}
NOTE_REQUIRED = ("dismiss", "resolve")


class AnalysisRequest(BaseModel):
    revision: int = Field(ge=1)
    mode: Literal["deterministic", "semantic"] = "deterministic"


class FindingAction(BaseModel):
    revision: int = Field(ge=1)
    action: Literal["accept", "dismiss", "resolve"]
    note: str = Field(default="", max_length=2000)


def load_project(token: str) -> dict:
    """Load a project, translating the legacy 404 into the v1 envelope."""
    try:
        return store.load(token)
    except Exception as exc:  # HTTPException from store.load
        status = getattr(exc, "status_code", 500)
        detail = getattr(exc, "detail", str(exc))
        if status == 404:
            raise errors.ApiError(404, "not_found", str(detail)) from None
        raise errors.ApiError(status, "error", str(detail)) from None


def _check(value: str | None, allowed, field: str, code: str = "invalid_filter") -> None:
    if value is not None and value not in allowed:
        raise errors.ApiError(
            422, code, f"{field} must be one of: {', '.join(allowed)}.", field
        )


def _projection(item: dict) -> dict:
    from Siddharth.api import workspace

    return workspace(item)


@router.get("/meta")
def meta() -> dict:
    return {
        "states": list(legacy.STATES),
        "phases": list(legacy.PHASES),
        "register_kinds": REGISTER_KINDS,
        "finding_kinds": list(FINDING_KINDS),
        "finding_statuses": list(FINDING_STATUSES),
        "severities": list(SEVERITIES),
        "severity_order": SEVERITY_RANK,
        "finding_actions": sorted(ACTION_STATUS),
        "analysis_modes": ["deterministic", "semantic"],
        "prompts": prompts.ids(),
        "ai_available": provider_if_configured() is not None,
    }


@router.post("/projects/{token}/analysis")
async def analyse(token: str, body: AnalysisRequest) -> dict:
    item = load_project(token)
    if body.revision != item["revision"]:
        raise errors.ApiError(
            409,
            "stale_revision",
            "This project changed since you loaded it. Reload before analysing.",
            "revision",
        )
    provider = GroqProvider() if body.mode == "semantic" else None
    try:
        with store.db() as conn:
            return await service.run(item, conn, mode=body.mode, provider=provider)
    except ProviderUnavailable as exc:
        raise errors.ApiError(503, "provider_unavailable", str(exc)) from None


@router.get("/projects/{token}/analysis/latest")
def latest(token: str) -> dict:
    item = load_project(token)
    with store.db() as conn:
        run = analysis.latest_run(conn, token)
        if run is None:
            raise errors.ApiError(
                404, "no_run", "No analysis has been run for this project yet."
            )
        findings = analysis.run_findings(conn, run["id"])
        counts = analysis.counts(conn, token, run["id"])
    return {
        "run": run,
        "findings": findings,
        "counts": counts,
        "stale": run["revision"] != item["revision"],
        "project_revision": item["revision"],
    }


@router.get("/projects/{token}/findings")
def findings(
    token: str,
    kind: str | None = None,
    status: str | None = None,
    severity: str | None = None,
    requirement: str | None = None,
    limit: int = 50,
    cursor: str | None = None,
) -> dict:
    load_project(token)
    _check(kind, FINDING_KINDS, "kind")
    _check(status, FINDING_STATUSES, "status")
    _check(severity, SEVERITIES, "severity")
    if not 1 <= limit <= 200:
        raise errors.ApiError(422, "invalid_filter", "limit must be between 1 and 200.", "limit")
    with store.db() as conn:
        items, next_cursor = analysis.list_findings(
            conn,
            token,
            kind=kind,
            status=status,
            severity=severity,
            requirement=requirement,
            limit=limit,
            cursor=cursor,
        )
    return {"items": items, "next_cursor": next_cursor}


@router.get("/projects/{token}/findings/{finding_id}")
def finding(token: str, finding_id: str) -> dict:
    load_project(token)
    with store.db() as conn:
        found = analysis.get_finding(conn, token, finding_id)
    if found is None:
        raise errors.ApiError(404, "not_found", "This finding does not exist.")
    return {"finding": found}


@router.post("/projects/{token}/findings/{finding_id}")
def review_finding(token: str, finding_id: str, body: FindingAction) -> dict:
    item = load_project(token)
    if body.revision != item["revision"]:
        raise errors.ApiError(
            409,
            "stale_revision",
            "This project changed since you loaded it. Reload before reviewing findings.",
            "revision",
        )
    note = body.note.strip()
    if body.action in NOTE_REQUIRED and not note:
        raise errors.ApiError(
            422,
            "note_required",
            f"Record a note before you {body.action} this finding.",
            "note",
        )
    with store.db() as conn:
        existing = analysis.get_finding(conn, token, finding_id)
        if existing is None:
            raise errors.ApiError(404, "not_found", "This finding does not exist.")
        if body.action not in TRANSITIONS.get(existing["status"], ()):
            raise errors.ApiError(
                422,
                "invalid_transition",
                f"A {existing['status']} finding cannot be {ACTION_STATUS[body.action]}.",
                "action",
            )
        updated = analysis.update_status(
            conn, token, finding_id, ACTION_STATUS[body.action], note
        )
        label = f"{existing['kind'].replace('_', ' ').capitalize()} {ACTION_STATUS[body.action]}"
        analysis.record_event(conn, token, label, existing["status"], ACTION_STATUS[body.action])
    return {"finding": updated, "project_projection": _projection(item)}


@router.get("/projects/{token}/quality")
def quality(token: str, requirement: str | None = None) -> dict:
    item = load_project(token)
    with store.db() as conn:
        rows = analysis.find_by_kind(conn, token, "quality")
    if requirement and requirement not in {row["id"] for row in item["rows"]}:
        raise errors.ApiError(
            404, "not_found", "This project has no such requirement.", "requirement"
        )
    items = service.quality_items(rows)
    if requirement:
        items = [item_ for item_ in items if item_["requirement"] == requirement]
    return {"items": items, "available": bool(rows)}


@router.get("/projects/{token}/scope/diff")
def scope_diff(token: str, baseline: str = "") -> dict:
    item = load_project(token)
    if not baseline:
        raise errors.ApiError(
            422,
            "no_baseline",
            "Supply ?baseline=<snapshot id> or ?baseline=latest.",
            "baseline",
        )
    with store.db() as conn:
        if baseline == "latest":
            row = conn.execute(
                "SELECT id, label, at FROM snapshots WHERE project=? ORDER BY id DESC LIMIT 1",
                (token,),
            ).fetchone()
            if row is None:
                raise errors.ApiError(
                    422,
                    "no_baseline",
                    "This project has no saved snapshot to compare against.",
                    "baseline",
                )
            snapshot_id, label, at = row["id"], row["label"], row["at"]
        else:
            if not baseline.isdigit():
                raise errors.ApiError(
                    422, "no_baseline", "baseline must be a snapshot id or 'latest'.", "baseline"
                )
            row = conn.execute(
                "SELECT id, label, at FROM snapshots WHERE project=? AND id=?",
                (token, int(baseline)),
            ).fetchone()
            if row is None:
                raise errors.ApiError(404, "not_found", "Snapshot not found.", "baseline")
            snapshot_id, label, at = row["id"], row["label"], row["at"]
    snapshot = store.version(token, snapshot_id)
    return {
        "baseline": {"id": snapshot_id, "label": label, "at": at},
        "changes": scope.diff(item, snapshot),
    }


@router.get("/projects/{token}/clarification/next")
def next_questions(token: str, limit: int = 5) -> dict:
    item = load_project(token)
    if not 1 <= limit <= 20:
        raise errors.ApiError(422, "invalid_filter", "limit must be between 1 and 20.", "limit")
    with store.db() as conn:
        findings_ = analysis.find_by_kind(conn, token, "quality")
    return {"items": service.next_questions(item, findings_, limit=limit)}


def mount(app: FastAPI) -> None:
    """Attach the router and its error envelope."""
    app.include_router(router)
    app.add_exception_handler(errors.ApiError, errors.handler)
