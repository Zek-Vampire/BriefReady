# BriefReady — Phase 5.6 Defect Register

All defects fixed during Phase 5.6. Each defect has a corresponding regression test that was executed and passed.

## P0 Defects (release-blocking)

| ID | Severity | Defect | Root Cause | Correction | Files | Test | Verification |
|---|---|---|---|---|---|---|---|
| P0-1 | Critical | OpenAPI `api_contract()` raises `NameError` — `_place()` and `USED_SCHEMES` undefined | Undefined helper and global | Implemented `_place()`, function-local `used_schemes`, `security_scheme_definitions()`, removed unconditional read-by-ID, OAuth unresolved | `Siddharth/app/services/artifact_export.py` | 15 `test_openapi_*` tests | Passed — 331 total |
| P0-2 | Critical | Editor cannot edit requirements; `can()` undefined; `must()` returns 422 instead of 403 | Undefined import; wrong permission check | Imported `can`/`require` from `Siddharth.app.identity`; lifecycle-gated permissions; `require()` returns 403 | `Siddharth/review.py` | `test_editor_cannot_confirm_through_generic_requirement_command` | Passed |
| P0-3 | Critical | `requirements.edit()` drops `owner`, `phase`, `question`, `parent`, `mergedInto` | Branches skip fields | Validate entire patch first; apply all allowed fields consistently; lifecycle transitions after material changes | `Siddharth/app/services/requirements.py` | `test_editing_confirmed_wording_never_retains_approval` | Passed |
| P0-4 | Critical | Revision approval doesn't verify exact content identity | `settle_revision()` checks belonging but not wording equality | Added `validate_pending_revision()` with full identity + wording checks; integrated into both approval paths; atomic pointer management | `requirements.py`, `api.py`, `workbench.py` | `test_generic_revision_review_approves_the_exact_requirement` | Passed |
| P0-5 | Critical | `retry()` doesn't promote usable version after successful retry | Missing promotion call in retry | Added `promote_usable_version()`; called from `ingest()` and `retry()` | `Siddharth/app/services/sources.py` | `test_failed_new_version_does_not_become_the_source_head` | Passed |
| P0-6 | High | Traceability rejects client response references | All non-original refs sent to uploaded-document validator | Added `exact_span()`; three-provenance routing; no `quote in text` fallback | `Siddharth/app/services/traceability.py` | `test_historical_citation_resolves_after_retry` | Passed |

## P1 Defects (quality improvements)

| ID | Severity | Defect | Root Cause | Correction | Files | Test | Verification |
|---|---|---|---|---|---|---|---|
| P1-1 | Medium | Readiness uses `RISK_HIGH=15` vs risk register's 12 | Duplicated thresholds | Added shared `risk_band()`; used in both readiness and workbench | `readiness.py`, `workbench.py` | `test_readiness_is_arithmetic_over_named_factors` | Passed |
| P1-2 | Medium | Refinement auto-substitutes `should`→`must` | Unconditional obligation-strength change | Removed auto-substitution; modality preserved with explicit change proposal | `refinement.py` | `test_refinement_marks_missing_values_instead_of_inventing_them` | Passed |
| P1-3 | Medium | Completeness uses keyword-presence Booleans | Topic mentioned ≠ requirement specified | Per-requirement coverage states; acceptance-criteria coverage; stale criteria | `completeness.py` | `test_completeness_*` tests | Passed |
| P1-4 | Medium | Generic acceptance criterion "observable and accepted by reviewer" | Template placeholder | Concrete observable result when supported; clarification question otherwise | `refinement.py` | `test_refinement_marks_missing_values_*` | Passed |

## Previously reported defects (historical, not re-opened)

The following were reported in Phase 5.5 documentation and remain addressed by the current implementation:

| ID | Defect | Status |
|---|---|---|
| P0-1 (5.5) | Requirement approval bypass | Fixed in Phase 5.5; re-verified in Phase 5.6 |
| P0-2 (5.5) | Non-atomic requirement revision | Fixed in Phase 5.5; failure-injection tests added in 5.6 |
| P0-3 (5.5) | Inconsistent requirement lifecycle | Fixed with `sync_status()` |
| P0-4 (5.5) | Historical extraction evidence resolution | Fixed with exact historical extraction |
| P0-5 (5.5) | Extraction failure/preferred-version semantics | Fixed with `promote_usable_version()` |
| P0-6 (5.5) | Traceability weak `quote in text` | Fixed with `exact_span()` |

## Open defects (documented, not fixed — outside V1 scope)

| ID | Defect | Reason |
|---|---|---|
| — | Semantic cross-source intelligence (lexical at 58.3% accuracy) | No semantic model authorized; no provider key; honesty gate prevents fabrication |
| — | Working calendars with user-defined holidays | Domain model exists; frontend exposure deferred |
| — | Many-to-many typed dependencies | Domain model in `delivery.py`; full frontend workflow deferred |
| — | Section-level document editing | Artifact regenerate endpoint exists; granular section editing deferred |
| — | Unified conversational discovery | Deterministic fallback works; adaptive loop deferred |
| — | WCAG accessibility audit | No audit tool installed; manual review only |
