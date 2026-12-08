# BriefReady — Architecture Audit (Phase 0)

**Status:** Phase 0 deliverable. Audit only — no product code was modified.
**Audited revision:** working tree at `C:\Users\GODSON\Downloads\BriefReady` (no commits — see §2.6).
**Date:** 2026-12-08.

---

## 1. Purpose and method

BriefReady 2.0 is an evolution of an existing application, so this audit establishes the real
baseline before any new capability is built. Method, in order:

1. Enumerated every tracked source file and its size.
2. Read all first-party backend modules (`Siddharth/`, `Rojin/`), the compiler and editor
   (`Anushree/`), and every React view (`Godson/`).
3. Ran the existing test suite and the TypeScript check to establish a passing/failing baseline.
4. Read the live SQLite database (schema + row counts) to establish the data that must survive.
5. Cross-checked the feature claims in `Godson/DEVELOPMENT.md` against the implementation.

Everything below is grounded in that evidence. Where something could not be verified, it says so.

---

## 2. What exists

### 2.1 Repository layout (as built, not as intended)

The project is organised by contributor, not by layer. This is the single most important
structural fact about the codebase: import paths encode ownership, so moving a module means
rewriting importers across folders.

| Folder | Contents | Role |
|---|---|---|
| `Godson/` | `studio.tsx` (628 lines), `Evidence.tsx` (265), `Registers.tsx` (333), `Clarify.tsx` (296), `Assistant.tsx` (151), `History.tsx` (107), `Controls.tsx` (84), `Planning.tsx` (83), `Signal.tsx` (42), `Sandbox.tsx` (7), `workspace.css` (600), `studio.css`, `index.html`, `vite.config.js`, `tsconfig.json`, built `dist/` | React workspace / UI shell |
| `Rojin/` | `intelligence.py` (587), `model.py` (62), `groq_model.py` (77) | Deterministic extraction + prompts + AI schemas |
| `Siddharth/` | `api.py` (295), `review.py` (486), `store.py` (155), `domain.py` (96), `groq.py` (50), `briefready.sqlite3`, `.venv/` | FastAPI app, SQLite persistence, validation, provider transport |
| `Anushree/` | `compiler.ts` (315), `Draft.tsx` (90), `BriefEditor.tsx` (18), `test_expansion.py` (328), `test_workspace.py` (83), `conftest.py`, `browser.mjs`, `expanded-browser.mjs` | Compilation, handoff editor, regression + browser suites |

First-party code total: **≈4,820 lines**. There is no `backend/`, `frontend/`, `tests/`, or
`docs/` directory. `Godson/DEVELOPMENT.md` is the only technical document.

Cross-folder coupling is heavy and bidirectional:

- `Godson/studio.tsx` imports `../Anushree/compiler` (`api`, `compile`, `checks`, types).
- `Godson/Draft.tsx` imports `../Godson/Controls` and `./compiler`.
- `Siddharth/api.py` imports `from Rojin import intelligence`, `from Rojin.model import extract, clarify, TOPICS`.
- `Siddharth/review.py` imports `intel`, `TOPICS`, `store`, `groq`, `Rojin.groq_model`, and
  **`from Siddharth.api import workspace` inside request handlers** — a deliberate late import
  to break an `api.py → review.py → api.py` cycle.

`Godson/tsconfig.json` compiles `*.tsx` plus `../Anushree/*.ts`, so the TS project boundary spans
two contributor folders.

### 2.2 Runtime topology

A single process serves both API and UI:

```
Browser (hash-routed SPA, no router lib)
   │  fetch /api/...            (same origin; no CORS middleware configured)
   ▼
FastAPI app  (Siddharth.api:app)
   ├── middleware: per-IP rate limit, 120 req / 60 s, /api/* only
   ├── routers: intake, decisions, chat, assistant, review commands
   ├── Rojin: regex extraction, topic rules, conflict rules
   ├── Siddharth.store: SQLite (single file)
   └── StaticFiles mount "/" → Godson/dist   (if the folder exists)
```

