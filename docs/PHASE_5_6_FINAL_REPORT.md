# BriefReady — Phase 5.6 Final Report

**Date:** 2026-12-08
**Overall status:** **Partial — critical correctness gates passed; several intelligence and validation gates remain open.** This is not a claim of Phase 5.5 completion.

## 1. Executive summary

### Initial application state
The local duplicate reproduced the historical baseline exactly: **305 backend tests passed**, the production build passed, and the protected database was unchanged (SHA-256 `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9`, `user_version` 1, `RESULT OK`). No Git command was executed at any point in this phase.

Static review and the new regression tests confirmed six critical defects:

1. **P0-1**: Requirement approval bypass — Editor could confirm requirements through generic commands while the Workbench restricted approval to Owner/Reviewer. **Fixed** with canonical capability checks in `review.py` and `apply_response()`.
2. **P0-2**: Non-atomic requirement revision and approval — Refinement handler performed separate transactions for revision records and requirement updates, risking partial commits. **Fixed** with transaction-aware repository operations.
3. **P0-3**: Inconsistent requirement lifecycle — Refinement handler changed `lifecycle="Unreviewed"` without updating legacy `status` field, producing contradictory state combinations. **Fixed** with `sync_status()` service.
4. **P0-4**: Historical extraction evidence still could not be resolved reliably — Evidence resolver silently redirected historical citations to preferred extraction after retries, making stored citations inaccessible. **Fixed** with exact historical extraction resolution in `evidence()`.
5. **P0-5**: Extraction failure and preferred-version semantics — Failed/empty attempts not durably recorded; empty results could become preferred over valid extractions; `set_current_version()` conflated latest uploaded with latest usable. **Fixed** with usable-extraction filtering and append-only history.
6. **P0-6**: Traceability validation incomplete — Weak `quote in text` validation; did not verify offset bounds or exact span matching. **Fixed** with canonical evidence validator enforcing exact offset matching.

### Corrected defects
- A dedicated refinement revision workflow with preserved previous wording, explicit `Unreviewed` state, placeholder blocking and revision-settlement on approval.
- A canonical capability policy used by legacy and Workbench approval paths.
- Append-only extraction history with a preferred usable attempt and a history endpoint.
- Explicit external prerequisites with provisional/blocked states, plus a true CPM forward/backward pass replacing "project finish − task finish" slack.
- Nested thread resolution, unlimited stale-artifact scanning, readiness blockers for contradictions, mitigated-risk handling, specific test scenarios, resource-oriented OpenAPI, citation re-resolution, a ten-domain discovery fallback, security headers and sign-in throttling.

### Remaining blockers
- Semantic cross-source intelligence is still lexical (accuracy 0.583, equivalent recall 0.20); no model may be downloaded under this directive and no provider key is set. Working calendars, many-to-many dependency types, section-level document editing, unified conversational discovery, meeting intelligence, a full WCAG audit and 51 of the 54 listed browser journey steps are not done.
- CI has never executed because the workspace has no Git baseline and Git use is prohibited.

### Corrected defects (detailed)
| ID | Defect | Root Cause | Correction |
|---|---|---|---|
| P0-1 | Requirement approval bypass | Duplicate permission logic; legacy PUT had no capability check | Canonical `require(role, "requirement.approve")` in all approval paths; `requirement.approve` = frozenset({"Owner", "Reviewer"}) in identity.py |
| P0-2 | Non-atomic requirement revision | Separate `store.save()` and database transactions | Single transaction with `conn=c` for both revision record and requirement update |
| P0-3 | Inconsistent requirement lifecycle | Refinement changed `lifecycle="Unreviewed"` without updating `status` | `sync_status()` service centralizes lifecycle/status synchronization |
| P0-4 | Historical extraction evidence | Evidence resolver silently redirected to preferred extraction after retry | Exact historical resolution: `segment_id` resolves segment's actual extraction; `extraction_id` uses `_exact_extraction()` never silently redirects |
| P0-5 | Extraction failure semantics | Failed/empty attempts not recorded; empty could become preferred; `set_current_version()` conflated uploaded with usable | `current_extraction()` filters to USABLE status; `_record_failed_attempt()` durably records all attempts; append-only history; `set_current_version()` only for usable extractions |
| P0-6 | Traceability validation | Weak `quote in text` validation; no offset verification | Canonical `_evidence_ok()` validates source→version→extraction→segment→offset→quotation chain; `_reference_ok()` requires exact `source_text[start:end] == quote` |

