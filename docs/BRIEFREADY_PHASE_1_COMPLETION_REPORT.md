# BriefReady — Phase 1 Completion Report

**Phase:** 1 — Core Intelligence Foundation
**Delivered:** 2026-12-08
**Status:** complete; backend and frontend gates passed. Two planned refinements were deliberately
deferred and are listed in §16.
**Nothing was committed, pushed or deployed.** There is still no version-control baseline, by the
owner's explicit decision.

---

## 1. Executive summary

BriefReady now has an intelligence layer. A project can be analysed against nine deterministic
contradiction rule families, a duplicate classifier, a 100-point explainable quality rubric, seven
ambiguity checks, a scope diff against an approved snapshot, and a nine-signal risk register.
Findings are evidence-grounded, individually reviewable, idempotent under re-analysis, and stored
in their own queryable tables.

The application behaves exactly as it did before for every existing workflow. Legacy `/api` is
untouched, `Siddharth/store.py` keeps its public API, all 32 original tests still pass unchanged,
and the project data in the live database is byte-identical to the fingerprint recorded before
work began.

**Measured results**

| Check | Command | Result |
|---|---|---|
| Backend suite | `pytest -q -p no:cacheprovider Anushree` | **99 passed**, 1 warning, 2.61 s |
| Legacy subset | (32 tests, unmodified) | **32 passed** |
| Typecheck | `tsc --noEmit` in `Godson/` | **exit 0** |
| Production build | `vite build` in `Godson/` | **built** — 1597 modules, 203.95 kB JS / 63.70 kB gzip |
| Live DB integrity | `scripts/verify_db.py` (read-only) | **OK**, `user_version` 1, fingerprint unchanged, 0 problems |
| Migration on a copy | `verify_db.py` on a migrated copy | **OK**, `user_version` 2, fingerprint unchanged, 0 problems |
| 12 real projects | `/api/v1/.../analysis` against a copy | **12/12 succeeded**, 270 findings, project data unchanged |
| Rule corpus | `test_conflict_corpus_precision_and_recall` | precision **1.000**, recall **1.000** (see §8 caveat) |

---

## 2. Work completed, W1–W12

### W1 — Backup and integrity
* `scripts/backup_project.py` creates a **new** timestamped directory, never overwriting. It copies
  the tree, snapshots the database through the SQLite backup API (consistent even mid-write),
  writes a `MANIFEST.txt` of every file's size and SHA-256, and then **re-reads and re-hashes the
  copy** before reporting success.
* Backup created: `C:\Users\GODSON\Downloads\BriefReady-backups\20261208T152040Z-phase1-w1`
  — 49 files, each hashed and re-read from the copy, database `integrity_check = ok`,
  12 projects / 269 entities.
* `scripts/verify_db.py` is the read-only gate: `user_version`, row counts, a canonical SHA-256
  over stored entities, every evidence span re-validated against its source, every
  `parent`/`mergedInto`/`related`/`deliverable` reference resolved, and every snapshot body
  re-parsed and re-validated. It exits non-zero on any mismatch.
* Baseline recorded in `docs/baseline-integrity.txt`:
  fingerprint `b8b3d79a49cbb9eec5627f371e5a911d60acfb59a4abf85c45c759df506a3c40`.
* Sanitised fixtures: `scripts/export_fixtures.py` exports **from a copy only** (it refuses the
  live file), replaces each capability token with `fixture-NN` and each name with
  `Fixture NN · <type>`, and leaves source text, requirements, evidence spans, relationships and
  event ordering verbatim so offsets stay valid by construction. 12 fixtures, 211 requirements,
  53 records, 8 snapshots, 68 events, **0 offset problems**.

### W2 — Database foundation
* `Siddharth/app/db.py`: connection factory (`row_factory`, `timeout=8`, `foreign_keys=ON`,
  `busy_timeout=5000`, commit on clean exit) plus the version-1 bootstrap.