- Port is developer-chosen (`uvicorn ... --port 8000`); the UI calls relative `/api` paths, so
  it works on any port, and `Godson/vite.config.js` proxies `/api` → `127.0.0.1:8000` in dev.
- `Godson/dist` is git-ignored (`Godson/.gitignore`) but present and is what FastAPI serves.
- Configuration is environment-only: `GROQ_API_KEY`, optional `GROQ_MODEL`
  (default `openai/gpt-oss-20b`), optional `BRIEFREADY_DB` (SQLite path).
  No credentials in source — verified by inspection.

### 2.3 Backend layering, as actually implemented

There is no formal layer separation, but the boundaries are real and mostly clean:

| Responsibility | Module | Notes |
|---|---|---|
| HTTP + request models | `Siddharth/api.py`, `Siddharth/review.py` | Pydantic `BaseModel` per command; field limits enforced |
| Projection for the client | `api.py::workspace()` | Computes `rows` (applicable), `allRows`, `queue` (ranked), `readiness` |
| Business rules | `Rojin/intelligence.py`, `Rojin/model.py`, `review.py` | Applicability, intent, severity, conflict rules, dependency/cycle guards |
| Persistence | `Siddharth/store.py` | Raw `sqlite3`, JSON-per-entity rows, optimistic revision check |
| Invariants | `Siddharth/domain.py` | Pydantic validation of every requirement and register entry; **evidence offsets must match source text exactly** |
| AI transport | `Siddharth/groq.py` | `complete(instructions, context, limit, schema)`; no other provider exists |

Two pragmatic design decisions are worth protecting:

1. **Deterministic core, AI as proposer.** Everything that decides scope, applicability,
   lifecycle, or approval is regex/heuristic and runs offline. Groq only proposes wording,
   topics, questions, and breakdowns, and every proposal is validated and then requires an
   explicit human approval action.
2. **Evidence as code-point spans.** `{source, quote, start, end}` with `domain.validate()`
   rejecting any reference whose slice does not equal the quote. This is the technical
   foundation of the product's traceability promise and is enforced on *every* write.

### 2.4 API contract inventory

All routes are unauthenticated capability URLs: the project token *is* the credential.

| Method | Path | Purpose | Concurrency |
|---|---|---|---|
| GET | `/api/projects/{token}` | Load project → `workspace()` projection | — |
| POST | `/api/projects` | Intake: local extract, optional Groq, analyse, persist | — |
| PUT | `/api/projects/{token}/{key}` | Approve one decision | `revision` → 409 |
| POST | `/api/projects/{token}/{key}/chat` | Single-decision clarification chat | — |
| POST | `/api/projects/{token}/assistant` | Project advisor turn, stored in `transcript` | — |
| POST | `/api/projects/{token}/work/{action}` | 11 review commands (see below) | `revision` (required) → 409 |
| GET | `/api/projects/{token}/work/history` | Audit events + snapshot list | — |
| GET | `/api/projects/{token}/work/version/{version}` | Snapshot → projection for compare | — |
| GET | `/` | Static SPA (`Godson/dist`) | — |

`/work/{action}` actions: `draft`, `snapshot`, `restore`, `interpret`, `split`,
`requirement`, `entry`, `review`, `remove`, `breakdown`, `criteria`.

Request/response shape is a single `workspace()` projection (see `Anushree/compiler.ts::Project`),
which is why the whole UI updates from any one mutation. There is **no API versioning**
(`/api/...` only), no pagination anywhere, and no OpenAPI-consumed client.

### 2.5 Data model (SQLite, `PRAGMA user_version = 1`)

```
projects(token PK, name, type, source, ai, draft, revision, updated)
entities(project, kind, id, body, PRIMARY KEY(project, kind, id))
events(id PK, project, label, at, before, after)
snapshots(id PK, project, label, at, body)
INDEX event_project ON events(project, id)
```

- `entities.kind` ∈ {`rows`, `records`, `transcript`}; `body` is the full JSON object.
- Requirement rows are a fixed-vocabulary core (`domain.Requirement`: category, lifecycle, phase,
  severity, intent, parent, refs…) plus `extra="allow"` for UI-only fields
  (`priorityReason`, `tradeoffs`, `duplicateCandidate`, `mergedInto`).