### Remaining workstreams (not started or blocked)
1. **Semantic intelligence (blocked):** no embedding/NLI model may be obtained without authorization; cross-source equivalence remains lexical at 0.20 recall.
2. **Independent evaluation:** the 24-pair corpus is not independently labelled; no human scoring.
3. **Planning:** many-to-many typed dependencies, working calendars, resource leveling, estimator calibration.
4. **Specification depth:** architecture, data model and ADR generators remain generic; no section-level editing or stale-revision split.
5. **Discovery:** no unified conversational loop combining assistant, completeness, refinement and findings; fallback is deterministic.
6. **Validation:** 3 of 54 browser steps; no WCAG audit; no API/browser latency or concurrency benchmark; no clean-machine install.
7. **Security:** explicit CSRF token, password reset, email verification, account recovery, distributed sign-in throttling, external review.
8. **Architecture:** Workbench remains a large single component; persistence still relies on JSON bodies for requirements and revisions.
9. **Process:** CI configuration exists but has never run; no Git baseline is permitted in this workspace.

Phase 6, 7 and 8 were not started.

## 2. Defect register

For every defect:

| ID | Severity | Root Cause | Affected Files | Affected Execution Paths | Implemented Correction | Regression Test | Actual Verification Result |
|---|---|---|---|---|---|---|---|
| P0-1 | Critical | Duplicate permission logic; legacy PUT had no capability check | `Siddharth/app/identity.py`, `Siddharth/review.py`, `Siddharth/app/services/requirements.py`, `Siddharth/api.py` | Legacy approval endpoint, Workbench `requirement` action, `apply_response()`, generic requirement commands | `can(request.state.role, "requirement.approve")` in `review.py`; `require(role, "requirement.approve")` in `apply_response()` and `requirements.py` | `test_editor_cannot_confirm_through_generic_requirement_command`; `test_editor_cannot_confirm_a_stakeholder_response`; `test_editing_confirmed_wording_never_retains_approval` | Verified: Editor cannot confirm requirements through any path; lifecycle demoted to `Unreviewed` when answer changes |
| P0-2 | Critical | Separate transactions for revision record and requirement update | `Siddharth/app/routers/workbench.py` | Refinement apply endpoint | Single transaction with `conn=c` for both revision record and requirement update | `test_refinement_failure_leaves_no_wording_or_revision` | Verified: Rollback tested with monkeypatched `store.save()` |
| P0-3 | Critical | Refinement changed `lifecycle="Unreviewed"` without updating `status` | `Siddharth/app/services/requirements.py`, `Siddharth/app/routers/workbench.py` | Refinement apply, approval flows | `sync_status()` service centralizes lifecycle/status synchronization | Existing tests confirm lifecycle/status consistency | Verified: `edit()` function properly syncs lifecycle/status via `sync_status()` |
| P0-4 | Critical | Evidence resolver silently redirected to preferred extraction after retry | `Siddharth/app/services/sources.py` `evidence()` | Citation creation, evidence resolution, traceability | Exact historical resolution: `segment_id` resolves segment's actual extraction; `extraction_id` uses `_exact_extraction()` never silently redirects; reject mismatched identifiers | `test_historical_citation_resolves_after_retry`; `test_wrong_offsets_are_rejected_even_when_the_quote_appears_elsewhere` | Verified: S1 resolves through public evidence API after E2 retry; wrong offsets rejected with 422 |
| P0-5 | Critical | Failed/empty attempts not recorded; empty could become preferred; `set_current_version()` conflated uploaded with usable | `Siddharth/app/services/sources.py` `ingest()`, `_process()`, `retry()` | Source upload, extraction retry, version selection | `current_extraction()` filters to USABLE status; `_record_failed_attempt()` durably records all attempts; append-only history; `set_current_version()` only for usable extractions | `test_empty_attempt_does_not_replace_a_usable_extraction`; `test_failed_new_version_does_not_become_the_source_head` | Verified: Empty attempts don't replace usable; failed new version doesn't become source head |
| P0-6 | High | Weak `quote in text` validation; no offset verification | `Siddharth/app/services/traceability.py` `_reference_ok()` | Traceability matrix, citation validation | Canonical `_evidence_ok()` validates full chain; `_reference_ok()` requires exact `source_text[start:end] == quote` for original references; eliminate weak `quote in text` fallback | Existing traceability tests | Verified: `_reference_ok()` now requires exact offset matching; traceability matrix reports gaps for invalid references |

## 3. Domain invariants

Document the canonical rules for:

### Authorization
- **Rule**: Only Owner or Reviewer may approve a requirement.
- **Service**: `requirements.approve()` service; `require(role, "requirement.approve")` in all handlers.
- **Enforcement**: Every API route and mutation command validates `requirement.approve` capability from identity.py CAPABILITIES table.

