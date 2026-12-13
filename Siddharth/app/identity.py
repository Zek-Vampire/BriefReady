"""Same-origin local accounts, expiring sessions and project membership checks."""

import hashlib
import hmac
import os
import re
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


def encoded_password_hash(secret, salt):
    """Store explicit algorithm/version/work-factor metadata for new records."""
    return f"scrypt$v1$32768$8$1${salt.hex()}${password_hash(secret, salt)}"


def legacy_worker_password_hash(secret, salt):
    """Verify the earlier Worker PBKDF2 format while accounts are upgraded."""
    return hashlib.pbkdf2_hmac(
        "sha256", secret.encode(), salt, 100_000, dklen=32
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
        has_session = bool(request.cookies.get(COOKIE))
        if has_session and not origin:
            raise HTTPException(403, "This action needs a same-origin session.")
        if origin:
            parsed_origin = urlsplit(origin)
            if (
                parsed_origin.scheme not in ("http", "https")
                or parsed_origin.netloc.lower() != request.url.netloc.lower()
                or parsed_origin.scheme != request.url.scheme
                or parsed_origin.path not in ("", "/")
                or parsed_origin.query
                or parsed_origin.fragment
            ):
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
FAILED_SIGNINS_IP: dict[str, list[float]] = {}
SIGNUP_ATTEMPTS: dict[str, list[float]] = {}
FAILED_SIGNINS_SWEEP_AT: dict[int, float] = {}
MAX_FAILED_SIGNIN_KEYS = 4096


def _recent_attempts(store, key, now):
    store_id = id(store)
    if now - FAILED_SIGNINS_SWEEP_AT.get(store_id, 0.0) >= 60:
        for old_key, stamps in list(store.items()):
            retained = [stamp for stamp in stamps if stamp > now - SIGNIN_WINDOW]
            if retained:
                store[old_key] = retained
            else:
                store.pop(old_key, None)
        FAILED_SIGNINS_SWEEP_AT[store_id] = now
    return [stamp for stamp in store.get(key, []) if stamp > now - SIGNIN_WINDOW]


def _store_attempts(store, key, attempts):
    if not attempts:
        store.pop(key, None)
        return
    if key not in store and len(store) >= MAX_FAILED_SIGNIN_KEYS:
        oldest_key = min(store, key=lambda item: max(store[item], default=0))
        store.pop(oldest_key, None)
    store[key] = attempts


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
def signup(body: Credentials, response: Response, request: Request):
    ip_key = request.client.host if request.client else "local"
    now = time.time()
    attempts = _recent_attempts(SIGNUP_ATTEMPTS, ip_key, now)
    if len(attempts) >= 10:
        raise HTTPException(429, "Too many account creation attempts. Try again later.")
    attempts.append(now)
    _store_attempts(SIGNUP_ATTEMPTS, ip_key, attempts)
    handle = body.handle.lower()
    salt = secrets.token_bytes(16)
    encoded = encoded_password_hash(body.password.get_secret_value(), salt)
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
    ip_key = request.client.host if request.client else "local"
    ip_attempts = _recent_attempts(FAILED_SIGNINS_IP, ip_key, now)
    if len(ip_attempts) >= SIGNIN_LIMIT * 6:
        raise HTTPException(429, "Too many sign-in attempts. Try again later.")
    ip_attempts.append(now)
    _store_attempts(FAILED_SIGNINS_IP, ip_key, ip_attempts)
    recent = _recent_attempts(FAILED_SIGNINS, key, now)
    if len(recent) >= SIGNIN_LIMIT:
        raise HTTPException(429, "Too many failed sign-ins. Try again later.")
    with db() as c:
        row = c.execute(
            "SELECT * FROM users WHERE handle=?", (body.handle.lower(),)
        ).fetchone()
        encoded = row["password_hash"] if row else ""
        versioned = encoded.split("$")
        legacy = encoded.split(":")
        secret = body.password.get_secret_value()
        if (
            len(versioned) == 7
            and versioned[:5] == ["scrypt", "v1", "32768", "8", "1"]
            and re.fullmatch(r"[0-9a-fA-F]{32}", versioned[5])
            and re.fullmatch(r"[0-9a-fA-F]{128}", versioned[6])
        ):
            salt = bytes.fromhex(versioned[5])
            valid = hmac.compare_digest(password_hash(secret, salt), versioned[6])
            needs_rehash = False
        else:
            valid_record = (
                len(legacy) == 2
                and re.fullmatch(r"[0-9a-fA-F]{32}", legacy[0]) is not None
                and re.fullmatch(r"(?:[0-9a-fA-F]{128}|[0-9a-fA-F]{64})", legacy[1]) is not None
            )
            salt = bytes.fromhex(legacy[0]) if valid_record else bytes(16)
            expected = legacy[1] if valid_record else ""
            if len(expected) == 128:
                actual = password_hash(secret, salt)
                valid = hmac.compare_digest(actual, expected)
                needs_rehash = valid
            elif len(expected) == 64:
                actual = legacy_worker_password_hash(secret, salt)
                valid = hmac.compare_digest(actual, expected)
                needs_rehash = valid
            else:
                # Match the normal scrypt cost for unknown handles and malformed rows.
                password_hash(secret, salt)
                valid = False
                needs_rehash = False
        if not row or not valid:
            recent.append(now)
            _store_attempts(FAILED_SIGNINS, key, recent)
            raise HTTPException(401, "Invalid handle or password.")
        _store_attempts(FAILED_SIGNINS, key, [])
        _store_attempts(FAILED_SIGNINS_IP, ip_key, [])
        if needs_rehash:
            new_salt = secrets.token_bytes(16)
            c.execute(
                "UPDATE users SET password_hash=? WHERE id=? AND password_hash=?",
                (encoded_password_hash(secret, new_salt), row["id"], encoded),
            )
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