- Register entries are `domain.RegisterEntry`: `kind` ∈ 13 values, `state` ∈ 4 values, `extra="allow"`.
- Schema evolution is hand-rolled: `store.db()` creates the schema when `user_version = 0`,
  and **raises** `RuntimeError` when `user_version > 1`. There is no migration runner.
- `save()` diffs every entity by string comparison, upserts changed ones, deletes vanished ones,
  bumps `projects.revision`, and appends an `events` row — all inside `BEGIN IMMEDIATE`.

**Live data that must be preserved** (read directly from `Siddharth/briefready.sqlite3`):

| Table | Rows |
|---|---|
| `projects` | 12 |
| `entities` | 269 |
| `events` | 68 |
| `snapshots` | 8 |

This is real history, not a fixture. Any migration plan must be able to reproduce it exactly.

### 2.6 Version control: no baseline exists

`BriefReady/.git` exists but is **empty** (0 entries). `git rev-parse --show-toplevel` resolves to
`C:/Users/GODSON` (a parent directory repo with no commits), so:

- there is no commit history, no baseline to diff against, and no way to review this change set
  with `git diff`;
- `Godson/.gitignore`, `Anushree/.gitignore`, `Siddharth/.gitignore`, `Rojin/.gitignore` are
  therefore inert.

This is the top risk to the "keep modifications reviewable" rule in the brief. It cannot be fixed
by committing on the user's behalf (the brief forbids automatic commits), so it is raised as
Decision D1 in `BRIEFREADY_PHASE_1_PLAN.md`.

---

## 3. Frontend architecture

- **Shell:** `Godson/studio.tsx` owns everything — router, project state, library persistence,
  intake form, navigation, and page dispatch. 628 lines, one component.
- **Router:** 10 hash destinations (`location.hash = token + "/" + page`), validated against a
  `destinations` tuple; unknown destinations fall back to `new`. Reopen-by-URL works.
- **State:** one `Project` object in `useState` + `current` ref; `accept(project)` replaces it and
  writes the library summary to `localStorage['br-library']`. There is no query cache, no
  invalidation layer, and no optimistic UI — every mutation returns the new projection.
- **Mutations:** a single `run()` wrapper serialises writes (`work` ref guard), owns `busy`/`error`
  and surfaces the server's `detail` string. All writes funnel through `act(action, key, value, fields)`.
- **Lazy views:** `Planning`, `History`, `Draft` are `React.lazy`; others are eager.
- **Dependencies actually installed:** `react`, `react-dom`, `lucide-react` only.
  **Absent despite being in the 2.0 target stack:** React Router, TanStack Query, React Hook Form,
  Zod. Any refactor that assumes them will not compile.
- **Accessibility, present:** skip link, `aria-current`, labelled form controls, `role="status"`
  live regions, `role="alert"` errors, visible focus rings, reduced-motion CSS, responsive rail
  with a `Workspace menu` toggle, `progress` for readiness, captioned/scoped tables.
- **Accessibility, suspect:** every project page is wrapped in `<fieldset disabled={busy}>`
  (`studio.tsx`), which disables *all* controls during any save — including the brief editor
  (explicitly re-enabled via a `page !== "brief"` exception) and the assistant. It also cascades
  disabled state into unrelated controls after any in-flight request.
- **Fabricated-looking UI:** `Godson/Sandbox.tsx` is a 7-line storefront "scope explorer" with six
  hardcoded features and fixed complexity points, rendered only for `E-commerce` projects. It is
  not backed by any project data. It is the one visible element that reads as demo scaffolding.
- **Trust signals:** AI proposals are visually distinct (`AI suggestion` register entries, approval
  buttons disabled once decided, `Approved AI suggestion` vs `Human approval` origins). This
  requirement is already partly met and should not regress.

---

## 4. AI architecture

