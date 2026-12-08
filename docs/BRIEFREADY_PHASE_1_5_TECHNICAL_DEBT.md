# BriefReady — Phase 1.5 Technical Debt Register

Classification: **Critical** (blocks any external use), **High** (will cause a wrong decision or
lost work), **Medium** (slows development or hides problems), **Low** (cosmetic or bounded).

Every item cites the code or measurement that proves it. Nothing here was inferred from a
document.

---

## Critical

### C1 — No authentication, authorisation or tenant boundary
**Evidence.** `Siddharth/api.py` issues `token_urlsafe` at intake and every route takes `{token}`
from the path; there is no identity anywhere in the request path. `events` rows carry no actor.
`Godson/studio.tsx` keeps the project list in `localStorage`.
**Consequence.** Anyone holding a project URL is the owner. Two clients cannot share an instance
safely; an audit trail cannot attribute a decision; a leaked URL is a full disclosure.
**Solution.** Identity (OIDC or equivalent), a workspace/tenant table, membership checks on every
project route, actor recorded on every event, and server-side authorisation of each command.
**Depends on.** Nothing. Blocks the client portal, exports and any hosted deployment.
**Phase.** 4 (before any external deployment). Phase 2 work must stay single-tenant.

### C2 — No backup automation and no restore drill
**Evidence.** `scripts/backup_project.py` is manual; both existing backups sit in
`../BriefReady-backups` on the same disk. No scheduled job exists.
**Consequence.** One disk failure loses every project. Restoring has never been rehearsed.
**Solution.** Scheduled verified backups plus an off-machine copy, and one rehearsed restore.
**Depends on.** Deployment target (C1 decisions change where backups live).
**Phase.** 2 (operational), before any real client project is loaded.

---

## High

### H1 — Duplicate detection cannot do what it claims
**Evidence.** Independent evaluation: recall **0.020**, precision **0.091** at the shipped
threshold; measured distributions of duplicate vs distinct pairs overlap (median 0.48 vs 0.58)
and no threshold fixes it (best achievable ≈ recall 0.56 / precision 0.42).
On real data, 24 of 28 "duplicate" findings recommend "retain".
**Consequence.** The feature is advertised (Feature 04, matrix B-12…B-15) but does not work. Worse,
it is the only layer that could produce a *wrong merge recommendation*; the Phase 1.5 guard
(numbers, opposing wording) removes the worst cases but not the cause.
**Solution.** Replace `text.similarity` with an embedding-based measure behind the same
`classify()` interface, or demote the layer to "related" only.
**Depends on.** Nothing technical; a model choice and a cost decision.
**Phase.** 2.

### H2 — Contradiction recall collapses on indirect wording
**Evidence.** Independent evaluation: overall recall 0.500; **hard cases 1/19**; business_rule
category 1/11. Precision is good (0.862), so the rules are trustworthy but narrow.
**Consequence.** A brief that contradicts itself in two different wordings passes as clean. This
is the product's core promise.
**Solution.** Semantic pair classification for candidates the deterministic layer does not cover,
with the existing verbatim-evidence guard as the admission test.
**Depends on.** H1's provider work (same infrastructure), and a live Groq account to evaluate.
**Phase.** 2.

### H3 — `workspace()` lives in `api.py` and assumes referential integrity
**Evidence.** `Siddharth/api.py` builds the whole projection; `Siddharth/app/…` may not import it
without a cycle, which is why `services/intelligence.py` does a function-level import. Rows with a
`parent` that does not resolve would raise `KeyError`.
**Consequence.** No unit surface for the projection; a corrupt row breaks every page instead of
one.
**Solution.** Stage M1: move projection into `services/projection.py`, add a referential-integrity
guard, keep `api.py` as a thin adapter.
**Depends on.** Nothing, but it touches every view, so it needs the browser journeys working.
**Phase.** 2 (first task, before new features).

### H4 — No frontend unit-test infrastructure
**Evidence.** No test runner in `Godson/package.json`; Phase 1.5's two frontend fixes (D-9, D-10)
have no automated regression coverage, only a recorded reproduction.
**Consequence.** Regressions in the view layer are only caught by hand or by a browser script that
is not running in this environment.
**Solution.** Vitest + React Testing Library for pure logic (`compiler.ts`, `summarise`), plus
Playwright restored in an environment that has browsers.
**Depends on.** Nothing.
**Phase.** 2.

### H5 — Unpinned Python dependencies
**Evidence.** `Siddharth/requirements.txt` (51 bytes) and `Anushree/requirements.txt` carry
unpinned names; no lockfile. The verification environment resolved `fastapi 0.165.2` on Python
3.15, which is not what the project was written against.
**Consequence.** A fresh install can break without any code change; "it passes on my machine" is
unavoidable.
**Solution.** Pin versions (or add a lockfile) and record the interpreter version.
**Depends on.** Nothing.
**Phase.** 2 (one hour of work, high value).