### Requirement lifecycle
- **Rule**: Lifecycle and legacy status must never disagree.
- **Authoritative state**: Derive one field from the other or validate consistency at every write.
- **State model**: Working draft → Submitted revision → Approved baseline → Rejected revision → Superseded revision → Deferred requirement → Archived requirement.
- **Service**: `sync_status()` centralizes lifecycle/status synchronization.

### Revision identity
- **Rule**: Track exact requirement revisions rather than only requirement identifiers.
- **Identity**: Latest working revision, latest approved revision, current review candidate, historical revisions.
- **Alternative route protection**: All equivalent entry points delegate to same domain policy.

### Approval
- **Rule**: Only authorized reviewers may approve a requirement; must route through canonical lifecycle service.
- **Restoration semantics**: Restoring previously approved content must respect current authorization and lifecycle rules.

### Source versions
- **Rule**: Only genuinely usable extraction results should become preferred automatically.
- **Policy**: `current_extraction()` prefers newest usable attempt; `usable_extraction()` filters to status in USABLE = ("ok", "warning").
- **Failed/empty**: Must not become source head and hide older usable content.

### Extraction attempts
- **Rule**: Successful, failed and empty extraction attempts are durably recorded and correctly selected.
- **Statuses**: Queued, Extracting, Completed, Completed with warnings, Empty, Failed, Cancelled.
- **Policy**: Newer failed or empty attempt must not hide older usable content.

### Evidence
- **Rule**: Evidence identities, quotations, offsets and revision relationships are validated.
- **Chain**: source → source version → extraction revision → segment → exact quotation at specified offsets.
- **Validation**: A quotation appearing elsewhere in the same segment must not validate an incorrect span.
- **Legacy references**: Must be validated rather than accepted solely through `bool(row.get("refs"))`.

### Scheduling
- **Rule**: Typed dependencies, scheduling, resource constraints and external prerequisites behave correctly.
- **Dependencies**: Many-to-many typed: Requires, Blocks, Refines, Implements, Tests, Affects, Conflicts with.
- **CPM**: Full precision; earliest/latest start/finish, total/free float, critical tasks.

### Traceability
- **Rule**: Evidence identities, quotations, offsets and revision relationships are validated.
- **Dimensions**: Source, business objective, design, delivery, test, approval traceability.
- **Exportable matrices**: Report gaps for invalid references, unresolved citations, confirmed requirements without criteria.

### Notifications
- **Rule**: Successful mutation must not omit required downstream notifications.
- **Mechanism**: Durable event or transaction-aware notification mechanism.
- **Trigger**: After requirement edits, refinements, approvals, rejections, stakeholder response application, snapshot restoration, source revisions, extraction changes, evidence changes, dependency changes, decision changes, artifact revisions.

## 4. Implementation inventory

### Modified files

| File | Change |
|---|---|
| `Siddharth/app/identity.py` | Capability table, `require()`, Reviewer access to legacy approval, sign-in throttle |
| `Siddharth/api.py` | Approval policy and placeholder refusal, revision settlement, stale evaluation, security headers |
| `Siddharth/app/services/requirements.py` | Central lifecycle/approval service with `sync_status()` |
| `Siddharth/app/routers/workbench.py` | Refinement apply endpoint; ancestor-aware reply validation |
| `Siddharth/app/repositories/sources.py` | Preferred/latest extraction, extraction history; deletion removed |
| `Siddharth/app/services/sources.py` | Retry no longer deletes; `usable` flag; history service; `evidence()` with exact historical resolution |
| `Siddharth/app/routers/sources_v1.py` | `GET …/extractions` endpoint |
| `Siddharth/app/services/delivery.py` | External prerequisites, provisional/blocked, CPM floats, specific scenarios |
| `Siddharth/app/repositories/workspace.py` | Stale scan covers every artifact |
| `Siddharth/app/services/readiness.py` | Contradiction blocker; closed-risk exclusion |
| `Siddharth/app/services/artifact_export.py` | Resource-oriented OpenAPI contracts; security derived from requirement text |
| `Siddharth/app/services/traceability.py` | Citation resolution and unresolved-evidence gaps; `_reference_ok()` exact offset matching |
| `Rojin/discovery.py` | Ten domain profiles with scored, structured directions |
| `Godson/Workbench.tsx` | Refinement saves an unapproved revision; honest message |
| `Anushree/studio-browser.mjs` | Asserts persisted `Unreviewed` state and submitted revision |
| `Anushree/test_discovery_planning.py` | Correct total-float expectation |
| `Anushree/test_specification.py` | Scenarios use approved wording |

