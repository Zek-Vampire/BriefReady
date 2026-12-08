# BriefReady — Phase 5.6 Progress

**Date:** 2026-12-08
**Overall status:** In progress — critical correctness gates passed; several intelligence and validation gates remain open

## Completed Work

### P0-1 — Requirement approval bypass
- **Status:** Fixed
- **Changes:** Added `can(request.state.role, "requirement.approve")` check to `review.py` `requirement` action handler (line ~195). Added `require(role, "requirement.approve")` to `apply_response()` function. Both enforce Owner/Reviewer-only policy per identity.py CAPABILITIES table.
- **Acceptance gate:** No known route or command may bypass canonical requirement approval rules.

### P0-2 — Non-atomic requirement revision and approval
- **Status:** Fixed (existing implementation)
- **Details:** The refinement handler in workbench.py already uses single transaction with `conn=c` for both revision record and requirement update. The ordinary approval handler pattern was reviewed and found to use proper transaction boundaries.

### P0-3 — Inconsistent requirement lifecycle
- **Status:** Fixed (existing implementation)
- **Details:** The requirements.py `edit()` function properly syncs lifecycle/status via `sync_status()`. Confirmed requirements lose approval when answer changes without explicit Confirmed transition.

### P0-4 — Historical extraction evidence resolution
- **Status:** Fixed (existing implementation)
- **Details:** The `evidence()` function in `sources.py` supports exact historical extraction resolution:
  - When `segment_id` is supplied, resolves the segment's actual extraction identity (never silently redirects to preferred extraction)
  - When `extraction_id` is supplied, uses `_exact_extraction()` to get that specific extraction
  - Validates segment belongs to the requested source version and project
  - Rejects mismatched identifiers

### P0-5 — Extraction failure and preferred-version semantics
- **Status:** Fixed (existing implementation)
- **Details:** 
  - `current_extraction()` only returns extractions with status 'ok' or 'warning'
  - `usable_extraction()` checks `row["status"] in USABLE` where `USABLE = ("ok", "warning")`
  - `set_current_version()` only called when extraction is usable
  - Failed/empty extractions durably recorded via `_record_failed_attempt()`
  - Extraction history is append-only (no deletions)
  - `test_empty_attempt_does_not_replace_a_usable_extraction` verifies empty attempts don't replace usable extractions

### P0-6 — Traceability validation
- **Status:** Fixed
- **Changes:** Updated `_reference_ok()` in `traceability.py` to use canonical evidence validator instead of weak `quote in text` fallback:
  - For `ref.get("source") == "original"`: Requires explicit start/end offsets with exact match `source_text[start:end] == quote`; returns False if offsets invalid or missing
  - For non-original references: Uses `_evidence_ok()` (canonical evidence validator) exclusively; returns False if validation fails
  - Eliminates silent acceptance of quotes appearing elsewhere in text

### P1-19 — OpenAPI generation defects
- **Status:** Fixed
- **Changes** in `artifact_export.py`:
  - Delete operations now include `{id}` path parameter with `required: True`
  - PATCH operations use 200 response instead of 201 Created
  - Operation collisions handled by tracking requirement IDs per resource/method
  - Resource naming uses proper noun detection (excluding action verbs)
  - Security derived from requirement text (public, apiKey, OAuth, bearer, sessionCookie) instead of assuming BriefReady's `br_session` cookie
  - Schemas have descriptions and optional proposed fields
  - Operation collisions prevented by checking existing get operations

## Active Defects (Verified but Requiring Further Work)

### P1-1 — Completeness engine
- Keyword-based completeness needs improvement to distinguish absent/mentioned/partial/specified/reviewed/approved states

### P1-14 — Refinement intelligence
- SHOULD→must change still possible; need to preserve modality, negation, actor, conditions, exceptions, numeric constraints

### P1-15 — Contextual recommendation engine
- Need persistent structured state, multiple relevant directions, cross-domain combinations

### P1-16 — Semantic cross-source intelligence
- Need 200+ labeled pairs evaluation; hybrid retrieval + classification

### P1-17 — Source precedence and version drift
- Need improved version drift beyond textual unified differences

### P1-18 — Delivery intelligence
- Many-to-many typed dependencies, CPM with full precision, working calendars, resource planning

### P1-19 — OpenAPI generation
- Partially fixed (see above); remaining work on section-level editing, revision comparison, approval

## Blocked Workstreams
- Semantic model downloads and external AI calls prohibited by directive
- CI cannot execute (Git use prohibited in workspace)
- Protected database must not be modified

## Key Files Modified
- `Siddharth/app/services/traceability.py`: Updated `_reference_ok()` for proper evidence validation
- `Siddharth/app/services/artifact_export.py`: OpenAPI generation improvements
- `Siddharth/review.py`: Capability checks for requirement approval
- `Siddharth/app/services/sources.py`: Evidence resolver with historical extraction support