---

## Medium

### M1 — `entities` is a JSON blob per row
**Evidence.** `store.py` stores `body` JSON; only `analysis_runs`/`findings` are normalised.
`verify_db.py` has to parse every body to check invariants.
**Consequence.** No SQL over requirement fields (status, category, parent), no indexed queries, no
constraints at the database level. Every projection change is a migration in application code.
**Solution.** Stage M4 normalisation, then M5 for PostgreSQL.
**Phase.** 3.

### M2 — Business vocabulary duplicated in three places
**Evidence.** `Rojin/model.py::TOPICS`, `Rojin/intelligence.py::SPECS`, `review.matching` and
`Siddharth/app/intelligence/text.py` each hold their own lists (roles, vague terms, numeric
topics).
**Consequence.** Adding a topic requires four edits; they drift. Phase 1.5's lexicon fix had to be
made in one of four places.
**Solution.** One vocabulary module consumed by all layers, with a test that asserts the
projections agree.
**Phase.** 2 or 3.

### M3 — No structured logging or metrics
**Evidence.** `logging.getLogger` calls exist in `app/ai/` and `app/services/`, but no formatter,
no request id, no counters. Rate-limit and provider failures are invisible unless someone reads
stderr.
**Consequence.** Cannot answer "how often does the semantic pass fail" without a code change.
**Solution.** Structured JSON logs with a request id, plus counters on run outcomes and
rejections.
**Phase.** 2.

### M4 — Rate limiting is per-process and proxy-blind
**Evidence.** `api.py::limit` keys on `request.client.host`, 120 requests/minute, in-memory
dictionary, no eviction beyond a 60-second sweep.
**Consequence.** Behind a proxy every user shares one bucket; with two workers each gets its own
limit; a restart resets it.
**Solution.** Key on a session/identity once C1 exists, or move the counter to a shared store.
**Phase.** 3, with C1.

### M5 — No background jobs
**Evidence.** Analysis is synchronous. Phase 1 documented this as a deliberate deviation.
**Consequence.** A large project blocks the request; a slow provider makes the UI wait.
**Solution.** A job table plus a worker, or a queue once deployment is known.
**Phase.** 3.

### M6 — Quality scores very short fragments
**Evidence.** A 13-character `Source statement N` row scored 50/100 with "state the actor".
**Consequence.** Noise from rows the extractor could not classify.
**Solution.** Skip or label rows below ~20 characters. Product decision, not a bug.
**Phase.** 2.

### M7 — `related_distinct` is reported under the `duplicate` kind
**Evidence.** 24 of 28 duplicate findings on real data say "retain".
**Consequence.** The filter label lies about the content.
**Solution.** Split the kind (or rename) and update the panel.
**Phase.** 2.

### M8 — A wasted request for `#new`
**Evidence.** Browser network log: `GET /api/projects/new → 404` before the intake screen renders.
**Consequence.** One wasted round trip; no user-visible fault.
**Solution.** Special-case the intake route in the loader.
**Phase.** 3 (cosmetic).

---

## Low

| ID | Item | Evidence |
|---|---|---|
| L1 | `transcript` entities keyed by array index | `Rojin`/store shape; unchanged since Phase 0 |
| L2 | `events` rows are writable by any DB client | no permissions in SQLite; no actor |
| L3 | No security headers (CSP, X-Frame-Options, Referrer-Policy) | `api.py` has one HTTP middleware, none of these |
| L4 | Two API surfaces (`/api` frozen, `/api/v1`) | deliberate, but a permanent documentation burden |
| L5 | `engine_version` is a constant string in `Siddharth/app/__init__.py` | fine, but no test asserts it changes with behaviour |
| L6 | Scope impact labels are rule-derived heuristics | documented as indicative; unvalidated |

---

## Debt closed in Phase 1.5

| Item | Proof |
|---|---|
| `%` unit never matched (three modules blind to percentage targets) | fixed, `test_phase15_regression.py` |
| `missing_error_handling` blind to conditional wording | fixed, 6 parametrised tests |
| Duplicate merge recommendation for disagreeing requirements | fixed, 5 parametrised tests |
| Ambiguity lexicon gaps | fixed, 6 parametrised tests |
| Written-out deadlines treated as unmeasurable | fixed |
| `plural_role` firing on ordinary plural nouns | fixed |
| Ambiguity severity disproportionate (64/87 High) | fixed (12/87 High) |
| Intelligence footer stale after review | fixed, verified in browser |
| Permanent "Opening project…" after a failed load | fixed, verified in browser |

---

## Summary

| Class | Count |
|---|---:|
| Critical | 2 |
| High | 5 |
| Medium | 7 |
| Low | 6 |

The two Critical items are unchanged from Phase 0 and are the reason nothing here can be
described as deployable. Phase 1.5 fixed ten defects and closed no architectural item: repairs
were deliberately confined to defects proven by measurement.