* `Siddharth/app/migrations/`: ordered registry, `apply_one` runs each migration and its
  `user_version` bump in **one transaction**, refuses to skip a version, refuses a newer database,
  and splits statements itself instead of using `executescript` (which would break atomicity).
* `0002_intelligence.sql`: `analysis_runs`, `findings`, three indexes,
  `UNIQUE(project, kind, fingerprint)`, cascade from `projects` and from `analysis_runs`.
  Additive only — three assertions prove the legacy tables' DDL is unchanged by the migration.
* `Siddharth/store.py::db()` now delegates; its four public functions are untouched.

### W3 — AI provider architecture
`Siddharth/app/ai/`: `LLMProvider` protocol with `LLMRequest`/`LLMResult`, two distinct failure
types (`ProviderUnavailable` vs `ProviderRejected`), a `(name, version)` prompt registry whose
resolved id is persisted on every run, structured output validated against a strict schema
(`extra="forbid"`), and a Groq adapter that wraps the existing transport rather than replacing it,
so `test_groq_journey` still passes unchanged. Logging records prompt id, schema name, context
**keys** and byte count — never text, never a credential.

### W4 — Evidence and intelligence primitives
`domain/evidence.py` (verbatim-only resolution, all-or-nothing `resolve_all`),
`domain/finding.py` (kinds, severities, statuses, Pydantic payloads with cross-field validation,
stable fingerprints), `intelligence/text.py` (normalisation, tokens, Jaccard, trigram cosine,
vague lexicon, observable verbs, units, dates, roles), `intelligence/sources.py` (citable
statements with spans and the requirements that cite them).

### W5 — Contradiction detection
Nine rule families with stable ids, fixed severity **and** category, both statements quoted, capped
at 5 findings per family per run. Two deliberate precision guards: the guest-checkout rule requires
purchase context on the registration side, and a negated form ("do not need accounts") cannot count
as the positive side. Layer 2 is the opt-in semantic pass with the evidence guard.

### W6 — Duplicates, quality, ambiguity
Duplicate classifier with fixed thresholds and a same-span exclusion; the 100-point rubric with an
entry for every point moved; seven ambiguity checks with impact-based severity.

### W7 — Risk, scope, prioritisation
Nine risk signals with `probability × impact` and a `basis` for every row; scope diff with
dependency-propagated impact and rule-derived, basis-carrying schedule/cost labels; the ranking
formula with a `rank_reason`.

### W8 — Orchestrator and API
`services/intelligence.py` orders detection so quality can consume contradictions and duplicates,
persists the run, upserts findings, prunes stale *unreviewed* ones, and returns the structured
result. `/api/v1` implements all nine planned routes with a v1 error envelope, `409` on a stale
revision, `422` on bad vocabulary, and transition rules for `accept`/`dismiss`/`resolve`.

### W9 — Optional semantic analysis
Sends only the statements (max 80), never the whole project. Accepts a finding only when both
quotations resolve verbatim, they differ, and the pair is not already known. Rejections are counted
in `analysis_runs.stats.rejected`. A provider failure records `stats.provider_error` and returns the
deterministic findings unchanged.

### W10–W11 — Intelligence interface
New destination after the evidence explorer: run bar, summary strip, filters with search, finding
cards with both quotations rendered in the existing `.source-text` treatment, affected requirements,
suggested question with copy, review note plus Acknowledge/Resolve/Dismiss and open-in-evidence.
Then the quality panel (dimensions, deductions, fixes), the scope panel (snapshot selector and a
comparison table), and the risk register with its "indicative, not a forecast" framing.
Empty/loading/error/stale states are implemented for every panel. Review/Resolve stay disabled
until a note is typed, so the user cannot trigger a guaranteed 422.

### W12 — Evaluation, hardening, documentation
Labelled corpora, recorded provider output, no network in tests, typecheck and build green,
documentation written, `Sandbox.tsx` removed.

---

## 3. Files created

