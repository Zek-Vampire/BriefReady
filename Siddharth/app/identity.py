"""Same-origin local accounts, expiring sessions and project membership checks."""

import hashlib
import hmac
import os
import secrets
import sqlite3
import time
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, SecretStr
from Siddharth.app.db import db

router = APIRouter(prefix="/api/v1/account")
actor = ContextVar("request_actor", default=None)
write_context = ContextVar("write_context", default=None)


def validate_writer(conn):
    context = write_context.get()
    if context is None:
        return
    project, user_id, role, cookie = context
    session = conn.execute(
        "SELECT 1 FROM sessions WHERE digest=? AND user_id=? AND expires>?",
        (cookie, user_id, time.time()),
    ).fetchone()
    if not session or (project and role_of(conn, project, user_id) != role):
        raise HTTPException(403, "Session or membership changed. Reload the workspace.")


COOKIE = "br_session"

# Canonical capability policy. The route middleware is deliberately coarse (it cannot know what
# a body means), so every handler that changes approval state asks this table. Adding an alias
# route later cannot grant a weaker rule by accident.
CAPABILITIES: dict[str, frozenset[str]] = {
    "project.read": frozenset({"Owner", "Editor", "Reviewer", "Viewer"}),
    "project.update": frozenset({"Owner", "Editor"}),
    "requirement.create": frozenset({"Owner", "Editor"}),
    "requirement.edit": frozenset({"Owner", "Editor"}),
    "requirement.submit": frozenset({"Owner", "Editor", "Reviewer"}),
    "requirement.approve": frozenset({"Owner", "Reviewer"}),
    "requirement.reject": frozenset({"Owner", "Reviewer"}),
    "finding.review": frozenset({"Owner", "Reviewer"}),
    "source.upload": frozenset({"Owner", "Editor"}),
    "source.archive": frozenset({"Owner", "Editor"}),
    "artifact.create": frozenset({"Owner", "Editor"}),
    "artifact.edit": frozenset({"Owner", "Editor"}),
    "artifact.approve": frozenset({"Owner", "Reviewer"}),
    "comment.create": frozenset({"Owner", "Editor", "Reviewer"}),
    "comment.resolve": frozenset({"Owner", "Editor", "Reviewer"}),
    "membership.manage": frozenset({"Owner"}),
    "audit.read": frozenset({"Owner", "Editor", "Reviewer", "Viewer"}),
}


def can(role: str | None, capability: str) -> bool:
    return role in CAPABILITIES.get(capability, frozenset())


def require(role: str | None, capability: str) -> None:
    if not can(role, capability):
        raise HTTPException(
            403, "This action requires " + capability.replace(".", " ") + "."
        )


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def shared():
    mode = os.getenv("BRIEFREADY_MODE", "team")
    if mode not in ("team", "personal"):
        raise RuntimeError("BRIEFREADY_MODE must be team or personal.")
    return mode == "team"


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def password_hash(secret, salt):
    return hashlib.scrypt(
        secret.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024
    ).hex()


def identity(conn, request):
    cookie = request.cookies.get(COOKIE, "")
    if not cookie:
        return None
    row = conn.execute(
        "SELECT u.id,u.handle FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.digest=? AND s.expires>?",
        (digest(cookie), time.time()),
    ).fetchone()
    return dict(row) if row else None


def role_of(conn, project, user):
    row = conn.execute(
        "SELECT role FROM members WHERE project=? AND user_id=?", (project, user)
    ).fetchone()
    return row[0] if row else None


def event(conn, token, label, target="", notify=False):
    who = actor.get()
    conn.execute(
        "INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)",
        (token, who, label, target, stamp()),
    )
    if notify:
        conn.execute(
            "INSERT INTO notices(project,recipient,message,target,at) SELECT project,user_id,?,?,? FROM members WHERE project=? AND user_id IS NOT ?",
            (label, target, stamp(), token, who),
        )


async def authorize(request: Request):
    route = request.scope["route"].path
    method = request.method
    if method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("origin")
        if origin and urlsplit(origin).netloc != request.headers.get("host"):
            raise HTTPException(403, "This action needs a same-origin session.")
    token = request.path_params.get("token")
    public = route in {
        "/api/v1/account/session",
        "/api/v1/account/signup",
        "/api/v1/account/signin",
        "/api/v1/account/signout",
    }
    with db() as conn:
        user = identity(conn, request)
        request.state.user = user
        uid = user["id"] if user else None
        if not public:
            if shared() and not uid:
                raise HTTPException(401, "Sign in to open this workspace.")
            if token:
                role = role_of(conn, token, uid)
                protected = shared() or bool(
                    conn.execute(
                        "SELECT 1 FROM members WHERE project=? LIMIT 1", (token,)
                    ).fetchone()
                )
                if protected and not role:
                    raise HTTPException(404, "Project unavailable.")
                request.state.role = role or "Owner"
                if protected and method not in ("GET", "HEAD", "OPTIONS"):
                    if (
                        "/team/" in route
                        and not route.endswith("/read")
                        and role != "Owner"
                    ):
                        raise HTTPException(
                            403, "Only the project owner can manage membership."
                        )
                    if role == "Viewer" and not route.endswith(("/read", "/evidence")):
                        raise HTTPException(403, "Read-only membership.")
                    # Reviewers may reach the legacy approval route; the handler enforces
                    # requirement.approve, which still denies an Editor reaching it.
                    reviewer_route = any(
                        route.endswith(end)
                        for end in (
                            "/comments",
                            "/review",
                            "/read",
                            "/change-requests",
                            "/evidence",
                        )
                    ) or (route == "/api/projects/{token}/{key}" and method == "PUT") or (
                        route == "/api/projects/{token}/work/{action}"
                        and method == "POST"
                    )
                    if role == "Reviewer" and not reviewer_route:
                        raise HTTPException(403, "Editing requires an editor or owner.")
    reset = actor.set(uid)
    context = None
    if uid and not public:
        context = (
            token,
            uid,
            getattr(request.state, "role", None),
            digest(request.cookies[COOKIE]),
        )
    guard = write_context.set(context)
    try:
        yield
    finally:
        write_context.reset(guard)
        actor.reset(reset)


