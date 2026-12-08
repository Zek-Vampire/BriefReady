# BriefReady — Phase 5.5 Final Report

**Date:** 2026-12-08
**Scope:** correctness, intelligence maturation, architectural improvement and comprehensive
validation of the local duplicate, through Phase 5 only.
**Overall status:** **Partial — critical correctness gates passed; several intelligence and
validation gates remain open.** This is not a claim of Phase 5.5 completion.

---

## 1. Executive summary

### Initial local state

The local duplicate reproduced the historical baseline exactly: **286 backend tests passed**, the
production build passed, three browser journeys passed, and the protected database was unchanged
(SHA-256 `7e2cb7b7…572b9`, `user_version` 1, `RESULT OK`). No Git command was executed at any
point in this phase.

Static review and the new regression tests confirmed four critical defects:

1. Refined wording was approved through the legacy endpoint, producing a `Confirmed` requirement
   while the UI claimed it needed review. Unresolved placeholders could be confirmed.
2. An Editor could approve through the legacy route while the Workbench denied the same action.
3. Retrying extraction deleted prior extraction revisions and cascaded to segments, invalidating
   stored citations.
4. An excluded prerequisite became a critical-chain driver, producing a `KeyError`/HTTP 500.

### Corrected

- A dedicated refinement revision workflow with preserved previous wording, an explicit
  `Unreviewed` state, placeholder blocking and revision-settlement on approval.
- A canonical capability policy used by legacy and Workbench approval paths.
- Append-only extraction history with a preferred usable attempt and a history endpoint.
- Explicit external prerequisites with provisional/blocked states, plus a true CPM
  forward/backward pass replacing “project finish − task finish” slack.
- Nested thread resolution, unlimited stale-artifact scanning, readiness blockers for
  contradictions, mitigated-risk handling, specific test scenarios, resource-oriented OpenAPI,
  citation re-resolution, a ten-domain discovery fallback, security headers and sign-in throttling.

### Remaining blockers

Semantic cross-source intelligence is still lexical (accuracy 0.583, equivalent recall 0.20); no
model may be downloaded under this directive and no provider key is set. Working calendars,
many-to-many dependency types, section-level document editing, unified conversational discovery,
meeting intelligence, a full WCAG audit and 51 of the 54 listed browser journey steps are not done.
CI has never executed because the workspace has no Git baseline and Git use is prohibited.

---

## 2. Defect register

Full detail, root causes and tests: `docs/PHASE_5_5_DEFECT_REGISTER.md`.

| ID | Defect | Severity | Status |
|---|---|---|---|
| P0-1 | Refinement apply confirmed a requirement and allowed placeholders | Critical | Verified fixed |
| P0-2 | Editor could approve through the legacy route | Critical | Verified fixed |
| P0-3 | Extraction retry deleted cited segments | Critical | Verified fixed |
| P0-4 | Excluded prerequisite caused `KeyError`/500 | Critical | Verified fixed |
| C-1 | Slack was not total float | High | Verified fixed |
| C-2 | Nested reply bypassed a resolved ancestor | High | Verified fixed |
| C-3 | Stale scan stopped at 200 artifacts | High | Implemented (no dedicated 200+ test) |
| C-4 | Legacy approval did not trigger stale evaluation | High | Implemented (predicate tested separately) |
| C-5 | Readiness ignored contradictions; mitigated risks blocked | High | Verified fixed |
| C-6 | Test scenarios were generic placeholders | High | Verified fixed |
| C-7 | API draft used numbered `GET /capabilities/N` | High | Verified fixed |
| C-8 | Traceability accepted unresolvable citations | High | Verified fixed |
| C-9 | Offline discovery had two fixed banks | High | Verified improved (deterministic) |
| S-1 | No security headers; API cacheable | Medium | Verified fixed |
| S-2 | Unlimited failed sign-ins | High | Verified in-process fix |

---

## 3. Implementation inventory

### Modified