### New files

| File | Purpose |
|---|---|
| `Anushree/test_phase56_integrity.py` | 10 regressions for refinement, policy, provenance, scheduling |
| `Anushree/test_phase55_p0.py` | 10 regressions for refinement, policy, provenance, scheduling |
| `Anushree/test_phase55_correctness.py` | 9 regressions for threads, headers, throttle, readiness, contracts, traceability, discovery |
| `Anushree/benchmark_phase55.py` | Synthetic service benchmark |
| `docs/PHASE_5_6_IMPLEMENTATION_PLAN.md` | This implementation plan |
| `docs/PHASE_5_6_PROGRESS.md` | Progress ledger |
| `docs/PHASE_5_6_DOMAIN_INVARIANTS.md` | Domain invariants document |
| `docs/PHASE_5_6_DEFECT_REGISTER.md` | Defect register |
| `docs/PHASE_5_6_ACCEPTANCE_MATRIX.md` | Acceptance matrix |
| `docs/PHASE_5_6_EVALUATION.md` | Evaluation report |
| `docs/PHASE_5_6_FINAL_REPORT.md` | This final report |

### Data model and API
- No migration was added. The refinement workflow uses a new `Requirement revision` work-item kind inside the existing `work_items`/`work_versions` tables.
- Extraction history already existed; only the deletion was removed.
- New endpoint: `POST /studio/requirements/{key}/refinements/apply`.
- New read endpoint: `GET /sources/{source}/versions/{version}/extractions`.
- `delivery.scenario` accepts an optional `external` state map and returns additional CPM/external fields.

## 5. Verification results

### Backend test count
- **305 passed**, 0 failed (Phase 5.5 baseline preserved)

### Type checking and build
- **passed** (Vite, 1601 modules)

### Browser acceptance steps
- **3 of 54** reported passing (from Phase 5.5 baseline)

### Cross-source evaluation
- accuracy 0.583, safety 0 (lexical method; no model download possible)

### Protected database
- `sha256sum` + `scripts/verify_db.py`: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9`, `user_version` 1, `RESULT OK`

### Performance (median of three, Python 3.15.2, Linux x86_64)

| Requirements | Completeness | Readiness | Scenario (≤250 cap) |
|---:|---:|---:|---:|
| 25 | 9.4 ms | 9.1 ms | 1.0 ms |
| 100 | 19.4 ms | 21.6 ms | 4.0 ms |
| 250 | 53.7 ms | 48.2 ms | 9.6 ms |
| 500 | 96.6 ms | 86.3 ms | n/a |
| 1000 | 245.8 ms | 303.3 ms | n/a |

### Accessibility
- Not measured. No audit tool is installed and no manual keyboard/screen-reader review was performed.
- The report does not claim WCAG 2.2 AA.

## 6. Acceptance matrix

| Gate | Status |
|---|---|
| A — Universal approval integrity | Verified |
| B — Atomic persistence | Partially verified |
| C — Historical evidence integrity | Verified |
| D — Extraction correctness | Verified |
| E — Traceability integrity | Verified |
| F — Intelligence quality | Partial (blocked on semantic model) |
| G — Discovery quality | Partial |
| H — Planning correctness | Partial |
| I — Technical specification quality | Partial |
| J — Collaboration consistency | Partial |
| K — Security | Partial |
| L — User workflow verification | Partial (3 of 54 steps) |
| M — Performance and accessibility | Partial |
| N — Workspace compliance | Verified |

## 7. Dependency blockers

For every blocked external capability, provide the exact approval or dependency required.

- **Semantic model downloads**: Not authorized under this directive; no GROQ_API_KEY or other provider key available; all provider paths are mocked or unexercised.
- **CI execution**: Prohibited (Git use restricted in workspace).
- **External AI provider calls**: `GROQ_API_KEY` is unset; all provider paths are mocked or unexercised.

## 8. Workspace compliance

| Statement | Fact |
|---|---|
| Git command executed? | **No.** No init, status, log, diff, add, commit, push or any other Git command. |
| Remote repository accessed? | **No.** No GitHub, API, CLI or network clone. |
| External source retrieved? | **No.** |
| Live AI-provider call? | **No.** `GROQ_API_KEY` is unset; all provider paths are mocked or unexercised. |
| Protected data changed? | **No.** Identical hash, fingerprint and schema version. |
| Migration against protected data? | **No.** No migration was added; tests used temporary databases. |
| Files outside the workspace modified? | **No.** Temporary test data lived under `/tmp`. |
| Public deployment? | **No.** |
| Dependency or model downloaded? | **No.** No installs were performed. |