```
Siddharth/app/__init__.py
Siddharth/app/db.py
Siddharth/app/errors.py
Siddharth/app/migrations/__init__.py
Siddharth/app/migrations/0002_intelligence.sql
Siddharth/app/domain/__init__.py
Siddharth/app/domain/evidence.py
Siddharth/app/domain/finding.py
Siddharth/app/intelligence/sources.py
Siddharth/app/intelligence/text.py
Siddharth/app/intelligence/contradiction.py
Siddharth/app/intelligence/duplicates.py
Siddharth/app/intelligence/quality.py
Siddharth/app/intelligence/ambiguity.py
Siddharth/app/intelligence/risk.py
Siddharth/app/services/__init__.py
Siddharth/app/services/intelligence.py
Siddharth/app/services/scope.py
Siddharth/app/services/ranking.py
Siddharth/app/repositories/__init__.py
Siddharth/app/repositories/analysis.py
Siddharth/app/ai/__init__.py
Siddharth/app/ai/provider.py
Siddharth/app/ai/prompts.py
Siddharth/app/ai/schemas.py
Siddharth/app/ai/groq_provider.py
Siddharth/app/routers/__init__.py
Siddharth/app/routers/api_v1.py
scripts/verify_db.py
scripts/backup_project.py
scripts/export_fixtures.py
Godson/Intelligence.tsx
Godson/Finding.tsx
Godson/useProject.ts
Godson/intelligence.css
Anushree/test_migration_0002.py
Anushree/test_intelligence_rules.py
Anushree/test_intelligence_ai.py
Anushree/fixtures/projects/fixture-01.json … fixture-12.json, index.json
Anushree/fixtures/ai/conflicts.json
Anushree/fixtures/ai/duplicates.json
Anushree/fixtures/ai/recorded/semantic_batch.json
docs/BRIEFREADY_PHASE_1_IMPLEMENTATION.md
docs/BRIEFREADY_PHASE_1_COMPLETION_REPORT.md   (this file)
docs/baseline-integrity.txt                     (generated)
```

## 4. Files modified

| File | Change |
|---|---|
| `Siddharth/api.py` | +8 lines: import and mount the v1 router before the static mount. Nothing else. |
| `Siddharth/store.py` | `db()` delegates to `Siddharth.app.db`; inline bootstrap removed. `load`/`save`/`history`/`version` unchanged. |
| `Anushree/compiler.ts` | appended v1 types (`Finding` as a discriminated union, `AnalysisRun`, `AnalysisCounts`, `Meta`, payload shapes) and `apiV1`. `Project` and `api` unchanged. |
| `Anushree/Draft.tsx` | read-only banner when open high-severity findings exist. |
| `Anushree/conftest.py` | added an autouse fixture clearing the in-process rate-limit window between tests. |
| `Godson/studio.tsx` | one destination added; `Sandbox` import and usage removed. |
| `Godson/Planning.tsx` | read-only intelligence line in the Definition-of-done panel. |
| `Godson/DEVELOPMENT.md` | Phase 1 section. |
| `docs/BRIEFREADY_ARCHITECTURE_AUDIT.md` | §10 Phase 1 update. |
| `docs/BRIEFREADY_FEATURE_MATRIX.md` | Module B and C rows re-assessed; summary table updated. |
| `Godson/Sandbox.tsx` | **deleted** (planned, W12). |

`Siddharth/domain.py`, `Siddharth/review.py`, `Rojin/*`, `Godson/Evidence.tsx`, `Godson/Clarify.tsx`,
`Godson/Registers.tsx`, `Godson/History.tsx`, `Godson/Controls.tsx` and every existing test file are
**unchanged**.

---

## 5. Database changes

Additive only. `user_version` 1 → 2.