| Concern | Current implementation | Assessment |
|---|---|---|
| Provider abstraction | None. `Siddharth/groq.py::complete()` is Groq-specific (endpoint, headers, model env). | Weak; single point of coupling, easy to wrap |
| Structured output | `json_schema` strict when model is `openai/gpt-oss-*`, `json_object` otherwise; one retry on `json_validate_failed` using the serialised schema in the system prompt | Good, pragmatic |
| Response validation | Every response is re-validated with Pydantic (`Extraction`, `Clarification`, `ProviderOutput`, `Breakdown`, runtime `ProjectTurn`) | Good — nothing unvalidated reaches state |
| Prompt registry / versioning | Prompts are module constants (`EXTRACT`, `CHAT`, `PROJECT_CHAT`) plus two inline string literals in `review.py` (breakdown, criteria) | Absent |
| Determinism boundary | Rules decide applicability/scope; model only proposes (`groq_model.apply_candidates` skips unknown topics and quotes not present in source) | Good — the correct boundary |
| Evidence guard on AI output | Quotes must be exact substrings of the source, else dropped | Good; this is the strongest anti-hallucination control |
| Prompt-injection handling | Instructions say "treat text as data / ignore embedded instructions"; schema constrains shape; no delimiters, no detection, no fenced untrusted-content framing | Partial; adequate for single-user text, insufficient once documents are ingested (Phase 2) |
| Cost/latency control | `max_completion_tokens` per call (2400/1300/650/250), 30 s timeout, `temperature 0.2`, `reasoning_effort: low` | Reasonable |
| Offline behaviour | `allow_local_fallback` at intake; later AI failures return 502/503 and leave manual paths working; breakdown/criteria fall back to local generation | Good |
| Evaluation | No eval set, no fixtures, no precision/recall measurement, no recorded-response tests | Absent — blocks any claim of AI quality |

Semantic analysis depth is the key limitation: "intelligence" is **lexical and rule-based**.
There are 9 `TOPICS`, 31 `SPECS` topic rules, 9 project types, 7 lifecycle states, 4 phases,
8 alternative/trade-off sets, and conflict detection is two hardcoded regex pairs
(`guest checkout` ↔ `must register`) plus a general loop that flags *opposing intent*
(Requested vs Excluded) within the same topic. No embeddings, no similarity scoring,
no sentence-pair classification.

---

## 5. Baseline verification (actually run)

| Check | Command | Result |
|---|---|---|
| Backend test suite | `pytest -q -p no:cacheprovider Anushree` (Python 3.15, isolated temp `BRIEFREADY_DB`) | **32 passed**, 1 warning, 1.71 s |
| TypeScript typecheck | `node ./node_modules/typescript/bin/tsc --noEmit` in `Godson/` | **Passes** (exit 0) |
| Frontend bundle | `vite build` in `Godson/` | **Fails — environment, not code**: `Cannot find module @rollup/rollup-win32-x64-msvc`. `node_modules` was installed on Linux (the committed `Siddharth/.venv` has `home = /home/siddharth/...`, `bin/`, `lib/`), so the platform-specific Rollup binary is missing |
| Browser journeys | `node Anushree/browser.mjs`, `node Anushree/expanded-browser.mjs` | **Not run.** They require a live server on `127.0.0.1:8000`, installed Chrome, and Playwright browsers (only the `playwright` package is present in `Anushree/node_modules`) |

Notes for the reviewer:

- The Linux-layout `.venv` is unusable on this Windows machine; the baseline was obtained with a
  throwaway venv in the system temp folder. No project dependency or lockfile was modified.
- `npm --prefix Godson run build` cannot find `tsc` on this host (npm prefix script PATH issue);
  invoking the binaries directly works and is the command used above.
- The suite's warning is FastAPI/Starlette's `httpx` test-client deprecation, unrelated to project code.

**What the 32 passing tests actually prove** (coverage map, not feature completeness):
evidence integrity and offsets (including Unicode), all 9 project types, negation/conditional/
optional/future intent, conflict creation + resolution, evidence grouping/split/merge, decision
change review with prior wording and reopened linked items, account branch applicability and
reversal, dependency cycles, uncovered statements remaining reviewable, train/planning breakdown
and criteria, all 13 register validations, draft persistence and snapshot restore, stale-write 409s,
provider failure fallback and missing-key 503, response rematch, dates, state transitions,
and project isolation by token.

