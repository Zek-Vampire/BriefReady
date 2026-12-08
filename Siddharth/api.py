import json

import os

from Rojin import intelligence as intel
from Siddharth import store
from Siddharth.app.repositories import workspace as repo
from Siddharth.app.services import refinement
from collections import deque
from pathlib import Path
from secrets import token_urlsafe
from time import monotonic

from fastapi import FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from Rojin.model import extract, clarify, TOPICS
from Rojin import groq_model
from Siddharth import groq
from pydantic import ValidationError

from fastapi import Depends
from Siddharth.app import identity

app = FastAPI(title="BriefReady", dependencies=[Depends(identity.authorize)])
app.include_router(identity.router)

hits = {}


@app.middleware("http")
async def limit(request: Request, call_next):
    now = monotonic()
    if request.url.path.startswith("/api/"):
        key = request.client.host if request.client else "local"
        for host in list(hits):
            if hits[host][-1] < now - 60:
                del hits[host]
        times = hits.setdefault(key, deque())
        while times and times[0] < now - 60:
            times.popleft()
        if len(times) >= 120:
            from fastapi.responses import JSONResponse

            return JSONResponse({"detail": "Try again in a minute."}, status_code=429)
        times.append(now)
    return await call_next(request)


class Intake(BaseModel):
    allow_local_fallback: bool = False
    name: str = Field(default="", max_length=100)
    project_type: str = ""
    use_groq: bool = False
    source: str = Field(min_length=1, max_length=8000)


class Decision(BaseModel):
    revision: int | None = None
    answer: str = Field(min_length=1, max_length=1000)
    owner: str = Field(default="", max_length=100)
    origin: str = "Confirmed by client"


class Message(BaseModel):
    message: str = Field(min_length=1, max_length=500)


def session(token):
    return store.load(token)


def workspace(item):
    rows = item["rows"]
    by_id = {r["id"]: r for r in rows}

    def applies(row):
        while row["parent"]:
            parent = by_id[row["parent"]]
            if (
                parent["lifecycle"] != "Confirmed"
                or parent["phase"] in ("Future phase", "Deferred")
                or parent.get("mergedInto")
            ):
                return False
            if parent["id"] == "accounts":
                enabled = parent["answer"] == parent["choices"][0] or (
                    parent["origin"] == "Confirmed by client"
                    and intel.intent(parent["answer"]) == "Requested"
                    and "guest" not in parent["answer"].lower()
                )
                if not enabled:
                    return False
            elif (
                parent["intent"] == "Excluded"
                or intel.intent(parent["answer"]) == "Excluded"
            ):
                return False
            row = parent
        return True

    active = [r for r in rows if applies(r) and not r.get("mergedInto")]
    unresolved = [
        r
        for r in active
        if r["lifecycle"] not in ("Confirmed", "Rejected", "Not applicable", "Deferred")
        and r["phase"] not in ("Future phase", "Deferred")
    ]
    order = {"Critical": 0, "High": 1, "Medium": 2, "Low": 3}
    ranked = sorted(
        unresolved, key=lambda r: (order[r["severity"]], not bool(r["evidence"]))
    )
    applicable = [
        r
        for r in active
        if r["lifecycle"] not in ("Rejected", "Not applicable", "Deferred")
        and r["phase"] not in ("Future phase", "Deferred")
    ]
    return dict(
        **{k: v for k, v in item.items() if k != "rows"},
        rows=active,
        allRows=rows,
        queue=[r["id"] for r in ranked],
        readiness=round(
            100
            * sum(r["lifecycle"] == "Confirmed" for r in applicable)
            / max(1, len(applicable))
        ),
    )


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault(
        "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
    )
    path = request.url.path
    if path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    if not path.startswith(("/api/", "/docs", "/openapi.json", "/redoc")):
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; connect-src 'self'; font-src 'self'; "
            "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        )
    if os.getenv("BRIEFREADY_HTTPS") == "1":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
    return response


@app.get("/api/projects/{token}")
async def reopen(token: str):
    return workspace(session(token))


@app.post("/api/projects")
async def create(body: Intake):
    if not body.source.strip():
        raise HTTPException(422, "Enter a client request.")
    token = token_urlsafe(24)
    rows = extract(body.source)
    use_groq = body.use_groq
    warning = ""
    if use_groq:
        try:
            data = await groq.complete(
                groq_model.EXTRACT,
                {"request": body.source, "topics": list(TOPICS)},
                2400,
                groq_model.Extraction,
            )
            groq_model.apply_candidates(rows, body.source, data)
        except (groq.ProviderError, ValidationError) as exc:
            if not body.allow_local_fallback:
                if isinstance(exc, groq.ProviderError):
                    raise HTTPException(503, str(exc)) from None
                raise HTTPException(
                    502, "Groq returned invalid decisions. Retry or use local analysis."
                ) from None
            use_groq = False
            warning = (
                "Groq analysis was unavailable. Your request was analysed locally."
            )
    if any(r["evidence"] not in body.source for r in rows):
        raise HTTPException(422, "Source evidence could not be verified.")
    kind = body.project_type or intel.detect_type(body.source)
    if kind not in intel.TYPES:
        raise HTTPException(422, "Choose a supported project type.")
    records = intel.analyse(body.source, rows, kind)
    item = dict(
        token=token,
        name=body.name.strip() or body.source.strip()[:55],
        project_type=kind,
        source=body.source,
        use_groq=use_groq,
        rows=rows,
        records=records,
        transcript=[],
        draft=None,
        revision=0,
    )
    store.save(item, "Project created")
    return dict(**workspace(item), warning=warning)