```sql
CREATE TABLE analysis_runs (id, project → projects(token) ON DELETE CASCADE, revision,
  engine_version, prompt_version, status, mode, stats, error, started, finished);
CREATE INDEX analysis_run_project ON analysis_runs(project, started);

CREATE TABLE findings (id, project → projects(token) ON DELETE CASCADE,
  run_id → analysis_runs(id) ON DELETE CASCADE, kind, fingerprint, severity, score, status,
  requirement, data, evidence, created, updated, UNIQUE(project, kind, fingerprint));
CREATE INDEX finding_project ON findings(project, kind, status);
CREATE INDEX finding_requirement ON findings(project, requirement);
```

No `ALTER`, no `DROP`, no rename. The migration wraps its DDL and its `user_version` bump in a
single transaction, so a failure leaves the file exactly as it was.

**The live database was never migrated.** It is still at `user_version` 1 with its original
fingerprint; it will migrate on first connection when the application is next started. A verified
backup exists, and the migration has been proven on copies.

---

## 6. Migration verification

Executed on a **copy** of the live file (the live file is opened read-only throughout):

| Assertion | Result |
|---|---|
| Copy starts at `user_version` 1, 12 projects | pass |
| Migration reaches `user_version` 2 | pass |
| Entity fingerprint identical before/after | pass — `b8b3d79a…` both sides |
| Row counts identical (12 / 269 / 68 / 8) | pass |
| Legacy table DDL identical before/after | pass |
| `analysis_runs` and `findings` present | pass |
| Running the migration twice is a no-op | pass |
| `UNIQUE(project, kind, fingerprint)` rejects a duplicate | pass (IntegrityError) |
| Deleting a run cascades its findings | pass |
| Fresh database reaches the latest version | pass |
| A `user_version = 99` database is refused | pass |
| A gapped registry (2 then 4) stops at 2 rather than skipping | pass |
| All 12 sanitised fixtures still satisfy the domain invariants | pass |

These are `Anushree/test_migration_0002.py`, 9 tests.

---

## 7. Existing project data preservation

Analysis was run against a copy of the live database for all 12 stored projects:

* **12/12** legacy `GET /api/projects/{token}` returned 200.
* **12/12** `POST /api/v1/.../analysis` returned 200; total **270 findings**
  (87 ambiguity, 101 quality, 28 duplicate, 54 risk, 0 contradiction, 0 scope change).
* **Entity fingerprint and all legacy row counts were identical before and after** the whole
  analysis sweep. Nothing in `projects`, `entities`, `events` or `snapshots` changed. Re-analysis
  wrote only to `analysis_runs`/`findings`.
* Re-running produced `inserted = 0`, `updated = 22`, total unchanged — idempotent on real data.
* Zero contradictions on the real corpus. That is correct rather than broken: the stored projects
  are single-sentence demo briefs ("A client portal for reviewing files.") with no opposing
  statements. The mechanism is proven by the labelled corpus instead.

Intentional differences: none to project data. The only additions are the two new tables and their
rows.

---

## 8. Test results

```
$ py -3 -m pytest -q -p no:cacheprovider Anushree
99 passed, 1 warning in 2.61s
```

| File | Tests | Status |
|---|---|---|
| `test_expansion.py` (existing) | 23 | pass, unmodified |
| `test_workspace.py` (existing) | 9 | pass, unmodified |
| `test_migration_0002.py` (new) | 9 | pass |
| `test_intelligence_rules.py` (new) | 46 | pass |
| `test_intelligence_ai.py` (new) | 12 | pass |

The single warning is Starlette's `httpx` `TestClient` deprecation, pre-existing and unrelated.

**Frontend**

```
$ node ./node_modules/typescript/bin/tsc --noEmit     → exit 0
$ node ./node_modules/vite/bin/vite.js build
✓ 1597 modules transformed.  dist/index.html 0.43 kB
dist/assets/index-DLYV3-q5.css 18.14 kB │ gzip: 5.31 kB
dist/assets/Planning-CVserxoy.js 1.64 kB │ Planning, History, Draft lazy chunks
dist/assets/index-Bzw2Q0N-.js 203.95 kB │ gzip: 63.70 kB
✓ built in 1.67s
```