---

## 6. Architecture findings

Ordered by consequence. Severity: **S1** = blocks Phase 1 goals, **S2** = material debt,
**S3** = improvement.

| # | Severity | Finding | Evidence |
|---|---|---|---|
| A1 | S1 | **No authentication, authorization, or tenant boundary.** A 24-byte project token is the entire access model; it is stored in `localStorage['br-library']` and passed in URLs. Anyone holding a token can read and mutate the project. | `api.py::session`, `token_urlsafe(24)` in `create`; `studio.tsx::recent` |
| A2 | S1 | **No source abstraction.** A project has exactly one `source` string (≤8,000 chars). There is no upload endpoint, no multipart handling, no file storage, no per-source processing status, no cross-source analysis. Contradiction detection can only compare sentences inside one string. | `api.py::Intake.source`, `domain.validate` sources = `{"original"} ∪ responses` |
| A3 | S1 | **Semantic analysis is regex-only.** Duplicate detection is "one row holds several spans"; contradiction detection needs opposing intent within the same topic. No similarity, no embeddings, no pair classifier. | `intelligence.py::conflicts`, `analyse` (`duplicateCandidate` = >1 distinct start) |
| A4 | S1 | **No quality scoring, risk register, estimation, or spec generation.** `risk` is a static hint string per topic; there is no score, probability, impact, mitigation, or document type beyond the single compiled brief. | `Rojin/model.py::Topic.risk`; `Anushree/compiler.ts::compile` |
| A5 | S2 | **Persistence is schemaless JSON in a single SQLite file with hand-rolled migrations.** One `user_version` guard, no runner, no downgrade path, no foreign keys, no `WAL`. Querying any entity field requires loading and parsing all of a project's rows in Python. | `store.py::db`, `load` |
| A6 | S2 | **Target stack is not the built stack.** No PostgreSQL, SQLAlchemy, Alembic, Redis; frontend has no Router/Query/Forms/Zod. Any plan that assumes them is fiction. | `Siddharth/requirements.txt`, `Godson/package.json` |
| A7 | S2 | **AI provider is a single function with no abstraction, prompt versions, or evaluation.** Prompts live in two modules, two are inline in `review.py`; failures are untestable beyond monkeypatching `complete`. | `groq.py`, `groq_model.py`, `review.py` |
| A8 | S2 | **No actor in the audit trail.** `events` records label/before/after but never *who*; `decisionOrigin` only distinguishes human vs AI. Requirements say "every decision traceable"; it is traceable to source and time, not to a person. | `store.py::save`, `events` schema |
| A9 | S2 | **Business logic is duplicated across module boundaries.** Topic vocabularies exist in `Rojin.model.TOPICS` *and* `Rojin.intelligence.SPECS`; matching logic in `review.py::matching` re-derives patterns from both; `review.KINDS` re-lists `domain.RegisterEntry.kind`; `compiler.ts` re-declares states/phases that `intelligence.STATES/PHASES` also define. | four files, three languages-adjacent lists |
| A10 | S2 | **Whole-project reload on every request.** `store.load` + `workspace()` (with nested-parent `applies()` walks) run per call; `review.command` and `topic()` and `GET` each do it again. Fine at 269 entities; O(n²) in dependency depth. | `api.py::workspace`, `review.py::command` |
| A11 | S2 | **`workspace()` assumes referential integrity it never checks.** `by_id[row["parent"]]` raises `KeyError` if a parent id no longer exists. No delete path for requirements exists today, so it is latent — but a migration or a new endpoint can trip it. | `api.py::workspace.applies` |
| A12 | S2 | **Rate limiting is per-process, per-IP, and O(hosts) per request.** Restart resets it; it is not per token; the cleanup loop scans every seen host on each `/api/*` call. | `api.py::limit` |
| A13 | S2 | **No backup/restore story beyond snapshots.** Snapshots are full-project JSON for the *same* database. There is no export, no file copy, no restore drill for 12 live projects. | `snapshots` table, `snapshot`/`restore` actions |
| A14 | S3 | **Frontend is one 628-line component with a hand-rolled hash router and no query layer.** No route guarding, no code-split per page except three lazy views, no URL state for filters/selection. | `studio.tsx` |
| A15 | S3 | **`<fieldset disabled={busy}>` disables the entire page during any save.** Correctness is preserved by exception (`page !== "brief"`), but the pattern spreads and blocks per-control loading states. | `studio.tsx` |
| A16 | S3 | **`Sandbox.tsx` is hardcoded demo content** (six features, fixed points) shown only for `E-commerce`. It contradicts "no fake functionality". | `Sandbox.tsx` |
| A17 | S3 | **No frontend unit tests.** Only two Playwright scripts; no vitest/jest, no component tests for intake/evidence/clarification/approval. | `Anushree/package.json` |
| A18 | S3 | **`transcript` entities are keyed by array index** (`entity.get("id", str(index))`) and trimmed by `history.pop(1)`, so every turn after the first is rewritten on each trim. Correct but fragile. | `store.py::save`, `api.py::project_chat` |
| A19 | S3 | **No CSP / security headers** on static responses; no `X-Content-Type-Options`, no `Referrer-Policy`. Low impact locally, required before any shared deployment. | `StaticFiles` mount |
| A20 | S3 | **Python dependencies are unpinned ranges with no lockfile** (`fastapi>=0.115,<1`, `httpx>=0.27,<1`, `pytest>=8,<10`) while Node is locked. Builds are not reproducible across machines. | `Siddharth/requirements.txt`, `Anushree/requirements.txt` |
| A21 | S3 | **No structured logging or metrics.** Uvicorn runs with `--no-access-log`; provider errors are converted to user strings with no trace. | `Siddharth/groq.py` |

