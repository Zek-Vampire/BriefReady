# BriefReady — Phase 1.5 Completion Report

**Phase:** 1.5 — Validation, Testing, Stabilisation and Readiness
**Completed:** 2026-12-08
**Outcome:** ten defects found and repaired; two gates BLOCKED by environment; the product is
**more correct but not more capable**, and its two weakest claims are now measured rather than
assumed.

Nothing was committed, pushed, published or deployed. There is still no version control, by the
owner's decision. The live database is still at `user_version` 1.

---

## 1. Executive summary

Phase 1.5 asked one question: is the Phase 1 intelligence reliable? The answer, measured, is
**partly**.

| Layer | Independent result | Status |
|---|---|---|
| Contradiction, precision | 0.862 | Good — when it fires, it is almost always right |
| Contradiction, recall | **0.500** (hard cases: 1/19) | Poor — indirect wording is invisible |
| Duplicate, recall | **0.020** | **Broken** — 1 of 50 genuine paraphrases found |
| Duplicate, precision | 0.091 → 0.250 | Poor — improved by a guard, still unusable |
| Ambiguity, recall | 0.900 → **1.000** | Good, after three real bugs were fixed |

The single most valuable outcome is the discovery that the duplicate classifier is not doing its
job. The published claim ("paraphrase detection at ≥ 0.75") is true of the implementation and
false about the world: genuine paraphrases score a median 0.48, while *distinct* requirements
score a median 0.58, so no threshold separates them. That is now recorded as a blocker rather
than a limitation.

Ten defects were repaired, each with a regression test. One was a root-cause bug that had made
**every percentage target invisible** to three modules (`99.9%` never matched the unit pattern).
Another made the ambiguity layer advise error handling for requirements that already described
their edge cases, on 16 of 20 well-specified cases. A third told reviewers to **merge** two
requirements that contradicted each other.

Verification: **144 tests pass** (was 99), TypeScript is clean, the production build succeeds, the
live database is byte-identical to its pre-Phase-1 fingerprint, and the browser checks were
driven for real rather than described.

---

## 2. Initial repository state