def topic(item, key):
    row = next((r for r in workspace(item)["rows"] if r["id"] == key), None)
    if not row:
        raise HTTPException(404, "This decision is not applicable.")
    return row


def settle_refinement(token, key, answer):
    """Close the submitted revision whose wording was just approved, if one exists."""
    with store.db() as c:
        c.execute("BEGIN IMMEDIATE")
        found = c.execute(
            "SELECT * FROM work_items WHERE project=? AND kind='Requirement revision'"
            " AND status='submitted' AND json_extract(body,'$.requirement')=?"
            " AND json_extract(body,'$.proposed')=? ORDER BY at DESC LIMIT 1",
            (token, key, answer),
        ).fetchone()
        if not found:
            return
        data = json.loads(found["body"])
        data["review"] = {
            "version": found["version"],
            "rationale": "Requirement approved after refinement review.",
            "actor": identity.actor.get(),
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


@app.put("/api/projects/{token}/{key}")
async def approve(token: str, key: str, body: Decision, request: Request):
    identity.require(request.state.role, "requirement.approve")
    item = session(token)
    row = topic(item, key)
    if body.revision is not None and body.revision != item["revision"]:
        raise HTTPException(409, "Project changed. Reload before approving.")
    answer = body.answer.strip()
    if not answer or (key == "accounts" and answer not in row["choices"]):
        raise HTTPException(422, "Choose an applicable answer.")
    markers = refinement.unresolved(answer)
    if markers:
        raise HTTPException(
            422,
            "Resolve the bracketed placeholders before approval: "
            + ", ".join(markers)
            + ".",
        )
    previous = row["answer"]
    row["decisionOrigin"] = (
        "Approved AI suggestion" if body.origin == "AI suggestion" else "Human approval"
    )
    row["intent"] = intel.intent(answer)
    row.update(
        status="confirmed",
        lifecycle="Confirmed",
        answer=answer,
        owner=body.owner.strip(),
    )
    if row["phase"] == "Unscheduled":
        row["phase"] = "Initial release"
    store.save(item, "Approved " + row["title"], previous, answer)
    settle_refinement(token, key, answer)
    with store.db() as c:
        c.execute("BEGIN IMMEDIATE")
        repo.notify_stale(c, token)
    return workspace(item)


@app.post("/api/projects/{token}/{key}/chat")
async def chat(token: str, key: str, body: Message):
    item = session(token)
    row = topic(item, key)
    if item["use_groq"]:
        context = {
            key: row[key]
            for key in ("title", "question", "evidence", "choices", "answer")
        }
        try:
            data = await groq.complete(
                groq_model.CHAT,
                {"decision": context, "message": body.message},
                250,
                groq_model.Clarification,
            )
            parsed = groq_model.Clarification.model_validate(data)
            return {
                "reply": parsed.reply
                if parsed.on_topic
                else "Let’s stay with this decision. " + row["question"]
            }
        except groq.ProviderError as exc:
            raise HTTPException(503, str(exc)) from None
        except ValidationError:
            raise HTTPException(
                502, "Groq returned an invalid reply. Try asking again."
            ) from None
    return {"reply": clarify(row, body.message)}


class ProjectMessage(BaseModel):
    message: str = Field(default="", max_length=1000)


@app.post("/api/projects/{token}/assistant")
async def project_chat(token: str, body: ProjectMessage):
    item = session(token)
    if not item["use_groq"]:
        raise HTTPException(409, "Enable Groq at intake to start an AI conversation.")
    history = item["transcript"]
    message = body.message.strip()
    if not message and history:
        return history[0]["assistant"]
    rows = workspace(item)["rows"]
    by_id = {r["id"]: r for r in rows}
    decisions = [
        {k: r[k] for k in ("id", "title", "answer", "status")} for r in rows[:50]
    ]
    context = {
        "original_request": item["source"],
        "decisions": decisions,
        "account_options": by_id["accounts"]["choices"],
        "recent_turns": history[-6:],
        "user_message": message or "Please recommend a starting scope for my project.",
    }
    try:
        schema = groq_model.assistant_schema(decisions, not history)
        data = await groq.complete(groq_model.PROJECT_CHAT, context, 1300, schema)
        turn = schema.model_validate(data)
    except groq.ProviderError as exc:
        raise HTTPException(503, str(exc)) from None
    except ValidationError:
        raise HTTPException(
            502, "Groq returned an incomplete response. Please try again."
        ) from None
    proposals = []
    for rec in turn.recommendations:
        row = by_id.get(rec.topic)
        if row and (rec.topic != "accounts" or rec.proposal in row["choices"]):
            proposals.append(rec.model_dump())
    result = {"reply": turn.reply, "recommendations": proposals}
    history.append({"user": message, "assistant": result})
    if len(history) > 16:
        history.pop(1)
    store.save(item, "Assistant conversation")
    return result


from Siddharth.review import router

app.include_router(router)

# The additive intelligence surface. Mounted after the legacy router and before the static
# mount so /api/v1 never falls through to the SPA. The legacy /api contract is untouched.
from Siddharth.app.routers.api_v1 import mount as mount_v1

mount_v1(app)

# Phase 2A multi-source surface. Additive: source routes live beside the v1 routes and never
# touch the legacy /api contract.
from Siddharth.app.routers.sources_v1 import mount as mount_sources

mount_sources(app)

from Siddharth.app.routers.workbench import router as workbench
app.include_router(workbench)

dist = Path(__file__).resolve().parents[1] / "Godson" / "dist"
if dist.exists():
    app.mount("/", StaticFiles(directory=dist, html=True), name="studio")
