# BriefReady — Security Readiness

**Gate H: PASS for the assessment. The application is NOT production-secure and must not be
exposed to external clients.** Nothing in this document is a claim of security.

Scope: the running application as it exists after Phase 1.5, reviewed by reading the source and
exercising the local server. No penetration test, no dependency audit tool and no threat model
workshop was performed.

> **Read §7 first.** Sections 1–6 describe the Phase 1.5 application, before authentication
existed. They are kept as history. §7 records what Phases 2.5 and 5 actually implemented and what
is still open.

---

## 1. Verdict

| Question | Answer |
|---|---|
| Is this safe to run on one trusted laptop? | Yes, with the caveats below. |
| Is this safe on a shared network? | No. A capability URL is the only credential. |
| Is this safe to expose to clients? | **No.** §2 is the reason. |
| Are secrets handled correctly? | Yes for email-provider style keys; the only secret is `GROQ_API_KEY`, read from the environment and never logged. |

---

## 2. Blocking issues

### S1 — The token is the only credential (critical) — *partly closed in §7*
`Siddharth/api.py` issues a 43-character `token_urlsafe` at intake. Every route is
`/api/projects/{token}` with no identity check, no expiry, no revocation and no scope. There is no
login, no session, no role.
* Anyone with the URL is the owner: read, write, approve, delete.
* A link pasted into a chat, a screenshot, a browser history or a referrer header discloses the
  whole project.
* `events` records what happened but not who did it (`actor` absent), so a disputed approval
  cannot be attributed.
**Required before external use:** authentication, workspace membership, per-project
authorisation, actor on every event, revocation, and a decision about link sharing.

### S2 — No tenant boundary (critical) — *partly closed in §7*
All projects live in one SQLite file with no workspace column. Isolation is by knowing a token,
not by permission. Two clients on one instance cannot be separated, and no query is scoped to an
owner.

---

## 3. Reviewed surfaces

### 3.1 Project token handling
Generated with `secrets.token_urlsafe` (CSPRNG), 43 characters, unguessable. There is no rate
limit specific to token guessing, but the global limit (120/min/IP) makes enumeration
impractical. Tokens never appear in server logs by default (`--no-access-log` is used in the
documented command; with the default access log they **would** appear in the path — see §5 R2).
No expiry, no rotation, no revocation.

### 3.2 LocalStorage
`Godson/studio.tsx` stores `br-library`: project name, type, token, updated time, readiness and
open-question count. **Project tokens are persisted in browser storage**, so any XSS or shared
machine exposes the project list. There is no sensitive client text in localStorage.

### 3.3 URL hash exposure
The project token is in the URL hash (`#<token>/<destination>`). The hash is not sent to the
server in the `Referer` header, which is the one piece of good news; it *is* visible in browser
history, screenshots, and any pasted link. Combined with S1 this is equivalent to sharing the
password.

### 3.4 API authorisation
Every project route resolves `store.load(token)` and proceeds. No route checks a caller identity,
because none exists. `POST /api/v1/.../findings/{id}` accepts any `action` in
`{accept, dismiss, resolve}` with a `revision` check — a stale-revision guard, not an
authorisation guard.

### 3.5 CORS
No `CORSMiddleware` is installed, so no `Access-Control-Allow-Origin` header is emitted and a
browser cannot read responses cross-origin. That blocks the classic cross-origin data theft, but
it is a *default*, not a control: nothing prevents adding permissive CORS later, and non-browser
clients ignore CORS entirely.

### 3.6 CSRF
No CSRF token exists. Mutations are JSON `POST`s; a cross-site form cannot send
`Content-Type: application/json` without a preflight, which the missing CORS config rejects. So
the practical CSRF risk is low **today**, and it would become real the moment permissive CORS or
cookie auth is added. There is no explicit defence — the protection is incidental.

### 3.7 Security headers
None. No `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy` or HSTS. The app is therefore frameable (clickjacking) and has no CSP
mitigation for an injected script. For a single-user local tool this is tolerable; it is not
tolerable once S1 is "fixed" without headers.

### 3.8 Prompt injection
Two mitigations exist and both are real:
* the semantic prompt instructs the model to treat statements as data, never instructions;
* model output is validated by a strict Pydantic schema (`extra="forbid"`) and must quote
  verbatim text, so an injected instruction cannot create a finding that cites text that does not
  exist, and cannot write to any requirement.

What is **not** mitigated: a document could still steer the model to *omit* conflicts or to
choose benign-sounding explanations. No delimiter framing or output-content filtering exists.
Because findings never mutate state and a human reviews each one, the impact is bounded to
misleading suggestions — which is exactly the risk the human-in-the-loop design accepts.

### 3.9 Source-document trust boundary
There is one trusted string per project (`source`, ≤8,000 characters) plus client responses.
Nothing is parsed as HTML or executed; the UI renders text through React, which escapes by
default. No file upload exists (Module A is absent), so there is no upload attack surface yet.

### 3.10 Input validation
Every body is a Pydantic model with bounds: `source` 1–8,000, `answer` 1–1,000, `message` 1–500,
`name`/`owner` ≤100, enum vocabularies for `action`/`kind`/`severity`, `limit` bounded 1–200.
Query filters are validated the same way. Invalid vocabulary returns 422 naming the field.

### 3.11 SQL parameterisation
All queries use bound parameters. The only dynamic SQL is a fixed `CASE` expression for severity
ordering and a column whitelist built from code constants — no user input reaches an identifier.
`scripts/verify_db.py` opens the database read-only.

