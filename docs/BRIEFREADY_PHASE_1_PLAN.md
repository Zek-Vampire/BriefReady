# BriefReady — Phase 1 Implementation Plan

**Phase:** 1 — Advanced AI Intelligence
**Precondition:** Phase 0 audit complete (this document set). **Phase 1 has not started.**
**Deliverable:** one complete vertical slice — database, backend, API, frontend, tests, docs — that
adds contradiction detection, duplicate detection, requirement quality scoring, ambiguity detection,
scope-creep impact, risk intelligence and prioritised clarification, **without changing or breaking any
existing behaviour**.

---

## 1. Scope

### In scope

1. Semantic contradiction detection (deterministic rules + optional validated semantic pass).
2. Semantic duplicate detection (exact / paraphrase / overlapping / related-distinct).
3. Explainable 100-point requirement quality score.
4. Advanced ambiguity detection (vague terms, missing numeric constraints, unspecified behaviour,
   missing error handling, unclear NFRs).
5. Scope creep detection against an approved-scope baseline, with impact report.
6. Improved change impact (which requirements/deliverables/criteria reopen).
7. Risk intelligence register (probability × impact, evidence-linked, explicitly not a forecast).
8. Adaptive clarification (prioritised next questions with a stated ranking reason).
9. A new **Intelligence** destination in the UI showing all of the above, with AI vs confirmed
   distinction, evidence links, and real resolve/dismiss actions.
10. Migration `0002`, `/api/v1` endpoints, provider abstraction + prompt registry, AI evaluation
    fixtures, and backend/frontend tests.

### Explicitly out of scope (do not build in Phase 1)

File/PDF/DOCX/audio ingestion, embeddings, estimation, dependency-graph visualisation, generated
architecture/API/SRS documents, client portal, authentication, realtime, integrations. Each belongs to
a later phase and each depends on something Phase 1 does not deliver.

### Non-negotiables carried from the brief

- No automatic approval of an AI finding; no silent conflict resolution.
- No change to legacy `/api` response shape; the existing SPA must keep working byte-for-byte.
- Keep the deterministic engine as the offline path and the test oracle.
- Every finding cites evidence that exists in the stored source, or it is discarded.
- No placeholder UI: every visible control performs a real, tested action.

---

## 2. Architecture decisions for this phase

| # | Decision | Rationale | Alternative rejected |
|---|---|---|---|
| AD-1 | New code lives in `Siddharth/app/**`; legacy modules keep their paths and are imported through adapters | Avoids a cross-folder rewrite while establishing the layered structure the brief requires | Moving `Rojin/*` into `app/` now (high churn, no capability) |
| AD-2 | New capability is served on `/api/v1`; `/api` is frozen | Insulates the working SPA and the 32 tests | Changing `/api` shape (breaks every view at once) |
| AD-3 | Findings are stored in a new `findings` table (JSON payload + indexed columns), not in `entities` | Queryable, idempotent via fingerprint, separable from approved scope | Reusing `entities` kind=`findings` (no uniqueness, no indexes, mixes draft data with client data) |
| AD-4 | Deterministic analysis is the default; the semantic pass is opt-in per run | Cost control, offline correctness, reproducible tests | Always calling the model (untestable, costs money, hallucination risk) |
| AD-5 | `LLMProvider` protocol + prompt registry with versions persisted on runs | Required for evaluation and attribution; the current single function cannot be evaluated | Another bespoke function per prompt |
| AD-6 | No new frontend framework; keep the hash router, add one destination and extract a `useProject` hook | Preserves bookmarks and the existing journeys | Adding React Router mid-phase (breaks tests, no product value) |
| AD-7 | Quality scoring is a deterministic rubric, not an AI score | Explainable, exactly testable, no drift; the model may only *suggest improvements* text | Model-generated numeric scores (unstable, unexplainable) |

---

## 3. Data model (migration `0002_intelligence`)

Exactly the DDL in `BRIEFREADY_MIGRATION_PLAN.md` §5.1: `analysis_runs`, `findings`, two indexes,
`UNIQUE(project, kind, fingerprint)`. `user_version` 1 → 2 via the ordered runner added in M2.

**Finding kinds and their `data` shapes** (validated by Pydantic before write):