**Environment note.** `vite build` previously failed with
`Cannot find module @rollup/rollup-win32-x64-msvc`: `Godson/node_modules` was installed on Linux, so
Rollup's platform-specific optional dependency was absent. Installing exactly
`@rollup/rollup-win32-x64-msvc@4.70.0` for the Rollup version already present
(`npm install --no-save --no-package-lock`) fixed it. `package.json` and `package-lock.json` were
**not** modified. This was an environment defect, not a code defect.

**Evaluation metrics.** The conflict corpus reports precision 1.000 and recall 1.000 across 19 cases
(9 positive, 10 negative). This proves the rules do what they are specified to do *on cases written
alongside them*; it does **not** demonstrate generalisation. A corpus authored independently of the
rules would be a stronger test and is recommended for Phase 2.

---

## 9. API changes

Additive only, on `/api/v1`. Full contract in `docs/BRIEFREADY_PHASE_1_IMPLEMENTATION.md` §12.

`POST /analysis`, `GET /analysis/latest`, `GET /findings` (kind/status/severity/requirement/
limit/cursor), `GET /findings/{id}`, `POST /findings/{id}`, `GET /quality`,
`GET /scope/diff`, `GET /clarification/next`, `GET /meta`.

Compatibility:

* Legacy `/api` responses are **unchanged**; a test asserts the exact projection key set.
* v1 errors carry `{code, message, field?, detail}` — `detail` is duplicated so a client that only
  reads `detail` keeps working.
* v1 mutations take `revision` and return `409` when stale, matching the existing convention.
* Reviewing a finding never changes a requirement and never bumps `projects.revision`; it appends an
  `events` row only, so an editor's in-flight revision stays valid.

Two intentional deviations from the plan's table:

1. Analysis is **synchronous** (`200`) for both modes rather than `202` for the semantic mode. There
   is no queue or worker in Phase 1, so a `202` would promise a background job that does not exist.
2. `scope_change` payloads carry no `suggested_question`, because the approved schema does not define
   one and the client must not invent wording. The card shows the requested change and the basis
   instead. (`ambiguity` and `contradiction` do provide questions and render them.)

---

## 10. Frontend changes

One destination (`#/{token}/intelligence`), placed after the evidence explorer, implemented in
`Godson/Intelligence.tsx` + `Godson/Finding.tsx` + `Godson/useProject.ts`, styled by
`Godson/intelligence.css` (every rule scoped under `.intel`, so no existing page can be affected).

Verified in the browser against real project data on the copy: the run bar showed
`succeeded · revision 10 · deterministic · engine 1.0.0`, the summary strip showed per-kind and
per-severity counts, the filters and search were interactive, finding cards rendered severity badges,
explanations, affected requirements, the suggested question with a copy button, and a review note
whose empty state correctly disabled Resolve and Dismiss. The quality panel rendered dimension scores
with per-deduction fixes. "Include AI review" was correctly disabled with an explanation, because that
project was created without Groq and no server key is set.

Not verified in the browser: the scope comparison and risk register panels were not exercised by
clicking, and the Playwright journeys were not run (they need a live server, installed Chrome and
Playwright browsers, which this host does not have). Both are recorded as unverified rather than
assumed working.

`Sandbox.tsx` was removed: it was 7 lines of hardcoded storefront demo content shown only for
E-commerce projects and was the last fabricated UI in the product. No real data was lost.

---

## 11. Security considerations

* **No credential is logged.** `summarise()` emits prompt id, schema name, context keys and byte
  count only. The Groq adapter logs the transport's own message, which never contains the key.
* **No credential is returned.** `/api/v1/meta` exposes `ai_available` as a boolean, never a key or a
  model string derived from one.
* **AI output cannot fabricate evidence.** A finding whose quotation is not verbatim in stored text is
  discarded and counted. This is a structural guard, not a filter applied after the fact.
