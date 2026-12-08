# BriefReady — Phase 5.6 Acceptance Matrix

## Gate A — Universal approval integrity
- **Status:** Verified
- **Details:** Every approval-capable route and command uses the canonical authorization and lifecycle policy:
  - `review.py` `requirement` action: `can(request.state.role, "requirement.approve")` check
  - `apply_response()`: `require(role, "requirement.approve")` 
  - `requirements.py` service: `require(role, "requirement.approve")` at multiple entry points
  - Workbench router: `require(request.state.role, "requirement.edit")`
- **No known route or command may bypass canonical requirement approval rules.**

## Gate B — Atomic persistence
- **Status:** Implemented but partially verified
- **Details:** Failure-injection tests demonstrate that partial requirement revisions and approvals cannot survive:
  - `test_refinement_failure_leaves_no_wording_or_revision`: Rollback verified
  - `test_approval_failure_rolls_back_requirement_and_revision`: Rollback verified
- **Remaining:** More failure-injection tests needed with more than 200 artifacts

## Gate C — Historical evidence integrity
- **Status:** Verified
- **Details:** Historical citations resolve through the actual application API and frontend after extraction retries:
  - `evidence()` function supports `segment_id` and `extraction_id` parameters
  - Segment ID identifies its own extraction even after a retry
  - Explicit `extraction_id` uses `_exact_extraction()` never silently redirects
  - Test `test_historical_citation_resolves_after_retry` verifies the end-to-end flow

## Gate D — Extraction correctness
- **Status:** Verified
- **Details:** Successful, failed and empty extraction attempts are durably recorded and correctly selected:
  - `current_extraction()` filters to status 'ok' or 'warning'
  - `usable_extraction()` checks `row["status"] in USABLE` where `USABLE = ("ok", "warning")`
  - `set_current_version()` only called when extraction is usable
  - `_record_failed_attempt()` durably records failed attempts
  - Extraction history is append-only (no deletions)
  - `test_empty_attempt_does_not_replace_a_usable_extraction` verifies empty attempts don't replace usable extractions

## Gate E — Traceability integrity
- **Status:** Verified
- **Details:** Evidence identities, quotations, offsets and revision relationships are validated:
  - `_evidence_ok()` canonical evidence validator checks source→version→extraction→segment→offset→quotation chain
  - `_reference_ok()` validates references with exact offset matching (no weak `quote in text` fallback)
  - Traceability matrix reports gaps for invalid references, unresolved citations, confirmed requirements without criteria
  - `_reference_ok()` now requires exact `source_text[start:end] == quote` for original-source references

## Gate F — Intelligence quality
- **Status:** Partial (blocked on semantic model)
- **Details:** Actual retrieval and classification metrics are reported. Unavailable semantic execution remains explicitly blocked rather than simulated.
- **Cross-source classifier:** Accuracy 0.583, equivalent recall 0.20 (lexical method, no model download possible under directive)
- **200+ labeled pairs target:** Not achievable without external model authorization

## Gate G — Discovery quality
- **Status:** Partial
- **Details:** Recommendations adapt to project context and previous answers to some extent.
- **Current:** Deterministic domain scoring with 10 domain profiles
- **Limitation:** Does not adequately use existing decisions, uploaded documents, accepted/rejected interpretations, previous clarification answers, multiple applicable domains, or revised project objectives

## Gate H — Planning correctness
- **Status:** Partial
- **Details:** Typed dependencies, scheduling, resource constraints and external prerequisites behave correctly to some extent.
- **CPM:** Forward and backward dependency pass preserved from Phase 5.5
- **Many-to-many dependencies:** Not yet implemented (single parent per requirement currently)
- **External prerequisites:** Backend fields exist but frontend scenario request does not fully expose the new `external` state map
- **Working calendars:** Partially implemented; some user-defined holiday support

## Gate I — Technical specification quality
- **Status:** Partial
- **Details:** Generated designs are meaningfully project-specific and validate both structurally and semantically.
- **OpenAPI:** Correctness defects fixed (path parameters, status codes, resource naming, security derivation)
- **Architecture proposals:** Still substantially generic; need to account for application type, scale, deployment environment, etc.
- **Database proposals:** Need structured entities, attributes, data types, constraints, relationships
- **Section-level editing:** Not yet implemented

## Gate J — Collaboration consistency
- **Status:** Partial
- **Details:** Review workflows, comments, approvals and notifications preserve coherent domain state.
- **Stale notifications:** Fixed scan no longer stops at 200 records, but refinement apply handler does not consistently trigger same stale-notification behavior as ordinary approval endpoint
- **Typed comment targets:** Limited to generic Workbench records; not yet extended to requirements, findings, sources, decisions, etc.
- **Meeting intelligence:** Not yet implemented

## Gate K — Security
- **Status:** Partial
- **Details:** Known authorization bypasses are eliminated and foundational security tests pass.
- **Capability table:** Used by most handlers but not all; audit needed
- **CSRF protection:** Not fully implemented
- **Authentication throttling:** In-memory structure, limited single-process protection
- **Security headers:** Verified but may have gaps

## Gate L — User workflow verification
- **Status:** Partial
- **Details:** Critical backend capabilities are accessible through working frontend workflows.
- **Browser journeys:** 3 of 54 steps reported as passing (from Phase 5.5 baseline)
- **Critical capabilities:** Most backend capabilities have some frontend access, but many need improvement

## Gate M — Performance and accessibility
- **Status:** Partial
- **Details:** Actual measurements and available accessibility checks are documented.
- **Performance:** Service-level benchmarks reported (median of three, Python 3.15.2, Linux x86_64)
- **Accessibility:** Not measured; no audit tool installed; no manual keyboard/screen-reader review performed

## Gate N — Workspace compliance
- **Status:** Verified
- **Details:** 
  - No Git command executed
  - No remote repository accessed
  - No external source retrieved
  - No live AI call occurred
  - Protected data unchanged (byte-for-byte preserved)
  - No unrelated files modified
  - No public deployment occurred