```python
class ContradictionFinding(BaseModel):
    id: str; kind: Literal["contradiction"]
    category: Literal["access_rule","business_rule","deadline","technical_decision",
                      "permission","constraint","numeric_target"]
    statements: list[Evidence]          # exactly 2, ordered by source offset
    affected_requirements: list[str]
    explanation: str                    # why they conflict, referencing both quotes
    severity: Literal["Low","Medium","High","Critical"]
    suggested_question: str
    resolution_status: Literal["open","resolved","dismissed"]
    detected_by: Literal["rule","semantic"]; rule_id: str | None

class DuplicateFinding(BaseModel):
    kind: Literal["duplicate"]
    classification: Literal["exact","paraphrase","overlap","related_distinct"]
    similarity: float                   # 0..1, engine-computed
    primary: str; duplicates: list[str]
    recommended_action: Literal["merge","retain","separate"]

class QualityFinding(BaseModel):
    kind: Literal["quality"]
    requirement: str
    total: int                          # 0..100
    dimensions: dict[Literal["clarity","completeness","testability",
                             "consistency","feasibility"], int]
    deductions: list[dict]              # [{rule_id, points, rationale, fix}]
    suggestions: list[str]              # deterministic improvement text

class ScopeChangeFinding(BaseModel):
    kind: Literal["scope_change"]
    change_type: Literal["addition","removal","modification","constraint"]
    original: str | None; requested: str
    affected_requirements: list[str]; affected_deliverables: list[str]
    schedule_impact: Literal["none","days","weeks","unknown"]
    cost_impact: Literal["none","minor","material","unknown"]
    approval_required: bool = True

class RiskFinding(BaseModel):
    kind: Literal["risk"]
    category: Literal["scope","technical","delivery","dependency","data","adoption"]
    probability: int; impact: int; score: int   # 1..5, 1..5, p*i
    evidence: list[Evidence]; affected_requirements: list[str]
    mitigation: str; owner: str; status: Literal["open","mitigated","accepted","closed"]
    basis: str                          # which signals produced it (explainability)
```

All of these are written with `status='open'`; nothing transitions to an approved state except by a
human action that also writes an `events` row.

---

## 4. API contract (`/api/v1`, additive)

| Method | Path | Body / Query | Success | Errors |
|---|---|---|---|---|
| POST | `/api/v1/projects/{token}/analysis` | `{revision:int, mode:"deterministic"\|"semantic", sources?:[...]}` (sources unused in P1) | `202 {run_id, status}` or `200 {run, findings:[...]}` for synchronous deterministic | 404 unknown token, 409 stale revision, 422 invalid mode, 503 provider unavailable (semantic only) |
| GET | `/api/v1/projects/{token}/analysis/latest` | — | `{run, findings:[...], counts:{by_kind, by_severity}}` | 404 no run |
| GET | `/api/v1/projects/{token}/findings` | `?kind=&status=&severity=&limit=&cursor=` | `{items:[...], next_cursor}` | 422 bad filter |
| GET | `/api/v1/projects/{token}/findings/{id}` | — | `{finding}` | 404 |
| POST | `/api/v1/projects/{token}/findings/{id}` | `{revision:int, action:"accept"\|"dismiss"\|"resolve", note?:str}` | `{finding, project_projection}` | 404, 409 stale, 422 invalid transition, 403 never (no roles yet) |
| GET | `/api/v1/projects/{token}/quality` | `?requirement=` | `{items:[{requirement,total,dimensions,deductions}]}` | 404 unknown requirement |
| GET | `/api/v1/projects/{token}/scope/diff` | `?baseline=<snapshot_id>` | `{baseline, changes:[ScopeChangeFinding]}` | 404, 422 no baseline |
| GET | `/api/v1/projects/{token}/clarification/next` | `?limit=1..20` | `{items:[{requirement, question, rank, rank_reason, factors:{impact,uncertainty,fanout,evidence}}]}` | — |
| GET | `/api/v1/meta` | — | enums for states, phases, finding kinds, register kinds | — |

Compatibility rules:

- v1 returns `{code, message, field?}` errors **and** keeps `detail` for one release.
- v1 never mutates requirement approval state directly; `action:"accept"` on a contradiction only
  records the reviewer's acknowledgement. Changing scope still requires the existing
  `/api/.../work/review` path.
- Every v1 mutation takes `revision` and returns the updated projection, so the SPA can reuse
  `accept()`.

---

## 5. Detection and scoring specifications (must be exact and testable)

### 5.1 Contradiction detection — two layers

**Layer 1: deterministic rules (always on, offline, the test oracle).**

Rule families, each with a stable `rule_id`:

| rule_id | Family | Core logic |
|---|---|---|
| `access.guest_vs_required` | access rule | "guest checkout / without registration" vs "must register / registration required" |
| `access.accounts_yes_no` | access rule | "need/include accounts" vs "no/exclude accounts" |
| `deadline.multiple_dates` | deadline | ≥2 distinct ISO dates attached to the same milestone topic / one project |
| `deadline.relative_vs_fixed` | deadline | "ASAP / soon / quickly" alongside a fixed date |
| `stack.must_vs_must_not` | technical decision | same named technology in a `must use` and a `must not / avoid` clause |
| `permission.read_write_conflict` | permission | "view only" vs "edit/manage" over the same object |
| `constraint.budget_conflict` | constraint | a stated budget cap vs a requirement implying unbounded spend (subscription/billing + "no ongoing cost") |
| `nfr.target_conflict` | numeric target | two different measurable targets for the same NFR (e.g. "under 1s" and "under 100ms") |
| `intent.opposition` | business rule | existing opposing-intent detection within a `SPECS` topic (kept verbatim) |

Each rule returns both statements, so evidence always exists. A rule that cannot quote both sides does
not fire. Severity mapping is fixed per family (e.g. access rule ⇒ High; budgets ⇒ Critical) and is
documented in code with the rule, not chosen by the model.

**Layer 2: semantic pass (opt-in).** A single provider call per run with a strict schema:

```python
class SemanticConflict(BaseModel):
    a_quote: str; b_quote: str
    category: Literal[...]           # same vocabulary as Layer 1
    explanation: str
    severity: Literal["Low","Medium","High","Critical"]
    suggested_question: str
class SemanticConflictBatch(BaseModel):
    conflicts: list[SemanticConflict]   # max 20
```

Rejection guard (non-negotiable): `a_quote` and `b_quote` must each appear **verbatim** in the stored
project text, must not be identical, and the pair must not already exist from Layer 1 (fingerprint
match). Rejected items are counted in `analysis_runs.stats.rejected` and never stored. This makes
hallucinated evidence structurally impossible to persist.

### 5.2 Duplicate detection

Normalise → compare → classify. Deterministic, no model required.

1. Normalise: lowercase, strip punctuation, collapse whitespace, drop a fixed stop-word set,
   keep numbers (they carry meaning).
2. Similarity = `max(token_set_jaccard, trigram_cosine)` over normalised text.
3. Classification thresholds (constants in one module, used by tests):
   - `>= 0.95` → `exact`
   - `>= 0.75` → `paraphrase`
   - `>= 0.45` → `overlap`
   - `0.30 – 0.45` with a shared topic id → `related_distinct` (reported, not flagged for merge)
4. Standalone statements are also an argument to the existing grouping action (`mergedInto`).
5. `recommended_action`: `exact`/`paraphrase` → `merge`; `overlap` → `separate`; `related_distinct` →
   `retain`. The user can do any of the three via the existing `requirement`/`split` commands; the new
   endpoint only recommends.

### 5.3 Quality score (100 points, deterministic)

| Dimension | Pts | Sub-rules (each emits a deduction with a `fix`) |
|---|---|---|
| Clarity | 25 | −10 if < 25 chars; −5 per vague term from a fixed lexicon (`modern, user-friendly, fast, simple, professional, seamless, robust, scalable, soon, quickly, appropriate, etc.`, max −15); −5 if pronoun-only subject ("it/this/that" without a noun); −5 if passive with no actor |
| Completeness | 20 | +5 actor/subject present; +5 scope boundary (inclusion/exclusion wording); +5 numeric/measurable detail where the topic requires it (performance, scalability, storage, deadline, availability, accessibility); +5 error/exception behaviour mentioned (for functional requirements) |
| Testability | 20 | +8 observable verb (display, submit, return, redirect, send, store, generate, block…); +6 measurable object/threshold; +6 linked acceptance criterion exists |
| Consistency | 20 | −10 per open contradiction on this requirement (cap −15); −5 if it overlaps a duplicate; −5 if its `parent` is not Confirmed |
| Feasibility | 15 | +5 referenced integrations have `access = Ready`; +5 no unverified external dependency; +5 required assets (`Asset` linked) are Received |