| File | Change |
|---|---|
| `Siddharth/app/identity.py` | Capability table, `require()`, Reviewer access to legacy approval, sign-in throttle |
| `Siddharth/api.py` | Approval policy and placeholder refusal, revision settlement, stale evaluation, security headers |
| `Siddharth/app/services/refinement.py` | `UNRESOLVED` markers and `unresolved()` |
| `Siddharth/app/routers/workbench.py` | Refinement apply endpoint; ancestor-aware reply validation |
| `Siddharth/app/repositories/sources.py` | Preferred/latest extraction, extraction history; deletion removed |
| `Siddharth/app/services/sources.py` | Retry no longer deletes; `usable` flag; history service |
| `Siddharth/app/routers/sources_v1.py` | `GET …/extractions` |
| `Siddharth/app/services/delivery.py` | External prerequisites, provisional/blocked, CPM floats, specific scenarios |
| `Siddharth/app/repositories/workspace.py` | Stale scan covers every artifact |
| `Siddharth/app/services/readiness.py` | Contradiction blocker; closed-risk exclusion |
| `Siddharth/app/services/artifact_export.py` | Resource-oriented OpenAPI contracts |
| `Siddharth/app/services/traceability.py` | Citation resolution and unresolved-evidence gaps |
| `Rojin/discovery.py` | Ten domain profiles with scored, structured directions |
| `Godson/Workbench.tsx` | Refinement saves an unapproved revision; honest message |
| `Anushree/studio-browser.mjs` | Asserts persisted `Unreviewed` state and submitted revision |
| `Anushree/test_discovery_planning.py` | Correct total-float expectation |
| `Anushree/test_specification.py` | Scenarios use approved wording |

### New

| File | Purpose |
|---|---|
| `Anushree/test_phase55_p0.py` | 10 regressions for refinement, policy, provenance, scheduling |
| `Anushree/test_phase55_correctness.py` | 9 regressions for threads, headers, throttle, readiness, contracts, traceability, discovery |
| `Anushree/benchmark_phase55.py` | Synthetic service benchmark |
| `docs/PHASE_5_5_PROGRESS.md` | Ledger |
| `docs/PHASE_5_5_DEFECT_REGISTER.md` | Defects |
| `docs/PHASE_5_5_ACCEPTANCE_MATRIX.md` | Gates |
| `docs/PHASE_5_5_FINAL_REPORT.md` | This report |

### Data model and API

No migration was added. The refinement workflow uses a new `Requirement revision` work-item kind
inside the existing `work_items`/`work_versions` tables. Extraction history already existed; only
the deletion was removed. New endpoint: `POST /studio/requirements/{key}/refinements/apply`.
New read endpoint: `GET /sources/{source}/versions/{version}/extractions`. `delivery.scenario`
accepts an optional `external` state map and returns additional CPM/external fields.

---

## 4. Intelligence evaluation

**Cross-source classifier (unchanged method, re-measured):**

| Class | Support | Precision | Recall | F1 |
|---|---:|---:|---:|---:|
| contradictory | 6 | 1.00 | 1.00 | 1.00 |
| equivalent | 5 | 1.00 | 0.20 | 0.33 |
| overlapping | 4 | 0.25 | 0.50 | 0.33 |
| related_distinct | 5 | 0.50 | 0.20 | 0.29 |
| None | 4 | 0.57 | 1.00 | 0.73 |

Overall accuracy **0.583**. Safety gate: **0 of 6** contradictory pairs reported as equivalent or
overlap. Corpus: 24 pairs authored with the feature, not independently labelled. This is a
regression measure, not generalisation evidence. Full method: `BRIEFREADY_CROSS_SOURCE_EVALUATION.md`.

**Discovery:** deterministic domain scoring, no accuracy metric. It now produces different
directions for security, commerce, education, healthcare, analytics, AI, games, finance, logistics
and general wording. It is a fallback, not a semantic model, and says so in every result.

---

## 5. Verification evidence