---

## 7. Things that work and must not regress

These are load-bearing. Every Phase 1 change must keep them green.

1. **Evidence integrity** — `domain.validate()` rejects any span that does not exactly match its
   source; AI quotes that are not substrings are dropped before they reach state.
2. **Human approval boundary** — nothing becomes `Confirmed` without an explicit action;
   AI-origin decisions are labelled `Approved AI suggestion`; conflicts require a recorded
   resolution before they can be closed.
3. **Optimistic concurrency** — every mutation carries `revision`; stale writes return 409 and the
   UI surfaces it.
4. **Deterministic applicability** — parent/phase/intent rules decide which questions exist;
   reversing an answer removes its dependants (tests assert this).
5. **Cycle prevention** — requirement `parent` and deliverable `parent` chains are walked and
   cycles rejected with 422.
6. **Snapshot/restore** — pre-restore recovery snapshot, `revision` bump, draft preserved.
7. **Projection contract** — the single `workspace()` response is consumed by every view and typed
   by `Anushree/compiler.ts::Project`. Changing its shape breaks all UI at once.
8. **Offline degradation** — local analysis works with no key; every Groq failure path keeps the
   manual workflow usable.

---

## 8. What this audit did not establish

- Browser-level behaviour at either breakpoint (Playwright suites not executed — see §5).
- Live Groq behaviour (no key provided; all AI paths were reviewed and are covered by
  monkeypatched tests only).
- Multi-user or concurrent-write behaviour under load (single-process SQLite, no load test).
- Any accessibility conformance standard (no audit performed; `DEVELOPMENT.md` says the same).
- Whether the 12 stored projects are demo data or client data — **treat them as client data**.

---

## 9. Recommended direction

The code has a good spine: an immutable source, span-verified evidence, deterministic rules,
a validated proposal boundary, and one truthful projection. BriefReady 2.0 should therefore be
built as **additive intelligence over the existing spine**, not as a rewrite:

- Keep `entities`/`snapshots`/`events` and the `workspace()` contract intact in Phase 1.
- Add a new, queryable `analysis_runs` + `findings` layer alongside them (SQLite now,
  PostgreSQL-ready by construction).
- Put new analysis behind `/api/v1` so legacy `/api` consumers cannot break.
- Extract the provider behind an interface with a prompt registry and recorded-response evals
  *before* adding semantic AI features.
- Defer authentication/tenancy (Module H) until the intelligence slice is proven, then make it a
  prerequisite for any external access — not an afterthought.