Total = sum, clamped 0–100. Every point change is a `deduction`/`credit` entry with a rationale string,
so the UI can show "Clarity 15/25 — vague terms: modern, fast" and "Fix: replace 'fast' with a
measured target".

`consistency` depends on findings, so quality is computed **after** contradiction/duplicate
detection in the same run, and is recomputed on any change to the requirement set.

### 5.4 Ambiguity detection

Deterministic checks producing `kind='ambiguity'` findings (severity by impact):

- vague lexicon without a measurable qualifier;
- a requirement mentioning a number only in relative terms ("many", "several", "most");
- a topic that requires a numeric target with none present (performance/scalability/availability/
  storage/deadline/accessibility);
- permission/role wording without a named role;
- functional requirement with no error/edge-case statement (linked to acceptance gap);
- NFR with no verification method;
- unresolved plural ambiguity ("users", "admins") where the project has multiple roles.

### 5.5 Scope creep and impact

Baseline = a chosen snapshot, or the set of requirements whose `lifecycle == "Confirmed"` at run time.
Diff each new or incoming statement against it and classify as `addition` (a topic/feature not in the
baseline), `removal` (an approved topic now excluded), `modification` (approved wording changed — this
is exactly the existing `Scope change` path, promoted to a structured finding), or `constraint`
(a new limit/budget/date).

Impact derivation (explainable, no invented numbers):

- `affected_requirements` — the matched requirement plus every requirement whose `parent` chain
  reaches it (dependency propagation).
- `affected_deliverables` — register entries with `related` in that set, plus their children by
  `parent`.
- `schedule_impact` — `none` (modification of a Low severity, non-deliverable requirement),
  `days` (affected requirement is in release scope, ≤3 deliverables), `weeks` (>3 deliverables or a
  dependency-chain change), `unknown` (no milestone exists to reason about). These are **rules with a
  stated basis**, not estimates; the UI must label them "indicative".
- `cost_impact` — same shape, keyed on deliverable count and whether new integrations/assets appear.
- `approval_required` — always `true` for addition/removal/constraint; `true` for modification of a
  Confirmed requirement.

### 5.6 Risk register

Deterministic seed signals → risk rows (all with `basis` text):

| Signal | Category | P | I |
|---|---|---|---|
| ≥1 open Critical/High contradiction | scope | 4 | 4 |
| ≥3 requirements with quality < 60 | scope | 4 | 3 |
| unverified integrations (`access != Ready`) | dependency | 3 | 3 |
| assets not received | delivery | 3 | 4 |
| no confirmed milestone with a date | delivery | 4 | 3 |
| deadline stated relatively ("ASAP") | delivery | 4 | 3 |
| requirement depends on unconfirmed parent | technical | 3 | 3 |
| NFR has no measurable target | technical | 3 | 4 |
| no owner on confirmed requirements | delivery | 3 | 2 |