| Check | Command | Result |
|---|---|---|
| Backend suite | `pytest -q -p no:cacheprovider Anushree` | **305 passed**, 0 failed |
| Typecheck + build | `npm --prefix Godson run build` | **passed** (Vite, 1601 modules) |
| New panels journey | `node Anushree/studio-browser.mjs` | **passed**, persisted `Unreviewed` state asserted |
| Team journey | `node Anushree/team-browser.mjs` | **passed** |
| Collaboration journey | `node Anushree/collaboration-browser.mjs` | **passed** |
| Cross-source evaluation | `python Anushree/evaluate_cross_source.py` | accuracy 0.583, safety 0 |
| Protected database | `sha256sum` + `scripts/verify_db.py` | `7e2cb7b7…572b9`, `user_version` 1, `RESULT OK` |

### Performance (median of three, Python 3.15.2, Linux x86_64)

| Requirements | Completeness | Readiness | Scenario (≤250 cap) |
|---:|---:|---:|---:|
| 25 | 9.4 ms | 9.1 ms | 1.0 ms |
| 100 | 19.4 ms | 21.6 ms | 4.0 ms |
| 250 | 53.7 ms | 48.2 ms | 9.6 ms |
| 500 | 96.6 ms | 86.3 ms | n/a |
| 1000 | 245.8 ms | 303.3 ms | n/a |

These are service-level measurements on synthetic chains. They are not API, browser or
concurrent-load measurements, and no optimisation was attempted.

### Accessibility

Not measured. No audit tool is installed and no manual keyboard/screen-reader review was performed.
The report does not claim WCAG 2.2 AA.

---

## 6. Acceptance matrix

Summary; detail in `docs/PHASE_5_5_ACCEPTANCE_MATRIX.md`.

| Gate | Status |
|---|---|
| A — Critical correctness | Verified |
| B — Data integrity | Verified |
| C — Authorization | Implemented, partially verified |
| D — Intelligence quality | Partial (blocked on a semantic model) |
| E — Discovery quality | Partial |
| F — Planning correctness | Partial |
| G — Specification quality | Partial |
| H — Traceability | Partial |
| I — Browser verification | Partial (3 of 54 steps) |
| J — Reproducibility | Verified locally; CI unrun |
| K — Security | Partial |
| L — Accessibility and performance | Partial |
| M — Workspace compliance | Verified |

---

## 7. Workspace compliance

| Statement | Fact |
|---|---|
| Git command executed? | **No.** No init, status, log, diff, add, commit, push or any other Git command. |
| Remote repository accessed? | **No.** No GitHub, API, CLI or network clone. |
| External source retrieved? | **No.** |
| External AI-provider call? | **No.** `GROQ_API_KEY` is unset; all provider paths are mocked or unexercised. |
| Protected data changed? | **No.** Identical hash, fingerprint and schema version. |
| Migration against protected data? | **No.** No migration was added; tests used temporary databases. |
| Files outside the workspace modified? | **No.** Temporary test data lived under `/tmp`. |
| Public deployment? | **No.** |
| Dependency or model downloaded? | **No.** No installs were performed. |

---

## 8. Remaining work

1. **Semantic intelligence (blocked):** no embedding/NLI model may be obtained without
   authorization; cross-source equivalence remains lexical at 0.20 recall.
2. **Independent evaluation:** the 24-pair corpus is not independently labelled; no human scoring.
3. **Planning:** many-to-many typed dependencies, working calendars, resource leveling, estimator
   calibration. Current dependency model is single-parent.
4. **Specification depth:** architecture, data model and ADR generators remain generic; no
   section-level editing or stale-revision split.
5. **Discovery:** no unified conversational loop combining assistant, completeness, refinement and
   findings; fallback is deterministic.
6. **Validation:** 3 of 54 browser steps; no WCAG audit; no API/browser latency or concurrency
   benchmark; no clean-machine install.
7. **Security:** explicit CSRF token, password reset, email verification, account recovery,
   distributed sign-in throttling, external review.
8. **Architecture:** Workbench remains a large single component; persistence still relies on JSON
   bodies for requirements and revisions.
9. **Process:** CI configuration exists but has never run; no Git baseline is permitted in this
   workspace.

Phase 6, 7 and 8 were not started.