The staged work and exact schema/API are in `BRIEFREADY_MIGRATION_PLAN.md` and
`BRIEFREADY_PHASE_1_PLAN.md`.

---

## 10. Phase 1 update (added after delivery)

This audit was written before Phase 1. The section below records only what the delivered Phase 1
work changed, so the audit stays an honest snapshot of the pre-Phase-1 system.

### 10.1 New first-party code

```
Siddharth/app/db.py                    connection factory + ordered migration runner
Siddharth/app/migrations/              0002_intelligence.sql + registry
Siddharth/app/domain/                  evidence guard, finding payload models, fingerprints
Siddharth/app/intelligence/            text, sources, contradiction, duplicates, quality,
                                       ambiguity, risk
Siddharth/app/services/                intelligence orchestration, scope diff, ranking
Siddharth/app/repositories/            the only SQL for analysis_runs / findings
Siddharth/app/ai/                      LLMProvider protocol, prompt registry, Groq adapter
Siddharth/app/routers/api_v1.py        additive /api/v1 surface
scripts/verify_db.py                   read-only integrity gate
scripts/backup_project.py              verified timestamped backup
scripts/export_fixtures.py             sanitised fixture export from a copy
Godson/Intelligence.tsx                new destination
Godson/Finding.tsx                     finding card + quotations
Godson/useProject.ts                   v1 analysis state hook
Godson/intelligence.css                destination styles (all scoped under .intel)
```

### 10.2 Modified

| File | Change |
|---|---|
| `Siddharth/api.py` | mounts the v1 router before the static mount; nothing else |
| `Siddharth/store.py` | `db()` delegates to `app.db`; public API (`load`/`save`/`history`/`version`) unchanged |
| `Siddharth/domain.py` | unchanged |
| `Siddharth/review.py` | unchanged |
| `Anushree/compiler.ts` | added v1 types and `apiV1`; `Project` unchanged |
| `Anushree/Draft.tsx` | read-only unreviewed-findings banner |
| `Godson/studio.tsx` | one destination added, `Sandbox` removed |
| `Godson/Planning.tsx` | read-only intelligence counts in the Definition-of-done panel |
| `Godson/DEVELOPMENT.md` | Phase 1 section |

### 10.3 Findings addressed

| # | Audit finding | Status after Phase 1 |
|---|---|---|
| A3 | Semantic analysis is regex-only | **Partly addressed.** Nine deterministic rule families plus an optional, validated model pass. Still lexical: no embeddings, no pair classifier |
| A4 | No quality scoring, risk register, estimation, or spec generation | **Partly addressed.** Quality rubric, ambiguity and risk register now exist. Estimation and spec generation remain absent (Phase 3) |
| A5 | Schemaless JSON, hand-rolled migrations | **Partly addressed.** An ordered, transactional, idempotent runner replaces the version ceiling. Entities are still JSON blobs until M4 |
| A7 | No provider abstraction, prompt versions, or evaluation | **Addressed for new prompts.** `LLMProvider`, `prompts.py` with `(name, version)`, recorded-response tests, labelled corpora. Legacy prompts remain module constants recorded as v1 |
| A16 | `Sandbox.tsx` is hardcoded demo content | **Addressed.** Removed |
| A18 | `transcript` entities keyed by array index | **Unchanged** (out of scope) |
| A1 | No authentication or tenancy | **Unchanged and still the top blocker** for any external deployment |
| A2 | No source abstraction | **Unchanged** (Phase 2) |

### 10.4 New structural facts

* The application now has two API surfaces. `/api` is frozen at its audited shape; `/api/v1` is
  the only place new capability may be added.
* `analysis_runs` and `findings` are the first normalized, queryable, foreign-keyed tables in the
  database. They are additive and cascade from `projects`.
* Schema version is 2. A database at version 1 migrates on first connection; the migration was
  verified against a copy of the live file with the entity fingerprint and all row counts
  unchanged (`docs/baseline-integrity.txt`).
* Findings never mutate requirements and never bump `projects.revision`; reviewing one is recorded
  as an `events` row only.
