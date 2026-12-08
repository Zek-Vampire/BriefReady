# Phase 0–5 engineering ledger

## Baseline

The canonical application uses Godson's React client, Siddharth's FastAPI service and SQLite repositories, Rojin's extraction and Groq schemas, and Anushree's compilation and QA. The workspace already includes the six-format Source Library, segment resolver and ordered migrations through schema 3. The PDF's Phase 2A planning status understates the source code present here.

Read-only Git status found no usable Git metadata. At baseline all 151 public blobs matched GitHub main tree f8e77cbb805c9154c821b4936091311fea63c4ae. Local dependencies and data are additional working files. No Git mutation was performed.

SQLite read-only baseline: user_version 1, integrity ok, 12 projects, 269 entities, 68 events, 8 snapshots. SHA-256 7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9. An isolated SQLite backup passed integrity_check. Historical reports remain in docs for comparison.

The production TypeScript/Vite build passed. The backend suite passed 251 tests. Existing independent fixtures gave contradiction TP/FP/FN/TN 25/4/25/46, duplicate 1/3/49/47 and ambiguity 30/0/0/30. These are automated fixture results without independent human scoring.

## Implementation sequence

1. Protect the live database, constrain document parsing and suppress actionable duplicate advice.
2. Extend the existing versioned sources with evidence-bound comparison and drift review.
3. Add authenticated ownership and project membership across legacy and versioned APIs.
4. Connect objectives, estimates, scenarios and document revisions to real project requirements.
5. Add stakeholder reviews, approval history and notification workflows. Verify with isolated databases and actual browsers.

## Foundation checkpoint

Schema 4 adds accounts, memberships, invitations, immutable work-item revisions, activity and notices. Legacy schema changes are prepared for explicit isolated copies. The checked-in database path is guarded in the connection factory. The previous migration-3 tests now check the current target while retaining their assertions on source tables, foreign keys, historical rows and idempotency.

The initial integration run caught an archive error-code mismatch and missing DOM iterable types. The archive guard now uses the existing too_large contract. After that correction all 251 original backend tests passed. Added team workflows require their own signed-in browser and API tests.

## Phase 5 checkpoint (2026-12-08)

Phase 5 was audited against §17 of the directive rather than assumed complete. Most of the
collaboration surface already existed and passed its tests. Nine specific requirements did not:
comment threads, comment resolution, author attribution in the dashboard, decision supersession,
change-request content, change-request impact, stale-artefact notifications, structured stakeholder
and meeting fields, and an actionable message when the protected database is opened.

All nine are now implemented without a schema migration. Everything new lives in an existing JSON
body or an existing free-text status column, which is why the live file could remain untouched.

Current verified state:

* Backend suite: **268 passed** (`pytest -q -p no:cacheprovider Anushree`, project root).
* Frontend: `npm --prefix Godson run build` passes (`tsc --noEmit` + Vite).
* Real Chrome: `team-browser.mjs` and the new `collaboration-browser.mjs` both pass against an
  isolated team-mode server, with no page errors.
* Live database: SHA-256 unchanged (`7e2cb7b7…572b9`), `user_version` 1, `verify_db.py` →
  `RESULT OK`, same counts and entity fingerprint as the recorded baseline.
* Git: `.git` is still empty. Nothing initialised, staged, committed or pushed.

Phase 5 is recorded as complete with documented limitations in
`docs/BRIEFREADY_PHASE_5_COMPLETION_REPORT.md`. Phases 6–8 were not started. The open gaps that
matter most are the missing live-provider verification (no `GROQ_API_KEY`), the absence of an
independent human evaluation, and the fact that only two of the twenty-two Phase 4.5 journey steps
have real browser evidence.

Next session should begin by reading the completion report's limitation table, not by rebuilding
what already exists.

## Phase 1.6, 2B, 2C, 3 and 4 checkpoint (2026-12-08)

The five phases previously marked partial were implemented and verified. As before, no schema
migration was required: precedence, risk/outcome fields, refinement state and readiness all live in
existing JSON bodies or free-text status columns.

Delivered:

* 2B — relation classification (contradictory / equivalent / overlapping / related_distinct),
  drift diff, explicit authoritative-source order and an advisory precedence hint; a 24-pair
  labelled corpus and an evaluator. The evaluator exposed three real classifier bugs (trailing
  period captured in tech names, copular "account is required", negated "accounts are not
  required"); after the fixes contradiction recall is 6/6 and **no contradiction is labelled as
  agreement**. Overall accuracy is 0.583 and paraphrase recall 0.20 — reported, not hidden.
* 2C — completeness report, readiness factors/band/next actions, refinement proposals that apply
  only on an explicit human click, source precedence UI.
* 3 — critical chain with slack and driver, cost lines (infrastructure/licences/other), scenario
  comparison, risk likelihood/impact/status/mitigation and estimate-vs-actual variance.
* 4 — traceability matrix with gaps, version-to-version artefact diff, Given/When/Then test
  scenarios.
* 1.6 — root README, `.env.example`, `.gitignore`, CI workflow (YAML-validated locally, never run)
  and `requirements.lock` (45 exact versions).

Verified state:

* Backend: **286 passed** (`pytest -q -p no:cacheprovider Anushree`).
* Frontend: `npm --prefix Godson run build` passes.
* Chrome: `team-browser.mjs`, `collaboration-browser.mjs` and the new `studio-browser.mjs` all pass
  against an isolated team-mode server with no page errors.
* Live database: SHA-256 `7e2cb7b7…572b9`, `user_version` 1, `RESULT OK` — unchanged.
* Git: still no repository; nothing pushed, so the CI workflow has never executed.

Remaining honest gaps: independent human scoring, WCAG and performance audits, the other 19 Phase
4.5 journey steps, password reset/throttling/headers, and any semantic (non-lexical) relation model.

## Phase 5.5 checkpoint (2026-12-08)

A correctness pass fixed four critical defects: refinement approval, inconsistent approval policy,
extraction provenance deletion and the excluded-prerequisite scheduler crash. It also corrected CPM
float, nested thread resolution, stale scanning, readiness blockers, test scenarios, OpenAPI
contracts, citation re-resolution, discovery domain coverage, security headers and sign-in
throttling.

Verified: **305 backend tests**, production build, three Chrome journeys (the studio journey now
asserts the persisted `Unreviewed` state), cross-source safety gate 0, protected database unchanged.
Benchmark medians: readiness 9/22/48/86/303 ms for 25/100/250/500/1000 requirements; scenario
1.0/4.0/9.6 ms up to the 250-estimate cap.

Overall Phase 5.5 status is **partial**: semantic intelligence, calendars, many-to-many
dependencies, section editing, unified discovery, meeting intelligence, full browser coverage,
accessibility and deployment security remain open. See `PHASE_5_5_FINAL_REPORT.md`.