* **AI output cannot mutate state.** No code path writes a requirement from a finding. `accept` only
  acknowledges.
* **All SQL is parameterised**; identifiers are literals. The only dynamic SQL is a fixed `CASE`
  expression for severity ordering and a column whitelist built from code constants.
* **Input validated everywhere**: Pydantic bounds on bodies and query filters, enum checks with the
  offending field named, `limit` bounded, cursor base64-decoded into a structured comparison rather
  than interpolated.
* **No new attack surface for filesystem or network access.** The semantic pass sends statements to
  the same endpoint the application already used.
* **Unchanged and still the top risk:** access control is a capability token. Phase 1 adds no
  authentication, so the application must not be deployed publicly. This is a known Phase 4 gap, not
  something Phase 1 fixed.

---

## 12. Known limitations

1. **Lexical, not semantic.** No embeddings, no pair classifier. A paraphrase sharing little
   vocabulary reaches `related_distinct` at most — visible in `duplicates.json` as a documented case.
2. **Rules are patterns.** The negative corpus protects precision, so unusual phrasing is missed
   (false negative) rather than guessed (false positive).
3. **Quality measures structure, not correctness.** A well-formed requirement can still be wrong.
4. **Scope analysis needs a baseline snapshot.** Without one, `/scope/diff` returns 422 and the panel
   shows an empty state. Nothing is invented.
5. **Ambiguity dominates a first run.** `missing_error_handling` fires for most early-stage
   requirements (87 of the 270 findings across the 12 real projects). It is honest but voluminous;
   filterable by kind.
6. **Semantic recall is unmeasured.** Only the guard and the plumbing are tested, against recorded
   responses.
7. **Human acceptance is unmeasured.** No reviewer study was run, so no claim is made that reviewers
   find these findings useful.
8. **No auth, no tenancy** — unchanged from Phase 0.
9. **Browser journeys not run** (Chrome/Playwright unavailable on this host).

---

## 13. Outstanding technical debt

Carried forward; none is new debt introduced by Phase 1 except item 5.

| ID | Item |
|---|---|
| A1 | No authentication, authorization or tenant boundary — blocks any shared deployment |
| A2 | No source abstraction: one `source` string per project, no uploads |
| A5 | `entities` is still a JSON blob per row; the `findings` tables are the only normalized layer |
| A6 | No PostgreSQL/SQLAlchemy/Alembic; no React Router / Query / RHF / Zod in the frontend |
| A8 | `events` still records no actor |
| A9 | Topic vocabulary duplicated across `Rojin.model.TOPICS`, `Rojin.intelligence.SPECS` and `review.matching` |
| A11 | `workspace()` still assumes referential integrity it does not check (latent `KeyError`) |
| A18 | `transcript` entities keyed by array index |
| A20 | Python dependencies unpinned, no lockfile |
| A21 | No structured logging or metrics |
| NEW-1 | `workspace()` was not extracted to `services/projection.py` (see §16), so the projection logic still lives in `api.py` |
| NEW-2 | No frontend unit-test runner (vitest) is installed, so the new view has no unit tests |
| NEW-3 | The conflict evaluation corpus was authored alongside the rules; an independent corpus is needed |

---

## 14. Performance observations

No formal benchmarking was performed, and no speedup is claimed. What was observed:

* The full backend suite — including the 12-project migration test and the 12-project fixture
  validation — completes in **2.61 s**.
* The 12-project analysis sweep (12 legacy loads + 12 analyses + 36 additional runs) completed well
  within a single command's timeout; per-call latency was not measured.
* Complexity is quadratic in two places, both small: duplicate comparison is O(n²) over a project's
  live requirements (~20 in the real data), and each contradiction family is O(n²) over its
  statements (~4–6 per project). At the current data scale this is negligible; at thousands of
  requirements it would need indexing or blocking.