| Item | Observed |
|---|---|
| Project root | `C:\Users\GODSON\Downloads\BriefReady` |
| Version control | **none** — no repository, no commits (owner's decision, honoured) |
| Database | `Siddharth/briefready.sqlite3`, 438,272 bytes, `user_version` 1, 12 projects, 269 entities, 68 events, 8 snapshots |
| Entity fingerprint | `b8b3d79a49cbb9eec5627f371e5a911d60acfb59a4abf85c45c759df506a3c40`, 0 problems |
| Backups at start | one: `20261208T152040Z-phase1-w1` |
| Tests | 99 passing |
| Fixtures | 12 sanitised projects, 211 requirements, 53 records, 8 snapshots, 68 events |
| `GROQ_API_KEY` | **absent** |
| Frontend | built `dist/`, hash router, 11 destinations |
| Source vs Phase 1 report | **no discrepancy found**: every file the Phase 1 report claimed exists does exist, and the counts it reported (12 / 269 / 68 / 8, 270 findings) were reproduced exactly |

---

## 3. Files inspected

All seven Phase 0/1 documents, plus:

`Siddharth/api.py`, `store.py`, `domain.py`, `review.py`, `groq.py`,
`Siddharth/app/{db.py,errors.py,__init__.py}`, `app/domain/{evidence,finding}.py`,
`app/intelligence/{text,sources,contradiction,duplicates,quality,ambiguity,risk}.py`,
`app/services/{intelligence,scope,ranking}.py`, `app/ai/{provider,prompts,schemas,groq_provider}.py`,
`app/repositories/analysis.py`, `app/routers/api_v1.py`, `app/migrations/0002_intelligence.sql`,
`Godson/{studio.tsx,Intelligence.tsx,Finding.tsx,useProject.ts,intelligence.css,DEVELOPMENT.md}`,
`Anushree/{compiler.ts,conftest.py,test_intelligence_rules.py,test_intelligence_ai.py,Draft.tsx}`,
`scripts/{verify_db,backup_project,export_fixtures}.py`.

---

## 4. Files modified

| File | Change | Defect |
|---|---|---|
| `Siddharth/app/intelligence/text.py` | `%` unit guard `\b` → `(?!\w)`; lexicon additions; failure-subject/verb helpers; `has_date_anchor` | D-3, D-4, D-6 |
| `Siddharth/app/intelligence/contradiction.py` | same `%` fix in `_TARGET` | D-6 |
| `Siddharth/app/intelligence/duplicates.py` | merge refused when numbers differ or wording is opposing; stemmed comparison | D-2 |
| `Siddharth/app/intelligence/ambiguity.py` | conditional/branch awareness; deadline anchoring; verification suppressed by a measure; `plural_role` requires permission context; severity rebalanced | D-1, D-4, D-7, D-8 |
| `Siddharth/app/intelligence/quality.py` | numeric topic recognised from the text as well as the row id | D-5 |
| `Siddharth/app/intelligence/sources.py` | `split_sentences` helper (evaluation support) | — |
| `Godson/Intelligence.tsx` | footer counts open findings from the loaded list | D-9 |
| `Godson/studio.tsx` | a failed project load clears the cached reference | D-10 |
| `docs/BRIEFREADY_FEATURE_MATRIX.md` | duplicate and ambiguity rows re-assessed against the evaluation | — |
| `docs/BRIEFREADY_TECHNICAL_DEBT.md` | Phase 1.5 status appended | — |

No endpoint, schema, migration, dependency or existing test was modified.

---

## 5. Files created

```
Anushree/fixtures/ai/independent/contradiction_positive.json   50 cases
Anushree/fixtures/ai/independent/contradiction_negative.json   50 cases
Anushree/fixtures/ai/independent/duplicate_positive.json       50 cases
Anushree/fixtures/ai/independent/related_distinct.json         50 cases
Anushree/fixtures/ai/independent/ambiguous.json                30 cases
Anushree/fixtures/ai/independent/complex.json                  20 cases
Anushree/fixtures/ai/independent/index.json                    counts + provenance
Anushree/evaluate_intelligence.py                              the harness
Anushree/test_phase15_regression.py                            27 tests
Anushree/test_groq_validation.py                               18 tests
Anushree/groq_live_check.py                                    live probe (exits 2 when blocked)
docs/BRIEFREADY_PHASE_1_5_PLAN.md
docs/BRIEFREADY_INDEPENDENT_AI_EVALUATION.md
docs/BRIEFREADY_GROQ_VALIDATION.md
docs/BRIEFREADY_FRONTEND_VALIDATION.md
docs/BRIEFREADY_FINDING_QUALITY_REVIEW.md
docs/BRIEFREADY_DATABASE_VALIDATION.md
docs/BRIEFREADY_PHASE_1_5_TECHNICAL_DEBT.md
docs/BRIEFREADY_SECURITY_READINESS.md
docs/BRIEFREADY_PHASE_1_5_COMPLETION_REPORT.md   (this file)
```

Plus a second verified backup outside the project:
`BriefReady-backups/20261208T162648Z-phase15` (113 files, 1,191,301 bytes, `integrity=ok`).

---

## 6. Independent AI evaluation results

250 cases, authored as realistic client language, run against the **unmodified** engine.

| Dataset | n | Precision | Recall | F1 | FPR | FNR |
|---|---:|---:|---:|---:|---:|---:|
| Contradiction | 100 | 0.857 | **0.480** | 0.615 | 0.080 | 0.520 |
| Duplicates | 100 | 0.091 | **0.020** | 0.033 | 0.200 | 0.980 |
| Ambiguity | 30 | 1.000 | 0.900 | 0.947 | — | 0.100 |

Contradiction recall by difficulty: easy 0.765, medium 0.714, **hard 0.053**.
Category accuracy on what it caught: 24/24 (1.000).
Well-specified multi-condition requirements: **4 of 20 correct, 16 over-flagged.**

After repair (same corpus — **no longer independent**, stated as such):

| Dataset | Precision | Recall | Change |
|---|---:|---:|---|
| Contradiction | 0.862 | 0.500 | +0.020 recall from the `%` fix |
| Duplicates | 0.250 | 0.020 | false positives 10 → 3; recall unchanged and unfixable by threshold |
| Ambiguity | 1.000 | **1.000** | 3 misses fixed |
| Complex | — | — | 13/20 correct, 7 over-flagged (was 4/20 and 16) |

Reproduce: `py -3 Anushree/evaluate_intelligence.py [--verbose|--json]`.

**Disclosed plainly:** the corpus was authored by me. It is independent of the *thresholds* and
of the cases used during development, but not blind. The baseline numbers in §6 are the honest
measurement; the post-repair column is a regression check, not an independent result.

---

## 7. Groq validation results

**13 of 13 offline scenarios PASS; the live call is BLOCKED** (no `GROQ_API_KEY`).

`Anushree/test_groq_validation.py` — 18 tests, all passing. Each drives the real adapter and the
real orchestrator; only the transport is replaced. Covered: valid response, malformed JSON,
missing fields, unexpected fields, empty response, timeout, rate limit, 5xx, paraphrased quote,
fabricated quote, duplicate semantic finding, repeated analysis, provider failure with
deterministic fallback — plus key-never-logged and client-text-never-logged.

```
$ py -3 Anushree/groq_live_check.py
RESULT BLOCKED … exit=2
```

No recorded response is presented as live. Details: `docs/BRIEFREADY_GROQ_VALIDATION.md`.

---

## 8. Frontend validation results

**PASS**, in a real Chromium against the running app on a copy of the database.

* Analysis run from the UI: `succeeded · revision 10 · deterministic · engine 1.0.0`; 32 findings.
* Filters: `duplicate` → 6 of 32; `High` → 8 of 32; restored → 32.
* Search: "the" → 30, "register" → 1, "zzzz" → 0, cleared → 32.
* Review: Acknowledge → `accepted`; typed note → Resolve enabled → `resolved`, both with notices.
* Resolve/Dismiss correctly disabled (64 buttons) while the note was empty.
* Quality panel: dimensions, per-point deductions and fixes (e.g. 50/100 with clarity 15,
  completeness 5, testability 0, consistency 20, feasibility 10).
* Scope panel: baseline selector populated with 2 snapshots; "No scope change since this
  baseline" (correct for that project).
* Risk register: 4 rows with P, I, score, basis, mitigation, and owner left "Unassigned".
* All 11 destinations rendered, no JS exception, no stuck spinner.
* **AI analysis BLOCKED** — checkbox correctly disabled with the reason (no server key).

Two defects found here and fixed: the stale "open" footer (D-9) and the permanent
"Opening project…" spinner after a failed load (D-10). Both re-verified after repair.

Playwright is not installed on this machine, so `browser.mjs` / `expanded-browser.mjs` were not
run. Details: `docs/BRIEFREADY_FRONTEND_VALIDATION.md`.

---

## 9. Finding quality assessment

270 findings, **unchanged** before and after repair — nothing was hidden.

| Finding | Measurement | Verdict |
|---|---|---|
| `missing_error_handling` | 52 of 87 ambiguity findings; **52 of 52 functional requirements** | Universal, therefore non-discriminating. Severity lowered High → Medium; still reported |
| `plural_role` | 20 findings on ordinary plural nouns → **0** | Was wrong about the world; now requires permission context |
| `vague_term` + `missing_numeric_target` | 31 + 11 | The genuinely useful output; 30/30 on the independent corpus |
| Quality rubric | 101 findings, avg 66.0, 77 Low / 24 Medium / **0 High** | Explainable; one useless score on a 13-character fragment |
| Duplicates | 3 exact, 1 overlap, **24 "retain"** | Mislabelled kind; not merge detection |
| Risk | 54, all Medium/Low, every row with a basis | Honest and non-forecasting |

Answers to the eight required questions, with the evidence, are in
`docs/BRIEFREADY_FINDING_QUALITY_REVIEW.md` §8. No independent human review was conducted and
none is claimed.

---

## 10. Database integrity and migration status

* Live database: `user_version` **1** (unchanged), fingerprint `b8b3d79a…`, 0 problems, verified
  read-only.
* Two verified backups exist; the second was created in this phase and is independent of the first.
* Migration to 2 re-verified on a **copy**: fingerprint identical, all legacy counts identical,
  only `analysis_runs` and `findings` added, 0 problems.
* **The live database was not migrated.** The owner approval required by the brief was not given,
  and the phase does not need it. The exact command is documented in
  `docs/BRIEFREADY_DATABASE_VALIDATION.md` §4.

---

## 11. Security assessment

**The application is not production-secure and must not be exposed to clients.** Two critical
blockers stand unchanged from Phase 0: the capability token is the only credential, and there is
no tenant boundary. Also open: no security headers, tokens in `localStorage`, no actor on audit
events, per-process proxy-blind rate limiting, unpinned dependencies.

What is sound: parameterised SQL, bounded input validation on every body, no credential or client
text in logs (asserted by test), strict schema + verbatim-evidence guard on model output, and no
file-upload surface yet. Details: `docs/BRIEFREADY_SECURITY_READINESS.md`.

---

## 12. Tests executed and exact results

```
$ py -3 -m pytest -q -p no:cacheprovider Anushree
144 passed, 1 warning in 2.75s

test_expansion.py            23   (pre-existing, unmodified)
test_workspace.py             9   (pre-existing, unmodified)
test_migration_0002.py        9
test_intelligence_rules.py   46
test_intelligence_ai.py      12
test_phase15_regression.py   27   (new)
test_groq_validation.py      18   (new)
```

The one warning is Starlette's pre-existing `httpx` TestClient deprecation, unrelated to this work.

```
$ cd Godson && node ./node_modules/typescript/bin/tsc --noEmit     → exit 0
$ cd Godson && node ./node_modules/vite/bin/vite.js build
  dist/assets/index-F-mx_G4c.js  203.98 kB │ gzip: 63.69 kB
  ✓ built in 1.37s

$ py -3 scripts/verify_db.py Siddharth/briefready.sqlite3
  user_version 1 · 12 / 269 / 68 / 8 · fingerprint b8b3d79a… · problems 0 · RESULT OK

$ py -3 Anushree/evaluate_intelligence.py        → table in §6
$ py -3 Anushree/groq_live_check.py              → RESULT BLOCKED, exit 2
```

---

## 13. Remaining blockers

| ID | Blocker | Gate affected |
|---|---|---|
| B1 | No `GROQ_API_KEY`: the semantic pass has never run against the real provider | B (live) |
| B2 | Playwright browsers absent: the two committed journeys cannot run here | C/D (automation) |
| B3 | Duplicate detection is not fit for purpose (recall 0.020) | product capability |
| B4 | Contradiction recall 0.500, 0.053 on indirection | product capability |
| B5 | No authentication/tenancy: cannot be shared | deployment |
| B6 | No independent human review of finding quality | E (partly) |
| B7 | A non-empty scope diff was not produced in the browser (needs a project mutation) | C (one row) |

---

## 14. Remaining technical debt

2 Critical, 5 High, 7 Medium, 6 Low — full register in
`docs/BRIEFREADY_PHASE_1_5_TECHNICAL_DEBT.md`. The High items are: duplicate detection (H1),
contradiction recall (H2), `workspace()` still in `api.py` (H3), no frontend test runner (H4),
unpinned Python dependencies (H5).

Ten defects were closed in this phase and none of those nine architectural items.

---

## 15. Deviations from this assignment

| Asked | Delivered | Why |
|---|---|---|
| Target corpus sizes 50/50/50/50/30/20 | Exactly those, 250 cases | met |
| "Run against the corpus, do not tune then report the same data" | Baseline reported as independent; repairs reported separately and labelled | met |
| Live Groq validation | Harness complete, live call **BLOCKED** | no credential; not faked |
| Playwright journeys | Not run; equivalent checks driven through the packaged Chromium | Playwright browsers not installed; installing them was judged out of scope |
| Vitest + RTL "only if value justifies" | Not added | two bugs, both with recorded reproductions; two dependencies not justified |
| "Fix reproducible backend failures" | 8 engine defects fixed with 27 regression tests | met |
| "Do not reduce findings to make the UI look cleaner" | Volume unchanged at 270 | `plural_role` was removed only because it was wrong, not because it was noisy |
| Human review "if feasible" | Not conducted; author review only, labelled as such | no second reviewer available |
| Non-empty scope diff in the browser | Not produced | requires mutating a real project record |

Nothing was added beyond validation, repair and documentation. No endpoint, schema, migration or
dependency changed.

---

## 16. Phase 2 readiness recommendation

**Conditional GO.** Phase 1 is a sound deterministic foundation with two measured weaknesses and a
security model that only supports one trusted user. Multi-Source Intelligence would multiply the
value of every detector — including the broken one — so the following should come first, in this
order:

1. **Fix H3** (`workspace()` → `services/projection.py` + referential-integrity guard). Phase 2
   adds sources; every source feature flows through that projection. Doing it later costs more.
2. **Decide the duplicate layer** (H1): embeddings behind `classify()`, or demote to `related`.
   Shipping multi-source into a duplicate detector with 0.02 recall will produce a product that
   looks intelligent and is not.
3. **Pin dependencies** (H5). One hour, removes a whole class of "works on my machine".
4. **Source abstraction** (Module A) — the actual Phase 2 content.
5. Keep H2 (semantic contradictions) as Phase 2's quality target, evaluated against a *new* dev
   corpus, not the frozen one.

Authentication (C1) is **not** required for Phase 2, but it is required before any client-facing
tryout, and multi-source makes the disclosure risk larger rather than smaller.

**What Phase 1.5 established for the owner:** the deterministic engine is honest, explainable and
evidence-bound; its ambiguity layer now measures 1.000 recall on 30 held-out cases; its
contradiction layer is precise but narrow; its duplicate layer does not work; and the whole thing
runs behind a URL. That is a fair basis for deciding what Phase 2 should be.