class Credentials(BaseModel):
    handle: str = Field(pattern=r"^[a-zA-Z0-9_.-]{3,48}$")
    password: SecretStr = Field(min_length=12, max_length=128)


FAILED_SIGNINS: dict[str, list[float]] = {}
SIGNIN_WINDOW = 900
SIGNIN_LIMIT = 5


def _signin_key(request, handle):
    host = request.client.host if request.client else "local"
    return host + "|" + handle.lower()


def login(conn, user, response):
    raw = secrets.token_urlsafe(36)
    conn.execute("DELETE FROM sessions WHERE expires<=?", (time.time(),))
    conn.execute(
        "INSERT INTO sessions VALUES(?,?,?)",
        (digest(raw), user, int(time.time()) + 43200),
    )
    response.set_cookie(
        COOKIE,
        raw,
        max_age=43200,
        httponly=True,
        samesite="strict",
        secure=os.getenv("BRIEFREADY_HTTPS") == "1",
        path="/",
    )


@router.get("/session")
def session(request: Request):
    return {"mode": "team" if shared() else "personal", "user": request.state.user}


@router.post("/signup", status_code=201)
def signup(body: Credentials, response: Response):
    handle = body.handle.lower()
    salt = secrets.token_bytes(16)
    encoded = salt.hex() + ":" + password_hash(body.password.get_secret_value(), salt)
    uid = secrets.token_hex(16)
    with db() as c:
        try:
            c.execute(
                "INSERT INTO users VALUES(?,?,?,?)", (uid, handle, encoded, stamp())
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Choose a different handle.") from None
        login(c, uid, response)
    return {"id": uid, "handle": handle}


@router.post("/signin")
def signin(body: Credentials, response: Response, request: Request):
    key = _signin_key(request, body.handle)
    now = time.time()
    recent = [stamp for stamp in FAILED_SIGNINS.get(key, []) if stamp > now - SIGNIN_WINDOW]
    if len(recent) >= SIGNIN_LIMIT:
        raise HTTPException(429, "Too many failed sign-ins. Try again later.")
    with db() as c:
        row = c.execute(
            "SELECT * FROM users WHERE handle=?", (body.handle.lower(),)
        ).fetchone()
        salt, expected = (
            row["password_hash"].split(":") if row else ("00" * 16, "00" * 64)
        )
        if (
            not hmac.compare_digest(
                password_hash(body.password.get_secret_value(), bytes.fromhex(salt)),
                expected,
            )
            or not row
        ):
            recent.append(now)
            FAILED_SIGNINS[key] = recent
            raise HTTPException(401, "Invalid handle or password.")
        FAILED_SIGNINS.pop(key, None)
        login(c, row["id"], response)
    return {"id": row["id"], "handle": row["handle"]}


@router.post("/signout")
def signout(request: Request, response: Response):
    with db() as c:
        c.execute(
            "DELETE FROM sessions WHERE digest=?",
            (digest(request.cookies.get(COOKIE, "")),),
        )
    response.delete_cookie(COOKIE, path="/")
    return {"signed_out": True}


@router.get("/projects")
def projects(request: Request):
    with db() as c:
        return [
            dict(row)
            for row in c.execute(
                "SELECT p.token,p.name,p.type AS project_type,p.updated,m.role FROM projects p JOIN members m ON p.token=m.project WHERE m.user_id=? ORDER BY p.updated DESC LIMIT 250",
                (actor.get(),),
            )
        ]


class Join(BaseModel):
    invitation: str = Field(min_length=16, max_length=200)


@router.post("/join")
def join(body: Join):
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        inv = c.execute(
            "SELECT * FROM invitations WHERE digest=? AND invited=? AND expires>?",
            (digest(body.invitation), actor.get(), time.time()),
        ).fetchone()
        if not inv:
            raise HTTPException(404, "Invitation unavailable.")
        if role_of(c, inv["project"], actor.get()):
            raise HTTPException(409, "Already a member.")
        c.execute(
            "INSERT INTO members VALUES(?,?,?)",
            (inv["project"], actor.get(), inv["role"]),
        )
        c.execute("DELETE FROM invitations WHERE digest=?", (inv["digest"],))
        event(c, inv["project"], "Membership accepted", notify=True)
    return {"token": inv["project"]}