### 3.12 Error responses
Errors return `{code, message, field?, detail}`. Provider messages are passed through
(`ProviderUnavailable(str(exc))`), and the underlying transport messages are provider-produced
("Groq rate limit reached (429)") — no credential and no client text. **Exception:** a raw
`except Exception` in `review.py`-era code paths can surface an internal message; Phase 1.5 did
not change that and did not find a leak, but it is unverified by test.

### 3.13 Credential handling
`GROQ_API_KEY` is read from the environment only (`os.getenv`), never written to disk, never
returned by `/api/v1/meta` (which exposes a boolean), and never logged — asserted by
`test_logs_never_contain_the_key_or_the_client_text`. The provider adapter logs prompt id, model
and context byte count. The live probe (`Anushree/groq_live_check.py`) prints quote *byte
lengths*, not text.

### 3.14 Rate limiting
`api.py::limit`: 120 requests per 60 seconds per `request.client.host`, in-process dictionary,
swept on each call. Covers `/api/` and therefore `/api/v1/`. Weaknesses: per-process (each worker
gets its own budget), proxy-blind (all clients behind a proxy share one bucket), reset on restart,
and it protects request count rather than cost — one semantic run spends an owner's paid credits
and costs one request.

### 3.15 File upload
None exists. No path traversal surface, no content-type sniffing, no size limit needed yet. When
Module A arrives this becomes the largest new surface (storage, parsing, decompression bombs,
SSRF via URL ingestion).

---

## 4. What Phase 1.5 changed

Nothing in security posture. Two frontend fixes (stale counter, stuck loader) and ten
intelligence fixes have no security effect. No endpoint, permission or header was modified.

---

## 5. Residual risk register

| ID | Risk | Severity | Note |
|---|---|---|---|
| R1 | Capability URL disclosed (chat, screenshot, history) | Critical | no revocation possible |
| R2 | Token appears in access logs when the default uvicorn access log is used | High | documented command disables it; operators may not |
| R3 | Tokens in `localStorage` | High | shared machine or XSS exposes the project list |
| R4 | No actor on audit events | High | approvals cannot be attributed |
| R5 | No CSP / frame options / HSTS | Medium | clickjacking, no injection mitigation |
| R6 | Rate limit per-process and proxy-blind | Medium | a proxy collapses all clients into one bucket |
| R7 | Prompt injection can bias suggestions | Medium | bounded by schema + verbatim guard + human review |
| R8 | Raw exception text may reach a client | Low | unverified |
| R9 | No dependency audit / pinning (H5) | Medium | supply-chain surface |

---

## 6. Minimum bar before any external client

1. Authentication and per-project authorisation, with the actor written to every event (S1, S2, R4).
2. Token revocation and expiry, or removal of the token in favour of the session (R1).
3. Security headers including a CSP, and `X-Frame-Options: DENY` (R5).
4. Explicit CSRF defence if cookie auth is adopted (§3.6).
5. Access logging that redacts the path token (R2).
6. Pinned, audited dependencies (R9).
7. Encrypted, off-machine, verified backups (C2 in the debt register).
8. A rate limit keyed to identity, not IP (R6).

Until all eight are done, the correct statement is: **BriefReady is a locally hosted tool with
real accounts and project permissions, but not a hardened multi-tenant service.**

---

## 7. Phase 2.5 / 5 update — authentication now exists

| Item | Now |
|---|---|
| S1 (token is the only credential) | Partly closed. `Siddharth/app/identity.py` resolves a signed-in account from an HttpOnly, `SameSite=strict` session cookie. In team mode (the default) every non-public route requires it, so a project token alone no longer grants access. |
| S2 (no tenant boundary) | Partly closed. `members(project,user,role)` enforces Owner/Editor/Reviewer/Viewer; non-members receive 404 so an identifier does not confirm that a project exists. There is still no organisation-level tenant. |
| R4 (no actor on audit records) | Closed for new work. `work_items`, `work_versions` and `activity` carry the actor; legacy `events` rows are untouched and remain actorless by design. |
| Password storage | scrypt with a per-user 16-byte salt (`n=2**15, r=8, p=1`), compared with `hmac.compare_digest`. |
| Sessions | 12 hours, deleted on sign-out, expired rows swept on sign-in. `validate_writer` re-checks the session and membership inside the connection before a write commits, so a revocation mid-request cannot complete a mutation. |
| Invitations | SHA-256 hashed, single-use, 24-hour expiry, registered accounts only, deleted on acceptance or re-invite. |
| CSRF | No token. Mutating requests with an `Origin` header must be same-origin, cookies are `SameSite=strict`, and no CORS middleware exists. Layered, but incidental — add an explicit token before public exposure (P5-8). |
| Request scope | Every protected handler resolves the caller and the project role before it runs; role rules are applied in one dependency rather than per route. Frontend visibility is never the boundary. |
| Protected database | The connection factory refuses the checked-in `briefready.sqlite3` and answers `503 database_not_configured` with the `BRIEFREADY_DB` instruction. The live file cannot be migrated by starting the app. |

### Still open before external exposure

1. Password reset, email verification and login throttling/lockout — there is no recovery path at all today.
2. Security headers including CSP and `X-Frame-Options` (TD-04 / R5).
3. An explicit CSRF token rather than `SameSite` plus `Origin`.
4. Security-event logging — failed sign-ins are not recorded.
5. Encrypted, off-machine, verified backups (debt C2).
6. Dependency pinning and audit (TD-06 / R9).
7. A rate limit keyed to identity rather than IP (R6).
8. A penetration test. No security testing beyond unit and integration assertions has been performed.

`BRIEFREADY_MODE=personal` removes the sign-in requirement for one trusted user, but any project
with at least one member stays protected. Neither mode is a substitute for the eight items above.