* Every analysis recomputes quality for all grounded requirements, because the consistency dimension
  depends on the contradictions and duplicates found in the same run. Findings are written in one
  transaction per run.
* The v1 findings list is paginated (`limit` ≤ 200, opaque cursor), so it does not regress as findings
  accumulate across revisions.
* The preview server was run against a **copy** of the database throughout, so no timing includes
  contention with the live file.

---

## 15. Recommended next steps for Phase 2

1. **Establish version control.** This remains the highest-value operational step and the only one
   that makes every future change reviewable and revertible. It is still the owner's decision.
2. **Publish an independent evaluation corpus** for the contradiction and duplicate layers, written
   without reference to the rule patterns, and report precision/recall on it before adding more rules.
3. **Source abstraction (Module A)** — the `sources`/`source_files` tables, an upload path, and
   per-source processing status. Every later intelligence feature multiplies in value once there is
   more than one document to reason across.
4. **Independent review of the rubric.** Have two people score a sample of requirements by hand and
   compare with the engine; adjust weights only where they disagree for stated reasons.
5. **Surface findings where decisions happen.** The draft banner and the Definition-of-done line are
   read-only hints today; a Phase 2 candidate is letting a finding's resolution feed the existing
   `interpret`/`review` flow, still with explicit human approval.
6. **Frontend test runner.** Add vitest and cover `compiler.ts` helpers and the new pure formatting
   logic, and restore the Playwright journeys in an environment with a browser.
7. **Defer PostgreSQL.** The staged plan (M4 normalisation, then M5) is still correct; migrating a
   schema that is still changing doubles the risk.
8. **Do not begin Phase 3 estimation on top of the risk register** until the register has been used
   on a real project and its signals calibrated.

---

## 16. Deviations from the approved plan

Every deviation is an omission or a smaller scope, never an extra feature.

| Plan item | What was delivered | Why |
|---|---|---|
| M1 extraction: `repositories/projects.py`, `services/projection.py`, `domain/requirement.py`, `domain/register.py` | Not done; `workspace()` stays in `api.py`, `domain.py` untouched | Pure refactor with regression risk and no capability. The projection is consumed by every view and the browser suites could not be run to catch a regression. Stage M1 remains a prerequisite for M4 and is unchanged in the migration plan |
| `useProject.ts`: "extracted load/mutate hook" for the whole shell | Delivered as the v1 analysis state hook (`useIntelligence`) plus `useFindingSummary` | Extracting 628 lines of studio state without browser tests risked the existing journeys; the new destination still gets a real hook and its own state |
| Semantic analysis returns `202` | Synchronous `200` | No queue or worker exists in Phase 1; `202` would promise a job that never runs |
| `scope_change` carries `suggested_question` | Not added; card shows the basis instead | The approved payload schema does not define it, and the client must not invent clarification wording |
| Playwright journey for run-analysis → open contradiction → acknowledge → reload | Not written or run | Needs a live server, installed Chrome and Playwright browsers, none of which this host has. Reported as unverified |
| `Anushree/package.json` vitest tests | Not added | No test runner is installed; adding one is a new dependency, not a Phase 1 requirement |
| `Sandbox.tsx` removal | Done | Per decision D6 |

`scripts/backup_project.py` and `scripts/export_fixtures.py` are additions not named in the plan's
file list; both implement the brief's own backup and fixture disciplines (§1 and §2 of the Phase 1
authorisation) and were required to satisfy W1.

---

## 17. Stop conditions

None were triggered. No data was at risk at any point: every migration and every analysis sweep ran
against a copy, and the live database still carries its pre-Phase-1 fingerprint.

---

## 18. Changed-file list for review

No commits were created and no version control was initialised, per the brief. The reviewable change
set is: the **57 files created** (listed in §3), the 9 files modified (§4), and one deletion
(`Sandbox.tsx`).
Every existing test file, `Siddharth/domain.py`, `Siddharth/review.py`, `Rojin/*` and the existing
React views other than the three named are untouched.
