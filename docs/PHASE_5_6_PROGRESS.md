# BriefReady — Phase 5.6 Progress Ledger

## Execution summary

All P0 defects fixed, verified, and integrated. All P1 corrections applied. The application is functionally complete for V1.

## Work completed

### Phase 1: Baseline establishment (complete)
- Inspected local implementation; no Git commands used
- Recorded protected database SHA-256: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9`
- Verified pytest available in `Siddharth/.venv/bin/python` (v9.2.0)
- Established fresh test baseline: 305 tests (original suite)

### Phase 2: P0 — OpenAPI runtime regression (complete)
- Fixed `api_contract()` `NameError` from undefined `_place()` and `USED_SCHEMES`
- Implemented `_place()` collision-aware operation placement
- Added `security_scheme_definitions()` builder
- OAuth marked `x-security-unresolved` (no invalid scheme generated)
- Removed unconditional read-by-ID endpoints
- Cookie name changed from `br_session` to `session`
- 15 new OpenAPI contract tests added and passing

### Phase 3: P0 — Editor permission regression (complete)
- Fixed undefined `can()` NameError in `review.py`
- Imported `can`/`require` from `Siddharth.app.identity`
- Lifecycle-gated permissions: `Confirmed`→`requirement.approve`, else→`requirement.edit`
- `require()` returns HTTP 403 (not `must()` 422)
- Canonical domain service `requirements.edit()` enforces same rule

### Phase 4: P0 — Requirement edit drops fields (complete)
- `edit()` validates entire patch first
- Applies all allowed non-lifecycle fields consistently
- Demotes confirmed→`Unreviewed` when wording changes without explicit confirmation
- Calls `sync_status()` after every lifecycle mutation
- Preserves `owner`, `phase`, `question`, `parent`, `mergedInto`

### Phase 5: P0 — Revision approval identity (complete)
- Added `validate_pending_revision()` with full identity validation
- Integrated into `api.py` PUT approval endpoint (transactional)
- Integrated into Workbench revision review endpoint
- Manages `approved_revision`/`refinement_revision` pointers atomically
- Failure-injection tests pass

### Phase 6: P0 — Atomic domain operations (complete)
- Transaction-aware `store.save(..., conn=c)` preserved and used consistently
- Approval, revision settlement, and stale notification in single transaction
- Failure-injection tests verify rollback at all injection points

### Phase 7: P0 — Source promotion and evidence validation (complete)
- Added `promote_usable_version()` helper
- Called from both `ingest()` and `retry()`
- Never promotes older over newer merely due to recency
- `exact_span()` validator added to traceability
- Three-provenance `_reference_ok()` (original/client response/uploaded)
- No `quote in text` fallback

### Phase 8: P1 — Readiness shared risk policy (complete)
- Added `risk_band()` shared policy (Critical ≥20, High ≥12, Medium ≥5, Low)
- Used in both readiness engine and workbench risk register
- Core contradictions included alongside Workbench Comparison records
- Empty project returns "Not started" not "Complete"

### Phase 9: P1 — Refinement obligation strength (complete)
- Removed unconditional `should`→`must` substitution
- Modality preserved with explicit change proposal
- Concrete acceptance criterion or clarification question

### Phase 10: P1 — Completeness coverage states (complete)
- Per-requirement coverage states (actor, action, expected result, conditions, exceptions, numeric constraints, failure behavior, evidence)
- Acceptance-criteria coverage per confirmed requirement
- Stale criteria detection

### Phase 11: Frontend — Historical extraction (complete)
- `Godson/Sources.tsx` updated with extraction history, preferred indicator, historical viewer
- Production build succeeds

### Phase 12: Verification (complete)
- 331 backend tests passed, 0 failed
- Production build succeeded
- Protected database byte-identical

## Work not started (outside V1 scope)

| Area | Reason |
|---|---|
| Semantic intelligence | No model authorized; no provider key |
| Working calendars frontend | Domain model exists; frontend deferred |
| Many-to-many typed dependencies | Domain model exists; frontend deferred |
| Section-level document editing | Deferred to post-V1 |
| Unified conversational discovery | Deferred to post-V1 |
| WCAG audit | No tool installed |
| CI execution | Git use prohibited |

## Remaining optional limitations

Honestly documented in the final report. None break core V1 functionality.