`score = probability * impact` (1–25); bands: ≥16 High, 9–15 Medium, ≤8 Low. Probability/impact are
**engine-assigned heuristics**; the UI must show "Indicative risk, not a forecast" and the `basis`
string for every row. Mitigation defaults are generated from the signal (e.g. "Confirm integration
access before scheduling integration work"), and `owner` is left empty for a human to assign.

### 5.7 Adaptive clarification ranking

Replace severity-only sorting with an explainable score, exposed as `rank_reason`:

```
impact       = {Critical:4, High:3, Medium:2, Low:1}[severity]        weight 3
uncertainty  = count of quality dimensions below 60% of max            weight 2
fanout       = number of active requirements depending on it (capped 3) weight 2
no_evidence  = 1 if requirement has no span else 0                      weight 1
blocked      = 1 if parent not Confirmed (excluded from the list)       gate
priority = 3*impact + 2*uncertainty + 2*fanout + 1*no_evidence
```

Ties break by existing queue order, then by title, so output is stable. `rank_reason` renders as
"Ranks first: critical impact, 2 low-quality dimensions, 3 dependent decisions, no source quotation."

---

## 6. Backend file plan

### New

```
Siddharth/app/__init__.py
Siddharth/app/db.py                       connection factory (WAL, busy_timeout, FKs), migration runner
Siddharth/app/migrations/__init__.py      ordered MIGRATIONS registry
Siddharth/app/migrations/0002_intelligence.sql
Siddharth/app/domain/requirement.py       moved/kept Pydantic models (re-export for compatibility)
Siddharth/app/domain/register.py
Siddharth/app/domain/finding.py           the five finding models + enums + fingerprinting
Siddharth/app/domain/evidence.py          Evidence model + verify(evidence, sources) guard
Siddharth/app/repositories/analysis.py    analysis_runs + findings CRUD (parameterised SQL only)
Siddharth/app/repositories/projects.py    moved project/entity/event/snapshot SQL (M1)
Siddharth/app/services/projection.py      workspace() moved here (TD-21/22/11 fixes)
Siddharth/app/services/intelligence.py    run orchestration: gather state → detect → persist
Siddharth/app/services/scope.py           baseline selection + diff + impact
Siddharth/app/services/ranking.py         prioritised next questions
Siddharth/app/intelligence/contracts.py   provider-agnostic request/response types
Siddharth/app/intelligence/text.py        normalisation, tokenisation, similarity, vague lexicon
Siddharth/app/intelligence/contradiction.py
Siddharth/app/intelligence/duplicates.py
Siddharth/app/intelligence/quality.py
Siddharth/app/intelligence/ambiguity.py
Siddharth/app/intelligence/risk.py
Siddharth/app/intelligence/sources.py     source text resolution for evidence verification
Siddharth/app/ai/provider.py              LLMProvider Protocol + LLMRequest/LLMResult
Siddharth/app/ai/groq_provider.py         adapter over the existing Siddharth.groq.transport
Siddharth/app/ai/prompts.py               registry keyed by (name, version); legacy strings = v1
Siddharth/app/ai/schemas.py               SemanticConflictBatch etc.
Siddharth/app/routers/api_v1.py           /api/v1 routes (thin)
Siddharth/app/errors.py                   {code,message,field} payloads
scripts/verify_db.py                      integrity gate (see migration plan)
Anushree/test_intelligence_rules.py       deterministic rules, thresholds, rubric, ranking
Anushree/test_intelligence_ai.py          provider abstraction, prompt versions, evidence guard, evals
Anushree/test_migration_0002.py           copy of live DB at v1 → v2, counts + fingerprint stable
Anushree/fixtures/ai/conflicts.json       gold labels
Anushree/fixtures/ai/duplicates.json
Anushree/fixtures/ai/recorded/*.json      recorded provider responses (no live calls in CI)
Godson/Intelligence.tsx                   new destination view
Godson/Finding.tsx                        finding card: evidence, explanation, actions
Godson/useProject.ts                      extracted load/mutate hook
docs/BRIEFREADY_PHASE_1_IMPLEMENTATION.md written as the work lands
```

### Modified

| File | Change | Risk |
|---|---|---|
| `Siddharth/api.py` | mount v1 router; delegate `workspace` to `services/projection`; keep `/api` untouched | Medium — shared projection; full suite must stay green |
| `Siddharth/store.py` | use `app/db.py` factory + migration runner; keep public API (`load/save/history/version`) identical | High — every write path; verify_db gate |
| `Siddharth/review.py` | replace the late `from Siddharth.api import workspace` with the service import | Low — mechanical |
| `Siddharth/domain.py` | re-export moved models so existing imports keep working | Low |
| `Rojin/intelligence.py` | keep `conflicts()` as `intent.opposition` + `access.*` rules; expose pattern table to the new modules (no behaviour change) | Medium — do not alter existing outputs |
| `Anushree/compiler.ts` | add v1 types (`Finding`, `AnalysisRun`), keep `Project` unchanged | Low |
| `Godson/studio.tsx` | add `Intelligence` destination; remove `Sandbox`; adopt `useProject` | Medium — navigation and state |
| `Godson/Planning.tsx` | link quality/ambiguity counts into the Definition-of-Done panel (read-only) | Low |
| `Anushree/Draft.tsx` | show a "Findings not yet reviewed" banner when open High/Critical findings exist | Low |
| `Godson/DEVELOPMENT.md` | document the v1 surface, migration, and how to run evals | Low |

Do not touch: `Godson/Evidence.tsx`, `Godson/Clarify.tsx`, `Godson/Registers.tsx`, `Godson/History.tsx`
except where the plan names them. Their behaviour is covered by tests and is not part of this phase.

---

## 7. Frontend plan (Intelligence destination)

One new destination in `destinations` (`"intelligence", "Intelligence", ScanLine|ShieldAlert`), placed
after Evidence explorer. Route: `#/{token}/intelligence`.

Layout, top to bottom:

1. **Run bar** — current analysis run (revision, mode, timestamp, engine/prompt version), a
   `Run analysis` button (deterministic), and an opt-in `Include AI review` checkbox that is disabled
   unless the project has Groq enabled. Real actions only; no dead controls.
2. **Summary strip** — counts by kind and severity as text + numbers (`Contradictions 3 · Duplicates 2
   · Ambiguity 7 · Risks 4 · Quality avg 62/100`). No decorative charts.
3. **Filter row** — kind, severity, status selects plus a text search over explanation/quote. All
   client-side over the fetched page, with a server `limit`/`cursor` behind it.
4. **Finding list** — one `FindingCard` per item:
   - kind + severity badge; `Detected by rule sentiment-1` or `AI review (prompt v2)` label;
   - **both** quoted statements rendered with source attribution (reusing the existing
     `Highlighted`/span components so the requirement "traceable to the client's own words" holds);
   - explanation, affected requirements (as navigable buttons that jump to the requirement in
     Evidence), suggested clarification question with a copy button;
   - actions: `Acknowledge`, `Dismiss` (requires a note), `Resolve` (contradictions, requires a note
     and records the resolution text), `Open in requirement`.
   - state after action reflected immediately, plus a confirmation in the existing status region.
5. **Quality panel** — per-requirement score with dimension bars as labelled numbers, the deduction
   list, and the fix suggestions.
6. **Scope panel** — baseline selector (snapshot or "current approved scope"), the change list with
   `addition/removal/modification/constraint`, affected requirements/deliverables, and the indicative
   schedule/cost labels with the required disclaimer.
7. **Risk register** — table: id, category, P, I, score, basis, mitigation, owner (editable through
   the existing entry API only if the risk is promoted to a register record; otherwise read-only in P1),
   status. Header note: "Indicative risk, not a forecast."

Required states for every panel: **empty** ("No contradictions found in the current revision — run
analysis after changes"), **loading** (`role="status"`), **error** (message + retry), and **stale**
("This project changed since this analysis; run again" when `run.revision != project.revision`).

Visual distinction rules: AI-origin content carries the existing `.badge` AI style plus a text label;
confirmed human decisions keep their current treatment; no AI-generated number is styled as a fact.

Removed in this phase: `Sandbox.tsx` (TD-28). If the team wants scope exploration later, it must be
driven by real findings.

---

## 8. Work units

Each unit is independently reviewable and leaves the app working. Order matters.

| WU | Deliverable | Files | Acceptance |
|---|---|---|---|
| W1 | Backup + integrity gate | `scripts/verify_db.py`, `docs/baseline-integrity.txt` | Fingerprint recorded; script exits non-zero on a deliberate mismatch |
| W2 | DB factory + migration runner + `0002` | `app/db.py`, `app/migrations/*` | Copy of live DB migrates v1→v2; counts/fingerprint unchanged; idempotent; `test_migration_0002.py` green; **32 legacy tests still green** |
| W3 | Provider abstraction + prompt registry | `app/ai/*` | Adapter reproduces existing Groq behaviour (`test_groq_journey` passes unchanged); `prompt_version` returned and stored; no network in tests |
| W4 | Text + evidence primitives | `app/intelligence/text.py`, `domain/evidence.py`, `domain/finding.py` | Unit tests for normalisation, similarity boundaries, evidence rejection, fingerprint stability |
| W5 | Contradiction rules (deterministic) | `app/intelligence/contradiction.py` | All 9 rule families fire correctly on fixtures and stay silent on negative fixtures; every finding cites verifiable spans |
| W6 | Duplicates + quality + ambiguity | `app/intelligence/{duplicates,quality,ambiguity}.py` | Exact expected scores for 5 fixture requirements; threshold boundary tests; deductions match the rubric table |
| W7 | Risk + scope diff + ranking | `app/intelligence/risk.py`, `services/{scope,ranking}.py` | Risk score math and basis text; scope classification on a Modified/Added/Removed triple; ranking order asserted for a 5-question fixture |
| W8 | Orchestrator + repositories + v1 routes | `services/intelligence.py`, `repositories/analysis.py`, `routers/api_v1.py` | Full run over a fixture project persists runs+findings; re-run produces zero new rows; `accept/dismiss/resolve` transitions enforced; stale revision → 409 |
| W9 | Semantic pass (opt-in) with evidence guard | `app/ai/schemas.py`, `intelligence/contradiction.py` (layer 2) | Recorded-response fixtures produce expected findings; fabricated quotes rejected and counted; provider failure leaves deterministic results intact |
| W10 | Frontend: hook extraction + destination + cards | `Godson/useProject.ts`, `Intelligence.tsx`, `Finding.tsx`, `studio.tsx` | Typecheck green; view renders all panel states; actions round-trip against a live server; navigation and existing journeys unaffected |
| W11 | Frontend: quality/scope/risk panels + DoD/draft integration | `Intelligence.tsx`, `Planning.tsx`, `Draft.tsx` | Every control performs an action; AI vs confirmed distinction visible; no fabricated data |
| W12 | Evals, docs, cleanup | `test_intelligence_ai.py`, fixtures, `docs/BRIEFREADY_PHASE_1_IMPLEMENTATION.md`, remove `Sandbox` | Precision/recall reported from fixtures; docs list commands; full suite + typecheck green |

---

## 9. Test plan

### Backend (pytest, in `Anushree/` to inherit `conftest.py` isolation)

- **Regression:** the existing 32 tests must pass unchanged at every work unit. Any edit to them
  requires a written reason.
- **Rules:** per-rule positive and negative fixtures, including near-miss text that must not fire
  (precision matters more than recall here).
- **Scoring:** exact expected totals for five requirements, one per dimension being the binding
  constraint; assert the deduction list, not just the number.
- **Duplicates:** boundary values at 0.95 / 0.75 / 0.45 / 0.30 and classification transitions.
- **Scope:** addition/removal/modification/constraint on a known baseline; impact sets computed from a
  three-level dependency chain.
- **Risk:** score arithmetic, banding, `basis` present, P/I within 1..5.
- **Ranking:** total ordering stability and `rank_reason` content.
- **Evidence guard:** fabricated quote rejected; duplicate-of-rule finding rejected; count recorded in
  stats.
- **Persistence:** idempotent re-run (unique fingerprint), cascade delete with `analysis_runs`,
  `status` transitions refused when invalid, `revision` conflicts → 409.
- **Migration:** `0002` against a copy of the live DB; `verify_db.py` gate; forward-compat read.
- **Auth/tenancy:** not applicable in Phase 1 (no auth) — document this as a known gap, do not fake it.

### AI evaluation (no live calls in CI)

- Fixture corpus of ~40 statements with gold contradiction/duplicate labels.
- Deterministic layer measured for real: report precision, recall, F1, false positives, false negatives.
- Semantic layer measured against recorded provider responses; assert the evidence guard rejects
  paraphrased/absent quotes.
- Gate: deterministic-layer precision ≥ 0.90 on the corpus, recall ≥ 0.70; anything lower blocks W9
  completion and is reported honestly rather than tuned away.
- Human-reviewer acceptance cannot be measured without reviewers: record it as an open item, do not
  claim it.

### Frontend

- `tsc --noEmit` (existing).
- New vitest unit tests for the pure helpers (`compiler.ts` additions and any ranking/format helpers).
- Playwright journey (extend `expanded-browser.mjs` in a **new** file, do not break the existing two):
  run analysis → open a contradiction → see both quotes → acknowledge → status persists after reload.
- Required coverage list from the brief that Phase 1 cannot cover (uploads, portal) is recorded as
  Phase 2/4 obligations, not silently skipped.

---

## 10. Definition of Done (Phase 1)

1. 32 legacy tests pass unchanged; all new tests pass; `tsc --noEmit` passes.
2. `0002` migration is idempotent and verified against a copy of the live database with counts and
   evidence revalidation unchanged.
3. Legacy `/api` responses are unchanged (assert by snapshotting a projection before/after the refactor
   in W2 and diffing).
4. Every finding cites evidence that resolves in stored text; the reject path is tested.
5. No AI finding can change an approved requirement; `accept` only acknowledges.
6. The Intelligence destination renders real data with empty/loading/error/stale states and no dead
   controls; `Sandbox` is gone.
7. Prompt versions and engine versions are persisted on every run.
8. Precision/recall reported from the fixture corpus; limitations stated in the docs.
9. `docs/BRIEFREADY_PHASE_1_IMPLEMENTATION.md` documents the API, schema, rules, thresholds and how to
   run the evals.
10. Changed-file list produced for review (no commits, per the brief).

---

## 11. Sequencing and gates

```
W1 ─▶ W2 ─┬─▶ W3 ─┬─▶ W5 ─┐
          │        └─▶ W9* │
          └─▶ W4 ──────────┴─▶ W6 ─▶ W7 ─▶ W8 ─▶ W10 ─▶ W11 ─▶ W12
```

- **Gate A (after W2):** legacy suite + migration verification. No intelligence code is written before
  the persistence layer is proven safe.
- **Gate B (after W3–W4):** provider parity + primitives. Prompt versioning must be in place before any
  rule is authored, or the eval results are unattributable.
- **Gate C (after W8):** the backend slice is complete and tested before any UI work. If Gate C is not
  met, W10 does not start — the brief forbids moving on with unresolved critical failures.
- **W9** can run in parallel with W6–W8 but must land before W12.

---

## 12. Decisions required before starting

| # | Decision | Recommendation | Why it blocks |
|---|---|---|---|
| D1 | Establish version control (`git init` + baseline commit) | Do it first | No reviewable diff or rollback otherwise |
| D2 | Confirm the 12 stored projects may be copied as migration fixtures | Yes, copies only, never in place | W2 verification needs a real v1 database |
| D3 | PostgreSQL now or after Phase 1 | After Phase 1 | Migrating a schema that Phase 1 is still changing doubles the risk |
| D4 | Semantic AI pass default-on or opt-in | Opt-in per run | Cost and reproducibility; deterministic path must be the default |
| D5 | Should `risk` findings be promoted into the existing `RegisterEntry` kind list, or stay in `findings`? | Stay in `findings` in P1; promote later if owners need them in the brief | Changing the register vocabulary touches 4 files (TD-20) and the compiler |
| D6 | Remove `Sandbox.tsx` in W12 | Yes | It is the only fabricated UI in the product |

None of these can be answered from the codebase; they are product/operations calls. Phase 1 work starts
after D1 and D2, which are cheap and unblock everything else.

---

## 13. Risks specific to Phase 1

| Risk | Mitigation |
|---|---|
| Projection refactor breaks every view | W2 Gate A diffs projections for all 12 projects before/after |
| Deterministic rules over-fire and create noise | Negative fixtures per rule; precision gate; findings are reviewable and dismissible, never auto-applied |
| Semantic pass hallucinates evidence | Verbatim-substring guard + fingerprint dedupe + rejected-count telemetry |
| Quality score looks authoritative | Explainable deductions shown in UI; no score influences approval state |
| Scope-impact labels read as estimates | Labels are rule-derived, marked "indicative", and list their basis |
| Hidden scope growth in the phase | Out-of-scope list in §1 is explicit; deferrals are recorded, not quietly added |
| Existing UI regression from `fieldset`/nav changes | Keep the hash routes and destinations stable; run both existing Playwright scripts after W10 |
